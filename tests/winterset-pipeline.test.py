"""M-14 winter event set: universe, walk order, 1-minute assembly, conversion fit and output, on synthetic inputs
(rule #84 8259514969, sections 2, 4, 8, 12). No data is read."""
import datetime as dt
import math
import os
import sys

import importlib.util


def _load_winterset():
    """Load tools/winterset as a package by file path, so neither sys.path order nor an installed package of the same name matters (ws12 item 10)."""
    d = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools", "winterset")
    spec = importlib.util.spec_from_file_location("winterset", os.path.join(d, "__init__.py"), submodule_search_locations=[d])
    mod = importlib.util.module_from_spec(spec)
    sys.modules["winterset"] = mod
    spec.loader.exec_module(mod)


_load_winterset()
from winterset import pipeline as PL  # noqa: E402

FAILS = []
UTC = dt.timezone.utc


def check(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        FAILS.append(name)


check("listing: both name styles", PL.listing_icaos(["64050KCVG202101.dat", "asos-1min-pg1-KDEN-202101.dat", "index.html"]) == {"KCVG", "KDEN"})

HDR = '"USAF","WBAN","STATION NAME","CTRY","STATE","ICAO","LAT","LON","ELEV(M)","BEGIN","END"\n'


def row(usaf="724210", wban="93814", ctry="US", st="KY", icao="KCVG", lat="+39.043", lon="-084.672", elev="+0269.1", b="19730101", e="20261230"):
    return '"%s","%s","X","%s","%s","%s","%s","%s","%s","%s","%s"\n' % (usaf, wban, ctry, st, icao, lat, lon, elev, b, e)


ok = {"KCVG", "KDEN", "KAAA", "KBBB", "KCCC", "KDDD", "KEEE", "KFFF", "PANC", "KGGG", "KHHH"}
csvtext = HDR + row() + row(usaf="724666", wban="03017", st="CO", icao="KDEN", lat="+39.833", lon="-104.658") \
    + row(ctry="CA", icao="KAAA") + row(st="AK", icao="KBBB") + row(icao="PANC") + row(wban="99999", icao="KCCC") \
    + row(icao="KDDD", lat="+51.000") + row(icao="KEEE", b="20210101") + row(icao="KFFF", e="20261101") \
    + row(icao="KGGG") + row(usaf="999999", icao="KCVG", e="20261229") + row(usaf="720001", icao="KHHH") + row(usaf="720000", icao="KHHH")
U = PL.universe(csvtext, ok, ok - {"KGGG"})
check("universe: filters country, state, ICAO, WBAN, box, BEGIN, END and the 2026 listing", [s["icao"] for s in U] == ["KCVG", "KDEN", "KHHH"])
check("universe: duplicate ICAO keeps the latest END", next(s for s in U if s["icao"] == "KCVG")["usaf"] == "724210")
check("universe: END tie keeps the lowest USAF", next(s for s in U if s["icao"] == "KHHH")["usaf"] == "720000")
U2 = PL.universe(HDR + row(usaf="720000", icao="KHHH") + row(usaf="720001", icao="KHHH"), ok, ok)
check("universe: END tie keeps the lowest USAF whatever the row order", U2[0]["usaf"] == "720000")
check("universe: coordinates and elevation read", U[0]["lat"] == 39.043 and U[0]["lon"] == -84.672 and U[0]["elev"] == 269.1)

H = PL.window_hours()
check("windows: 438 days of hours", len(H) == 438 * 24)
check("windows: first and last hour", H[0] == dt.datetime(2020, 12, 1, tzinfo=UTC) and H[-1] == dt.datetime(2026, 11, 15, 23, tzinfo=UTC))
check("windows: nothing from 2022-04 to 2025-10", not any(dt.datetime(2022, 4, 1, tzinfo=UTC) <= h < dt.datetime(2025, 11, 1, tzinfo=UTC) for h in H))
st = [{"icao": "KB"}, {"icao": "KA"}, {"icao": "KC"}]
hrs = H[:5]
w1 = [(s["icao"], h) for s, h in PL.walk_order(st, hrs)]
w2 = [(s["icao"], h) for s, h in PL.walk_order(list(reversed(st)), hrs)]
check("walk: order does not depend on input order", w1 == w2)
check("walk: every pair exactly once", len(w1) == 15 and len(set(w1)) == 15)
check("walk: shuffled, not sorted", w1 != sorted(w1))
check("walk: seed 20261231 + 1 by default", w1 == [(s["icao"], h) for s, h in PL.walk_order(st, hrs, seed=20261232)] and w1 != [(s["icao"], h) for s, h in PL.walk_order(st, hrs, seed=20261231)])

T0 = dt.datetime(2021, 1, 2, 6, 0, tzinfo=UTC)
pg1 = [{"time": T0 + dt.timedelta(minutes=i), "sigma": 3.0 / (0.25 if 20 <= i < 40 else 5.0), "dn": "N", "w2": 5, "g5": 9} for i in range(60)]
pg2 = [{"time": T0 + dt.timedelta(minutes=i), "pid": "NP", "tf": 20, "fz": 40000.0} for i in range(60)]
m = PL.assemble(pg1, pg2, fit={"N": (3.0, 1.0)})
t = PL.minute_index(T0)
check("assemble: 1-minute visibility is the 10-minute harmonic mean", abs(m[t + 29]["vis"] - 0.25) < 1e-9 and abs(m[t + 20]["vis"] - 10 / (9 / 5 + 4)) < 1e-9)
check("assemble: first 8 minutes have no visibility (needs 8 of 10)", m[t + 6]["vis"] is None and m[t + 7]["vis"] is not None)
check("assemble: page 2 fields joined", m[t]["pid"] == "NP" and m[t]["tf"] == 20 and m[t]["w2"] == 5 and "_sigma" not in m[t])
reps = [{"time": T0 + dt.timedelta(minutes=0), "vis_m": 16093}, {"time": T0 + dt.timedelta(minutes=30), "vis_m": 402}]
m = PL.assemble(pg1 + [{"time": T0 + dt.timedelta(minutes=200), "sigma": 1, "dn": "N", "w2": 1, "g5": 1}], pg2, fit=None, reports=reps)
check("assemble without a fit: METAR/SPECI visibility carried forward", abs(m[t + 29]["vis"] - 10.0) < 1e-3 and abs(m[t + 45]["vis"] - 0.2498) < 1e-3)
check("assemble without a fit: older than 65 minutes is missing", m[t + 200]["vis"] is None)


def month(c, k, reg, day0=2, days=4, wobble=True):
    pg1, reps = [], []
    for d in range(days):
        base = dt.datetime(2021, 1, day0 + d, 0, 0, tzinfo=UTC)
        for hour in range(24):
            for i in range(60):
                s = (0.3 + 0.2 * hour) * (1.0 + (0.3 * math.sin(i) if wobble else 0.0))
                pg1.append({"time": base + dt.timedelta(hours=hour, minutes=i), "sigma": s, "dn": reg})
            t_rep = base + dt.timedelta(hours=hour, minutes=52)
            vals = [p["sigma"] for p in pg1[-60 + 43:-60 + 53]]
            hv = len(vals) / sum(1.0 / (c * v ** (-k)) for v in vals)
            reps.append({"time": t_rep, "vis_m": hv * 1609.344})
    return pg1, reps


pg1m, repsm = month(3.0, 1.0, "D")
fp, cp = PL.conversion_pairs(pg1m, repsm)
check("pairs: even days fit, odd days check", all(True for _ in fp) and len(fp) == 48 and len(cp) == 48)
fp, cp = PL.conversion_pairs(pg1m, repsm, per_month=10)
check("pairs: at most N per station-month for fitting", len(fp) == 10)
capped = [dict(r, vis_m=10 * 1609.344) for r in repsm]
fp, cp = PL.conversion_pairs(pg1m, capped)
check("pairs: 10 SM reports left out of the fit, kept for the check", fp == [] and len(cp) == 48)
thin = [p for p in pg1m if p["time"].minute not in (44, 45, 46)]
fp, cp = PL.conversion_pairs(thin, repsm)
check("pairs: fewer than 8 of 10 minutes -> no pair", fp == [] and cp == [])
mixed = [dict(p, dn=("N" if p["time"].minute in (43, 44, 45) else "D")) for p in pg1m]
fp, cp = PL.conversion_pairs(mixed, repsm)
check("pairs: minutes in the other regime do not count", fp == [] and cp == [])
night = month(6.0, 0.8, "N")
fit, okc, frac = PL.fit_iterated([(pg1m, repsm), night])
check("fit: k = 1 day regime recovered", abs(fit["D"][0] - 3.0) < 0.01 and abs(fit["D"][1] - 1.0) < 0.01)
check("fit: k = 0.8 night regime recovered by iterating", abs(fit["N"][0] - 6.0) < 0.06 and abs(fit["N"][1] - 0.8) < 0.01)
check("fit: check passes on clean synthetic data", okc and frac["all"] == 1.0)
fit1, _, _ = PL.fit_iterated([night], iterations=1)
check("fit: one round alone is biased when k != 1 (iteration matters)", abs(fit1["N"][1] - 0.8) > abs(fit["N"][1] - 0.8))

a, ha = PL.write_output({"b": 1, "a": [1, 2]})
b, hb = PL.write_output({"a": [1, 2], "b": 1})
check("output: canonical text and SHA-256 do not depend on key order", a == b and ha == hb and a.endswith("\n") and len(ha) == 64)

# ---- revision 2: pipeline items 2, 3, 7, 9 ----
check("r2 item 9: USAF ids with letters don't crash, lowest string wins a tie",
      PL.universe(HDR + row(usaf="A00002", icao="KHHH") + row(usaf="A00001", icao="KHHH"), ok, ok)[0]["usaf"] == "A00001")
import subprocess  # noqa: E402
code = ("import sys, importlib.util, os; d=%r; spec=importlib.util.spec_from_file_location('winterset', os.path.join(d,'__init__.py'), submodule_search_locations=[d]);"
        "m=importlib.util.module_from_spec(spec); sys.modules['winterset']=m; spec.loader.exec_module(m);"
        "from winterset import pipeline as PL; import datetime as dt;"
        "print(PL.write_output({'tags': {'a', 'b', 'c', 'dense', 'frontal'}, 't': dt.datetime(2021,1,2,3,4,tzinfo=dt.timezone.utc)})[1])") % os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools", "winterset")
hs = {subprocess.run([sys.executable, "-B", "-c", code], env=dict(os.environ, PYTHONHASHSEED=s), capture_output=True, text=True).stdout.strip() for s in ("1", "2", "3")}
check("r2 item 3: the output hash does not depend on PYTHONHASHSEED", len(hs) == 1 and len(next(iter(hs))) == 64)
txt, _ = PL.write_output({"t": dt.datetime(2021, 1, 2, 3, 4, tzinfo=UTC), "s": {3, 1, 2}})
check("r2 item 3: sets as sorted lists, datetimes as ISO Z", '"2021-01-02T03:04:00Z"' in txt and "[\n  1,\n  2,\n  3\n ]" in txt)
try:
    PL.write_output({"x": object()})
    check("r2 item 3: anything else is refused", False)
except TypeError:
    check("r2 item 3: anything else is refused", True)
WR = PL.window_ranges()
check("r2 item 2: window ranges in minutes, end inclusive to 23:59",
      WR[0] == (PL.minute_index(dt.datetime(2020, 12, 1, tzinfo=UTC)), PL.minute_index(dt.datetime(2021, 3, 31, 23, 59, tzinfo=UTC))) and len(WR) == 4)
check("r2 item 2: inside() is true only within one window",
      PL.inside(PL.minute_index(dt.datetime(2022, 3, 31, 6, tzinfo=UTC)), PL.minute_index(dt.datetime(2022, 3, 31, 23, 59, tzinfo=UTC)))
      and not PL.inside(PL.minute_index(dt.datetime(2022, 3, 31, 18, tzinfo=UTC)), PL.minute_index(dt.datetime(2022, 4, 1, 6, tzinfo=UTC)))
      and not PL.inside(PL.minute_index(dt.datetime(2026, 11, 15, 20, tzinfo=UTC)), PL.minute_index(dt.datetime(2026, 11, 16, 8, tzinfo=UTC))))
pg1m2, repsm2 = month(3.0, 1.0, "D", days=10)
fp, cp = PL.conversion_pairs(pg1m2, repsm2, per_month=10)
fp_all, _ = PL.conversion_pairs(pg1m2, repsm2, per_month=1000)
check("r2 item 7a: the per-month cap takes evenly spaced pairs, not the first ones",
      len(fp_all) > 10 and fp == [fp_all[round(i * (len(fp_all) - 1) / 9)] for i in range(10)])
check("r2 item 7a: the spread includes the month's last even-day pair", fp[-1] == fp_all[-1] and fp[0] == fp_all[0])
calls = []
orig_cc = PL.D.check_conversion
PL.D.check_conversion = lambda pairs, fit: (calls.append(pairs), orig_cc(pairs, fit))[1]
fitn, okn, _ = PL.fit_iterated([night], iterations=2)
PL.D.check_conversion = orig_cc
_, cp_final = PL.conversion_pairs(night[0], night[1], k={"D": 1.0, "N": fitn["N"][1]})
check("r2 item 7b: the check pairs are rebuilt with the final k", calls and calls[-1] == cp_final)
print("%d failed" % len(FAILS))
sys.exit(1 if FAILS else 0)
