"""E-7 flash flood card: features, labels, nested logistic baseline vs candidate, cross-validation, cluster bootstrap,
power floor and the null-data check. Standard library only; no network and no data (synthetic fixtures only until I-1 and M-13).

Card: rain rate alone (baseline) vs rate plus 3-hour and 6-hour accumulation (candidate), for a USGS gauge stage rise
within the next 3 hours. Same estimator for both (L2 logistic, fixed C, no tuning); the baseline's feature set is a
subset of the candidate's (nested; ws14's lesson 8259824361).
"""
import math
import random

BASE_FEATURES = ("qpe01_max",)
CAND_FEATURES = ("qpe01_max", "qpe03", "qpe06")


def published_by(series, t):
    """Leak rule: only values whose availability time is <= t. series: [(valid, avail, value)], minutes. Missing value -> skipped."""
    return [(v, a, x) for v, a, x in series if a is not None and a <= t and x is not None]


def features(qpe, t):
    """Features at issue time t from MRMS RadarOnly QPE at the gauge, published by t.
    qpe: {'01H': [(valid, avail, mm)], '03H': [...], '06H': [...]}. Returns None when any feature has no value (missing is not zero).
      qpe01_max: largest 1-hour total valid in (t-180, t];  qpe03, qpe06: the latest 3-hour / 6-hour total valid in (t-60, t]."""
    p1 = [x for v, a, x in published_by(qpe.get("01H", []), t) if t - 180 < v <= t]
    out = {"qpe01_max": max(p1) if p1 else None}
    for key, name in (("03H", "qpe03"), ("06H", "qpe06")):
        # latest valid time; if a file was reprocessed (same valid time), the latest available one (ws12 item 3)
        vals = sorted((v, a, i, x) for i, (v, a, x) in enumerate(published_by(qpe.get(key, []), t)) if t - 60 < v <= t)
        out[name] = vals[-1][3] if vals else None
    return None if any(v is None for v in out.values()) else out


def label(stage, t, horizon=180, rise_ft=1.0, step=15):
    """Truth: stage rises >= rise_ft above its value at t within (t, t+horizon].
    stage: {minute: feet} at 15-minute steps (USGS-collected values only, filtered upstream).
    Returns 1, 0, or None when the record is not complete (a value at t and at every 15-minute step to t+horizon): missing is never 'no rise'."""
    if stage.get(t) is None:
        return None
    for u in range(t + step, t + horizon + 1, step):
        if stage.get(u) is None:
            return None
    return int(max(stage[u] for u in range(t + step, t + horizon + 1, step)) - stage[t] >= rise_ft)


def _standardise(rows, names):
    mu = [sum(r[n] for r in rows) / len(rows) for n in names]
    sd = [math.sqrt(sum((r[n] - m) ** 2 for r in rows) / len(rows)) or 1.0 for n, m in zip(names, mu)]
    return mu, sd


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
    until the largest gradient component is below `tol` or the Newton step is below 1e-10 (converged to rounding); a fit that doesn't converge in `max_iter` steps raises
    RuntimeError (ws12 item 2: solver accuracy, not tuning; C stays fixed). The model records the iteration count."""
    mu, sd = _standardise(rows, names)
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
        if max(abs(s) for s in step) < 1e-10:
            return {"names": names, "mu": mu, "sd": sd, "w": beta[1:], "b": beta[0], "iterations": it - 1, "grad_max": gmax}
        f0, t_ = loss(beta), 1.0
        while True:
            new = [bi - t_ * si for bi, si in zip(beta, step)]
            if loss(new) <= f0 or t_ < 1e-8:
                break
            t_ /= 2.0
        beta = new
    raise RuntimeError("logistic fit did not converge in %d Newton steps" % max_iter)


def predict(model, row):
    return _sigmoid(model["b"] + sum(wi * (row[n] - m) / s for wi, n, m, s in zip(model["w"], model["names"], model["mu"], model["sd"])))


def cross_validate(units, names, folds=("fold0", "fold1", "fold2", "fold3", "fold4")):
    """Development folds only: fit on four, predict the fifth. Holdout units are refused (never read here).
    units: [{'x': features, 'y': 0/1, 'split': fold or holdout, 'cluster': id, 'event': id}]. Returns [(unit, p)]."""
    if any(u["split"] not in folds for u in units):
        raise ValueError("holdout or unknown split passed to development cross-validation")
    out = []
    for f in folds:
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
    """95% interval of Brier(candidate) - Brier(baseline), resampling clusters (all units of a cluster together).
    Units are paired by (cluster, event, id). Duplicate keys, or baseline and candidate covering different units, raise
    ValueError (ws12 item 1): a prediction can never be silently paired with the wrong unit."""
    key = lambda u: (u["cluster"], u["event"], u.get("id"))
    bkeys, ckeys = [key(u) for u, _ in base_pairs], [key(u) for u, _ in cand_pairs]
    if len(set(bkeys)) != len(bkeys) or len(set(ckeys)) != len(ckeys):
        raise ValueError("duplicate unit keys (cluster, event, id) in the predictions")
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


def power_floor(units, min_pos=20, min_events=8):
    """Below the floor the card reports 'underpowered: no decision' and can never pass."""
    pos = [u for u in units if u["y"] == 1]
    return len(pos) >= min_pos and len({u["event"] for u in pos}) >= min_events


def evaluate(units, reps=2000, seed=20261231):
    """The card's development decision. Pass = power floor met AND the upper end of the 95% cluster-bootstrap interval of
    the Brier difference (candidate - baseline) is below 0."""
    if not power_floor(units):
        return {"decision": "underpowered", "pass": False}
    b = cross_validate(units, BASE_FEATURES)
    c = cross_validate(units, CAND_FEATURES)
    lo, hi = cluster_bootstrap_diff(b, c, reps=reps, seed=seed)
    return {"decision": "pass" if hi < 0 else "fail", "pass": hi < 0, "brier_base": brier(b), "brier_cand": brier(c), "ci": (lo, hi)}


def synthetic_units(n_events=15, per_event=12, signal=1.0, seed=1):
    """Synthetic development units shaped like the card's data: events in clusters across five folds.
    With signal 0, the accumulations carry no information beyond the rate."""
    rng = random.Random(seed)
    units = []
    for e in range(n_events):
        cluster = e // 2
        split = "fold%d" % (cluster % 5)
        wet = rng.random()
        for i in range(per_event):
            r1 = rng.gammavariate(2.0, 5.0 + 10.0 * wet)
            a3 = r1 * rng.uniform(1.0, 2.5)
            a6 = a3 * rng.uniform(1.0, 1.8)
            z = -3.0 + 0.08 * r1 + signal * 0.05 * (a6 - 2.0 * r1)
            y = int(rng.random() < 1.0 / (1.0 + math.exp(-z)))
            units.append({"x": {"qpe01_max": r1, "qpe03": a3, "qpe06": a6}, "y": y, "split": split,
                          "cluster": cluster, "event": e, "id": i})
    return units


def null_check(n_datasets=10, max_false=1, **kw):
    """ws14's lesson: on no-signal data the candidate may 'pass' at most max_false of n_datasets.
    Every dataset must clear the power floor, so the check can never pass by being empty (ws12 item 4).
    It uses 400 bootstrap resamples per dataset for speed; the real run uses 2000. Returns (ok, false_passes, decisions)."""
    decisions = [evaluate(synthetic_units(signal=0.0, seed=100 + i, **kw), reps=400)["decision"] for i in range(n_datasets)]
    fp = decisions.count("pass")
    return fp <= max_false and "underpowered" not in decisions, fp, decisions
