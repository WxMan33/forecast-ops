#!/usr/bin/env python3
"""Measure the R2 point layout by running tools/points-r2-plan.py itself over simulated days: today's real file sizes,
the noaa-points.yml schedule (10 job runs a day, each followed by one sync), retention of N days. Prints objects per
day, Class A writes per month and storage held, against R2's free tier. Local folders only; no R2.

  points-r2-measure.py --feeds feeds/points [--days-list 3,7,30] [--grow ENS_BYTES,GEFS_BYTES]
"""
import argparse, datetime as dt, importlib.util, json, shutil, tempfile
from pathlib import Path

s = importlib.util.spec_from_file_location("r2plan", Path(__file__).with_name("points-r2-plan.py"))
m = importlib.util.module_from_spec(s); s.loader.exec_module(m)

# noaa-points.yml: (run time UTC, files that run collects, hours from cycle to run)
SCHEDULE = [("02:20", ["hrrr-sites", "nbm-sites", "hrrr-snowmaking-region"], 8), ("05:05", ["gfs-sites", "gefs-sites"], 11),
            ("08:20", ["hrrr-sites", "nbm-sites", "hrrr-snowmaking-region"], 8), ("08:50", ["ifs-sites", "aifs-sites", "ens-sites"], 9),
            ("11:05", ["gfs-sites", "gefs-sites"], 11), ("14:20", ["hrrr-sites", "nbm-sites", "hrrr-snowmaking-region"], 8),
            ("17:05", ["gfs-sites", "gefs-sites"], 11), ("20:20", ["hrrr-sites", "nbm-sites", "hrrr-snowmaking-region"], 8),
            ("20:50", ["ifs-sites", "aifs-sites", "ens-sites"], 9), ("23:05", ["gfs-sites", "gefs-sites"], 11)]
FREE = {"storage_gb_month": 10, "class_a_month": 1_000_000, "class_b_month": 10_000_000}


def simulate(sizes, days, sim_days):
    tmp = Path(tempfile.mkdtemp()); feeds_dir, bucket = tmp / "feeds", tmp / "bucket"
    t0 = dt.datetime(2027, 1, 1, tzinfo=dt.timezone.utc)
    per_day, held = [], []
    for d in range(sim_days):
        writes = deletes = 0
        for hhmm, files, lag in SCHEDULE:
            run = t0 + dt.timedelta(days=d, hours=int(hhmm[:2]), minutes=int(hhmm[3:]))
            cyc = (run - dt.timedelta(hours=lag)).replace(minute=0)
            cyc = cyc.replace(hour=cyc.hour - cyc.hour % 6)
            shutil.rmtree(feeds_dir, ignore_errors=True); feeds_dir.mkdir(parents=True)
            for f in files:
                doc = {"model": f.split("-")[0], "cycle": m.iso(cyc), "points": [], "pad": ""}
                body = json.dumps(doc); doc["pad"] = "x" * max(0, sizes[f] - len(body))
                (feeds_dir / f"{f}.json").write_text(json.dumps(doc))
            feeds, _ = m.load_feeds(feeds_dir)
            p = m.plan(feeds, m.remote_state(bucket), run + dt.timedelta(minutes=10), days)
            m.apply(p, feeds, bucket)
            writes += len(p["uploads"]) + len(p["keep"]) + len(p["pointers"]); deletes += len(p["deletes"])
        objs = [q for q in bucket.rglob("*") if q.is_file()]
        per_day.append((writes, deletes)); held.append((len(objs), sum(q.stat().st_size for q in objs)))
    shutil.rmtree(tmp, ignore_errors=True)
    return per_day, held


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--feeds", required=True)
    ap.add_argument("--days-list", default="3,7,30"); ap.add_argument("--grow", default="")
    a = ap.parse_args()
    sizes = {p.stem: p.stat().st_size for p in Path(a.feeds).glob("*.json")}
    if a.grow:
        ens, gefs = (int(x) for x in a.grow.split(",")); sizes["ens-sites"] += ens; sizes["gefs-sites"] += gefs
    files_per_day = sum(len(f) for _, f, _ in SCHEDULE)
    print(f"sizes (bytes): {json.dumps(dict(sorted(sizes.items())))}")
    print(f"schedule: {len(SCHEDULE)} syncs/day, {files_per_day} new files/day at most\n")
    print("| retention N | writes/day (Class A) | writes/month | of free 1 M | deletes/day (free) | objects held | storage held | of free 10 GB |")
    print("|---|---|---|---|---|---|---|---|")
    for n in (float(x) for x in a.days_list.split(",")):
        per_day, held = simulate(sizes, n, int(n) + 5)
        w, dl = per_day[-1]; objs, b = held[-1]
        print(f"| {n:g} days | {w} | {w * 30:,} | {w * 30 / FREE['class_a_month']:.2%} | {dl} | {objs} | {b / 1e6:.1f} MB | {b / 1e9 / FREE['storage_gb_month']:.2%} |")


if __name__ == "__main__":
    main()
