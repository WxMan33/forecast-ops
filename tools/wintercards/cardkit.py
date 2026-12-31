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


def _solve(a, b):
    """Gaussian elimination with partial pivoting (small symmetric positive-definite systems)."""
    n = len(b)
    m = [row[:] + [bi] for row, bi in zip(a, b)]
    for col in range(n):
        piv = max(range(col, n), key=lambda r: abs(m[r][col]))
        m[col], m[piv] = m[piv], m[col]
        for r in range(col + 1, n):
            f = m[r][col] / m[col][col]
            for c2 in range(col, n + 1):
                m[r][c2] -= f * m[col][c2]
    x = [0.0] * n
    for r in range(n - 1, -1, -1):
        x[r] = (m[r][n] - sum(m[r][c2] * x[c2] for c2 in range(r + 1, n))) / m[r][r]
    return x


def _sigmoid(z):
    return 1.0 / (1.0 + math.exp(-max(-30.0, min(30.0, z))))


def fit_logistic(rows, y, names, c=1.0, tol=1e-8, max_iter=100):
    """L2-regularised logistic regression: minimises mean log-loss + (1/(2 C n)) * |w|^2 (the intercept is not penalised),
    on features standardised with the training rows only. Solved by Newton's method (IRLS) with step halving, iterated
    until the largest gradient component is below `tol`, or the Newton step is below 1e-10 with the gradient below 1e-6
    (converged to rounding). A step that raises the loss is never accepted. A fit that doesn't converge in `max_iter` steps raises
    RuntimeError (ws12 item 2: solver accuracy, not tuning; C stays fixed). The model records the iteration count."""
    n0 = len(rows)
    mu = [sum(r[nm] for r in rows) / n0 for nm in names]
    sd = [math.sqrt(sum((r[nm] - m) ** 2 for r in rows) / n0) or 1.0 for nm, m in zip(names, mu)]
    xs = [[1.0] + [(r[n] - m) / s for n, m, s in zip(names, mu, sd)] for r in rows]
    n, k = len(xs), len(names) + 1
    lam = 1.0 / (c * n)
    beta = [0.0] * k

    def loss(bv):
        s = 0.0
        for x, yy in zip(xs, y):
            z = sum(bi * xi for bi, xi in zip(bv, x))
            s += math.log1p(math.exp(-abs(z))) + max(z, 0.0) - yy * z
        return s / n + 0.5 * lam * sum(bi * bi for bi in bv[1:])

    for it in range(1, max_iter + 1):
        g = [0.0] * k
        h = [[0.0] * k for _ in range(k)]
        for x, yy in zip(xs, y):
            p = _sigmoid(sum(bi * xi for bi, xi in zip(beta, x)))
            wgt = p * (1.0 - p)
            for a in range(k):
                g[a] += (p - yy) * x[a] / n
                for b in range(k):
                    h[a][b] += wgt * x[a] * x[b] / n
        for a in range(1, k):
            g[a] += lam * beta[a]
            h[a][a] += lam
        gmax = max(abs(v) for v in g)
        if gmax < tol:
            return {"names": names, "mu": mu, "sd": sd, "w": beta[1:], "b": beta[0], "iterations": it - 1, "grad_max": gmax}
        step = _solve(h, g)
        if max(abs(s) for s in step) < 1e-10:  # converged to rounding, but only near a stationary point (ws12 nit 2)
            if gmax >= 1e-6:
                raise RuntimeError("Newton step vanished with gradient %.3g still large" % gmax)
            return {"names": names, "mu": mu, "sd": sd, "w": beta[1:], "b": beta[0], "iterations": it - 1, "grad_max": gmax}
        f0, t_ = loss(beta), 1.0
        while True:
            new = [bi - t_ * si for bi, si in zip(beta, step)]
            if loss(new) <= f0:
                break
            t_ /= 2.0
            if t_ < 1e-8:  # never accept a step that raises the loss (ws12 nit 1)
                raise RuntimeError("line search failed: no step lowers the loss")
        beta = new
    raise RuntimeError("logistic fit did not converge in %d Newton steps" % max_iter)


def predict(model, row):
    return _sigmoid(model["b"] + sum(wi * (row[n] - m) / s for wi, n, m, s in zip(model["w"], model["names"], model["mu"], model["sd"])))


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
    """95% interval of Brier(candidate) - Brier(baseline), resampling whole clusters. Units are paired by (cluster, case, id);
    duplicate keys, or baseline and candidate covering different units, raise ValueError (as E-7 revision 2)."""
    key = lambda u: (u["cluster"], u["case"], u.get("id"))
    bkeys, ckeys = [key(u) for u, _ in base_pairs], [key(u) for u, _ in cand_pairs]
    if len(set(bkeys)) != len(bkeys) or len(set(ckeys)) != len(ckeys):
        raise ValueError("duplicate unit keys (cluster, case, id) in the predictions")
    if set(bkeys) != set(ckeys):
        raise ValueError("baseline and candidate predictions cover different units")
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
    """On no-signal data the candidate may pass at most max_false of n datasets, and every dataset must clear the power floor
    (so the check can't pass by being empty). 400 resamples per dataset for speed; the real run uses 2000."""
    dec = [evaluate(synthetic(base, cand, signal=0.0, seed=200 + i, **kw), base, cand, reps=400)["decision"] for i in range(n)]
    return dec.count("pass") <= max_false and "underpowered" not in dec, dec.count("pass"), dec
