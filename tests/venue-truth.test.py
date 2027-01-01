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
try:
    E.rain_episodes(fr, (0, 240 * M))
    r = "enumerated"
except E.DataGap:
    r = "refused"
except E.TooManyMissing as e:
    r = e.k
check("refuse: frames exactly 4 min apart aren't refused (60 missing frames: capped instead, ws8 note 5)", r == 60)
check("refuse: ... rain_outcome gives unknown, capped", E.rain_outcome(fr, (0, 240 * M)) == {"outcome": "unknown", "episodes": [], "capped": True})
fr = [(i * 4 * M, 0.0) for i in range(9)]
check("refuse: frames 4 min apart with 8 missing frames are enumerated (no episode)", E.rain_episodes(fr, (0, 34 * M)) == [])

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
check("outcome: window start uncovered for 120 s (one cadence), dry -> unknown: the t0 frame is missing (ws12)",
      E.rain_outcome(f, w)["outcome"] == "unknown")
f, w = spaced(60)
check("outcome: a frame exactly at t0 observes the start: dry -> no_hit", f[0][0] == w[0] and E.rain_outcome(f, w)["outcome"] == "no_hit")
check("outcome: a frame before t0 observes the start: dry -> no_hit", E.rain_outcome([(w[0] - 60, 0.0)] + f[1:], w)["outcome"] == "no_hit")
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
check("cadence 360: one wet step at the first frame, 360 s after t0: t0 is missing, so the episode is uncertain, onset-censored (ws12)",
      len(r) == 1 and r[0]["uncertain"] is True and r[0]["onset_censored"] is True
      and E.rain_outcome(f, (-S6, w[1]), S6)["outcome"] == "unknown")
r = E.rain_episodes(f, w, S6)
check("cadence 360: ... with a frame at t0 it is wet at the window start: an onset-censored episode, not uncertain",
      len(r) == 1 and r[0]["start"] == 0 and r[0]["onset_censored"] is True and r[0]["uncertain"] is False)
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

# ---- enumerating tolerated missing frames (ws8 notes 4 and 5, #84 8272597805, 8272623027) ----
def sr(bits, drop=(), cad=360):
    """A stepped series; steps in drop are missing (absent frames). Window ends at last step + cadence."""
    return [(i * cad, 1.0 if c == "1" else 0.0) for i, c in enumerate(bits) if i not in drop], (0, len(bits) * cad)


Z = "0" * 8  # 48 min dry first, so onsets aren't censored by the window start
f, w = sr(Z + "1" + "0" * 15, drop=(9,))
o = E.rain_outcome(f, w, 360)
check("bracket: 1 wet step + 1 dropped step -> unknown, not hit (note 4, case 1)", o["outcome"] == "unknown")
check("bracket: ... and its episode is flagged uncertain, both edges censored, its breaks undetermined",
      len(o["episodes"]) == 1 and o["episodes"][0]["uncertain"] is True and o["episodes"][0]["onset_censored"] is True
      and o["episodes"][0]["end_censored"] is True and o["episodes"][0]["break_uncertain"] is True)
f, w = sr(Z + "11" + "0000" + "1" + "11" + "0" * 10, drop=(14,))
o = E.rain_outcome(f, w, 360)
e = o["episodes"]
check("bracket: 4 dry + dropped + wet -> one episode, not split (note 4, case 2)", o["outcome"] == "hit" and len(e) == 1)
check("bracket: ... its break is break_uncertain, the disputed gap isn't kept, and the agreed final end is kept",
      e[0]["break_uncertain"] is True and e[0]["gaps"] == [] and e[0]["end"] == 17 * 360 and e[0]["end_censored"] is False
      and e[0]["start"] == 8 * 360 and e[0]["onset_censored"] is False)
check("bracket: ... the fillings really disagree (dry fill splits, wet fill has a gap)",
      sorted(len(r) for r in E._fillings(f, w, 360)) == [1, 2])
f, w = sr(Z + "111111" + "0" * 10, drop=(11,))
o = E.rain_outcome(f, w, 360)
check("bracket: a dropped step inside a wet run changes nothing (edges agree, no flags)",
      o["outcome"] == "hit" and [(x["start"], x["end"], x["break_uncertain"], x["uncertain"], x["onset_censored"], x["end_censored"]) for x in o["episodes"]]
      == [(8 * 360, 14 * 360, False, False, False, False)])
