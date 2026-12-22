"""Scorecard end to end on a SYNTHETIC fixture (not real forecasts or reports)."""
import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools.severe.scorecard import outlook_probabilities, run  # noqa: E402

GRID = [[-95.0, 35.0], [-94.0, 35.0], [-80.0, 40.0], [-60.0, 30.0]]  # last point is masked (offshore)
HDR = "Time,F_Scale,Location,County,State,Lat,Lon,Comments\nTime,Speed,Location,County,State,Lat,Lon,Comments\n{wind}Time,Size,Location,County,State,Lat,Lon,Comments\n"


def fc(day, init, wind):
    vs = f"2026-12-{day:02d}T12:00:00+00:00"
    return {"id": f"{init}-day2", "day": 2, "model_init_time": f"2026-12-{day - 1:02d}T12:00:00+00:00", "prepared_at": f"2026-12-{day - 1:02d}T15:34:00+00:00",
            "valid_start": vs, "valid_end": f"2026-12-{day + 1:02d}T12:00:00+00:00", "available_before_target_start": True, "model_sha256": "synthetic",
            "probabilities": {"tornado": [0.0] * 4, "wind": wind, "hail": [0.0] * 4}}


def build(root):
    (root / "forecasts").mkdir()
    (root / "reports").mkdir()
    (root / "outlooks").mkdir()
    (root / "grid.json").write_text(json.dumps({"coordinates": GRID}))
    (root / "display-mask.json").write_text(json.dumps({"hidden": [3]}))
    rows, retr = [], {}
    cases = [(5, [0.5, 0.1, 0.0, 0.9], "1900,65,X,Y,OK,35.0,-95.0,synthetic\n"),   # event at point 0; point 1 is ~91 km away
             (6, [0.1, 0.1, 0.1, 0.9], ""),                                       # real zero-report day
             (7, [0.2, 0.2, 0.2, 0.2], None),                                     # report file unavailable
             (8, [0.2, 0.2, 0.2, 0.2], ""),                                       # retrieved too early: pending
             (9, [0.1, 0.1, 0.3, 0.9], "2000,UNK,X,Y,PA,40.0,-80.0,synthetic\n"),  # damage report with no speed at point 2
             (21, [0.2, 0.2, 0.2, 0.2], False)]                                   # window not over at scoring time: pending, not unavailable
    for day, wind, rep in cases:
        f = fc(day, f"202612{day - 1:02d}12", wind)
        (root / "forecasts" / f"{f['id']}.json").write_text(json.dumps(f))
        rows.append({"id": f["id"], "file": f"forecasts/{f['id']}.json", "commit": "synthetic"})
        name = f"2612{day:02d}_rpts_filtered.csv"
        if rep is False:
            continue
        if rep is None:
            retr[name] = {"http_status": 403, "retrieved_at": "2026-12-22T00:00:00Z"}
            continue
        (root / "reports" / name).write_text(HDR.format(wind=rep))
        retr[name] = {"http_status": 200, "retrieved_at": "2026-12-22T00:00:00Z" if day != 8 else "2026-12-09T13:00:00Z"}
    (root / "reports/retrieval.json").write_text(json.dumps(retr))
    # the Dec 5 run republished: an earlier version (superseded) and one after the window began (never used)
    for tag, prep, wind in (("early", "2026-12-04T15:25:00+00:00", [0.9] * 4), ("late", "2026-12-05T13:00:00+00:00", [0.0] * 4)):
        f = {**fc(5, "2026120412", wind), "prepared_at": prep}
        (root / "forecasts" / f"{f['id']}@{tag}.json").write_text(json.dumps(f))
        rows.insert(0 if tag == "early" else len(rows), {"id": f["id"], "file": f"forecasts/{f['id']}@{tag}.json", "commit": "synthetic-" + tag})
    # SPC comparator for the Dec 5 window only: a 15% box around point 0
    box = [[-96.0, 34.0], [-94.5, 34.0], [-94.5, 36.0], [-96.0, 36.0], [-96.0, 34.0]]
    props = {"VALID_ISO": "2026-12-05T12:00:00+00:00", "EXPIRE_ISO": "2026-12-06T12:00:00+00:00", "ISSUE_ISO": "2026-12-04T06:32:00+00:00"}
    (root / "outlooks/day2otlk_20261204_0700_wind.nolyr.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": [
        {"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [box]}, "properties": {**props, "DN": 15, "LABEL": "0.15"}}]}))
    (root / "manifest.json").write_text(json.dumps({"fixture": "SYNTHETIC test fixture", "grid": "grid.json", "mask": "display-mask.json",
                                                    "climatology": {"day2_wind": 0.1}, "rows": rows}))


with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    build(root)
    rep = run(root, "wind", 2, now=__import__("datetime").datetime(2026, 12, 22, 3, 0, tzinfo=__import__("datetime").timezone.utc))
    assert rep["rules"] == "scorecard-rules-v2"
    by = {r["id"]: r for r in rep["rows"]}
    assert set(by) == {"2026120412-day2", "2026120512-day2", "2026120812-day2"}, by.keys()
    skipped = sorted((r["id"], r["status"], r.get("source_commit")) for r in rep["not_scored"])
    assert skipped == sorted([("2026120412-day2", "superseded", "synthetic-early"), ("2026120412-day2", "superseded", "synthetic-late"),
                              ("2026120612-day2", "unavailable", "synthetic"), ("2026120712-day2", "pending", "synthetic"),
                              ("2026122012-day2", "pending", "synthetic")]), skipped  # never a zero-event day
    assert by["2026120412-day2"]["source_commit"] == "synthetic"  # the version in force when the window began
    d9 = by["2026120812-day2"]
    assert (d9["points"], d9["positive_points"]) == (3, 1) and abs(d9["brier"] - (0.01 + 0.01 + 0.49) / 3) < 1e-12  # v2: no-speed wind report counts
    d5, d6 = by["2026120412-day2"], by["2026120512-day2"]
    assert (d5["points"], d5["positive_points"]) == (3, 1) and d6["positive_points"] == 0
    assert abs(d5["brier"] - ((0.5 - 1) ** 2 + 0.1 ** 2 + 0) / 3) < 1e-12
    assert abs(d6["brier"] - 0.01) < 1e-12
    o = rep["overall"]
    assert o["points"] == 9 and o["positive_points"] == 2 and o["dates"] == 3 and o["event_dates"] == 2 and o["exploratory"]
    pooled, clim = 0.80 / 9, (2 * 0.81 + 7 * 0.01) / 9
    assert abs(o["brier"] - pooled) < 1e-12 and abs(o["bss_climatology"] - (1 - pooled / clim)) < 1e-12
    v1 = rep["v1_sensitivity"]["overall"]  # v1: the no-speed report's neighbourhood is excluded
    assert v1["points"] == 8 and v1["positive_points"] == 1 and abs(v1["brier"] - 0.31 / 8) < 1e-12
    assert run(root, "wind", 2, now=__import__("datetime").datetime(2026, 12, 22, 3, 0, tzinfo=__import__("datetime").timezone.utc), rules="v1")["rules"] == "scorecard-rules-v1"
    # comparator: point 0 inside the 15% box, others outside (0.02; 0.00 in the sensitivity)
    assert d5["spc_comparator"]["issued"] == "2026-12-04T06:32:00+00:00"
    assert abs(d5["spc_comparator"]["brier"] - ((0.15 - 1) ** 2 + 2 * 0.02 ** 2) / 3) < 1e-12
    assert "unavailable" in d6["spc_comparator"] and o["spc"]["dates"] == 1
    probs, _ = outlook_probabilities(root / "outlooks/day2otlk_20261204_0700_wind.nolyr.geojson", GRID, *[__import__("datetime").datetime.fromisoformat(x) for x in ("2026-12-05T12:00:00+00:00", "2026-12-06T12:00:00+00:00")])
    assert probs == [0.15, 0.02, 0.02, 0.02]
    assert sum(b["points"] for b in rep["calibration"]["nadocast"]) == 9
    assert sum(rep["regions"][k]["points"] for k in rep["regions"]) == 9
    try:
        outlook_probabilities(root / "outlooks/day2otlk_20261204_0700_wind.nolyr.geojson", GRID, *[__import__("datetime").datetime.fromisoformat(x) for x in ("2026-12-06T12:00:00+00:00", "2026-12-07T12:00:00+00:00")])
        raise AssertionError("a mismatched outlook window must be refused")
    except ValueError:
        pass
print("severe scorecard (synthetic fixture): ok")
