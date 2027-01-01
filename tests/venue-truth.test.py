"""M-16a venue episode truth on synthetic fixtures: boundaries, censoring and data-gap refusal. No network, no data.
Test point: CVG (39.0446, -84.6723), public."""
import importlib.util
import inspect
import math
import os
import sys

_spec = importlib.util.spec_from_file_location("venue_episodes", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools", "venue_truth", "episodes.py"))
E = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(E)

FAILS = []
CVG = (39.0446, -84.6723)
M = 60


def check(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        FAILS.append(name)


def series(wet_minutes, n=240, rate=1.0, dry=0.0):
    """One frame per minute for n minutes; minutes in wet_minutes have `rate`, others `dry`."""
    w = set(wet_minutes)
    return [(i * M, rate if i in w else dry) for i in range(n)], (0, n * M)


def offset(lat, lon, km_north):
    return (lat + km_north / 111.195, lon)


# ---- constants (provisional; pinned so a change is deliberate) ----
check("constants: as specified by ws8", (E.RAIN_RATE_MM_H, E.RAIN_RADIUS_KM, E.ONSET_PERSIST_S, E.GAP_MIN_S, E.END_DRY_S, E.MRMS_MAX_GAP_S,
                                          E.CLEAR_AFTER_S, E.GLM_FILE_S) == (0.25, 2.0, 600, 900, 1800, 240, 1800, 20))
check("constants: 10 statute miles", abs(E.LIGHTNING_RADIUS_KM - 10 * 1.609344) < 1e-3)

# ---- frame reduction ----
px = [(offset(*CVG, 1.9), 0.3), (offset(*CVG, 2.1), 9.0), (CVG, 0.0)]
check("frame: max over pixels within 2 km only", E.frame_rate(px, CVG) == 0.3)
check("frame: a missing pixel within 2 km -> None", E.frame_rate(px + [(offset(*CVG, 1.0), None)], CVG) is None)
check("frame: a missing pixel beyond 2 km is ignored", E.frame_rate(px + [(offset(*CVG, 3.0), None)], CVG) == 0.3)
check("frame: no pixel within 2 km -> None", E.frame_rate([(offset(*CVG, 5.0), 1.0)], CVG) is None)

# ---- onset persistence 9/10 min ----
f, w = series(range(60, 69))
check("onset: 9 wet minutes is not an episode", E.rain_episodes(f, w) == [])
f, w = series(range(60, 70))
ep = E.rain_episodes(f, w)
check("onset: 10 wet minutes starts an episode at the first wet frame", len(ep) == 1 and ep[0]["start"] == 60 * M)
check("onset: and it ends at the first dry frame once dry >= 30 min", ep[0]["end"] == 70 * M and not ep[0]["end_censored"])
f, w = series(range(60, 70), rate=0.25)
check("threshold: exactly 0.25 mm/h is wet", len(E.rain_episodes(f, w)) == 1)
f, w = series(range(60, 70), rate=0.249)
check("threshold: just below 0.25 mm/h is dry (0.1 speckle never starts an episode)", E.rain_episodes(f, w) == [])

# ---- gaps and ends 9 / 10 / 29 / 30 min ----
def two_runs(dry_len):
    return series(list(range(60, 80)) + list(range(80 + dry_len, 100 + dry_len)))


f, w = two_runs(14)
ep = E.rain_episodes(f, w)
check("gap: a 14-minute dry spell is not a gap (ws1b's 15-min break rule)", len(ep) == 1 and ep[0]["gaps"] == [])
f, w = two_runs(15)
ep = E.rain_episodes(f, w)
check("gap: a 15-minute dry spell is a gap with start and end", len(ep) == 1 and ep[0]["gaps"] == [(80 * M, 95 * M)])
f, w = two_runs(29)
ep = E.rain_episodes(f, w)
check("gap: a 29-minute dry spell is still a gap", len(ep) == 1 and ep[0]["gaps"] == [(80 * M, 109 * M)])
f, w = two_runs(30)
ep = E.rain_episodes(f, w)
check("end: a 30-minute dry spell ends the episode; the next wet run is a new one",
      len(ep) == 2 and ep[0]["end"] == 80 * M and ep[1]["start"] == 110 * M and ep[0]["gaps"] == [])
f, w = series(list(range(60, 80)) + list(range(110, 115)))
check("end: after an end, a short wet run (5 min) is not a new episode", len(E.rain_episodes(f, w)) == 1)

# ---- censoring ----
f, w = series(range(0, 5))
ep = E.rain_episodes(f, w)
check("left: wet at the window start is a left-censored episode, even if short", len(ep) == 1 and ep[0]["onset_censored"] and ep[0]["start"] == 0)
f, w = series(range(20, 40))
check("left: an onset within 30 min of the start may be a gap's end -> left-censored", E.rain_episodes(f, w)[0]["onset_censored"])
f, w = series(range(30, 50))
check("left: an onset 30 min after the start is a real onset", not E.rain_episodes(f, w)[0]["onset_censored"])
f, w = series(range(200, 240))
ep = E.rain_episodes(f, w)
check("right: raining at the window end -> no end, right-censored", ep[0]["end"] is None and ep[0]["end_censored"])
f, w = series(list(range(150, 180)) + list(range(195, 240)))
ep = E.rain_episodes(f, w)
check("right: an episode with a gap that is raining again at the window end is kept, right-censored, with its gap",
      len(ep) == 1 and ep[0]["end_censored"] and ep[0]["end"] is None and ep[0]["gaps"] == [(180 * M, 195 * M)])
f, w = series(range(200, 220))
ep = E.rain_episodes(f, w)
check("right: dry for only 20 min at the end -> no end, right-censored, no gap", ep[0]["end"] is None and ep[0]["end_censored"] and ep[0]["gaps"] == [])
f, w = series(range(231, 240))
check("right: a 9-minute wet run cut off by the window end is not an episode", E.rain_episodes(f, w) == [])

# ---- MRMS data gaps ----
f, w = series(range(60, 80))
for bad, name in ((f[:100] + f[105:], "a 6-minute frame gap"), ([(t, None) if t == 90 * M else (t, r) for t, r in f], "a missing value"),
                  (f[5:], "an uncovered window start"), (f[:-5], "an uncovered window end"), (f[:50] + [f[49]] + f[50:], "a duplicated frame")):
    try:
        E.rain_episodes(bad, w)
        check("refuse: %s" % name, False)
    except E.DataGap:
        check("refuse: %s (no dry period invented)" % name, True)
fr = [(i * 4 * M, 0.0) for i in range(61)]
check("refuse: frames exactly 4 min apart are fine", E.rain_episodes(fr, (0, 240 * M)) == [])

# ---- lightning ----
def files(t0, t1):
    return list(range(t0, t1, 20))


W = (0, 3 * 3600)
F = files(*W)
check("signature: lightning takes no rain input", list(inspect.signature(E.lightning_clearance).parameters) == ["flashes", "file_starts", "venue", "window"])
near = offset(*CVG, 16.0)
far = offset(*CVG, 16.2)
r = E.lightning_clearance([(600, *near)], F, CVG, W)
check("radius: a flash at 16.0 km starts an alert", len(r["alerts"]) == 1 and r["alerts"][0]["start"] == 600)
check("clear: all-clear 30 min after the last flash", r["alerts"][0]["all_clear"] == 600 + 1800)
check("radius: a flash at 16.2 km is ignored", E.lightning_clearance([(600, *far)], F, CVG, W)["alerts"] == [])
r = E.lightning_clearance([(600, *near), (600 + 1799, *near)], F, CVG, W)
check("restart: a flash 29:59 later restarts the 30-min clock (one alert)",
      len(r["alerts"]) == 1 and r["alerts"][0]["all_clear"] == 600 + 1799 + 1800 and r["alerts"][0]["flashes"] == 2)
r = E.lightning_clearance([(600, *near), (600 + 1800, *near)], F, CVG, W)
check("restart: a flash exactly at the all-clear starts a new alert", len(r["alerts"]) == 2)
r = E.lightning_clearance([(W[1] - 60, *near)], F, CVG, W)
check("right: an all-clear after the window end is None", r["alerts"][0]["all_clear"] is None)
r = E.lightning_clearance([], F, CVG, W)
check("left: 'clear' is only known from window start + 30 min", r["clear_known_from"] == 1800 and r["alerts"] == [])
check("window: flashes outside the window are not used", E.lightning_clearance([(-10, *near), (W[1] + 10, *near)], F, CVG, W)["alerts"] == [])
try:
    E.lightning_clearance([], [t for t in F if t != 3600], CVG, W)
    check("refuse: one missing 20 s GLM file", False)
except E.DataGap:
    check("refuse: one missing 20 s GLM file (no clear period invented)", True)
check("km: 16.0 km offset measures 16.0 km", abs(E.km(CVG, near) - 16.0) < 0.01)

# ---- refusal counts by cause (ws8) ----
good_f, good_w = series(range(60, 80))
gap_f = good_f[:100] + good_f[105:]
lw = (0, good_w[1])
items = [{"event": "A", "venue": CVG, "window": lw, "frames": good_f, "flashes": [], "files": files(*lw)},
         {"event": "A", "venue": CVG, "window": lw, "frames": gap_f, "flashes": [], "files": files(*lw)},
         {"event": "B", "venue": CVG, "window": lw, "frames": good_f, "flashes": [], "files": [x for x in files(*lw) if x != 600]},
         {"event": "B", "venue": CVG, "window": lw, "frames": gap_f, "flashes": [(600, *near)], "files": [x for x in files(*lw) if x != 620]}]
ev = E.evaluate_windows(items)
check("refusals: counted by cause", ev["refused"] == {"mrms_gap": 2, "glm_missing": 2})
check("refusals: rates per event, rain and lightning separately",
      {k: ev["per_event"]["A"][k] for k in ("windows", "rain_refused", "lightning_refused", "rain_refusal_rate", "lightning_refusal_rate")}
      == {"windows": 2, "rain_refused": 1, "lightning_refused": 0, "rain_refusal_rate": 0.5, "lightning_refusal_rate": 0.0}
      and ev["per_event"]["B"]["lightning_refusal_rate"] == 1.0 and ev["per_event"]["B"]["rain_refusal_rate"] == 0.5)
check("refusals: a refused rain window doesn't refuse its lightning (independent)", len(ev["lightning"]) == 2 and len(ev["rain"]) == 2)
try:
    E.rain_episodes(gap_f, lw)
except E.DataGap as e:
    check("refusals: an MRMS gap carries cause mrms_gap", e.cause == "mrms_gap")

# ---- P0 outcomes (ws8): hit / no_hit / unknown / missing:<cause>, mutually exclusive ----
def spaced(step, n=240, wet=()):
    """One frame every `step` seconds over a window of n minutes (dry unless the frame's minute is in wet)."""
    fr = [(s, 1.0 if s // M in wet else 0.0) for s in range(0, n * M + 1, step)]
    return fr, (0, n * M)


check("constants: nominal MRMS cadence 2 min", E.MRMS_NOMINAL_S == 120)
f, w = spaced(120)
check("outcome: dry, frames every 120 s -> no_hit", E.rain_outcome(f, w)["outcome"] == "no_hit")
f, w = spaced(120)
f = f[:10] + f[11:]  # one 240 s gap: tolerated, not observed
check("outcome: dry with one 240 s gap -> unknown (not refused, not no_hit)", E.rain_outcome(f, w)["outcome"] == "unknown")
f, w = spaced(60)
f = f[:10] + f[12:]  # a 180 s gap
check("outcome: dry with a 180 s gap -> unknown", E.rain_outcome(f, w)["outcome"] == "unknown")
f, w = spaced(60)
f = f[:10] + f[11:]  # a 120 s gap
check("outcome: dry with a 120 s gap -> no_hit (boundary)", E.rain_outcome(f, w)["outcome"] == "no_hit")
f, w = spaced(60)
f = [x for x in f if not (600 < x[0] < 600 + 241)]
check("outcome: a 241+ s gap -> missing:mrms_gap", E.rain_outcome(f, w)["outcome"] == "missing:mrms_gap")
f, w = spaced(60)
f = f[3:]  # edge 180 s uncovered: tolerated, not observed
check("outcome: window start uncovered for 180 s, dry -> unknown", E.rain_outcome(f, w)["outcome"] == "unknown")
f, w = spaced(60)
f = f[2:]
check("outcome: window start uncovered for 120 s, dry -> no_hit", E.rain_outcome(f, w)["outcome"] == "no_hit")
f, w = spaced(60, wet=range(100, 130))
f = f[:10] + f[12:]
r = E.rain_outcome(f, w)
check("outcome: an episode in a window that is not fully observed is still a hit", r["outcome"] == "hit" and len(r["episodes"]) == 1)
f, w = spaced(60, wet=range(0, 30))
r = E.rain_outcome(f, w)
check("outcome: a censored episode (wet at the start) is a hit with onset_censored set",
      r["outcome"] == "hit" and r["episodes"][0]["onset_censored"] is True and r["episodes"][0]["end_censored"] is False)
f, w = spaced(60, wet=range(220, 241))
r = E.rain_outcome(f, w)
check("outcome: rain to the window end is a hit with end_censored set", r["outcome"] == "hit" and r["episodes"][0]["end_censored"] is True)
lw = (0, 3600)
check("lightning outcome: a flash within 10 mi -> hit", E.lightning_outcome([(600, *near)], files(*lw), CVG, lw)["outcome"] == "hit")
check("lightning outcome: no flash, all files -> no_hit", E.lightning_outcome([], files(*lw), CVG, lw)["outcome"] == "no_hit")
check("lightning outcome: a missing file -> missing:glm_missing, never no_hit",
      E.lightning_outcome([], [x for x in files(*lw) if x != 600], CVG, lw)["outcome"] == "missing:glm_missing")
outs = {E.rain_outcome(*spaced(120))["outcome"], E.rain_outcome(*spaced(60, wet=range(100, 130)))["outcome"]}
check("outcomes: exactly one label per window, from the four", outs <= {"hit", "no_hit", "unknown", "missing:mrms_gap"} and len(outs) == 2)
check("evaluate_windows: outcome counts per event", ev["per_event"]["A"]["rain_outcomes"] == {"hit": 1, "missing:mrms_gap": 1}
      and ev["per_event"]["B"]["lightning_outcomes"] == {"missing:glm_missing": 2} and len(ev["outcomes"]) == 4)

# ---- ws9 review: lightning censoring and four boundaries ----
def raises_value(fn):
    try:
        fn()
    except ValueError:
        return True
    return False


def raises_gap(fn):
    try:
        fn()
    except E.DataGap:
        return True
    return False


lw = (0, 7200)
r = E.lightning_clearance([(1799, *near)], files(*lw), CVG, lw)["alerts"][0]
check("lightning censoring: first flash 29:59 after t0 -> onset_censored", r["onset_censored"] is True and r["end_censored"] is False)
r = E.lightning_clearance([(1800, *near)], files(*lw), CVG, lw)["alerts"][0]
check("lightning censoring: first flash 30:00 after t0 -> not onset_censored", r["onset_censored"] is False)
r = E.lightning_clearance([(1800, *near), (lw[1] - 1800, *near)], files(*lw), CVG, lw)["alerts"]
check("lightning censoring: all-clear exactly at t1 is known, not end_censored", len(r) == 2 and r[1]["all_clear"] == lw[1] and r[1]["end_censored"] is False)
r = E.lightning_clearance([(1800, *near), (lw[1] - 1799, *near)], files(*lw), CVG, lw)["alerts"]
check("lightning censoring: all-clear after t1 -> end_censored, all_clear None", r[1]["all_clear"] is None and r[1]["end_censored"] is True)
o = E.lightning_outcome([(lw[1] - 60, *near)], files(*lw), CVG, lw)
check("lightning outcome: a censored alert is a hit with its flag", o["outcome"] == "hit" and o["clearance"]["alerts"][0]["end_censored"] is True)
o = E.lightning_outcome([(60, *near)], files(*lw), CVG, lw)
check("lightning outcome: an onset-censored alert is a hit with its flag", o["outcome"] == "hit" and o["clearance"]["alerts"][0]["onset_censored"] is True)

_km = E.km
try:
    E.km = lambda a, b: E.RAIN_RADIUS_KM
    check("boundary: a pixel exactly at RAIN_RADIUS_KM counts (inclusive)", E.frame_rate([((0, 0), 3.0)], CVG) == 3.0)
    E.km = lambda a, b: E.LIGHTNING_RADIUS_KM
    check("boundary: a flash exactly at LIGHTNING_RADIUS_KM counts (inclusive)",
          len(E.lightning_clearance([(600, 0, 0)], files(*lw), CVG, lw)["alerts"]) == 1)
finally:
    E.km = _km
ts = list(range(0, 601, 60)) + list(range(841, 14400 + 1, 60)) + [14400]
check("boundary: a 241 s MRMS gap refuses the window", raises_gap(lambda: E.rain_episodes([(t, 0.0) for t in ts], (0, 14400))))
ts = list(range(0, 601, 60)) + list(range(840, 14400 + 1, 60))
check("boundary: a 240 s MRMS gap is allowed", E.rain_episodes([(t, 0.0) for t in ts], (0, 14400)) == [])
check("boundary: the first GLM file at t0 missing refuses the window",
      raises_gap(lambda: E.lightning_clearance([], [x for x in files(*lw) if x != 0], CVG, lw)))
check("boundary: window starting mid-slot needs the slot that contains t0",
      raises_gap(lambda: E.lightning_clearance([], [x for x in files(0, 3600) if x != 0], CVG, (10, 3600)))
      and E.lightning_clearance([], files(0, 3600), CVG, (10, 3600))["alerts"] == [])

# ---- cadence parameter (INC-1 post-hash note 1, #84 8272028532) ----
S6 = 360


def grid(bits, cad=S6):
    """A stepped series: step i covers [i*cad, (i+1)*cad); the window ends at last step + cadence (note 1 C)."""
    return [(i * cad, 1.0 if b == "1" else 0.0) for i, b in enumerate(bits)], (0, len(bits) * cad)


check("cadence: MRMS defaults unchanged (120 s nominal, 240 s max)", E.MRMS_NOMINAL_S == 120 and E.MRMS_MAX_GAP_S == 240
      and inspect.signature(E.rain_episodes).parameters["cadence_s"].default == 120
      and inspect.signature(E.rain_outcome).parameters["cadence_s"].default == 120)
f, w = grid("0000010000000000")
check("cadence 360: one wet step is not an arrival", E.rain_episodes(f, w, S6) == [] and E.rain_outcome(f, w, S6)["outcome"] == "no_hit")
f, w = grid("0000011000000000")
r = E.rain_episodes(f, w, S6)
check("cadence 360: two wet steps arrive at the first", len(r) == 1 and r[0]["start"] == 5 * S6 and r[0]["end"] == 7 * S6)
f, w = grid("0000000000000000")
check("cadence 360: a 6-minute series is refused under the MRMS default", E.rain_outcome(f, w)["outcome"] == "missing:mrms_gap")
check("cadence 360: a complete 6-minute series, dry -> no_hit", E.rain_outcome(f, w, S6)["outcome"] == "no_hit")
f2 = f[:5] + f[6:]
check("cadence 360: a 720 s gap is tolerated (unknown)", E.rain_outcome(f2, w, S6)["outcome"] == "unknown")
f3 = f[:5] + [(6 * S6 + 1, 0.0)] + f[7:]
check("cadence 360: a 721 s gap refuses", E.rain_outcome(f3, w, S6)["outcome"] == "missing:mrms_gap")
for n, want in ((2, [[]]), (3, [[(6, 9)]]), (4, [[(6, 10)]]), (5, [[], []])):
    f, w = grid("000011" + "0" * n + "11" + "0" * 8)
    got = [[(a // S6, b // S6) for a, b in ep["gaps"]] for ep in E.rain_episodes(f, w, S6)]
    check("cadence 360: %d dry steps between wet runs -> %s" % (n, ("no break", "a break", "a break", "two episodes")[n - 2]), got == want)
f, w = grid("000000000000000011")
r = E.rain_episodes(f, w, S6)
check("cadence 360: t1 = last step + cadence: two wet steps at the end arrive, end_censored", len(r) == 1 and r[0]["end_censored"] is True)
f, w = grid("1000000000000")
r = E.rain_episodes(f, (-S6, w[1]), S6)
check("cadence 360: one wet step at the first frame, 360 s after t0 (within 2 x cadence), is an onset-censored episode",
      len(r) == 1 and r[0]["start"] == 0 and r[0]["onset_censored"] is True)
check("cadence: a non-positive cadence is refused", raises_value(lambda: E.rain_episodes(f, w, 0)) and raises_value(lambda: E.rain_outcome(f, w, -1)))
ev2 = E.evaluate_windows([{"event": "C", "venue": CVG, "window": grid("0" * 12)[1], "frames": grid("0" * 12)[0],
                           "flashes": [], "files": files(0, 12 * S6), "cadence_s": S6}])
check("cadence: evaluate_windows passes an item's cadence_s", ev2["outcomes"][0][2] == "no_hit" and ev2["refused"]["mrms_gap"] == 0)

# ---- flagged GLM flashes: kept, counted, and a reporting-only sensitivity (ws8, #84) ----
lw = (0, 7200)
fa, fb, ffar = (2400, *near), (3000, *near), (3100, *far)
r = E.lightning_outcome([fa, fb, ffar], files(*lw), CVG, lw)
check("flags: no flag data -> counts and sensitivity are None (unknown, not zero)",
      r["flagged_flashes"] is None and r["without_flagged"] is None and r["flags_decide"] is None)
r = E.lightning_outcome([fa, fb, ffar], files(*lw), CVG, lw, flagged=[])
check("flags: no flagged flashes -> 0, same outcome, flags don't decide", r["flagged_flashes"] == 0 and r["without_flagged"] == "hit"
      and r["flags_decide"] is False)
r = E.lightning_outcome([fa], files(*lw), CVG, lw, flagged=[fa])
check("flags: a flagged flash still makes a hit (kept)", r["outcome"] == "hit" and r["clearance"]["alerts"][0]["flashes"] == 1)
check("flags: without it the window would be no_hit, so flags decide", r["without_flagged"] == "no_hit" and r["flags_decide"] is True
      and r["flagged_flashes"] == 1)
r = E.lightning_outcome([fa, fb], files(*lw), CVG, lw, flagged=[fb])
check("flags: a flagged last flash that moves the all-clear decides, though the outcome is the same",
      r["outcome"] == "hit" and r["without_flagged"] == "hit" and r["flags_decide"] is True
      and r["clearance"]["alerts"][0]["all_clear"] == 3000 + 1800)
r = E.lightning_outcome([fa, fb], files(*lw), CVG, lw, flagged=[fa])
check("flags: a flagged first flash that moves the start decides", r["flags_decide"] is True)
r = E.lightning_outcome([fa, fb, ffar], files(*lw), CVG, lw, flagged=[ffar])
check("flags: a flagged flash outside the radius isn't counted and doesn't decide", r["flagged_flashes"] == 0 and r["flags_decide"] is False)
r = E.lightning_outcome([fa, (9000, *near)], files(*lw), CVG, lw, flagged=[(9000, *near)])
check("flags: a flagged flash outside the window isn't counted", r["flagged_flashes"] == 0 and r["flags_decide"] is False)
r = E.lightning_outcome([(-60, *near), fa], files(*lw), CVG, lw, flagged=[(-60, *near)])
check("flags: a flagged flash before t0 isn't counted", r["flagged_flashes"] == 0)
r = E.lightning_outcome([fa, fa, fb], files(*lw), CVG, lw, flagged=[fa])
check("flags: duplicate flashes are removed one for one", r["flagged_flashes"] == 1 and r["flags_decide"] is False)
check("flags: a flagged flash that isn't among the flashes is refused", raises_value(lambda: E.lightning_outcome([fa], files(*lw), CVG, lw, flagged=[fb])))
r = E.lightning_outcome([fa], [x for x in files(*lw) if x != 600], CVG, lw, flagged=[fa])
check("flags: a refused window reports no flag counts", r["outcome"] == "missing:glm_missing" and r["flagged_flashes"] is None)
ev3 = E.evaluate_windows([
    {"event": "D", "venue": CVG, "window": lw, "frames": [(s, 0.0) for s in range(0, 7201, 120)], "flashes": [fa], "files": files(*lw), "flagged": [fa]},
    {"event": "D", "venue": CVG, "window": lw, "frames": [(s, 0.0) for s in range(0, 7201, 120)], "flashes": [fa, fb], "files": files(*lw), "flagged": []},
    {"event": "D", "venue": CVG, "window": lw, "frames": [(s, 0.0) for s in range(0, 7201, 120)], "flashes": [fa], "files": files(*lw)}])
check("flags: evaluate_windows counts flagged flashes and deciding windows per event; the outcome still uses every flash",
      ev3["per_event"]["D"]["flagged_flashes"] == 1 and ev3["per_event"]["D"]["flags_decide"] == 1
      and ev3["per_event"]["D"]["lightning_outcomes"] == {"hit": 3})

# ---- ws9: uncovered window END in "fully observed", dry windows only ----
dry = [(s, 0.0) for s in range(0, 3601, 120)]  # last frame at 3600
check("end edge: dry, last frame 120 s before t1 -> no_hit", E.rain_outcome(dry, (0, 3720))["outcome"] == "no_hit")
check("end edge: dry, last frame 180 s before t1 -> unknown", E.rain_outcome(dry, (0, 3780))["outcome"] == "unknown")
check("end edge: dry, last frame 241 s before t1 -> missing:mrms_gap", E.rain_outcome(dry, (0, 3841))["outcome"] == "missing:mrms_gap")
dry6 = [(s, 0.0) for s in range(0, 3601, 360)]
check("end edge: cadence 360, dry, t1 = last + 360 -> no_hit", E.rain_outcome(dry6, (0, 3960), 360)["outcome"] == "no_hit")
check("end edge: cadence 360, dry, t1 = last + 420 -> unknown", E.rain_outcome(dry6, (0, 4020), 360)["outcome"] == "unknown")
check("end edge: cadence 360, dry, t1 = last + 720 -> unknown", E.rain_outcome(dry6, (0, 4320), 360)["outcome"] == "unknown")

print("%d failed" % len(FAILS))
sys.exit(1 if FAILS else 0)