f, w = sr(Z + "1111" + "0" * 12, drop=(18,))
o = E.rain_outcome(f, w, 360)
check("bracket: a dropped step deep in a long dry spell changes nothing",
      [(x["start"], x["end"], x["end_censored"], x["break_uncertain"]) for x in o["episodes"]] == [(8 * 360, 12 * 360, False, False)])
f, w = sr(Z + "1111" + "0000" + "0", drop=(16,))
o = E.rain_outcome(f, w, 360)
x = o["episodes"][0]
check("bracket: a departure that depends on the last (missing) step is censored: end None, bounds give both",
      o["outcome"] == "hit" and x["end"] is None and x["end_censored"] is True and x["end_bounds"] == (12 * 360, None))
f, w = sr(Z + "1111" + "0" + "00000" + "0" * 8, drop=(12,))
o = E.rain_outcome(f, w, 360)
x = o["episodes"][0]
check("bracket: a departure the runs put at different steps (both ended): end None, end censored, bounds (dry, wet)",
      o["outcome"] == "hit" and x["end"] is None and x["end_censored"] is True and x["end_bounds"] == (12 * 360, 13 * 360)
      and x["onset_censored"] is False)
f, w = sr(Z + "0" + "11" + "0" * 12, drop=(8,))
o = E.rain_outcome(f, w, 360)
x = o["episodes"][0]
check("bracket: an arrival the runs put at different steps: start = earlier, onset censored, bounds (wet, dry)",
      o["outcome"] == "hit" and x["start"] == 8 * 360 and x["onset_censored"] is True and x["start_bounds"] == (8 * 360, 9 * 360)
      and x["end"] == 11 * 360 and x["end_censored"] is False)
f, w = sr(Z + "11" + "0000" + "1" + "11" + "0000" + "1" + "11" + "0" * 10, drop=(14, 21))
o = E.rain_outcome(f, w, 360)
check("bracket: two disputed breaks (dry fill: 3 episodes, wet fill: 1) -> one episode, break_uncertain",
      o["outcome"] == "hit" and len(o["episodes"]) == 1 and o["episodes"][0]["break_uncertain"] is True
      and o["episodes"][0]["end"] == 24 * 360 and o["episodes"][0]["start"] == 8 * 360)
f, w = sr("00" + "11111" + "0" * 13)
f = [p_ for p_ in f if p_[0] >= 2 * 360]
o = E.rain_outcome(f, (0, 20 * 360), 360)
x = o["episodes"][0]
check("bracket: an uncovered window start: the onset is censored with bounds (t0, first wet frame)",
      x["onset_censored"] is True and x["start"] == 0 and x["start_bounds"] == (0, 2 * 360))
f, w = sr(Z + "11" + "0" * 10)
x = E.rain_episodes(f, w, 360)[0]
check("bracket: no missing frame -> unchanged, with break_uncertain/uncertain False and point bounds",
      (x["start"], x["end"], x["break_uncertain"], x["uncertain"], x["start_bounds"], x["end_bounds"])
      == (8 * 360, 10 * 360, False, False, (8 * 360, 8 * 360), (10 * 360, 10 * 360)))
f, w = sr("0" * 15 + "1111" + "0" * 30, drop=(19,), cad=120)
check("bracket at MRMS cadence: 8 min wet + one missing 2-min frame -> unknown (10 min only if the frame was wet)",
      E.rain_outcome(f, w)["outcome"] == "unknown")
f, w = sr("0" * 15 + "11111" + "0" * 30, drop=(20,), cad=120)
check("bracket at MRMS cadence: 10 min wet + one missing frame after -> hit (both runs have contact)", E.rain_outcome(f, w)["outcome"] == "hit")
f, w = sr("0" * 20, drop=(9,))
check("bracket: a dry window with one missing step stays unknown (unchanged, strict)", E.rain_outcome(f, w, 360)["outcome"] == "unknown")
check("bracket: _missing puts one frame per missing step, at a + cadence", E._missing([(0, 0.0), (720, 0.0)], (0, 1080), 360) == [360])
check("bracket: _missing places an off-grid gap's missing frame at a + cadence, not b - cadence (ws9)",
      E._missing([(0, 0.0), (540, 0.0)], (0, 900), 360) == [360])
