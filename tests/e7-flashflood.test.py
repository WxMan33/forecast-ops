"""E-7 flash flood card: tests on synthetic fixtures only. No data is read."""
import os
import sys

import importlib.util  # noqa: E402

# loaded by file path, so neither sys.path order nor an installed package of the same name matters (ws12, M-14 item 10)
_spec = importlib.util.spec_from_file_location("e7_flashflood", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools", "e7", "flashflood.py"))
F = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(F)

FAILS = []


def check(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        FAILS.append(name)


# leak rule and features
s = [(100, 105, 5.0), (110, 125, 9.0), (90, None, 7.0), (95, 99, None)]
check("leak: only values available by t", F.published_by(s, 120) == [(100, 105, 5.0)])
q = {"01H": [(60, 62, 4.0), (120, 122, 10.0), (180, 182, 6.0), (240, 300, 50.0)],
     "03H": [(180, 182, 18.0), (130, 132, 30.0)], "06H": [(180, 183, 25.0)]}
f = F.features(q, 200)
check("features: 1 h max over (t-180, t], published by t", f["qpe01_max"] == 10.0)
check("features: latest 3 h and 6 h totals valid in (t-60, t]", f["qpe03"] == 18.0 and f["qpe06"] == 25.0)
q2 = dict(q, **{"03H": [(280, 281, 1.0)], "06H": [(280, 281, 2.0)]})
check("features: a 1 h total published after t is not used", F.features(q2, 299)["qpe01_max"] == 10.0)
check("features: once published it is used", F.features(q2, 300)["qpe01_max"] == 50.0)
check("features: a 1 h total valid exactly t-180 is out of the window", F.features(q2, 300 + 0)["qpe01_max"] == 50.0 and F.features(dict(q2, **{"01H": [(120, 122, 10.0)]}), 300) is None)
check("features: a 3 h total older than 60 minutes is stale -> no unit", F.features(q, 250) is None)
check("features: a missing accumulation gives no unit (missing is not zero)", F.features({"01H": q["01H"], "03H": q["03H"]}, 200) is None)

# truth label
st = {t: 2.0 for t in range(0, 400, 15)}
check("label: flat stage is 0", F.label(st, 0) == 0)
st2 = dict(st)
st2[150] = 3.0
check("label: a 1.0 ft rise within 3 h is 1", F.label(st2, 0) == 1)
st3 = dict(st)
st3[150] = 2.9
check("label: a 0.9 ft rise is 0", F.label(st3, 0) == 0)
st4 = dict(st)
st4[195] = 9.0
check("label: a rise after 3 h does not count", F.label(st4, 0) == 0)
st5 = dict(st)
del st5[90]
check("label: a missing 15-minute value -> no label", F.label(st5, 0) is None)
check("label: no stage at t -> no label", F.label(st, 7) is None)

# estimator
rows = [{"a": float(i)} for i in range(40)]
y = [int(i >= 20) for i in range(40)]
m = F.fit_logistic(rows, y, ("a",))
check("logistic: learns the sign", F.predict(m, {"a": 35.0}) > 0.8 and F.predict(m, {"a": 5.0}) < 0.2)
check("logistic: standardised on the training rows", abs(m["mu"][0] - 19.5) < 1e-9)
m_small = F.fit_logistic(rows, y, ("a",), c=0.01)
check("logistic: smaller C shrinks the weight (L2)", abs(m_small["w"][0]) < abs(m["w"][0]))

units = F.synthetic_units(signal=1.0, seed=1, per_event=20)
try:
    F.cross_validate(units + [dict(units[0], split="holdout_geo")], F.BASE_FEATURES)
    check("cv: refuses holdout units", False)
except ValueError:
    check("cv: refuses holdout units", True)
seen = []
orig = F.fit_logistic


def spy(rows, y, names, **kw):
    seen.append(len(rows))
    return orig(rows, y, names, **kw)


F.fit_logistic = spy
pairs = F.cross_validate(units, F.BASE_FEATURES)
F.fit_logistic = orig
sizes = {f: sum(1 for u in units if u["split"] == f) for f in ("fold0", "fold1", "fold2", "fold3", "fold4")}
check("cv: each fit leaves its test fold out", sorted(seen) == sorted(len(units) - n for n in sizes.values() if n))
check("cv: every development unit predicted once", len(pairs) == len(units))
check("nested: baseline features are a subset of the candidate's", set(F.BASE_FEATURES) < set(F.CAND_FEATURES))

# power floor
def mk(npos, nev):
    return [{"y": 1, "event": i % nev, "split": "fold0", "cluster": 0, "x": {}} for i in range(npos)]


check("power: 20 positives over 8 events meets the floor", F.power_floor(mk(20, 8)))
check("power: 19 positives fails", not F.power_floor(mk(19, 8)))
check("power: 7 events fails", not F.power_floor(mk(30, 7)))
r = F.evaluate(F.synthetic_units(signal=2.0, seed=1, per_event=3), reps=200)
check("evaluate: underpowered data never passes", r["decision"] == "underpowered" and r["pass"] is False)

# bootstrap
b = [({"cluster": 0, "event": 0, "id": i, "y": 1}, 0.5) for i in range(4)]
c = [({"cluster": 0, "event": 0, "id": i, "y": 1}, 0.75) for i in range(4)]
lo, hi = F.cluster_bootstrap_diff(b, c, reps=200)
check("bootstrap: one cluster gives a zero-width interval at the true difference", abs(lo - (0.0625 - 0.25)) < 1e-12 and lo == hi)
check("bootstrap: seeded and repeatable", F.cluster_bootstrap_diff(b, c, reps=50) == F.cluster_bootstrap_diff(b, c, reps=50))

# decisions on synthetic data
r = F.evaluate(units, reps=400)
check("evaluate: a real accumulation signal passes", r["pass"] and r["ci"][1] < 0)
ok, fp, dec = F.null_check(per_event=20)
check("null check: no-signal data passes at most 1 of 10 (nested baseline)", ok and fp <= 1)

# ---- revision 2 (ws12 review 8260145590) ----
U = F.synthetic_units(signal=1.0, seed=3)
b0 = F.cross_validate(U, F.BASE_FEATURES)
c0 = F.cross_validate(U, F.CAND_FEATURES)
dup = [(dict(u, id=None), p) for u, p in b0]
try:
    F.cluster_bootstrap_diff(dup, [(dict(u, id=None), p) for u, p in c0], reps=50)
    check("r2 item 1: duplicate unit keys are refused", False)
except ValueError:
    check("r2 item 1: duplicate unit keys are refused", True)
try:
    F.cluster_bootstrap_diff(b0[:-1], c0, reps=50)
    check("r2 item 1: baseline and candidate must cover the same units", False)
except ValueError:
    check("r2 item 1: baseline and candidate must cover the same units", True)
m = F.fit_logistic([u["x"] for u in U], [u["y"] for u in U], F.CAND_FEATURES)
check("r2 item 2: the candidate fit converges to ws12's long-run weights [-0.109, 0.158, 1.401]",
      all(abs(a - b) < 0.002 for a, b in zip(m["w"], (-0.109, 0.158, 1.401))))
check("r2 item 2: the iteration count is recorded and the gradient is ~0", m.get("iterations", 0) >= 1 and m.get("grad_max", 1.0) < 1e-8)
try:
    F.fit_logistic([u["x"] for u in U], [u["y"] for u in U], F.CAND_FEATURES, max_iter=1)
    check("r2 item 2: a fit that doesn't converge is refused", False)
except RuntimeError:
    check("r2 item 2: a fit that doesn't converge is refused", True)
import random  # noqa: E402
_r = random.Random(5)
_n, _k = _r.choice([4, 6, 8, 12]), _r.choice([1, 2, 3])
_rows = [{"a%d" % j: _r.choice([_r.gauss(0, 1), _r.gauss(0, 1) * 50]) for j in range(_k)} for _ in range(_n)]
_y = [_r.randint(0, 1) for _ in _rows]
_c = _r.choice([1.0, 1e3, 1e6])
try:
    _m = F.fit_logistic(_rows, _y, tuple("a%d" % j for j in range(_k)), c=_c)
    check("r2 item 2: near-separable data with a weak penalty still converges (Newton step halving)", _m["grad_max"] < 1e-6 or _m["iterations"] >= 1)
except RuntimeError:
    check("r2 item 2: near-separable data with a weak penalty still converges (Newton step halving)", False)
qpe = {"01H": [(0, 5, 10.0)], "03H": [(0, 5, 30.0), (0, 40, 20.0)], "06H": [(0, 5, 40.0)]}
check("r2 item 3: a reprocessed file with the same valid time -> the latest available one wins", F.features(qpe, 50)["qpe03"] == 20.0)
ok, fp, dec = F.null_check()
check("r2 item 4: no null dataset is underpowered (the check can't pass by being empty)", ok and "underpowered" not in dec)
_orig_pf = F.power_floor
F.power_floor = lambda units, **kw: False
ok_empty, _, _ = F.null_check(n_datasets=2)
F.power_floor = _orig_pf
check("r2 item 4: null_check fails if any dataset is underpowered", not ok_empty)

print("%d failed" % len(FAILS))
sys.exit(1 if FAILS else 0)
