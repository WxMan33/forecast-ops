"""Verification builder pieces on SYNTHETIC data (not real forecasts or reports)."""
import json
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools.severe.scorecard import apply_rules, is_nonconvective, outlook_probabilities, report_status  # noqa: E402
from tools.severe.spc_climatology import label_counts  # noqa: E402
from tools.severe.verification_build import case_terms, classify_rows, lead_comparison, metrics, paired  # noqa: E402
from tools.severe.verify_daily import parse_spc  # noqa: E402

UTC = timezone.utc
VS, VE = datetime(2026, 12, 5, 12, tzinfo=UTC), datetime(2026, 12, 6, 12, tzinfo=UTC)
CSV = """Time,F_Scale,Location,County,State,Lat,Lon,Comments
1800,UNK,A,B,OK,35.0,-95.0,synthetic tornado
Time,Speed,Location,County,State,Lat,Lon,Comments
1900,65,A,B,OK,35.0,-95.0,measured 56 kt
1900,65,A,B,OK,35.0,-95.0,exact duplicate
1930,UNK,A,B,PA,40.0,-80.0,trees down
1940,50,A,B,TX,32.0,-97.0,estimated 43 kt (below 50 kt)
1950,UNK,A,B,MO,38.0,-90.0,CORRECTS PREVIOUS NON-TSTM WND DMG REPORT FROM X. TREES DOWN.
2000,60,A,B,KS,38.5,-98.0,non-thunderstorm gradient wind
99XX,UNK,A,B,KS,38.5,-98.0,bad time
Time,Size,Location,County,State,Lat,Lon,Comments
2100,100,A,B,OK,35.0,-95.0,quarter
2110,UNK,A,B,OK,36.0,-96.0,size unknown
"""

