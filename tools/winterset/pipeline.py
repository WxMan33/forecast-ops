"""M-14 winter event set: station universe, 1-minute assembly, conversion pairs, random walk order and output
(rule #84 8259514969, sections 2, 4, 8 and 12). Standard library only; the caller fetches nothing through this module.
"""
import csv
import datetime as dt
import hashlib
import io
import json
import random
import re

from . import detect as D

UTC = dt.timezone.utc
CONUS = {"AL", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD",
         "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI",
         "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY"}
LISTING_RE = re.compile(r"([A-Z][A-Z0-9]{3})-?(\d{6})\.dat$")
WINDOWS = [("2020-12-01", "2021-03-31"), ("2021-11-01", "2022-03-31"), ("2025-11-01", "2026-03-31"), ("2026-11-01", "2026-11-15")]


def listing_icaos(names):
    """ICAO ids from a 1-minute directory listing (file names)."""
    out = set()
    for n in names:
        m = LISTING_RE.search(n.strip())
        if m:
            out.add(m.group(1))
    return out


def universe(history_csv_text, icaos_2021, icaos_2026):
    """Rule section 2. Returns stations sorted by ICAO: {icao, usaf, wban, lat, lon, elev}."""
    best = {}
    for row in csv.DictReader(io.StringIO(history_csv_text)):
        try:
            lat, lon = float(row["LAT"]), float(row["LON"])
            begin, end = int(row["BEGIN"]), int(row["END"])
        except (KeyError, ValueError):
            continue
        icao = (row.get("ICAO") or "").strip()
        if (row.get("CTRY", "").strip() != "US" or row.get("STATE", "").strip() not in CONUS
                or not re.fullmatch(r"K[A-Z0-9]{3}", icao) or row.get("WBAN", "").strip() == "99999"
                or not (25 <= lat <= 50 and -125 <= lon <= -67) or begin > 20201201 or end < 20261115
                or icao not in icaos_2021 or icao not in icaos_2026):
            continue
        st = {"icao": icao, "usaf": row["USAF"].strip(), "wban": row["WBAN"].strip(), "lat": lat, "lon": lon,
              "elev": float(row["ELEV(M)"]) if row.get("ELEV(M)", "").strip() not in ("", "-999.0", "-999.9") else None, "end": end}
        old = best.get(icao)
        if old is None or end > old["end"] or (end == old["end"] and st["usaf"].zfill(6) < old["usaf"].zfill(6)):  # USAF as strings (item 9)
            best[icao] = st
    return [dict((k, v) for k, v in best[i].items() if k != "end") for i in sorted(best)]


def window_hours():
    """All UTC hours in the windows, in order."""
    out = []
    for a, b in WINDOWS:
        t = dt.datetime.fromisoformat(a).replace(tzinfo=UTC)
        stop = dt.datetime.fromisoformat(b).replace(tzinfo=UTC) + dt.timedelta(days=1)
        while t < stop:
            out.append(t)
            t += dt.timedelta(hours=1)
    return out


def window_ranges():
    """The rule windows as inclusive minute ranges [(start, end)], end at 23:59 of the last day."""
    return [(minute_index(dt.datetime.fromisoformat(a).replace(tzinfo=UTC)),
             minute_index(dt.datetime.fromisoformat(b).replace(tzinfo=UTC) + dt.timedelta(hours=23, minutes=59))) for a, b in WINDOWS]


def inside(start, end):
    """True if the read window [start, end] (minutes) lies entirely inside one rule window (section 1; ws12 item 2)."""
    return any(a <= start and end <= b for a, b in window_ranges())


