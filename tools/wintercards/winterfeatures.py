"""E-5 (freezing fog) and E-6 (snow squall) features and hourly truth labels. Standard library only; synthetic fixtures until the M-14 fetch.

Minute records follow M-14's detect.py: {minute: {'vis' (SM), 'tf' (deg F), 'pid' ('NP'|'R'|'S'|None), ...}}; missing is None, never 'no'.
"""
import math

E5_BASE = ("lv",)
E5_CAND = ("lv", "dpd", "w10")
E6_BASE = ("gust", "csnow")
E6_CAND = ("gust", "csnow", "snsq")


def _complete(minutes, start, end, fields):
    n = end - start + 1
    for f in fields:
        have, gap, worst = 0, 0, 0
        for t in range(start, end + 1):
            if (minutes.get(t) or {}).get(f) is not None:
                have, gap = have + 1, 0
            else:
                gap += 1
                worst = max(worst, gap)
        if have < 0.99 * n or worst > 2:
            return False
    return True


def fzfg_hour_label(minutes, h0, need=30):
    """E-5 truth for the hour [h0, h0+60): 1 if >= `need` freezing-fog minutes (vis < 5/8 SM, T <= 31 F, ID NP); 0 if not.
    None when the hour is incomplete (M-14 rule) or when >= `need` minutes are fog with precipitation or an unknown ID
    (FZFG with snow is unreliable, Landolt 2025)."""
    if not _complete(minutes, h0, h0 + 59, ("vis", "tf", "pid")):
        return None
    fz = wet = 0
    for t in range(h0, h0 + 60):
        r = minutes.get(t) or {}
        v = r.get("vis")
        if v is None or v >= 0.625:
            continue
        if r.get("pid") == "NP" and r.get("tf") is not None and r["tf"] <= 31:
            fz += 1
        elif r.get("pid") != "NP":
            wet += 1
    if fz >= need:
        return 1
    if wet >= need:
        return None
    return 0


def e5_features(p):
    """HRRR point values -> E-5 features, or None if any is missing. p: {'vis_m', 't2_c', 'd2_c', 'u10', 'v10'}.
    lv = ln(min(vis, 10 SM) + 0.1); dpd = T2 - Td2 (C); w10 = 10 m wind speed (m/s)."""
    if any(p.get(k) is None for k in ("vis_m", "t2_c", "d2_c", "u10", "v10")):
        return None
    vis_mi = min(p["vis_m"] / 1609.344, 10.0)
    return {"lv": math.log(vis_mi + 0.1), "dpd": p["t2_c"] - p["d2_c"], "w10": math.hypot(p["u10"], p["v10"])}


def squall_hour_label(event_minutes, window_complete, h0):
    """E-6 truth for the hour [h0, h0+60): 1 if an M-14 detector squall starts in it; 0 if the case's 1-minute window is
    complete (so the detector could have fired) and none starts; otherwise None."""
    if any(h0 <= e < h0 + 60 for e in event_minutes):
        return 1
    return 0 if window_complete else None


def theta_e(t_k, rh_pct, p_hpa):
    """Equivalent potential temperature (K), Bolton (1980) eqs. 10, 22 and 43; vapour pressure from RH over water (Bolton eq. 10)."""
    tc = t_k - 273.15
    e = rh_pct / 100.0 * 6.112 * math.exp(17.67 * tc / (tc + 243.5))
    r = 0.622 * e / (p_hpa - e)
    tl = 2840.0 / (3.5 * math.log(t_k) - math.log(max(e, 1e-6)) - 4.805) + 55.0
    return t_k * (1000.0 / p_hpa) ** (0.2854 * (1 - 0.28 * r)) * math.exp((3.376 / tl - 0.00254) * r * 1000.0 * (1 + 0.81 * r))


def wetbulb_stull(t_c, rh_pct):
    """2 m wet-bulb (C), Stull (2011) empirical fit at 1013 hPa (stated valid for RH 5-99% and -20 to 50 C)."""
    return (t_c * math.atan(0.151977 * math.sqrt(rh_pct + 8.313659)) + math.atan(t_c + rh_pct) - math.atan(rh_pct - 1.676331)
            + 0.00391838 * rh_pct ** 1.5 * math.atan(0.023101 * rh_pct) - 4.686035)


