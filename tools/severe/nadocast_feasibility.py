#!/usr/bin/env python3
"""Read-only feasibility check for a fresh NadoCast Day 2 wind comparison (no capture, no scoring, no outcomes).

For each recent issue date: list the 12Z directory on data.nadocast.com, record every daily (24 h) wind product that is
published, and for the benchmark product (2022 models, absolutely calibrated wind, 12Z f24-47; same as
research/severe/nadocast/day2-wind-rules.json) fetch it once to record its SHA-256 and HTTP Last-Modified, and check that
it decodes as WINDPROB 24-47 h in percent on the 387x226 grid. Reports how many dates meet the 18Z issue-date cutoff.
Last-Modified is the server's file time: it shows when the file was last written, not when it first became visible.
2025 and earlier are never requested.
"""
import argparse
import email.utils
import hashlib
import json
import tempfile
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import nadocast_benchmark as B
from nadocast_inventory import NAME, ROOT, get, links

PRIMARY = "nadocast_2022_models_conus_wind_abs_calib_{d}_t12z_f24-47.grib2"


def head_and_get(url):
    import urllib.request
    req = urllib.request.Request(url, headers={"User-Agent": "forecast-ops-research-benchmark/0.1"})
    with urllib.request.urlopen(req, timeout=60) as r:
        data, lm = r.read(), r.headers.get("Last-Modified")
    return data, (email.utils.parsedate_to_datetime(lm).astimezone(timezone.utc) if lm else None)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--start", required=True)
    p.add_argument("--end", required=True)
    p.add_argument("--output", required=True)
    a = p.parse_args()
    d0, d1 = date.fromisoformat(a.start), date.fromisoformat(a.end)
    if d0.year < 2026:
        raise SystemExit("only 2026 issue dates are checked (2025 and earlier are never requested)")
    rows = []
    d = d0
    while d <= d1:
        ds = d.strftime("%Y%m%d")
        base = f"{ROOT}{d:%Y%m}/{ds}/"
        rec = {"date": d.isoformat()}
        day = get(base)
        rec["cycles"] = sorted(u.rstrip("/").split("/")[-1] for u in links(day, base)) if day else []
        t12 = get(base + "t12z/")
        wind = []
        for u in links(t12, base + "t12z/") if t12 else []:
            m = NAME.match(u.split("/")[-1])
            if m and m["hazard"] in ("wind", "wind_adj") and m["ext"] == "grib2" and int(m["end"]) - int(m["start"]) == 23:
                wind.append(u.split("/")[-1])
        rec["t12z_daily_wind_grib2"] = sorted(wind)
        name = PRIMARY.format(d=ds)
        rec["primary_file"] = name
        if name in wind:
            data, lm = head_and_get(base + "t12z/" + name)
            rec.update({"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data),
                        "last_modified": lm.isoformat() if lm else None})
            cutoff = datetime(d.year, d.month, d.day, 18, tzinfo=timezone.utc)
            rec["meets_18z_cutoff"] = bool(lm and lm <= cutoff)
            rec["minutes_after_12z_init"] = round((lm - cutoff.replace(hour=12)).total_seconds() / 60, 1) if lm else None
            with tempfile.NamedTemporaryFile(suffix=".grib2") as f:
                f.write(data); f.flush()
                try:
                    B.decode(Path(f.name), "24-47", short="windprob")
                    rec["decodes"] = True
                except Exception as e:
                    rec["decodes"] = False
                    rec["decode_error"] = repr(e)[:200]
        else:
            rec["meets_18z_cutoff"] = False
            rec["missing"] = True
        rows.append(rec)
        print(d, rec.get("last_modified"), rec.get("meets_18z_cutoff"), len(wind), flush=True)
        d += timedelta(days=1)
    ok = [r for r in rows if r.get("meets_18z_cutoff") and r.get("decodes")]
    lat = sorted(r["minutes_after_12z_init"] for r in rows if r.get("minutes_after_12z_init") is not None)
    summary = {"checked_dates": len(rows), "primary_published": sum(1 for r in rows if not r.get("missing")),
               "meets_18z_cutoff_and_decodes": len(ok), "late": [r["date"] for r in rows if not r.get("missing") and not r.get("meets_18z_cutoff")],
               "missing": [r["date"] for r in rows if r.get("missing")],
               "posting_minutes_after_12z_init": {"min": lat[0] if lat else None, "median": lat[len(lat) // 2] if lat else None, "max": lat[-1] if lat else None},
               "products_seen": sorted({n.split("_" + r["date"].replace("-", ""))[0] for r in rows for n in r["t12z_daily_wind_grib2"]}),
               "note": "Last-Modified is the server's file time, not proof of first availability; daily capture would record the time we first saw each file."}
    out = Path(a.output)
    out.mkdir(parents=True, exist_ok=True)
    (out / "feasibility.json").write_text(json.dumps({"summary": summary, "dates": rows}, indent=1) + "\n")
    print(json.dumps(summary, indent=1))


if __name__ == "__main__":
    main()
