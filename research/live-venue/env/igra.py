"""Reader for IGRA v2 sounding files (research only, local).

IGRA v2 (US NWS stations) is CLEAR in ws11's register r6/r14; credit
Durre, I., et al. (2016), IGRA Version 2, NOAA NCEI, DOI:10.7289/V5X63K0Q.

Fixed-width format, from NCEI's IGRA v2 format description:
header  '#' ID(2-12) YEAR(14-17) MONTH(19-20) DAY(22-23) HOUR(25-26)
        RELTIME(28-31) NUMLEV(33-36) ... LAT(56-62, 1e-4 deg) LON(64-71, 1e-4 deg)
level   LVLTYP1(1) LVLTYP2(2) ETIME(4-8) PRESS(10-15, Pa) PFLAG(16)
        GPH(17-21, m) ZFLAG(22) TEMP(23-27, 0.1 C) TFLAG(28) RH(29-33, 0.1 %)
        DPDP(35-39, 0.1 C) WDIR(41-45, deg) WSPD(47-51, 0.1 m/s)
Missing values are -9999 and -8888. Columns below are 1-based as documented.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import datetime, timezone

MISSING = {-9999, -8888}


def _f(line: str, a: int, b: int):
    s = line[a - 1:b].strip()
    if not s:
        return None
    v = int(s)
    return None if v in MISSING else v


@dataclass
class Sounding:
    station: str
    time: datetime          # nominal time (YEAR MONTH DAY HOUR), UTC
    lat: float
    lon: float
    levels: list = field(default_factory=list)  # dicts: p_hpa, z_m, t_c, td_c, u, v, surface

    def thermo(self):
        """Levels with pressure, height, temperature and dewpoint, surface first, pressure decreasing."""
        L = [x for x in self.levels if None not in (x["p_hpa"], x["z_m"], x["t_c"], x["td_c"])]
        L.sort(key=lambda x: -x["p_hpa"])
        out = []
        for x in L:  # drop repeated or non-decreasing pressures
            if not out or x["p_hpa"] < out[-1]["p_hpa"]:
                out.append(x)
        return out

    def profile(self, top_hpa=100.0):
        """Arrays for features(): levels with p, T and Td, surface first, down to top_hpa.

        Height and wind are often reported on other levels than temperature, so
        both are interpolated in log-pressure from the levels that carry them.
        Returns None when there is no surface level or fewer than 2 heights or winds.
        """
        import numpy as np
        L = sorted((x for x in self.levels if x["p_hpa"] is not None), key=lambda x: -x["p_hpa"])
        sfc = [x for x in L if x["surface"]]
        if not sfc:
            return None
        psfc = sfc[0]["p_hpa"]
        L = [x for x in L if x["p_hpa"] <= psfc]
        th = [x for x in L if x["t_c"] is not None and x["td_c"] is not None and x["p_hpa"] >= top_hpa]
        zk = [x for x in L if x["z_m"] is not None]
        wk = [x for x in L if x["u"] is not None]
        if len(zk) < 2 or len(wk) < 2 or not th or th[0]["p_hpa"] != psfc:
            return None
        out, last = {k: [] for k in ("p_hpa", "z_msl_m", "t_c", "td_c", "u", "v")}, None
        for x in th:
            if last is not None and x["p_hpa"] >= last:
                continue
            last = x["p_hpa"]
            lp = -np.log(x["p_hpa"])
            out["p_hpa"].append(x["p_hpa"]); out["t_c"].append(x["t_c"]); out["td_c"].append(x["td_c"])
            out["z_msl_m"].append(float(np.interp(lp, [-np.log(y["p_hpa"]) for y in zk], [y["z_m"] for y in zk])))
            for c in ("u", "v"):
                out[c].append(float(np.interp(lp, [-np.log(y["p_hpa"]) for y in wk], [y[c] for y in wk])))
        return {k: np.array(v) for k, v in out.items()}


def parse(text: str) -> list[Sounding]:
    out, cur = [], None
    for line in text.splitlines():
        if not line.strip():
            continue
        if line.startswith("#"):
            hour = _f(line, 25, 26)
            if hour is None or hour == 99:
                cur = None  # no nominal hour: cannot be matched to a model cycle
                continue
            cur = Sounding(
                station=line[1:12].strip(),
                time=datetime(_f(line, 14, 17), _f(line, 19, 20), _f(line, 22, 23), hour, tzinfo=timezone.utc),
                lat=_f(line, 56, 62) / 1e4, lon=_f(line, 64, 71) / 1e4)
            out.append(cur)
            continue
        if cur is None:
            continue
        p, z, t = _f(line, 10, 15), _f(line, 17, 21), _f(line, 23, 27)
        dpd, wd, ws = _f(line, 35, 39), _f(line, 41, 45), _f(line, 47, 51)
        lvl = {"p_hpa": None if p is None else p / 100.0, "z_m": z,
               "t_c": None if t is None else t / 10.0,
               "td_c": None if (t is None or dpd is None) else (t - dpd) / 10.0,
               "u": None, "v": None, "surface": line[1] == "1"}
        if wd is not None and ws is not None:
            spd, d = ws / 10.0, math.radians(wd)
            lvl["u"], lvl["v"] = -spd * math.sin(d), -spd * math.cos(d)
        cur.levels.append(lvl)
    return out