def _interp(profile, z, key):
    for a, b in zip(profile, profile[1:]):
        if a["z"] <= z <= b["z"]:
            f = 0.0 if b["z"] == a["z"] else (z - a["z"]) / (b["z"] - a["z"])
            return a[key] + f * (b[key] - a[key])
    return None


def layer_mean(profile, key, top=2000.0):
    """Height-weighted (trapezoid) mean of `key` from the lowest level (2 m / 10 m) to `top` m AGL; None if the profile doesn't reach top."""
    top_val = _interp(profile, top, key)
    if top_val is None:
        return None
    pts = [(lv["z"], lv[key]) for lv in profile if lv["z"] < top] + [(top, top_val)]
    area = sum((z2 - z1) * (v1 + v2) / 2 for (z1, v1), (z2, v2) in zip(pts, pts[1:]))
    return area / (top - pts[0][0])


def snsq(profile, t2_c, rh2):
    """Snow squall parameter: Banacos, P. C., A. N. Loconto and G. A. DeVoir, 2014: Snow squalls: forecasting and hazard
    mitigation. J. Operational Meteor., 2 (12), 130-151, doi:10.15191/nwajom.2014.0212. Eq. (1), read from the rendered
    article page (PDF page 13), because the PDF text layer garbles it. Term by term, as implemented here:
      SNSQ = F_RH * F_THE * F_WIND, where
      F_RH   = (RHbar - 60 %) / 15 %,    RHbar = mean relative humidity, surface (2 m) to 2 km AGL (height-weighted, layer_mean);
      F_THE  = (4 K - dTHE) / 4 K,       dTHE  = theta_e at 2 km AGL minus theta_e at the surface (2 m), Bolton (1980);
      F_WIND = |Vbar| / 9 m s-1,         |Vbar| = magnitude of the mean vector wind, sqrt(ubar^2 + vbar^2), surface to 2 km AGL
                                         (the paper's symbol; ws8 ruling after ws12's check, heads-up #84, 31 Dec 2026);
      all layer means are height-weighted (trapezoid in z), surface (2 m) to 2 km AGL (layer_mean);
      SNSQ = 0 if F_RH < 0 or F_THE < 0 (either or both), and
      SNSQ = 0 where the 2 m wet-bulb temperature exceeds 1 C (Stull 2011 wet-bulb from 2 m T and RH).
    profile: ascending levels [{'z' (m AGL), 't_k', 'rh', 'p', 'u', 'v'}], first level at the surface (2 m). Returns None if incomplete."""
    if not profile or profile[0]["z"] > 10.0 or any(lv.get(k) is None for lv in profile for k in ("z", "t_k", "rh", "p", "u", "v")):
        return None
    if t2_c is None or rh2 is None:
        return None
    if wetbulb_stull(t2_c, rh2) > 1.0:
        return 0.0
    prof = [dict(lv, te=theta_e(lv["t_k"], lv["rh"], lv["p"])) for lv in profile]
    rh = layer_mean(prof, "rh")
    ubar, vbar = layer_mean(prof, "u"), layer_mean(prof, "v")
    spd = None if ubar is None or vbar is None else math.hypot(ubar, vbar)
    te2 = _interp(prof, 2000.0, "te")
    if rh is None or spd is None or te2 is None:
        return None
    f1 = (rh - 60.0) / 15.0
    f2 = (4.0 - (te2 - prof[0]["te"])) / 4.0
    if f1 < 0 or f2 < 0:
        return 0.0
    return f1 * f2 * (spd / 9.0)


def e6_features(p, profile):
    """HRRR point values -> E-6 features, or None if any is missing. p: {'gust' (m/s), 'csnow' (0/1), 't2_c', 'rh2'}."""
    if any(p.get(k) is None for k in ("gust", "csnow", "t2_c", "rh2")):
        return None
    s = snsq(profile, p["t2_c"], p["rh2"])
    if s is None:
        return None
    return {"gust": p["gust"], "csnow": float(p["csnow"]), "snsq": s}
