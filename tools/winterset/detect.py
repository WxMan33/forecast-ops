"""M-14 winter event set: detectors and selection helpers (rule #84 8259514969, SHA-256 f15e3e38...b09c).

Standard library only, no network access. The functions take minute records already parsed. Time is
an integer count of minutes (UTC); 0 can be any epoch. A minute record is a dict that may carry:
  vis  (statute miles, converted per rule section 4), w2 (2-minute wind, kt), g5 (peak 5-second wind, kt),
  tf   (temperature, deg F), pid ("NP" | "R" | "S" | None), fz (freezing-rain sensor frequency, Hz).
A key that is absent or None means missing; missing is never read as "no".
"""
import math
import random

FG_MI = 0.625          # 5/8 SM: below this is fog (ASOS <= 1/2 SM)
DENSE_MI = 0.25
SQ_FROM_MI = 3.0
SQ_TO_MI = 0.5
ONE_MI = 1.0


def complete(minutes, start, end, fields):
    """Rule section 4: >= 99% of minutes in [start, end] have each field, and no gap longer than 2 minutes."""
    n = end - start + 1
    if n <= 0:
        return False
    for f in fields:
        have, gap, worst = 0, 0, 0
        for t in range(start, end + 1):
            r = minutes.get(t)
            if r is not None and r.get(f) is not None:
                have += 1
                gap = 0
            else:
                gap += 1
                worst = max(worst, gap)
        if have < 0.99 * n or worst > 2:
            return False
    return True


def harmonic10(v1):
    """ASOS 10-minute running harmonic mean from 1-minute visibilities; needs >= 8 of the last 10 (AUM 4.2.3).
    v1: {t: miles or None}. Returns {t: miles} only where it can be formed."""
    out = {}
    for t in sorted(v1):
        vals = [v1.get(u) for u in range(t - 9, t + 1)]
        vals = [x for x in vals if x is not None and x > 0]
        if len(vals) >= 8:
            out[t] = len(vals) / sum(1.0 / x for x in vals)
    return out


def fit_conversion(pairs):
    """Rule section 4: V = c * sigma**(-k), fitted by least squares on log V per regime.
    pairs: iterable of (sigma, regime 'D'|'N', metar_miles). 10 SM (capped) reports are skipped.
    Returns {'D': (c, k), 'N': (c, k)}; a regime with < 2 distinct sigmas is absent."""
    fit = {}
    for reg in ("D", "N"):
        xs, ys = [], []
        for s, r, v in pairs:
            if r == reg and s and s > 0 and v and 0 < v < 10:
                xs.append(math.log(s))
                ys.append(math.log(v))
        if len(set(xs)) < 2:
            continue
        mx, my = sum(xs) / len(xs), sum(ys) / len(ys)
        sxx = sum((x - mx) ** 2 for x in xs)
        slope = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / sxx
        fit[reg] = (math.exp(my - slope * mx), -slope)
    return fit


def to_miles(sigma, regime, fit):
    if sigma is None or sigma <= 0 or regime not in fit:
        return None
    c, k = fit[regime]
    return c * sigma ** (-k)


def vis_category(v):
    for i, edge in enumerate((0.25, 0.5, 1.0, 3.0)):
        if v < edge:
            return i
    return 4


def check_conversion(pairs, fit):
    """Rule section 4 check: category agreement >= 95% overall and >= 90% in each regime that has pairs.
    pairs: (sigma, regime, metar_miles). Returns (ok, {'all': frac, 'D': frac, 'N': frac})."""
    agree = {"all": [0, 0], "D": [0, 0], "N": [0, 0]}
    for s, r, v in pairs:
        if v is None or s is None or s <= 0:
            continue
        m = to_miles(s, r, fit)
        hit = m is not None and vis_category(m) == vis_category(v)  # a regime with pairs but no fit disagrees (ws12 item 8)
        for key in ("all", r):
            agree[key][0] += hit
            agree[key][1] += 1
    frac = {k: (a / n if n else None) for k, (a, n) in agree.items()}
    ok = frac["all"] is not None and frac["all"] >= 0.95 and all(frac[r] is None or frac[r] >= 0.90 for r in ("D", "N"))
    return ok, frac


def _get(minutes, t, f):
    r = minutes.get(t)
    return None if r is None else r.get(f)


def _lt(v, x):
    return v is not None and v < x


def _le(v, x):
    return v is not None and v <= x


def _ge(v, x):
    return v is not None and v >= x


