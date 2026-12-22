#!/usr/bin/env python3
"""SYNTHETIC fixture for the Severe verification page (severe-verify.html), in ws4's severe-verification-v1 format
(heads-up#76 data contract). Every number here is made up. Dates and run ids follow the real inventory layout
(heads-up#76 7935472086) so date pairing is exercised on realistic windows; nothing here is a real score.
Rebuild: python3 tests/fixtures/severe-verify/build.py"""
import json, hashlib, math, random, os, datetime as dt
HERE = os.path.dirname(os.path.abspath(__file__))
R = random.Random(20261222)
def iso(d, h=12): return dt.datetime(d.year, d.month, d.day, h, tzinfo=dt.timezone.utc).isoformat().replace("+00:00", "Z")
def sha(b): return hashlib.sha256(b).hexdigest()
def write(rel, obj):
    os.makedirs(os.path.dirname(os.path.join(HERE, rel)) or HERE, exist_ok=True)
    b = (json.dumps(obj, separators=(",", ":"), sort_keys=True) + "\n").encode()
    open(os.path.join(HERE, rel), "wb").write(b); return sha(b)

# a coarse SYNTHETIC 1-degree grid over the regional box, standing in for the issued 15 km grid
grid = [[lon, lat] for lat in range(30, 46) for lon in range(-100, -74)]
grid_sha = write("grid.json", {"synthetic": True, "coordinates": grid})
def field(center, peak, spread):
    out = []
    for lon, lat in grid:
        d = math.hypot((lon - center[0]) * math.cos(math.radians(lat)), lat - center[1])
        out.append(round(max(0.0, peak * math.exp(-(d / spread) ** 2) - 0.0005), 5))
    return out

START, END, NOW = dt.date(2026, 11, 16), dt.date(2026, 12, 22), "2026-12-22T03:30:00Z"
EVENT_DAYS = {"wind": {11: [21, 22, 29], 12: [3, 5, 6, 10, 13, 14, 15]}, "hail": {11: [22], 12: [3, 5, 6, 10, 12, 13]}, "tornado": {11: [29], 12: [3, 4, 5, 6, 10, 14]}}
is_event = lambda h, d: d.day in EVENT_DAYS[h].get(d.month, [])
REGIONS = {"all": len(grid), "se": 98, "ne": 112}
BINS = [(0, .01), (.01, .02), (.02, .05), (.05, .1), (.1, .15), (.15, .3), (.3, None)]
RULES = {"synthetic-rules-v2": {"path": "SYNTHETIC", "summary": "SYNTHETIC: wind reports count with a measured or estimated speed of at least 50 kt or damage; hail at least 1 inch; any tornado.",
                                "wind_event": "SYNTHETIC wind rule", "hail_event": "SYNTHETIC hail rule", "tornado_event": "SYNTHETIC tornado rule"},
         "synthetic-rules-v1": {"path": "SYNTHETIC", "summary": "SYNTHETIC: wind reports count only with a numeric speed.", "wind_event": "SYNTHETIC numeric-speed-only wind rule", "hail_event": "", "tornado_event": ""}}

