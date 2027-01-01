"""M-16a Live Venue episode truth: three truths, scored separately, each a pure function on one venue's time series.
Synthetic fixtures only until data; standard library only; no network.

  rain_episodes(frames, window, cadence_s)  arrival/departure and the gaps inside each episode (MRMS PrecipRate)
  lightning_clearance(flashes, files, venue, window)   30-minute all-clear after the last nearby flash (GLM); takes no rain input

Times are UTC seconds. A data gap in the window refuses the whole window (fail closed): a dry or clear period is never invented.
All thresholds are PROVISIONAL (ws8, #84): Brad-facing wording only after his approval.
"""
import itertools
import math

# ---- provisional thresholds (ws8 M-16a spec; names are the contract, values may change) ----
RAIN_RATE_MM_H = 0.25         # MRMS PrecipRate at or above this (~0.01 in/h, measurable), max within RAIN_RADIUS_KM, is "wet";
                              # 0.1 is MRMS's smallest step and fires on speckle and virga (ws8 ruling, #84)
RAIN_RADIUS_KM = 2.0
ONSET_PERSIST_S = 10 * 60     # a wet run must last at least this long to start an episode
GAP_MIN_S = 15 * 60           # a dry spell inside an episode this long or longer (and shorter than END_DRY_S) is a gap;
                              # 15 min is the break rule in ws1b's replay: truth and replay use one definition (ws8, #84)
END_DRY_S = 30 * 60           # a dry spell this long ends the episode
MRMS_NOMINAL_S = 2 * 60       # MRMS PrecipRate cadence, the default `cadence_s`. For any cadence (INC-1 post-hash note 1, #84):
                              # a window is fully observed when no gap (or edge) exceeds the cadence; gaps over it but within
                              # 2 x cadence are tolerated, not observed (outcome `unknown`); longer gaps refuse the window
MRMS_MAX_GAP_S = 2 * MRMS_NOMINAL_S  # 240 s: the MRMS default max gap
LIGHTNING_RADIUS_KM = 16.0934  # 10 statute miles, inclusive
CLEAR_AFTER_S = 30 * 60       # all-clear this long after the last nearby flash; a new flash restarts it
GLM_FILE_S = 20               # GLM L2 LCFA files every 20 s; any missing one refuses the window
MAX_FILL_K = 8                # ws8 note 5: at most 2**8 fillings of tolerated missing frames per window; more -> 'unknown'
                              # (a compute cap, not a science threshold; counted as 'capped')


class TooManyMissing(Exception):
    """More than MAX_FILL_K tolerated missing frames in a window: not refused, but not enumerated (outcome 'unknown')."""

    def __init__(self, k):
        super().__init__("%d tolerated missing frames > MAX_FILL_K (%d)" % (k, MAX_FILL_K))
        self.k = k


class DataGap(Exception):
    """A data gap in the window. cause: 'mrms_gap' or 'glm_missing' (counted per event by evaluate_windows)."""

    def __init__(self, cause, msg):
        super().__init__(msg)
        self.cause = cause