check("bracket: _missing covers uncovered edges: t0, and last + cadence", E._missing([(720, 0.0)], (0, 1440), 360) == [0, 1080])
check("bracket: _missing: nothing for gaps and edges of exactly one cadence", E._missing([(0, 0.0), (360, 0.0)], (0, 720), 360) == [])
check("bracket: _fillings enumerates 2**k fillings (k = 2 -> 4 runs; k = 0 -> the series itself)",
      len(E._fillings(*sr("0" * 10, drop=(3, 6)), 360)) == 4 and E._fillings(*sr("0" * 10), 360) == [[]])

# ws1b's example (note 5): extremes agree, but a mixed filling has a break
f, w = sr(Z + "1?00?1110000000".replace("?", "0"), drop=(9, 12))
runs = E._fillings(f, w, 360)
dry_all, wet_all = runs[0], runs[-1]
check("note 5: ws1b's 1?00?111 example: all-dry and all-wet agree on the break structure (no break)",
      E._breaks(dry_all) == E._breaks(wet_all) == ((), ()) and dry_all[0]["end"] == wet_all[0]["end"])
check("note 5: ... but some filling has a break", any(E._breaks(r) != ((), ()) for r in runs))
x = E.rain_episodes(f, w, 360)
check("note 5: ... so the episode is break_uncertain (note 4's two runs would have missed it)",
      len(x) == 1 and x[0]["break_uncertain"] is True and x[0]["gaps"] == [])
check("note 5: ... and the agreed final end is kept", x[0]["end"] == dry_all[0]["end"] and x[0]["end_censored"] is False)

f, w = sr(Z + "11" + "000" + "0" + "11" + "0" * 10, drop=(13,))
x = E.rain_episodes(f, w, 360)
check("note 5: a gap only the dry filling has as 24 min (wet: 18 min) isn't kept; break_uncertain",
      [r[0]["gaps"] for r in E._fillings(f, w, 360)] == [[(10 * 360, 14 * 360)], [(10 * 360, 13 * 360)]]
      and len(x) == 1 and x[0]["gaps"] == [] and x[0]["break_uncertain"] is True)
ep = lambda s, e: {"start": s, "end": e}
check("note 5: _cluster joins everything one long episode overlaps, even after shorter ones",
      len(E._cluster([[ep(0, 100)], [ep(0, 10), ep(20, 30), ep(40, 50)]], 200)) == 1)
check("note 5: _cluster keeps non-overlapping episodes apart", len(E._cluster([[ep(0, 10), ep(20, 30)], [ep(0, 10), ep(20, 30)]], 200)) == 2)

# ws12: a missing frame at t0 is missing even when the first frame is within one cadence
f, w = sr("00101000000", drop=(0,))
check("ws12: '?0101000000' -> unknown, not no_hit (a wet t0 makes it a hit)",
      E._missing(f, w, 360) == [0] and E.rain_outcome(f, w, 360)["outcome"] == "unknown"
      and E.rain_outcome(*sr("10101000000"), 360)["outcome"] == "hit")
f, w = sr("01000000000", drop=(0,))
check("ws12: '?1000000000' -> unknown, not hit (a dry t0 leaves one wet step, no arrival)",
      E.rain_outcome(f, w, 360)["outcome"] == "unknown" and E.rain_outcome(*sr("01000000000"), 360)["outcome"] == "no_hit")

# compute cap
f, w = sr(Z + "1" * 4 + "0" * 30, drop=tuple(range(14, 32, 2)))
o = E.rain_outcome(f, w, 360)
check("note 5: k = 9 missing frames -> unknown, capped (even with a clear arrival)",
      len(E._missing(f, w, 360)) == 9 and o == {"outcome": "unknown", "episodes": [], "capped": True})
f, w = sr(Z + "1" * 4 + "0" * 30, drop=tuple(range(14, 30, 2)))
check("note 5: k = 8 is enumerated (256 fillings): hit", len(E._missing(f, w, 360)) == 8 and E.rain_outcome(f, w, 360)["outcome"] == "hit"
      and E.rain_outcome(f, w, 360)["capped"] is False)
try:
    E.rain_episodes(*sr(Z + "1" * 4 + "0" * 30, drop=tuple(range(14, 32, 2))), 360)
    check("note 5: rain_episodes raises TooManyMissing when capped", False)
except E.TooManyMissing as e:
    check("note 5: rain_episodes raises TooManyMissing when capped", e.k == 9)