def walk_order(stations, hours, seed=20261231 + 1):
    """Rule section 8: (station, hour) pairs sorted by (ICAO, hour), then shuffled. Yields (station, hour).
    Pairs are integers s * len(hours) + h, which sort the same way when stations are sorted by ICAO."""
    st = sorted(stations, key=lambda s: s["icao"])
    nh = len(hours)
    idx = list(range(len(st) * nh))
    random.Random(seed).shuffle(idx)
    for i in idx:
        yield st[i // nh], hours[i % nh]


def minute_index(t, epoch=dt.datetime(2020, 1, 1, tzinfo=UTC)):
    return int((t - epoch).total_seconds() // 60)


def assemble(pg1, pg2, fit=None, reports=None):
    """Build {minute: record} for detect.py from parsed pg1/pg2 records.
    With a usable fit, vis is the 10-minute harmonic mean of the converted 1-minute values (section 4).
    Without one (vis_source metar), vis is the latest METAR/SPECI visibility at or before the minute, at most 65 minutes old."""
    m = {}
    for r in pg1:
        rec = m.setdefault(minute_index(r["time"]), {})
        rec.update(w2=r["w2"], g5=r["g5"], _sigma=r["sigma"], _dn=r["dn"])
    for r in pg2:
        rec = m.setdefault(minute_index(r["time"]), {})
        rec.update(pid=r["pid"], tf=r["tf"], fz=r["fz"])
    if fit:
        v1 = {t: D.to_miles(rec.get("_sigma"), rec.get("_dn"), fit) for t, rec in m.items()}
        h = D.harmonic10(v1)
        for t, rec in m.items():
            rec["vis"] = h.get(t)
    else:
        reps = sorted((minute_index(r["time"]), r["vis_m"]) for r in (reports or []))
        j, last = 0, None
        for t in sorted(m):
            while j < len(reps) and reps[j][0] <= t:
                last = reps[j]
                j += 1
            ok = last is not None and last[1] is not None and t - last[0] <= 65
            m[t]["vis"] = last[1] / 1609.344 if ok else None
    for rec in m.values():
        rec.pop("_sigma", None)
        rec.pop("_dn", None)
    return m


def conversion_pairs(pg1, reports, k=None, per_month=50):
    """Section 4 fit/check pairs from one station-month. Returns (fit_pairs from even UTC days, check_pairs from odd days).
    Each pair is (sigma_eff, regime, metar_miles), where sigma_eff = (mean of sigma**k over the 10 minutes ending at the report)**(1/k)
    with k per regime (k = {"D": .., "N": ..}, default 1),
    which makes the harmonic mean of V = c*sigma**(-k) exact. Needs >= 8 of the 10 minutes in the report minute's regime.
    10 SM reports are left out of fitting (capped) but kept for the check."""
    k = k or {"D": 1.0, "N": 1.0}
    sig = {minute_index(r["time"]): (r["sigma"], r["dn"]) for r in pg1 if r["sigma"] is not None and r["sigma"] > 0}
    fit_p, chk_p = [], []
    for r in sorted(reports, key=lambda x: x["time"]):
        if r["vis_m"] is None:
            continue
        t = minute_index(r["time"])
        if t not in sig:
            continue
        reg = sig[t][1]
        vals = [sig[u][0] for u in range(t - 9, t + 1) if u in sig and sig[u][1] == reg]
        if len(vals) < 8:
            continue
        kk = k.get(reg, 1.0)
        s_eff = (sum(v ** kk for v in vals) / len(vals)) ** (1.0 / kk)
        miles = r["vis_m"] / 1609.344
        if r["time"].day % 2 == 0:
            if miles < 9.99:
                fit_p.append((s_eff, reg, miles))
        else:
            chk_p.append((s_eff, reg, miles))
    if len(fit_p) > per_month:  # spread the cap evenly over the month, first and last kept (ws12 item 7a)
        n = len(fit_p)
        fit_p = [fit_p[round(i * (n - 1) / (per_month - 1))] for i in range(per_month)] if per_month > 1 else fit_p[:per_month]
    return fit_p, chk_p


def fit_iterated(month_inputs, iterations=5):
    """Fit c, k per regime, re-forming sigma_eff with the current k each round (k starts at 1).
    month_inputs: list of (pg1, reports) per station-month. Returns (fit, check_ok, fractions)."""
    k = {"D": 1.0, "N": 1.0}
    fit = {}
    for _ in range(iterations):
        fp, cp = [], []
        for pg1, reps in month_inputs:
            f, c = conversion_pairs(pg1, reps, k=k)
            fp += f
            cp += c
        fit = D.fit_conversion(fp)
        k = {reg: (fit[reg][1] if reg in fit and fit[reg][1] > 0 else 1.0) for reg in ("D", "N")}
    cp = [c for pg1, reps in month_inputs for c in conversion_pairs(pg1, reps, k=k)[1]]  # check pairs with the final k (item 7b)
    ok, frac = D.check_conversion(cp, fit)
    return fit, ok, frac


def _encode(o):
    """Sets as sorted lists, UTC datetimes as ISO ...Z; anything else is refused (ws12 item 3: no hash-seed dependence)."""
    if isinstance(o, (set, frozenset)):
        return sorted(o)
    if isinstance(o, dt.datetime):
        if o.utcoffset() is None:
            raise TypeError("naive datetime in output")
        return o.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    raise TypeError("not serialisable: %r" % type(o).__name__)


def write_output(obj):
    """Canonical JSON (sorted keys, UTF-8, LF) and its SHA-256."""
    text = json.dumps(obj, sort_keys=True, indent=1, ensure_ascii=False, default=_encode) + "\n"
    return text, hashlib.sha256(text.encode("utf-8")).hexdigest()
