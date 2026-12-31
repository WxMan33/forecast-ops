"""Shared engine for the winter research cards E-5 and E-6: leak-proof run choice, a nested L2 logistic, development-fold
cross-validation (holdouts refused), Brier, cluster bootstrap, power floor, and a no-signal null check.
Standard library only; no network and no data. It follows E-7's design (#84 8259963551) and ws14's nested-baseline lesson (8259824361).
"""
import math
import random

FOLDS = ("fold0", "fold1", "fold2", "fold3", "fold4")


def choose_run(files, valid, issue):
    """Published-by-t: the latest model run whose file for `valid` was available (LastModified) by `issue`.
    files: [(init, valid, available)], minutes. Returns the chosen (init, valid, available) or None."""
    ok = [f for f in files if f[1] == valid and f[2] is not None and f[2] <= issue and f[0] <= issue]
    return max(ok, key=lambda f: (f[0], f[2])) if ok else None


def fit_logistic(rows, y, names, c=1.0, iters=400, lr=0.5):
    """L2 logistic (penalty on weights, not the intercept), features standardised on the training rows only."""
    n, k = len(rows), len(names)
    mu = [sum(r[nm] for r in rows) / n for nm in names]
    sd = [math.sqrt(sum((r[nm] - m) ** 2 for r in rows) / n) or 1.0 for nm, m in zip(names, mu)]
    xs = [[(r[nm] - m) / s for nm, m, s in zip(names, mu, sd)] for r in rows]
    w, b, lam = [0.0] * k, 0.0, 1.0 / (c * n)
    for _ in range(iters):
        gw, gb = [0.0] * k, 0.0
        for x, yy in zip(xs, y):
            z = b + sum(wi * xi for wi, xi in zip(w, x))
            e = 1.0 / (1.0 + math.exp(-max(-30.0, min(30.0, z)))) - yy
            gb += e
            for j in range(k):
                gw[j] += e * x[j]
        b -= lr * gb / n
        w = [wi - lr * (g / n + lam * wi) for wi, g in zip(w, gw)]
    return {"names": names, "mu": mu, "sd": sd, "w": w, "b": b}


def predict(model, row):
    z = model["b"] + sum(wi * (row[n] - m) / s for wi, n, m, s in zip(model["w"], model["names"], model["mu"], model["sd"]))
    return 1.0 / (1.0 + math.exp(-max(-30.0, min(30.0, z))))


def cross_validate(units, names):
    """Fit on four development folds, predict the fifth. Any holdout or unknown split raises."""
    if any(u["split"] not in FOLDS for u in units):
        raise ValueError("holdout or unknown split passed to development cross-validation")
    out = []
    for f in FOLDS:
        train = [u for u in units if u["split"] != f]
        test = [u for u in units if u["split"] == f]
        if not test:
            continue
        if len({u["y"] for u in train}) < 2:
            base = sum(u["y"] for u in train) / len(train) if train else 0.5
            out += [(u, base) for u in test]
            continue
        model = fit_logistic([u["x"] for u in train], [u["y"] for u in train], names)
        out += [(u, predict(model, u["x"])) for u in test]
    return out


def brier(pairs):
    return sum((p - u["y"]) ** 2 for u, p in pairs) / len(pairs)


def cluster_bootstrap_diff(base_pairs, cand_pairs, reps=2000, seed=20261231):
    """95% interval of Brier(candidate) - Brier(baseline), resampling whole clusters."""
    key = lambda u: (u["cluster"], u["case"], u["id"])
    bmap = {key(u): p for u, p in base_pairs}
    cl = {}
    for u, p in cand_pairs:
        cl.setdefault(u["cluster"], []).append(((p - u["y"]) ** 2, (bmap[key(u)] - u["y"]) ** 2))
    ids = sorted(cl)
    rng = random.Random(seed)
    diffs = []
    for _ in range(reps):
        s, n = 0.0, 0
        for _ in ids:
            for c2, b2 in cl[rng.choice(ids)]:
                s += c2 - b2
                n += 1
        diffs.append(s / n)
    diffs.sort()
    return diffs[int(0.025 * reps)], diffs[int(0.975 * reps) - 1]


def power_floor(units, min_pos=20, min_cases=8):
    pos = [u for u in units if u["y"] == 1]
    return len(pos) >= min_pos and len({u["case"] for u in pos}) >= min_cases


def evaluate(units, base, cand, reps=2000, seed=20261231, min_pos=20, min_cases=8):
    """Pass = power floor met AND the upper end of the 95% cluster-bootstrap interval of the Brier difference < 0."""
    if not set(base) < set(cand):
        raise ValueError("baseline features must be a strict subset of the candidate's (nested)")
    if not power_floor(units, min_pos, min_cases):
        return {"decision": "underpowered", "pass": False}
    b, c = cross_validate(units, base), cross_validate(units, cand)
    lo, hi = cluster_bootstrap_diff(b, c, reps=reps, seed=seed)
    return {"decision": "pass" if hi < 0 else "fail", "pass": hi < 0, "brier_base": brier(b), "brier_cand": brier(c), "ci": (lo, hi)}


def pod_far(pairs, thr=0.5):
    hits = sum(1 for u, p in pairs if p >= thr and u["y"] == 1)
    miss = sum(1 for u, p in pairs if p < thr and u["y"] == 1)
    fa = sum(1 for u, p in pairs if p >= thr and u["y"] == 0)
    return (hits / (hits + miss) if hits + miss else None, fa / (hits + fa) if hits + fa else None)


def synthetic(base, cand, n_cases=40, per_case=8, signal=1.0, seed=1):
    """Synthetic development units: the baseline features carry a fixed signal; the extra candidate features carry `signal`."""
    rng = random.Random(seed)
    extra = [c for c in cand if c not in base]
    units = []
    for k in range(n_cases):
        cluster = k // 2
        for i in range(per_case):
            x = {n: rng.gauss(0, 1) for n in cand}
            z = -1.5 + 0.8 * x[base[0]] + signal * sum(0.8 * x[e] for e in extra)
            units.append({"x": x, "y": int(rng.random() < 1 / (1 + math.exp(-z))), "split": FOLDS[cluster % 5],
                          "cluster": cluster, "case": k, "id": i})
    return units


def null_check(base, cand, n=10, max_false=1, **kw):
    dec = [evaluate(synthetic(base, cand, signal=0.0, seed=200 + i, **kw), base, cand, reps=400)["decision"] for i in range(n)]
    return dec.count("pass") <= max_false, dec.count("pass"), dec