def _quarter_grade(vals, need):
    """ws8 ruling (#84): 1/4 SM is not a guaranteed SPECI threshold, but 1/2 SM is (the default lowest approach minimum).
    From held METAR values: True if >= `need` minutes hold a report <= 1/4 SM; 'unconfirmed' if not but a report <= 1/2 SM is held
    (visibility may have dipped to 1/4 between reports); False if no report reached 1/2 SM."""
    if sum(1 for v in vals if _le(v, DENSE_MI)) >= need:
        return True
    return "unconfirmed" if any(_le(v, SQ_TO_MI) for v in vals) else False


def fzfg_confirm(minutes, ep_start, ep_end, vis_source="sigma"):
    """Rule section 5 confirmation for one screened episode [ep_start, ep_end] (minutes).
    Returns {'ok': True, onset, end, duration, end_censored, dense, fzra_sensor_drop_hz} or {'ok': False, 'reason'}.
    vis_source 'metar' (held METAR values, rule section 4 fallback): dense is True, 'unconfirmed' or False (ws8 ruling)."""
    if not complete(minutes, ep_start, ep_end, ("vis", "tf", "pid")):
        return {"ok": False, "reason": "incomplete"}
    below = [t for t in range(ep_start, ep_end + 1) if _lt(_get(minutes, t, "vis"), FG_MI)]
    if len(below) < 60:
        return {"ok": False, "reason": "under_60_min"}
    for t in below:
        tf, pid = _get(minutes, t, "tf"), _get(minutes, t, "pid")
        if tf is None or tf > 31:
            return {"ok": False, "reason": "not_below_freezing"}
        if pid != "NP":
            return {"ok": False, "reason": "precip_or_unknown"}
    onset, run = None, 0
    for t in range(ep_start, ep_end + 1):
        run = run + 1 if _lt(_get(minutes, t, "vis"), FG_MI) else 0
        if run == 10:
            onset = t - 9
            break
    if onset is None:
        return {"ok": False, "reason": "no_10_min_onset"}
    last = max(minutes)
    end, clear, last_below, censored = None, 0, onset, True
    for t in range(onset, last + 1):
        v = _get(minutes, t, "vis")
        if v is not None and v < FG_MI:
            last_below, clear = t, 0
        elif v is not None:
            clear += 1
            if clear == 60:
                end, censored = last_below, False
                break
        else:
            clear = 0
    if end is None:
        end = last_below
    fog_vis = [_get(minutes, t, "vis") for t in range(onset, end + 1)]
    if vis_source == "metar":
        dense = _quarter_grade(fog_vis, 30)
    else:
        dense = sum(1 for v in fog_vis if _le(v, DENSE_MI)) >= 30
    drop, peak = 0.0, None
    for t in range(ep_start, ep_end + 1):
        f = _get(minutes, t, "fz")
        if f is None:
            continue
        peak = f if peak is None else max(peak, f)
        drop = max(drop, peak - f)
    return {"ok": True, "onset": onset, "end": end, "duration": end - onset + 1, "end_censored": censored,
            "dense": dense, "fzra_sensor_drop_hz": drop}


def sq_confirm(minutes, t_screen, metar_sn_times=(), vis_source="sigma"):
    """Rule section 6 confirmation near a screened report at t_screen (minutes).
    Looks for the first minute t1 in [t_screen-60, t_screen+10] with vis <= 1/2 SM and vis >= 3 SM within the 15 minutes before.
    Returns {'ok': True, event, warning_grade, frontal} or {'ok': False, 'reason'}.
    vis_source 'metar': warning_grade is True, 'unconfirmed' or False (ws8 ruling). Visibility 0 counts as 0, never as clear."""
    t1 = None
    for t in range(t_screen - 60, t_screen + 11):
        v = _get(minutes, t, "vis")
        if v is not None and v <= SQ_TO_MI:
            if any(_ge(_get(minutes, u, "vis"), SQ_FROM_MI) for u in range(t - 15, t)):
                t1 = t
                break
    if t1 is None:
        return {"ok": False, "reason": "no_15_min_drop"}
    w0, w1 = t1 - 120, t1 + 120
    if not complete(minutes, w0, w1, ("vis", "w2", "g5", "pid", "tf")):
        return {"ok": False, "reason": "incomplete"}
    sn = any(_get(minutes, u, "pid") == "S" for u in range(t1 - 10, t1 + 11)) or any(abs(m - t1) <= 10 for m in metar_sn_times)
    if not sn:
        return {"ok": False, "reason": "no_snow"}
    span = range(t1 - 15, t1 + 16)
    gust = any((_get(minutes, u, "g5") or 0) >= 20 for u in span)
    rise, lo = False, None
    for u in span:
        w = _get(minutes, u, "w2")
        if w is None:
            continue
        if lo is not None and w - lo >= 10:
            rise = True
        lo = w if lo is None else min(lo, w)
    if not (gust or rise):
        return {"ok": False, "reason": "no_wind"}
    below1 = sum(1 for u in range(w0, w1 + 1) if _lt(_get(minutes, u, "vis"), ONE_MI))
    if below1 > 60:
        return {"ok": False, "reason": "over_60_min_below_1mi"}
    hour_vis = [_get(minutes, u, "vis") for u in range(t1, t1 + 61)]
    warning = _quarter_grade(hour_vis, 1) if vis_source == "metar" else any(_le(v, DENSE_MI) for v in hour_vis)
    before = [x for x in (_get(minutes, u, "tf") for u in range(t1 - 30, t1 + 1)) if x is not None]
    after = [(u, _get(minutes, u, "tf")) for u in range(t1, t1 + 61) if _get(minutes, u, "tf") is not None]
    frontal = False
    if before and after:
        tmax = max(before)
        umin, tmin = min(after, key=lambda p: (p[1], p[0]))
        if tmax - tmin >= 4:
            back = [x for x in (_get(minutes, u, "tf") for u in range(umin, umin + 61)) if x is not None]
            frontal = not any(x >= tmin + (tmax - tmin) / 2 for x in back)
    return {"ok": True, "event": t1, "warning_grade": warning, "frontal": frontal}