def terms_for(hz, day, d, n, ev):
    base = {"wind": .004, "hail": .003, "tornado": .0012}[hz] * (1.3 if day == 2 else 1.0)
    events = R.randint(3, 40) if ev and R.random() < (1 if n > 300 else .6) else 0
    mf = base * (4 if ev else 1) * R.uniform(.6, 1.8)
    bs = max(events * (1 - 2 * min(.6, mf * 6)) + n * mf ** 2 * 1.2, 1e-4)
    clim = max(events * (1 - 2 * base) + n * base ** 2, 1e-4)
    spc = round(bs * (1.12 if hz == "wind" else 1.05) * R.uniform(.9, 1.1), 5)
    if day == 2: comps = {"spc-0700": {"brier_sum": spc}, "spc-0700-outside0": {"brier_sum": round(spc * (.8 if hz == "wind" else 1.0), 5)}, "spc-1730": {"brier_sum": round(bs * .9 * R.uniform(.85, 1.15), 5)}}
    else: comps = {"spc-0600": {"brier_sum": spc}, "spc-0600-outside0": {"brier_sum": round(spc * .97, 5)}}
    bins = [{"n": R.randint(1, n), "sum_forecast": round(mf * n / 7, 4), "events": events // 7} for _ in BINS] if n == len(grid) else []
    return {"n_points": n, "sum_forecast": round(mf * n, 4), "events": events, "brier_sum": round(bs, 5), "brier_clim_sum": round(clim, 5), "brier_clim_season_sum": round(clim * .93, 5), "comparators": comps, "bins": bins}

def cohort(day, hz, rules="synthetic-rules-v2", sens=None):
    cid = f"regional-v07-d{day}-{hz}-{rules[-2:]}"
    cases, d = [], START
    while d <= END:
        if day == 2 and d == START: d += dt.timedelta(days=1); continue   # first Day 2 run is valid Nov 17
        init = d if day == 1 else d - dt.timedelta(days=1)
        rid = f"{init:%Y%m%d}{'06' if day == 1 else '12'}-day{day}"
        vs, ve = iso(d), iso(d + dt.timedelta(days=1))
        pub = dt.datetime(init.year, init.month, init.day, 9 if day == 1 else 15, 33, tzinfo=dt.timezone.utc).isoformat().replace("+00:00", "Z")
        c = {"run_id": rid, "init": iso(init, 6 if day == 1 else 12), "valid_start": vs, "valid_end": ve, "published": pub, "rules_version": rules}
        if day == 2 and d == dt.date(2026, 11, 17):   # issued twice: the first version is superseded, never scored
            cases.append({**c, "run_id": rid + "#v0.6", "status": "superseded", "reason": "Replaced 9 minutes later by the v0.7 file before the window began; scored separately, not here."})
        if day == 1 and d == START:
            c.update(status="unavailable", reason="Published after its window began (first scheduled run).")
        elif ve > NOW:
            c.update(status="pending", reason="Valid window has not closed." if d < END or day == 2 else "Not issued yet.")
        elif hz == "hail" and d == dt.date(2026, 12, 9):
            c.update(status="pending", reason="SYNTHETIC: report file missing for this day (not counted as zero).")
        else:
            ev = is_event(hz, d); t = {rg: terms_for(hz, day, d, n, ev) for rg, n in REGIONS.items()}
            ea = t["all"]["events"]
            c.update(status="scored", terms=t, brier=round(t["all"]["brier_sum"] / t["all"]["n_points"], 6), max_forecast=round(min(.6, t["all"]["sum_forecast"] / t["all"]["n_points"] * 9), 4), hit_any=ea > 0,
                     reports={"url": f"https://www.spc.noaa.gov/climo/reports/{d:%y%m%d}_rpts_filtered.csv", "sha256": sha(f"{d}{hz}".encode()), "fetched_at": "2026-12-22T03:15:00Z",
                              "count": ea, "known_magnitude": ea - ea // 4, "unknown_magnitude": ea // 4, "excluded": {"sub_threshold": ea // 5, "non_convective": 0, "duplicate": 0}})
        if hz == "wind" and not sens and ((day == 2 and d in (dt.date(2026, 12, 6), dt.date(2026, 12, 18), dt.date(2026, 12, 13))) or (day == 1 and d == dt.date(2026, 12, 6))):
            c["detail"] = f"cases/{cid}/{rid}.json"
        cases.append(c); d += dt.timedelta(days=1)
    rel = [{"lower": lo, "upper": hi, "n_points": R.randint(200, 90000) if lo < .1 else R.randint(5, 400), "n_dates": R.randint(4, 30) if lo < .1 else R.randint(1, 4),
            "mean_forecast": round((lo + (hi or .7)) / 2, 4), "observed_rate": round((lo + (hi or .7)) / 2 * R.uniform(.4, 1.6), 4)} for lo, hi in BINS]
    comps = [{"id": "climatology", "label": "climatology", "available_before_model": True}, {"id": "climatology-nov-dec", "label": "Nov-Dec climatology", "available_before_model": True}]
    if day == 2: comps += [{"id": "spc-0700", "label": "SPC's 2 AM ET Day 2 outlook", "available_before_model": True}, {"id": "spc-0700-outside0", "label": "SPC's 2 AM ET Day 2 outlook (outside its lines as 0%)", "available_before_model": True},
                           {"id": "spc-1730", "label": "SPC's 12:30 PM ET Day 2 outlook", "available_before_model": False}]
    else: comps += [{"id": "spc-0600", "label": "SPC's 1 AM ET Day 1 outlook", "available_before_model": True}, {"id": "spc-0600-outside0", "label": "SPC's 1 AM ET Day 1 outlook (outside its lines as 0%)", "available_before_model": True}]
    for k in comps: k.update(paired_dates=None, brier_model=None, brier_comparator=None, diff=None, diff_ci95=None, bss=None, bss_ci95=None)
    return {"id": cid, "kind": "issued", "kind_label": "Issued runs (prospective)", "product_set": "regional-v07", "day": day, "hazard": hz, "rules_version": rules, "sensitivity_of": sens,
            "model": {"version": "v0.7", "sha256": "a83218fb409683f2dd8b1a92c335c379010a2f7299b7a8705fb36960e9ae1e7e"},
            "reports": {"source": "spc-filtered-preliminary", "event_rule": RULES[rules][f"{hz}_event"] or RULES["synthetic-rules-v2"][f"{hz}_event"], "radius_mi": 25, "window": "12Z-12Z"},
            "climatology": {"value": .004, "source": "SYNTHETIC", "same_event_definition": hz != "wind", "note": "SYNTHETIC: training climatology used NCEI events" if hz == "wind" else ""},
            "reliability": rel, "comparators": comps, "regions": {rg: None for rg in REGIONS}, "cases": cases}

cohorts = [cohort(d, h) for d in (1, 2) for h in ("wind", "hail", "tornado")]
cohorts.append(cohort(2, "wind", "synthetic-rules-v1", sens="regional-v07-d2-wind-v2"))

# a research replay cohort (one region), so the replay label is exercised
rep = []
for i, (m, dd) in enumerate([(5, 26), (9, 28), (5, 15), (6, 1), (6, 15), (7, 4), (7, 20), (8, 9), (8, 23), (9, 3), (5, 2), (6, 22)]):
    d = dt.date(2024, m, dd); ev = i not in (1, 8); n = 38838; mf = .006 * R.uniform(.7, 1.4)
    rep.append({"run_id": f"replay-{d}", "init": iso(d - dt.timedelta(days=1)), "valid_start": iso(d), "valid_end": iso(d + dt.timedelta(days=1)), "published": None, "status": "scored", "rules_version": "synthetic-rules-v2",
                "terms": {"conus": {"n_points": n, "sum_forecast": round(mf * n, 2), "events": R.randint(200, 3000) if ev else 0, "brier_sum": round(n * .0105 * R.uniform(.8, 1.2), 3), "brier_clim_sum": round(n * .0117 * R.uniform(.9, 1.1), 3), "comparators": {}, "bins": []}},
                "max_forecast": .3, "hit_any": ev})
cohorts.append({"id": "conus-replay-d2-wind", "kind": "replay", "product_set": "conus-a9ff6aa7", "day": 2, "hazard": "wind", "rules_version": "synthetic-rules-v2", "sensitivity_of": None,
                "model": {"version": "CONUS boosted-tree candidate (frozen research)", "sha256": "a9ff6aa76b946c92a16d2148e3cdb1fb8920e6dd904789058edfddbde0af8d7a"},
                "reports": {"source": "ncei-final", "event_rule": "SYNTHETIC rule: thunderstorm wind of at least 50 kt within 25 miles", "radius_mi": 25, "window": "12Z-12Z"},
                "climatology": {"value": .01, "source": "SYNTHETIC", "same_event_definition": True, "note": ""}, "reliability": [],
                "comparators": [{"id": "climatology", "label": "climatology", "available_before_model": True}], "regions": {"conus": None}, "cases": rep})

# case details: issued field + reports with edge cases + an inline SPC outlook
def rpt(hz, t, lat, lon, mag, known=True, counts=True, why=""): return {"hazard": hz, "time": t, "lat": lat, "lon": lon, "magnitude": mag if known else None, "magnitude_known": known, "counts_as_event": counts, "why": why, "source_row": None}
def outlook(center, probs):
    feats = []
    for p, r in probs:
        ring = [[round(center[0] + r * 1.3 * math.cos(a / 16 * 2 * math.pi), 3), round(center[1] + r * math.sin(a / 16 * 2 * math.pi), 3)] for a in range(17)]
        feats.append({"type": "Feature", "properties": {"DN": int(p * 100), "LABEL": f"{p:.2f}"}, "geometry": {"type": "Polygon", "coordinates": [ring]}})
    return {"type": "FeatureCollection", "features": feats}
for co in cohorts:
    for c in co["cases"]:
        if not c.get("detail"): continue
        day = c["valid_start"][:10]
        if day == "2026-12-06":
            reps = [rpt("wind", f"2026-12-06T{h:02d}:{m:02d}:00Z", 34 + i * .35, -90 + i * .45, 55 + (i % 4) * 5, i % 5 != 0) for i, (h, m) in enumerate([(18, 5), (19, 12), (19, 40), (20, 3), (20, 30), (21, 15), (22, 2), (23, 30)] * 2)]
            reps.append(rpt("wind", "2026-12-06T23:50:00Z", 36.6, -86.9, 40, True, False, "Below the 50 kt rule"))
            reps.append(rpt("wind", "2026-12-07T13:10:00Z", 38.1, -84.6, 60))   # after the window: listed, not paired
            center, peak = (-86.5, 36.5), (.34 if co["day"] == 2 else .41)
        elif day == "2026-12-18": reps, center, peak = [], (-95, 33), .012
        else: reps, center, peak = [rpt("wind", "2026-12-13T21:20:00Z", 36.2, -91.4, None, False), rpt("wind", "2026-12-13T22:05:00Z", 37.0, -90.2, 52)], (-92, 36), .09
        hz = co["hazard"]; fname = f"cases/{co['id']}/{c['run_id']}.issued.json"
        fsha = write(fname, {"synthetic": True, "id": c["run_id"], "valid_start": c["valid_start"], "valid_end": c["valid_end"], "probabilities": {hz: field(center, peak, 3.2)}})
        spc = []
        for k in (["spc-0700", "spc-1730"] if co["day"] == 2 else ["spc-0600"]):
            path = f"outlooks/{c['run_id']}-{k}.geojson"
            gsha = write(path, outlook(center, [(.05, 5.5), (.15, 3.2), (.30, 1.6)] if peak > .1 else [(.05, 2)]))
            spc.append({"id": k, "url": f"https://www.spc.noaa.gov/products/outlook/archive/2026/SYNTHETIC_{k}.lyr.geojson", "path": path, "sha256": gsha,
                        "issued_at": (c["init"][:11] if co["day"] == 2 else c["valid_start"][:11]) + {"spc-0700": "07:00:00Z", "spc-1730": "17:30:00Z", "spc-0600": "06:00:00Z"}[k]})
        write(c["detail"], {"synthetic": True, "run_id": c["run_id"], "cohort": co["id"], "rules_version": c["rules_version"], "valid_start": c["valid_start"], "valid_end": c["valid_end"], "init": c["init"], "published": c["published"],
                            "model": co["model"], "forecast_ref": {"repo_path": "assets/severe-daily/day2.json", "commit": "0" * 40, "sha256": fsha, "grid_path": "assets/severe-daily/grid.json", "grid_commit": "0" * 40, "grid_sha256": grid_sha,
                                                                   "mask_path": None, "mask_commit": None, "converted": False, "local": fname, "grid_local": "grid.json", "max_edge_km": 160},
                            "reports": [{**r, "in_window": c["valid_start"] <= r["time"] < c["valid_end"]} for r in reps], "spc_outlooks": spc,
                            "metrics": {"brier": c.get("brier"), "n_points": len(grid), "events": c.get("terms", {}).get("all", {}).get("events")}})

write("index.json", {"schema": "severe-verification-v1", "synthetic": True, "synthetic_note": "Every number on this page is made up to test the layout. Not real scores.",
                     "generated_at": "2026-12-22T03:40:00Z", "preliminary": True, "scorer": {"version": "synthetic-fixture", "commit": None, "rules_path": "SYNTHETIC"}, "rules": RULES,
                     "regions": [{"id": "all", "label": "Whole regional domain (100°W to 75°W, 30°N to 45°N)"}, {"id": "se", "label": "Southeast quadrant (east of 87.5°W, south of 37.5°N)"},
                                 {"id": "ne", "label": "Northeast quadrant (east of 87.5°W, north of 37.5°N)"}, {"id": "conus", "label": "Lower 48"}],
                     "cohorts": cohorts})
print("ok", len(cohorts), "cohorts")