with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    f = root / "261205_rpts_filtered.csv"
    f.write_text(CSV)

    # known/unknown magnitude, sub-threshold, duplicates, correction wording, non-convective, unreadable rows
    assert is_nonconvective("non-thunderstorm gradient wind") and not is_nonconvective("CORRECTS PREVIOUS NON-TSTM WND DMG REPORT FROM X")
    w2 = {r["source_row"]: r for r in classify_rows(f, VS, VE, "wind", "v2")}
    w1 = {r["source_row"]: r for r in classify_rows(f, VS, VE, "wind", "v1")}
    assert w2[4]["counts_as_event"] and w2[4]["magnitude_known"] and w2[4]["magnitude"] == 65
    assert not w2[5]["counts_as_event"] and "duplicate" in w2[5]["why"]
    assert w2[6]["counts_as_event"] and not w2[6]["magnitude_known"] and w2[6]["magnitude"] is None  # unknown stays unknown
    assert not w1[6]["counts_as_event"] and "not scored" in w1[6]["why"]
    assert not w2[7]["counts_as_event"] and "below 50 kt" in w2[7]["why"]
    assert w2[8]["counts_as_event"]  # a correction TO thunderstorm wind still counts
    assert not w2[9]["counts_as_event"] and "not a thunderstorm" in w2[9]["why"]
    assert not w2[10]["in_window"] and "could not be read" in w2[10]["why"]
    assert sum(r["counts_as_event"] for r in w2.values()) == 3 and sum(r["counts_as_event"] for r in w1.values()) == 3  # v1 as registered: no dedup or set-aside (rows 4, 5, 9)
    v1_scored = [r for r in parse_spc(f, VS, VE) if r["hazard"] == "wind" and not r["magnitude_unknown"]]
    assert len(v1_scored) == 3  # agrees with the scorer's v1 path
    # classification agrees with what the scorer scores
    kept, dropped = apply_rules(parse_spc(f, VS, VE), "v2")
    assert dropped == {"duplicate": 1, "non_convective": 1}
    assert len([r for r in kept if r["hazard"] == "wind" and not r["magnitude_unknown"]]) == 3
    assert all(r["magnitude"] is None for r in kept if r.get("counted_with_unknown_magnitude"))
    h = {r["source_row"]: r for r in classify_rows(f, VS, VE, "hail", "v2")}
    assert h[12]["counts_as_event"] and h[12]["magnitude"] == 1.0 and h[12]["magnitude_unit"] == "in"
    assert not h[13]["counts_as_event"] and "not scored" in h[13]["why"]
    assert [r["counts_as_event"] for r in classify_rows(f, VS, VE, "tornado", "v2")] == [True]

    # stale and missing report files: pending or unavailable, never a no-event day
    now = datetime(2026, 12, 22, tzinfo=UTC)
    assert report_status(f, {f.name: {"http_status": 200, "retrieved_at": "2026-12-06T13:00:00Z"}}, VE, now)[0] == "pending"
    assert report_status(f, {f.name: {"http_status": 200, "retrieved_at": "2026-12-07T13:00:00Z"}}, VE, now)[0] == "ok"
    assert report_status(f, {f.name: {"http_status": 404, "retrieved_at": "2026-12-07T13:00:00Z"}}, VE, now)[0] == "unavailable"
    assert report_status(root / "missing.csv", {}, VE, now)[0] == "unavailable"
    assert report_status(f, {}, VE, datetime(2026, 12, 6, 20, tzinfo=UTC))[0] == "pending"

    # SPC: hatched and conditional-intensity layers are not probabilities
    box = [[-96.0, 34.0], [-94.0, 34.0], [-94.0, 36.0], [-96.0, 36.0], [-96.0, 34.0]]
    props = {"VALID_ISO": VS.isoformat(), "EXPIRE_ISO": VE.isoformat(), "ISSUE_ISO": "2026-12-04T06:30:00+00:00"}
    feats = [{"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [box]}, "properties": {**props, "DN": dn, "LABEL": lab}}
             for dn, lab in ((5, "0.05"), (2, "CIG1"), (10, "SIGN"), (0, "Less Than 5% All Areas"))]
    o = root / "o.geojson"
    o.write_text(json.dumps({"type": "FeatureCollection", "features": feats}))
    assert outlook_probabilities(o, [[-95.0, 35.0], [-80.0, 40.0]], VS, VE, outside=0.0)[0] == [0.05, 0.0]

# climatology labels use the same rule: v2 counts unknown-speed wind, v1 drops those points from scoring
lon, lat = np.array([-95.0, -80.0, -70.0]), np.array([35.0, 40.0, 44.0])
reps = [{"hazard": "wind", "lat": 35.0, "lon": -95.0, "magnitude": 65.0, "magnitude_unknown": False, "time_utc": "a", "comments": ""},
        {"hazard": "wind", "lat": 40.0, "lon": -80.0, "magnitude": None, "magnitude_unknown": True, "time_utc": "b", "comments": ""}]
lc = label_counts(reps, lon, lat)
assert lc["wind_v2"] == (2, 3) and lc["wind_v1"] == (1, 2) and lc["tornado"] == (0, 3) and lc["hail"] == (0, 3)
assert label_counts([], lon, lat)["wind_v2"] == (0, 3)  # a no-report day is three scored zeros


# per-case terms add up; no-event windows and low counts
def row(pts, spc=True):
    return {"_points": pts, "_spc": spc, "_late": False}


r1 = row([(0.3, 0.15, 1, 0.15, -95.0, 35.0, None), (0.1, 0.02, 0, 0.0, -80.0, 40.0, None)])
r0 = row([(0.05, 0.02, 0, 0.0, -95.0, 35.0, None), (0.0, 0.02, 0, 0.0, -80.0, 40.0, None)], spc=False)  # no-event window, SPC missing
t1, t0 = case_terms(r1, 0.02, 0.003), case_terms(r0, 0.02, 0.003)
for t in (t1, t0):
    assert sum(t[k]["n_points"] for k in ("sw", "se", "nw", "ne")) == t["all"]["n_points"]
    assert abs(sum(t[k]["brier_sum"] for k in ("sw", "se", "nw", "ne")) - t["all"]["brier_sum"]) < 1e-12
    assert sum(b["n"] for b in t["all"]["bins"]) == t["all"]["n_points"]
assert t0["all"]["comparators"]["spc-primary"] is None and t0["all"]["events"] == 0
m = metrics([{"terms": t1}, {"terms": t0}])
assert m["n_dates"] == 2 and m["event_dates"] == 1 and m["low_sample"] and m["events"] == 1
assert abs(m["brier"] - (0.49 + 0.01 + 0.0025 + 0) / 4) < 1e-12
assert metrics([{"terms": t0}])["forecast_to_observed"] is None  # no events: no high/low claim
assert metrics([{"terms": t0}])["tendency"] is None

# paired bootstrap: deterministic, interval brackets the point value, one date gives no interval
per = [(10, 0.1 * i, 0.12 * i + 0.01) for i in range(1, 15)]
p, q = paired(per), paired(per)
assert p == q and p["paired_dates"] == 14 and p["diff_ci95"][0] <= p["diff"] <= p["diff_ci95"][1]
assert paired(per[:1])["diff_ci95"] is None and paired([]) is None


# Day 1 vs Day 2 pairing by valid date; mismatched truth is refused
def cohort(day, dates, events=1):
    return {"id": f"x-d{day}", "product_set": "regional-v07", "hazard": "wind", "rules_version": "scorecard-rules-v2", "common_date_ids": [],
            "cases": [{"valid_start": f"{d}T12:00:00+00:00", "status": "scored",
                       "terms": {"all": {"n_points": 10, "events": events, "brier_sum": 0.1 * day, "brier_clim_sum": 0.3}}} for d in dates]
            + [{"valid_start": "2026-12-21T12:00:00+00:00", "status": "pending", "terms": None}]}


a, b = cohort(1, ["2026-12-01", "2026-12-02", "2026-12-03"]), cohort(2, ["2026-12-02", "2026-12-03", "2026-12-04"])
lc = lead_comparison(a, b)
assert lc["common_dates"] == ["2026-12-02", "2026-12-03"] and a["common_date_ids"] == b["common_date_ids"] == lc["common_dates"]
assert abs(lc["day1_vs_day2"]["diff_day1_minus_day2"] - (-0.01)) < 1e-12
try:
    lead_comparison(cohort(1, ["2026-12-02"]), cohort(2, ["2026-12-02"], events=2))
    raise AssertionError("different truth on the same date must be refused")
except SystemExit:
    pass
print("severe verification builder (synthetic): ok")
