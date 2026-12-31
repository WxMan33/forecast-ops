"""E-5 / E-6 winter research cards: engine, features and labels on synthetic fixtures only. No data is read."""
import math
import os
import sys

import importlib.util  # noqa: E402


def _load(name):
    """Load by file path, so neither sys.path order nor an installed package of the same name matters (ws12, M-14 item 10)."""
    spec = importlib.util.spec_from_file_location("wintercards_" + name, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools", "wintercards", name + ".py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


K = _load("cardkit")
W = _load("winterfeatures")

FAILS = []


def check(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        FAILS.append(name)


# leak-proof run choice
files = [(0, 600, 70), (60, 600, 130), (120, 600, 200), (180, 600, 250)]
check("run: the latest run published by the issue time", K.choose_run(files, 600, 190) == (60, 600, 130))
check("run: a run published one minute late is not used", K.choose_run(files, 600, 199) == (60, 600, 130) and K.choose_run(files, 600, 200) == (120, 600, 200))
check("run: nothing published -> None", K.choose_run(files, 600, 69) is None)
check("run: other valid times ignored", K.choose_run(files, 660, 1000) is None)

# engine
units = K.synthetic(W.E5_BASE, W.E5_CAND, signal=1.0, seed=3)
try:
    K.cross_validate(units + [dict(units[0], split="holdout_chrono")], W.E5_BASE)
    check("cv: refuses holdout units", False)
except ValueError:
    check("cv: refuses holdout units", True)
try:
    K.evaluate(units, ("lv", "dpd"), ("lv", "dpd"))
    check("evaluate: refuses a non-nested pair", False)
except ValueError:
    check("evaluate: refuses a non-nested pair", True)
r = K.evaluate(units, W.E5_BASE, W.E5_CAND, reps=400)
check("evaluate: a real signal in the added features passes", r["pass"] and r["ci"][1] < 0)
ok, fp, _ = K.null_check(W.E5_BASE, W.E5_CAND)
check("null check E-5 shape: at most 1 false pass in 10", ok)
ok, fp, _ = K.null_check(W.E6_BASE, W.E6_CAND)
check("null check E-6 shape: at most 1 false pass in 10", ok)
few = K.synthetic(W.E6_BASE, W.E6_CAND, n_cases=6, signal=2.0, seed=4)
check("power floor: 6 cases can never pass", K.evaluate(few, W.E6_BASE, W.E6_CAND, reps=200)["decision"] == "underpowered")
check("power floor: 19 positives fails, 20 over 8 cases passes",
      not K.power_floor([{"y": 1, "case": i % 8} for i in range(19)]) and K.power_floor([{"y": 1, "case": i % 8} for i in range(20)]))
pf = K.pod_far([({"y": 1}, 0.9), ({"y": 1}, 0.2), ({"y": 0}, 0.7), ({"y": 0}, 0.1)])
check("pod/far at 0.5", pf == (0.5, 0.5))
b = [({"cluster": 0, "case": 0, "id": i, "y": 0}, 0.5) for i in range(3)]
c = [({"cluster": 0, "case": 0, "id": i, "y": 0}, 0.1) for i in range(3)]
lo, hi = K.cluster_bootstrap_diff(b, c, reps=100)
check("bootstrap: one cluster -> exact difference", abs(lo - (0.01 - 0.25)) < 1e-12 and lo == hi)


rows = [{"a": float(i)} for i in range(40)]
yy = [int(i >= 20) for i in range(40)]
check("logistic: smaller C shrinks the weight (L2)", abs(K.fit_logistic(rows, yy, ("a",), c=0.01)["w"][0]) < abs(K.fit_logistic(rows, yy, ("a",))["w"][0]))

# revision 2 engine fixes (as E-7 revision 2, ws12 8260145590)
b0 = K.cross_validate(units, W.E5_BASE)
c0 = K.cross_validate(units, W.E5_CAND)
try:
    K.cluster_bootstrap_diff([(dict(u, id=None), p) for u, p in b0], [(dict(u, id=None), p) for u, p in c0], reps=50)
    check("r2: duplicate unit keys are refused", False)
except ValueError:
    check("r2: duplicate unit keys are refused", True)
try:
    K.cluster_bootstrap_diff(b0, c0[1:], reps=50)
    check("r2: baseline and candidate must cover the same units", False)
except ValueError:
    check("r2: baseline and candidate must cover the same units", True)
mfit = K.fit_logistic([u["x"] for u in units], [u["y"] for u in units], W.E5_CAND)
check("r2: the fit converges (gradient ~0, iterations recorded)", mfit["grad_max"] < 1e-8 and mfit["iterations"] >= 1)
try:
    K.fit_logistic([u["x"] for u in units], [u["y"] for u in units], W.E5_CAND, max_iter=1)
    check("r2: a fit that doesn't converge is refused", False)
except RuntimeError:
    check("r2: a fit that doesn't converge is refused", True)
import math as _m  # noqa: E402
_rows, _yy, _nm = [u["x"] for u in units], [u["y"] for u in units], W.E5_CAND
for _c in (1.0, 0.01):
    _f = K.fit_logistic(_rows, _yy, _nm, c=_c)
    _z = [[(r[n] - mu) / sd for n, mu, sd in zip(_nm, _f["mu"], _f["sd"])] for r in _rows]
    _p = [1 / (1 + _m.exp(-(_f["b"] + sum(w * x for w, x in zip(_f["w"], zz))))) for zz in _z]
    _N = len(_rows)
    _g0 = sum(pp - yv for pp, yv in zip(_p, _yy)) / _N
    _gw = [sum((pp - yv) * zz[j] for pp, yv, zz in zip(_p, _yy, _z)) / _N + _f["w"][j] / (_c * _N) for j in range(len(_nm))]
    check("r2: optimality checked independently at C=%g (intercept unpenalised, weights penalised 1/(C n))" % _c, abs(_g0) < 1e-7 and max(map(abs, _gw)) < 1e-7)
check("r2: the exact Newton Hessian converges in a few steps even when strongly penalised (C=0.001)",
      K.fit_logistic(_rows, _yy, _nm, c=0.001)["iterations"] <= 10)
import random  # noqa: E402
_r = random.Random(5)
_n, _k = _r.choice([4, 6, 8, 12]), _r.choice([1, 2, 3])
_rows = [{"a%d" % j: _r.choice([_r.gauss(0, 1), _r.gauss(0, 1) * 50]) for j in range(_k)} for _ in range(_n)]
_y = [_r.randint(0, 1) for _ in _rows]
_c = _r.choice([1.0, 1e3, 1e6])
try:
    K.fit_logistic(_rows, _y, tuple("a%d" % j for j in range(_k)), c=_c)
    check("r2: near-separable data with a weak penalty still converges (step halving)", True)
except RuntimeError:
    check("r2: near-separable data with a weak penalty still converges (step halving)", False)
_solve0 = K._solve
_nr, _ny = [u["x"] for u in units], [u["y"] for u in units]
K._solve = lambda h, g: [-x for x in _solve0(h, g)]  # an uphill step: the line search must refuse it, not accept it
try:
    K.fit_logistic(_nr, _ny, W.E5_CAND)
    check("r2 nit 1: a failed line search raises instead of accepting a step that raises the loss", False)
except RuntimeError as e:
    check("r2 nit 1: a failed line search raises instead of accepting a step that raises the loss", "line search" in str(e))
K._solve = lambda h, g: [0.0] * len(g)  # a vanishing step far from the optimum must not count as converged
try:
    K.fit_logistic(_nr, _ny, W.E5_CAND)
    check("r2 nit 2: a vanishing step with a large gradient raises", False)
except RuntimeError:
    check("r2 nit 2: a vanishing step with a large gradient raises", True)
K._solve = _solve0
_pf = K.power_floor
K.power_floor = lambda *a, **kw: False
check("r2: null_check fails if any dataset is underpowered", not K.null_check(W.E5_BASE, W.E5_CAND, n=2)[0])
K.power_floor = _pf

# E-5 label
def hour(vis=0.25, tf=25, pid="NP", fog_minutes=60, n=60):
    m = {t: {"vis": 10.0, "tf": tf, "pid": pid} for t in range(n)}
    for t in range(fog_minutes):
        m[t]["vis"] = vis
    return m


check("E-5 label: 60 freezing-fog minutes -> 1", W.fzfg_hour_label(hour(), 0) == 1)
check("E-5 label: 30 minutes is enough", W.fzfg_hour_label(hour(fog_minutes=30), 0) == 1)
check("E-5 label: 29 minutes -> 0", W.fzfg_hour_label(hour(fog_minutes=29), 0) == 0)
check("E-5 label: above freezing -> 0", W.fzfg_hour_label(hour(tf=33), 0) == 0)
check("E-5 label: fog with snow -> no label (unreliable)", W.fzfg_hour_label(hour(pid="S"), 0) is None)
m = hour()
for t in (10, 11, 12):
    m[t]["vis"] = None
check("E-5 label: an incomplete hour -> no label", W.fzfg_hour_label(m, 0) is None)
check("E-5 label: 5/8 SM is not fog", W.fzfg_hour_label(hour(vis=0.625), 0) == 0)

# E-5 features
f = W.e5_features({"vis_m": 400.0, "t2_c": -3.0, "d2_c": -3.5, "u10": 3.0, "v10": 4.0})
check("E-5 features: ln(vis+0.1), dpd, wind", abs(f["lv"] - math.log(400 / 1609.344 + 0.1)) < 1e-12 and abs(f["dpd"] - 0.5) < 1e-12 and f["w10"] == 5.0)
check("E-5 features: visibility capped at 10 SM", W.e5_features({"vis_m": 24000.0, "t2_c": 0, "d2_c": 0, "u10": 0, "v10": 0})["lv"] == math.log(10.1))
check("E-5 features: missing field -> no unit", W.e5_features({"vis_m": 400.0, "t2_c": -3.0, "d2_c": None, "u10": 0, "v10": 0}) is None)

# E-6 label
check("E-6 label: a squall starting in the hour -> 1", W.squall_hour_label([125], True, 120) == 1)
check("E-6 label: none, complete window -> 0", W.squall_hour_label([125], True, 180) == 0)
check("E-6 label: none, incomplete window -> no label", W.squall_hour_label([], False, 180) is None)
check("E-6 label: a squall at the next hour's first minute is not this hour", W.squall_hour_label([180], True, 120) == 0)

# thermodynamics
check("theta_e: saturated at 1000 hPa is about T + L r / cp (0 C -> ~283 K; 20 C -> ~335 K)", 282 < W.theta_e(273.15, 100.0, 1000.0) < 285 and 330 < W.theta_e(293.15, 100.0, 1000.0) < 340)
check("theta_e: dry air equals theta", abs(W.theta_e(280.0, 0.0001, 850.0) - 280.0 * (1000 / 850) ** 0.2854) < 0.01)
check("theta_e: Bolton eq. 43 pinned at 280 K, 80%, 850 hPa (regression value; formula checked by hand)", abs(W.theta_e(280.0, 80.0, 850.0) - 310.477873) < 1e-5)
check("wet-bulb: Stull's worked example 20 C, 50% -> 13.7 C", abs(W.wetbulb_stull(20.0, 50.0) - 13.7) < 0.05)
prof = [{"z": 0.0, "v": 1.0}, {"z": 1000.0, "v": 3.0}, {"z": 3000.0, "v": 7.0}]
check("layer mean: trapezoid to 2 km with interpolation", abs(W.layer_mean(prof, "v") - ((1000 * 2 + 1000 * 4) / 2000)) < 1e-12)
prof10 = [{"z": 10.0, "v": 1.0}, {"z": 2010.0, "v": 3.0}]
check("layer mean: divides by the depth from the lowest level", abs(W.layer_mean(prof10, "v") - 1.995) < 1e-12)
check("layer mean: a profile short of 2 km -> None", W.layer_mean(prof[:2], "v") is None)


def sounding(rh=95.0, dte=0.0, wind=9.0, t_sfc=268.0):
    out = []
    for z, p in ((0.0, 1000.0), (500.0, 943.0), (1000.0, 890.0), (1500.0, 840.0), (2000.0, 793.0), (2500.0, 748.0)):
        out.append({"z": z, "p": p, "rh": rh, "u": wind, "v": 0.0, "t_k": t_sfc - 0.0098 * z})
    base = W.theta_e(out[0]["t_k"], rh, out[0]["p"])
    for lv in out[1:]:  # adjust temperature so theta_e(2 km) - theta_e(sfc) is close to dte
        lo, hi = 200.0, 320.0
        target = base + dte * lv["z"] / 2000.0
        for _ in range(60):
            mid = (lo + hi) / 2
            if W.theta_e(mid, rh, lv["p"]) < target:
                lo = mid
            else:
                hi = mid
        lv["t_k"] = (lo + hi) / 2
    return out


s = W.snsq(sounding(rh=75.0, dte=0.0, wind=9.0), -5.0, 90.0)
check("snsq: RH 75%, neutral theta_e, 9 m/s -> 1.0", abs(s - 1.0) < 0.02)
s = W.snsq(sounding(rh=90.0, dte=-4.0, wind=18.0), -5.0, 90.0)
check("snsq: RH 90%, theta_e falling 4 K, 18 m/s -> 2 * 2 * 2 = 8", abs(s - 8.0) < 0.1)
check("snsq: RH below 60% -> 0", W.snsq(sounding(rh=55.0), -5.0, 90.0) == 0.0)
check("snsq: stable (theta_e rising > 4 K) -> 0", W.snsq(sounding(dte=5.0), -5.0, 90.0) == 0.0)
check("snsq: wet-bulb above 1 C -> 0", W.snsq(sounding(), 3.0, 95.0) == 0.0)
check("snsq: missing level value -> None", W.snsq([dict(lv, rh=None) if i == 2 else lv for i, lv in enumerate(sounding())], -5.0, 90.0) is None)
check("snsq: profile not starting at the surface -> None", W.snsq(sounding()[1:], -5.0, 90.0) is None)
veer = sounding(rh=75.0, dte=0.0, wind=9.0)
for lv in veer:  # 9 m/s everywhere, direction veering 90 degrees through 0-2 km (westerly at the surface, northerly at 2 km)
    ang = math.radians(90.0 * min(lv["z"], 2000.0) / 2000.0)
    lv["u"], lv["v"] = 9.0 * math.cos(ang), -9.0 * math.sin(ang)
s_veer = W.snsq(veer, -5.0, 90.0)
um, vm = W.layer_mean(veer, "u"), W.layer_mean(veer, "v")
check("r2 ws8 ruling: SNSQ uses |mean vector wind| (a 90-degree veer gives less than the mean speed)",
      abs(s_veer - math.hypot(um, vm) / 9.0) < 0.02 and s_veer < 0.95)
f = W.e6_features({"gust": 15.0, "csnow": 1, "t2_c": -5.0, "rh2": 90.0}, sounding(rh=75.0, wind=9.0))
check("E-6 features: gust, csnow, snsq", f["gust"] == 15.0 and f["csnow"] == 1.0 and abs(f["snsq"] - 1.0) < 0.02)
check("E-6 features: missing gust -> no unit", W.e6_features({"gust": None, "csnow": 1, "t2_c": -5.0, "rh2": 90.0}, sounding()) is None)

print("%d failed" % len(FAILS))
sys.exit(1 if FAILS else 0)
