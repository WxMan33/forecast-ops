"""M-14 winter event set: ISD screens and report-level window tests (rule #84 8259514969, sections 5, 6 and 8).

Input: one station's parsed ISD reports (parse.parse_isd), sorted by time. A report whose present weather
is unknown (wx None) or whose visibility or temperature is missing can never support a "no".
Interpretations of the rule text, fixed here and listed in the living rule comment:
  - "between 1000 m and 4828 m" (fzfg_marginal) is inclusive at both ends;
  - an episode ends at the first report after its last qualifying report (or at that last report if none follows);
  - episodes merge when the next run starts < 6 h after the previous episode's end;
  - "in the previous 60 min" (sq screen) is inclusive: a report exactly 60 minutes earlier counts.
"""
import datetime as dt

FG_M, SQ_TO_M, SQ_FROM_M, BR_TOP_M = 1000, 805, 4828, 11265
SIX_H = dt.timedelta(hours=6)
HOUR = dt.timedelta(minutes=60)


def _known(r):
    return r["wx"] is not None


def _fog_ok(r):
    return (r["vis_m"] is not None and r["vis_m"] < FG_M and r["t_c"] is not None and r["t_c"] < 0
            and _known(r) and not r["wx"]["precip"])


def fzfg_screen(reps):
    """Section 5 screen. Returns (episodes, counts); an episode is {'start', 'end'} (datetimes)."""
    counts = {"fzfg_with_precip": 0, "fzfg_with_blsn": 0}
    for r in reps:
        if _known(r) and r["wx"]["fzfg"]:
            if r["wx"]["blsn"]:
                counts["fzfg_with_blsn"] += 1
            elif r["wx"]["precip"]:
                counts["fzfg_with_precip"] += 1
    runs, i = [], 0
    while i < len(reps):
        if not _fog_ok(reps[i]):
            i += 1
            continue
        j = i
        while j + 1 < len(reps) and _fog_ok(reps[j + 1]):
            j += 1
        if any(reps[k]["wx"]["fzfg"] for k in range(i, j + 1)):
            end = reps[j + 1]["time"] if j + 1 < len(reps) else reps[j]["time"]
            runs.append({"start": reps[i]["time"], "end": end})
        i = j + 1
    episodes = []
    for run in runs:
        if episodes and run["start"] - episodes[-1]["end"] < SIX_H:
            episodes[-1]["end"] = max(episodes[-1]["end"], run["end"])
        else:
            episodes.append(dict(run))
    return episodes, counts


def sq_screen(reps):
    """Section 6 screen: report times with SN and vis <= 805 m, with a report >= 4828 m in the previous 60 minutes."""
    out = []
    for k, r in enumerate(reps):
        if not (_known(r) and r["wx"]["sn"] and r["vis_m"] is not None and r["vis_m"] <= SQ_TO_M):
            continue
        j = k - 1
        while j >= 0 and r["time"] - reps[j]["time"] <= HOUR:
            if reps[j]["vis_m"] is not None and reps[j]["vis_m"] >= SQ_FROM_M:
                out.append(r["time"])
                break
            j -= 1
    return out


def sn_times(reps):
    return [r["time"] for r in reps if _known(r) and r["wx"]["sn"]]


def in_window(reps, a, b):
    return [r for r in reps if a <= r["time"] <= b]


def _all_known(w):
    return bool(w) and all(_known(r) and r["vis_m"] is not None for r in w)


def fzfg_marginal(w):
    """Section 8: below freezing at every report; no precipitation; no FG or FZFG; minimum vis 1000-4828 m."""
    if not _all_known(w) or any(r["t_c"] is None or r["t_c"] >= 0 for r in w):
        return False
    if any(r["wx"]["precip"] or r["wx"]["fg"] or r["wx"]["fzfg"] for r in w):
        return False
    return FG_M <= min(r["vis_m"] for r in w) <= SQ_FROM_M


def fzfg_null(w):
    """Section 8: below freezing at >= 1 report; no precipitation, FG, FZFG or BR; minimum vis >= 11265 m."""
    if not _all_known(w) or not any(r["t_c"] is not None and r["t_c"] < 0 for r in w):
        return False
    if any(r["wx"]["precip"] or r["wx"]["fg"] or r["wx"]["fzfg"] or r["wx"]["br"] for r in w):
        return False
    return min(r["vis_m"] for r in w) >= BR_TOP_M


def fzfg_left_out_br(w):
    """Section 8: BR at 3-7 SM below freezing (neither marginal nor null); counted."""
    return (_all_known(w) and any(r["t_c"] is not None and r["t_c"] < 0 for r in w)
            and not any(r["wx"]["precip"] or r["wx"]["fg"] for r in w)
            and SQ_FROM_M < min(r["vis_m"] for r in w) < BR_TOP_M)


def sq_marginal_reports(w):
    """Section 8, report part: SN reported in the window (the 1-minute part is checked separately)."""
    return bool(w) and any(_known(r) and r["wx"]["sn"] for r in w)


def sq_null(w):
    """Section 8: T <= 2 C at >= 1 report; no SN; minimum vis >= 4828 m."""
    if not _all_known(w) or not any(r["t_c"] is not None and r["t_c"] <= 2 for r in w):
        return False
    if any(r["wx"]["sn"] for r in w):
        return False
    return min(r["vis_m"] for r in w) >= SQ_FROM_M