fc, wc = sr(Z + "1" * 4 + "0" * 30, drop=tuple(range(14, 32, 2)))
evc = E.evaluate_windows([{"event": "c", "venue": (39.0446, -84.6723), "window": wc, "frames": fc, "flashes": [],
                           "files": list(range(wc[0], wc[1] + 1, 20)), "cadence_s": 360},
                          {"event": "c", "venue": (39.0446, -84.6723), "window": wc, "frames": sr(Z + "0" * 34)[0],
                           "files": list(range(wc[0], wc[1] + 1, 20)), "flashes": [], "cadence_s": 360},
                          {"event": "c", "venue": (39.0446, -84.6723), "window": wc, "frames": sr(Z + "1" * 4 + "0" * 30)[0],
                           "files": list(range(wc[0], wc[1] + 1, 20)), "flashes": [], "cadence_s": 360}])
check("note 5: evaluate_windows counts capped windows (overall and per event), not as refused, and lists no episodes for them",
      evc["rain_capped"] == 1 and evc["per_event"]["c"]["rain_capped"] == 1 and evc["per_event"]["c"]["rain_refused"] == 0
      and evc["refused"]["mrms_gap"] == 0 and len(evc["rain"]) == 2 and [o_[2] for o_ in evc["outcomes"]] == ["unknown", "no_hit", "hit"])
check("note 5: evaluate_windows lists a hit window's episodes",
      evc["rain"][1][2] == E.rain_episodes(sr(Z + "1" * 4 + "0" * 30)[0], wc, 360) and len(evc["rain"][1][2]) == 1)

# contact by lead L
f, w = sr(Z + "0" + "11" + "0" * 12, drop=(8,))
check("note 5: contact by L: every filling arrives by step 9 -> yes (exact step open)", E.rain_contact_by(f, w, 9 * 360, 360) == "yes")
check("note 5: contact by L: at step 8 only the wet filling has arrived -> unknown", E.rain_contact_by(f, w, 8 * 360, 360) == "unknown")
check("note 5: contact by L: before step 8 no filling has -> no", E.rain_contact_by(f, w, 8 * 360 - 1, 360) == "no")
f, w = sr(Z + "1" + "0" * 15, drop=(9,))
check("note 5: contact by L: 1 wet step + 1 dropped -> unknown at any lead after it",
      E.rain_contact_by(f, w, 15 * 360, 360) == "unknown" and E.rain_contact_by(f, w, 7 * 360, 360) == "no")
check("note 5: contact by L: refused -> missing:mrms_gap",
      E.rain_contact_by(*sr(Z + "0" * 10, drop=(9, 10)), 100, 360) == "missing:mrms_gap")
check("note 5: contact by L: capped -> unknown",
      E.rain_contact_by(*sr(Z + "1" * 4 + "0" * 30, drop=tuple(range(14, 32, 2))), 30 * 360, 360) == "unknown")
check("note 5: contact by L: fully observed, no rain -> no", E.rain_contact_by(*sr("0" * 20), 19 * 360, 360) == "no")
check("note 5: rain_determined: a caller's quantity, same in every filling -> its value",
      E.rain_determined(*sr(Z + "11" + "0" * 10, drop=(15,)), lambda eps, s: len(eps), 360) == 1)


def every_step_dry(a, b):  # an example step quantity, like INC-1's: every step starting in [a, b) dry
    return lambda eps, s: "dry" if all(r < E.RAIN_RATE_MM_H for t_, r in s if a <= t_ < b) else "not"


f, w = sr(Z + "1" + "0" * 15, drop=(9,))
check("rain_determined: fn gets each filling's series: an observed single wet step -> 'not' dry (no episode needed)",
      E.rain_determined(f, w, every_step_dry(8 * 360, 9 * 360), 360) == "not" and E.rain_episodes(f, w, 360)[0]["uncertain"] is True)
check("rain_determined: an interval holding only the dropped step -> unknown", E.rain_determined(f, w, every_step_dry(9 * 360, 10 * 360), 360) == "unknown")
check("rain_determined: an observed dry interval -> dry", E.rain_determined(f, w, every_step_dry(10 * 360, 16 * 360), 360) == "dry")
check("rain_determined: the series holds the filled frames, dry and wet, at the missing time",
      sorted({r for _, s in [(0, s_) for s_ in E._filled_series(f, w, 360)] for t_, r in s if t_ == 9 * 360}) == [0.0, E.RAIN_RATE_MM_H])

print("%d failed" % len(FAILS))
sys.exit(1 if FAILS else 0)