def km(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 6371.0088 * math.asin(min(1.0, math.sqrt(h)))


def frame_rate(pixels, venue):
    """One MRMS frame -> max PrecipRate (mm/h) over pixels within RAIN_RADIUS_KM of the venue, or None if any such pixel is
    missing or there are none. pixels: [((lat, lon), rate or None)]."""
    near = [r for ll, r in pixels if km(ll, venue) <= RAIN_RADIUS_KM]
    if not near or any(r is None for r in near):
        return None
    return max(near)


def _max_gap(cadence_s):
    if not (isinstance(cadence_s, (int, float)) and not isinstance(cadence_s, bool) and cadence_s > 0):
        raise ValueError("cadence_s must be a positive number of seconds")
    return 2 * cadence_s


def _check_frames(frames, window, max_gap):
    t0, t1 = window
    ts = [t for t, _ in frames]
    if not frames or ts != sorted(ts) or len(set(ts)) != len(ts):
        raise DataGap("mrms_gap", "frames missing, unsorted or duplicated")
    if ts[0] - t0 > max_gap or t1 - ts[-1] > max_gap:
        raise DataGap("mrms_gap", "window edge not covered")
    for (a, ra), (b, _) in zip(frames, frames[1:]):
        if b - a > max_gap:
            raise DataGap("mrms_gap", "MRMS gap %d s at %d" % (b - a, a))
    for t, r in frames:
        if r is None:
            raise DataGap("mrms_gap", "missing MRMS value at %d" % t)


def _missing(frames, window, cadence_s):
    """Times of the tolerated missing frames: one at a + cadence in each gap longer than the cadence (gaps over 2 x cadence
    were refused, so a gap hides at most one frame), one at t0 if no frame is at or before t0 (the window start is then
    unobserved, however short the span: ws12), and one at last + cadence if the end is uncovered for longer than the cadence
    (the last frame stands for one cadence)."""
    t0, t1 = window
    ts = [t for t, _ in frames]
    miss = [t0] if ts[0] > t0 else []
    miss += [a + cadence_s for a, b in zip(ts, ts[1:]) if b - a > cadence_s]
    if t1 - ts[-1] > cadence_s:
        miss.append(ts[-1] + cadence_s)
    return miss


def _filled_series(frames, window, cadence_s):
    """Every filling of the tolerated missing frames, each dry (0.0) or wet (RAIN_RATE_MM_H) (ws8 note 5, #84 8272623027):
    2**k complete series [(t, rate)]. Refusals first (DataGap); TooManyMissing if k > MAX_FILL_K. With no missing frame, one
    series (the frames themselves)."""
    _check_frames(frames, window, _max_gap(cadence_s))
    miss = _missing(frames, window, cadence_s)
    if len(miss) > MAX_FILL_K:
        raise TooManyMissing(len(miss))
    return [sorted(list(frames) + list(zip(miss, fill))) for fill in itertools.product((0.0, RAIN_RATE_MM_H), repeat=len(miss))]


def _fillings(frames, window, cadence_s):
    """Episodes of every filling (see _filled_series): 2**k runs."""
    return [_episodes(s, window, cadence_s) for s in _filled_series(frames, window, cadence_s)]


def _cluster(runs, t1):
    """Group the episodes of all runs that overlap in time. Returns [per-run episode lists] in time order."""
    tagged = sorted(((e["start"], t1 if e["end"] is None else e["end"], i, e) for i, eps in enumerate(runs) for e in eps),
                    key=lambda x: x[:3])
    groups, hi = [], None
    for s, e, i, ep in tagged:
        if groups and s < hi:
            hi = max(hi, e)
        else:
            groups.append([[] for _ in runs])
            hi = e
        groups[-1][i].append(ep)
    return groups


def _breaks(eps):
    """The break structure of one run's episodes in a cluster: (gaps, splits between episodes)."""
    return (tuple(g for e in eps for g in e["gaps"]), tuple((x["end"], y["start"]) for x, y in zip(eps, eps[1:])))


def _merge(per):
    """One episode from a cluster (ws8 note 5): a quantity is kept only if it is the same in every filling. An edge that
    differs is censored (start = earliest, end = None); start_bounds / end_bounds give (earliest, latest) over the fillings
    that have the episode, an end of None meaning not ended in the window; gaps are kept only if every filling has the same
    ones; break_uncertain marks a break (gap or split) that differs; uncertain marks an episode missing from some filling."""
    present = [eps for eps in per if eps]
    allp = len(present) == len(per)
    starts = [eps[0]["start"] for eps in present]
    ends = [eps[-1]["end"] for eps in present]
    same_start, same_end = allp and len(set(starts)) == 1, allp and len(set(ends)) == 1
    known = [x for x in ends if x is not None]
    same_breaks = allp and len({_breaks(eps) for eps in present}) == 1
    return {"start": min(starts),
            "end": ends[0] if same_end else None,
            "gaps": list(present[0][0]["gaps"]) if same_breaks and len(present[0]) == 1 else [],
            "onset_censored": any(eps[0]["onset_censored"] for eps in present) if same_start else True,
            "end_censored": any(eps[-1]["end_censored"] for eps in present) if same_end else True,
            "break_uncertain": not same_breaks,
            "uncertain": not allp,
            "start_bounds": (min(starts), max(starts)),
            "end_bounds": (min(known) if known else None, None if len(known) < len(ends) else max(known))}


def rain_episodes(frames, window, cadence_s=MRMS_NOMINAL_S):
    """frames: [(t, rate mm/h)] for one venue (rate from frame_rate), covering window = (t0, t1).
    Returns [{'start', 'end', 'gaps': [(start, end)], 'onset_censored', 'end_censored', 'break_uncertain', 'uncertain',
              'start_bounds', 'end_bounds'}].
    Tolerated missing frames are ENUMERATED (ws8 note 5, #84 8272623027, replacing note 4): the episode rules run on every
    filling of the k missing frames (each dry or wet, 2**k runs), and only what all fillings agree on is kept (see _merge).
    With no missing frame there is one run and nothing is flagged. Raises TooManyMissing if k > MAX_FILL_K.
    The rules on one complete run:
      start: first wet frame of a run lasting >= ONSET_PERSIST_S (run = first wet frame to the first dry frame after it);
      end: first dry frame of a dry spell lasting >= END_DRY_S (None if still raining or not yet dry that long at t1);
      gaps: dry spells inside the episode lasting GAP_MIN_S (15 min) up to, not including, END_DRY_S;
      onset_censored: wet at the window start, or the onset is within END_DRY_S of it (may be a gap's end, not a new episode).
      cadence_s: the step cadence (default MRMS's 120 s; 360 s for ws1b's 6-minute steps). Gaps over 2 x cadence refuse.
      Each frame stands for [t, next frame) and the last for [t, t1): pass t1 = last step + cadence for a stepped series.
      Arrival needs a wet run >= ONSET_PERSIST_S (on a 6-minute grid, >= 2 consecutive wet steps; one step is not an arrival).
      Frames before t0 are accepted (the edge check only needs one within 2 x cadence of t0), so an episode can start before
      t0; it is then onset_censored.
    Raises DataGap rather than inventing a dry period."""
    return [_merge(g) for g in _cluster(_fillings(frames, window, cadence_s), window[1])]


def rain_determined(frames, window, fn, cadence_s=MRMS_NOMINAL_S):
    """ws8 note 5: fn(episodes, series) -> a hashable value, evaluated on every filling: its episodes and its complete series
    [(t, rate)] (tolerated missing frames filled dry 0.0 or wet RAIN_RATE_MM_H; each frame stands for [t, next frame)).
    Returns that value if it is the same in every filling, else 'unknown'; 'unknown' if capped (k > MAX_FILL_K);
    'missing:<cause>' if refused. For window quantities defined by the caller, on episodes or on steps (INC-1's "every step
    dry" is a step quantity: one wet step is not an episode, so it needs the series)."""
    try:
        vals = {fn(_episodes(s, window, cadence_s), s) for s in _filled_series(frames, window, cadence_s)}
    except DataGap as e:
        return "missing:" + e.cause
    except TooManyMissing:
        return "unknown"
    return vals.pop() if len(vals) == 1 else "unknown"


def rain_contact_by(frames, window, lead_t, cadence_s=MRMS_NOMINAL_S):
    """ws8 note 5: 'yes' if every filling has an arrival (episode start, a censored one included) at or before lead_t, 'no'
    if none does, 'unknown' if mixed or capped, 'missing:<cause>' if refused. The exact minute may be open when 'yes'."""
    return rain_determined(frames, window, lambda eps, _s: "yes" if any(e["start"] <= lead_t for e in eps) else "no", cadence_s)


def _episodes(frames, window, cadence_s):
    """The episode rules on one filling: a complete series with a frame at or before t0; frames already checked."""
    t0, t1 = window
    wet = [(t, r >= RAIN_RATE_MM_H) for t, r in frames]
    # runs of equal state: (state, start, end_exclusive) where end is the next run's start or t1
    runs = []
    for i, (t, w) in enumerate(wet):
        if not runs or runs[-1][0] != w:
            if runs:
                runs[-1][2] = t
            runs.append([w, t, None])
    runs[-1][2] = t1
    eps, cur = [], None
    for k, (w, a, b) in enumerate(runs):
        last = k == len(runs) - 1
        if cur is None:
            # k == 0: wet at the window start (every filling has a frame at or before t0): an onset-censored episode
            if w and (b - a >= ONSET_PERSIST_S or k == 0):
                cur = {"start": a, "end": None, "gaps": [], "onset_censored": a - t0 < END_DRY_S, "end_censored": False}
                if last:
                    cur["end_censored"] = True
                    eps.append(cur)
            continue
        if w:
            if last:
                cur["end_censored"] = True
                eps.append(cur)
            continue
        dry = b - a
        if dry >= END_DRY_S:
            cur["end"] = a
            eps.append(cur)
            cur = None
        elif last:
            cur["end_censored"] = True
            eps.append(cur)
        elif dry >= GAP_MIN_S:
            cur["gaps"].append((a, b))
    return eps


def lightning_clearance(flashes, file_starts, venue, window):
    """flashes: [(t, lat, lon)] GLM flash centroids (parallax-corrected, as in the L2 file); file_starts: start times of the
    GLM files present; venue: (lat, lon); window: (t0, t1). No rain input, by design.
    Returns {'alerts': [{'start', 'last_flash', 'all_clear', 'flashes', 'onset_censored', 'end_censored'}],
             'clear_known_from': t0 + CLEAR_AFTER_S}.
      An alert starts at the first flash within LIGHTNING_RADIUS_KM (inclusive); all_clear = last such flash + CLEAR_AFTER_S,
      and any new flash before then restarts it. all_clear is None if it falls after t1.
      onset_censored: the first flash is less than CLEAR_AFTER_S after t0, so the alert may continue one from before the window
        (flashes before t0 are unseen): its true start is unknown.
      end_censored: all_clear is None (still running at t1): its end is unknown.
      clear_known_from: flashes before t0 are unseen, so "clear" can't be stated before this time.
    file_starts must be the 20 s slot starts (multiples of GLM_FILE_S): the reader maps each LCFA file's start stamp, which
    carries tenths of a second, to its slot. Raises DataGap if any 20 s file in the window is missing, the first one included."""
    t0, t1 = window
    have = set(file_starts)
    t = t0 - (t0 % GLM_FILE_S)
    while t < t1:
        if t not in have:
            raise DataGap("glm_missing", "missing GLM file at %d" % t)
        t += GLM_FILE_S
    near = sorted(ft for ft, la, lo in flashes if t0 <= ft <= t1 and km((la, lo), venue) <= LIGHTNING_RADIUS_KM)
    alerts = []
    for ft in near:
        if alerts and ft < alerts[-1]["last_flash"] + CLEAR_AFTER_S:
            alerts[-1]["last_flash"] = ft
            alerts[-1]["flashes"] += 1
        else:
            alerts.append({"start": ft, "last_flash": ft, "flashes": 1})
    for a in alerts:
        a["all_clear"] = a["last_flash"] + CLEAR_AFTER_S if a["last_flash"] + CLEAR_AFTER_S <= t1 else None
        a["onset_censored"] = a["start"] - t0 < CLEAR_AFTER_S
        a["end_censored"] = a["all_clear"] is None
    return {"alerts": alerts, "clear_known_from": t0 + CLEAR_AFTER_S}


def rain_outcome(frames, window, cadence_s=MRMS_NOMINAL_S):
    """P0 outcome for one venue window (ws8, #84): exactly one of
      'hit'              >= 1 episode in every filling of the tolerated missing frames (ws8 note 5); a censored episode is
                         still a hit, its onset_censored / end_censored flags say which time is unknown;
      'no_hit'           fully observed (no missing frame: a frame at or before t0, every gap and the end within cadence_s) and
                         no episode;
      'unknown'          not refused but not fully observed, and no episode in any filling ("no episode seen" is not no_hit);
                         or contact in some fillings only; or capped: more than MAX_FILL_K missing frames;
      'missing:<cause>'  refused (DataGap), e.g. missing:mrms_gap.
    Returns {'outcome', 'episodes', 'capped'}."""
    try:
        runs = _fillings(frames, window, cadence_s)
    except DataGap as e:
        return {"outcome": "missing:" + e.cause, "episodes": [], "capped": False}
    except TooManyMissing:
        return {"outcome": "unknown", "episodes": [], "capped": True}
    eps = [_merge(g) for g in _cluster(runs, window[1])]
    if all(runs):
        return {"outcome": "hit", "episodes": eps, "capped": False}
    if any(runs):
        return {"outcome": "unknown", "episodes": eps, "capped": False}
    # one run = no missing frame = fully observed (every gap and the end within one cadence, a frame at or before t0)
    return {"outcome": "no_hit" if len(runs) == 1 else "unknown", "episodes": [], "capped": False}


def _alert_times(c):
    return [(a["start"], a["all_clear"]) for a in c["alerts"]]


def lightning_outcome(flashes, file_starts, venue, window, flagged=None):
    """P0 outcome for lightning: 'hit' (>= 1 flash within the radius in the window), 'no_hit', or 'missing:glm_missing'.
    There is no 'unknown': every 20 s GLM file must be present or the window is refused.
    flagged: the flashes (same (t, lat, lon) tuples, a sub-multiset of flashes) whose GLM quality flag is set, or None if the
      reader had no flags. ALL flashes decide the outcome, flagged ones included (ws8: a false all-clear is the worse error).
      Reporting only, never used to pick a rule: 'flagged_flashes' counts flagged flashes within the radius and window, and
      'without_flagged' is the outcome with them removed, with 'flags_decide' True when that changes the outcome or any alert's
      start or all-clear time. All three are None when flagged is None or the window is refused.
    Returns {'outcome', 'clearance', 'flagged_flashes', 'without_flagged', 'flags_decide'}."""
    try:
        c = lightning_clearance(flashes, file_starts, venue, window)
    except DataGap as e:
        return {"outcome": "missing:" + e.cause, "clearance": None, "flagged_flashes": None, "without_flagged": None,
                "flags_decide": None}
    out = {"outcome": "hit" if c["alerts"] else "no_hit", "clearance": c, "flagged_flashes": None, "without_flagged": None,
           "flags_decide": None}
    if flagged is None:
        return out
    rest = list(flashes)
    for f in flagged:
        if f not in rest:
            raise ValueError("flagged flash %r is not among the flashes" % (f,))
        rest.remove(f)
    t0, t1 = window
    out["flagged_flashes"] = sum(1 for ft, la, lo in flagged if t0 <= ft <= t1 and km((la, lo), venue) <= LIGHTNING_RADIUS_KM)
    c2 = lightning_clearance(rest, file_starts, venue, window)
    out["without_flagged"] = "hit" if c2["alerts"] else "no_hit"
    out["flags_decide"] = out["without_flagged"] != out["outcome"] or _alert_times(c2) != _alert_times(c)
    return out


def evaluate_windows(items):
    """Run both truths over many venue windows and count refusals by cause (ws8: report the refusal rate per event; if GLM
    gaps refuse more than ~10% of windows, a later candidate narrows the refusal to windows touching the decision).
    items: [{'event', 'venue', 'window', 'frames', 'flashes', 'files', optional 'cadence_s' (default MRMS_NOMINAL_S),
             optional 'flagged' (flagged flashes, see lightning_outcome)}].
    Per event, 'flagged_flashes' sums the flagged flashes near the venue and 'flags_decide' counts windows where removing them
    would change the outcome or an alert time (reporting only); windows without flags (or refused) add to neither.
    Rain windows with more than MAX_FILL_K tolerated missing frames are 'unknown' and counted as 'rain_capped' (ws8 note 5);
    they add no entry to 'rain'.
    The two truths are refused independently."""
    out = {"rain": [], "lightning": [], "refused": {"mrms_gap": 0, "glm_missing": 0}, "per_event": {}, "outcomes": [],
           "rain_capped": 0}
    for it in items:
        pe = out["per_event"].setdefault(it["event"], {"windows": 0, "rain_refused": 0, "lightning_refused": 0,
                                                       "rain_outcomes": {}, "lightning_outcomes": {},
                                                       "flagged_flashes": 0, "flags_decide": 0, "rain_capped": 0})
        pe["windows"] += 1
        cad = it.get("cadence_s", MRMS_NOMINAL_S)
        rr = rain_outcome(it["frames"], it["window"], cad)
        ro = rr["outcome"]
        lr = lightning_outcome(it["flashes"], it["files"], it["venue"], it["window"], it.get("flagged"))
        lo = lr["outcome"]
        if lr["flagged_flashes"] is not None:
            pe["flagged_flashes"] += lr["flagged_flashes"]
            pe["flags_decide"] += 1 if lr["flags_decide"] else 0
        out["outcomes"].append((it["event"], it["window"], ro, lo))
        pe["rain_outcomes"][ro] = pe["rain_outcomes"].get(ro, 0) + 1
        pe["lightning_outcomes"][lo] = pe["lightning_outcomes"].get(lo, 0) + 1
        if ro.startswith("missing:"):
            out["refused"][ro[len("missing:"):]] += 1
            pe["rain_refused"] += 1
        elif rr["capped"]:
            out["rain_capped"] += 1
            pe["rain_capped"] += 1
        else:
            out["rain"].append((it["event"], it["window"], rr["episodes"]))
        try:
            out["lightning"].append((it["event"], it["window"], lightning_clearance(it["flashes"], it["files"], it["venue"], it["window"])))
        except DataGap as e:
            out["refused"][e.cause] += 1
            pe["lightning_refused"] += 1
    for pe in out["per_event"].values():
        pe["rain_refusal_rate"] = pe["rain_refused"] / pe["windows"]
        pe["lightning_refusal_rate"] = pe["lightning_refused"] / pe["windows"]
    return out
