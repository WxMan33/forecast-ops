"""M-4: RAP analysis (f00) against IGRA radiosondes at US stations.

This is a pipeline check, not a skill score: RAP assimilates these same
soundings, so small differences are expected and large ones point at a bug
in our reading (units, wind rotation, level handling, features).

Run only after `tools/licence/preflight.py check --strict-env` allowed the
manifest naming every file.  Usage:
  python -I raob_check.py RAP_DIR IGRA_TXT_DIR OUT.json
"""
from __future__ import annotations

import json
import re
import statistics as st
import sys
import warnings
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from metpy.units import units

sys.path.insert(0, str(Path(__file__).resolve().parent))
from igra import parse  # noqa: E402
from envprofile import features  # noqa: E402
from rap import point_profile  # noqa: E402

LEVELS = (850, 700, 500, 300)
FEATURES = ("mucape", "pw_mm", "freezing_level_m", "lapse_700_500", "lapse_0_3km",
            "shear_0_1km", "shear_0_6km", "lcl_m")


def at(pr, p_hpa, key):
    p = pr["p_hpa"]
    if p_hpa > p[0] or p_hpa < p[-1]:
        return None
    return float(np.interp(-np.log(p_hpa), -np.log(p), pr[key]))


def feats(pr):
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        f = features(pr["p_hpa"] * units.hPa, pr["z_msl_m"] * units.m, pr["t_c"] * units.degC,
                     pr["td_c"] * units.degC, pr["u"] * units("m/s"), pr["v"] * units("m/s"))
    out = {}
    for k in FEATURES:
        v = f.get(k)
        if isinstance(v, list):           # shear vectors -> magnitude
            v = float(np.hypot(*v))
        out[k] = v
    return out


def main(rap_dir, igra_dir, out_path):
    sondes = {}
    for f in sorted(Path(igra_dir).glob("*-data.txt")):
        for s in parse(f.read_text()):
            sondes[(s.station, s.time)] = s
    stations = sorted({k[0] for k in sondes})
    diffs, rows = {}, []
    for g in sorted(Path(rap_dir).glob("rap.*_rap.t*z.awp130pgrbf00.grib2")):
        m = re.search(r"rap\.(\d{8})_rap\.t(\d\d)z", g.name)
        t = datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H").replace(tzinfo=timezone.utc)
        for sid in stations:
            s = sondes.get((sid, t))
            if s is None:
                rows.append({"station": sid, "time": t.isoformat(), "status": "no sounding"})
                continue
            ob = s.profile()
            if ob is None:
                rows.append({"station": sid, "time": t.isoformat(), "status": "incomplete sounding"})
                continue
            md = point_profile(str(g), s.lat, s.lon)
            row = {"station": sid, "time": t.isoformat(), "status": "ok", "grid_km": round(md["meta"]["dist_km"], 1)}
            for lev in LEVELS:
                for key, name in (("t_c", "T"), ("td_c", "Td"), ("u", "u"), ("v", "v"), ("z_msl_m", "z")):
                    a, b = at(md, lev, key), at(ob, lev, key)
                    if a is not None and b is not None:
                        diffs.setdefault(f"{name}{lev}", []).append(a - b)
                a = [at(md, lev, "u"), at(md, lev, "v")]; b = [at(ob, lev, "u"), at(ob, lev, "v")]
                if None not in a + b and np.hypot(*b) >= 5:
                    da = (np.degrees(np.arctan2(-a[0], -a[1])) - np.degrees(np.arctan2(-b[0], -b[1])) + 180) % 360 - 180
                    diffs.setdefault(f"dir{lev}", []).append(float(da))
            fm, fo = feats(md), feats(ob)
            for k in FEATURES:
                if fm[k] is not None and fo[k] is not None:
                    diffs.setdefault(k, []).append(fm[k] - fo[k])
            rows.append(row)
    summ = {k: {"n": len(v), "mean": round(st.mean(v), 2), "mae": round(st.mean(abs(x) for x in v), 2),
                "p95_abs": round(float(np.percentile(np.abs(v), 95)), 2)} for k, v in sorted(diffs.items())}
    res = {"cases_ok": sum(r["status"] == "ok" for r in rows),
           "cases_skipped": {s: sum(r["status"] == s for r in rows) for s in ("no sounding", "incomplete sounding")},
           "stations": stations, "summary": summ}
    Path(out_path).write_text(json.dumps(res, indent=1))
    return res


if __name__ == "__main__":
    r = main(*sys.argv[1:4])
    print(json.dumps({k: r[k] for k in ("cases_ok", "cases_skipped", "stations")}))
    for k, v in r["summary"].items():
        print(f"{k:18s} n={v['n']:3d} mean={v['mean']:8.2f} mae={v['mae']:8.2f} p95={v['p95_abs']:8.2f}")