def km(a, b):
    """Great-circle distance in km between (lat, lon) pairs."""
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 6371.0088 * math.asin(min(1.0, math.sqrt(h)))


def separated(case, kept, hours=48.0, dist=1000.0):
    """Rule section 7: >= 48.0 h OR >= 1000.0 km from every kept case (inclusive). case: {'t': minutes, 'll': (lat, lon)}."""
    return all(abs(case["t"] - k["t"]) >= hours * 60 or km(case["ll"], k["ll"]) >= dist for k in kept)


def vetoed(case, vetoes, hours=48.0, dist=1000.0):
    """Rule section 9: strictly within 48 h AND 1000 km of any vetoed case."""
    return any(abs(case["t"] - v["t"]) < hours * 60 and km(case["ll"], v["ll"]) < dist for v in vetoes)


def seeded_order(items, seed, key):
    """Sort by key, then random.Random(seed).shuffle (rule sections 7, 8)."""
    out = sorted(items, key=key)
    random.Random(seed).shuffle(out)
    return out


def _inside(win, windows):
    return any(a <= win[0] and win[1] <= b for a, b in windows)


def select(ordered, quotas, kept=None, vetoes=(), windows=None):
    """Take cases in order, filling per-class quotas, with window, veto and separation checks. Returns (kept, counts).
    windows: [(start, end)] minutes, inclusive; each case then needs 'win' = (start, end) of its read window, entirely inside one
    rule window (section 1; ws12 item 2). Windows and vetoes are checked before the quota so their counts are complete."""
    kept = list(kept or [])
    counts = {"outside_windows": 0, "vetoed": 0, "separation": 0, "quota_full": 0}
    have = {c: sum(1 for k in kept if k["cls"] == c) for c in quotas}
    for c in ordered:
        if windows is not None and not _inside(c["win"], windows):
            counts["outside_windows"] += 1
            continue
        if vetoed(c, vetoes):
            counts["vetoed"] += 1
            continue
        if have.get(c["cls"], 0) >= quotas.get(c["cls"], 0):
            counts["quota_full"] += 1
            continue
        if not separated(c, kept):
            counts["separation"] += 1
            continue
        kept.append(c)
        have[c["cls"]] += 1
    counts["shortfall"] = {c: f"{have[c]} of {q}" for c, q in quotas.items() if have[c] < q}
    return kept, counts


def clusters(cases, hours=48.0, dist=1500.0, chrono_from=None, geo_east_of=-85.0):
    """Rule section 10: chain within 48 h AND 1500 km; ids by first-case time; holdouts; folds.
    chrono_from: minutes value for 2026-01-01T00:00Z on the caller's epoch."""
    n = len(cases)
    parent = list(range(n))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i in range(n):
        for j in range(i + 1, n):
            a, b = cases[i], cases[j]
            if abs(a["t"] - b["t"]) <= hours * 60 and km(a["ll"], b["ll"]) <= dist:
                parent[find(i)] = find(j)
    groups = {}
    for i in range(n):
        groups.setdefault(find(i), []).append(i)
    ordered = sorted(groups.values(), key=lambda g: min((cases[i]["t"], cases[i]["ll"]) for i in g))
    for cid, g in enumerate(ordered):
        first = min(g, key=lambda i: (cases[i]["t"], cases[i]["ll"]))
        if chrono_from is not None and cases[first]["t"] >= chrono_from:
            split = "holdout_chrono"
        elif cases[first]["ll"][1] > geo_east_of:
            split = "holdout_geo"
        else:
            split = "fold%d" % (cid % 5)
        for i in g:
            cases[i]["cluster"], cases[i]["split"] = cid, split
    return cases
