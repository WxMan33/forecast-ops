"""M-14 winter event set: detector and selection tests on synthetic fixtures only (rule #84 8259514969).
No data is read. Each test names the rule element that it would catch if removed."""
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
from winterset import detect as D  # noqa: E402

FAILS = []


def check(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        FAILS.append(name)


def series(n, **base):
    return {t: dict(base) for t in range(n)}


def fog_night(n=600, fog=(120, 300), vis_fog=0.25, vis_clear=10.0, tf=25, pid="NP"):
    m = series(n, vis=vis_clear, tf=tf, pid=pid, w2=3, g5=5, fz=40000.0)
    for t in range(*fog):
        m[t]["vis"] = vis_fog
    return m


# ---- complete-record rule (section 4) ----
m = series(1000, vis=5.0)
check("complete: full record", D.complete(m, 0, 999, ("vis",)))
for t in (100, 101, 102):
    m[t]["vis"] = None
check("complete: a 3-minute gap fails (gap > 2)", not D.complete(m, 0, 999, ("vis",)))
m = series(1000, vis=5.0)
for t in range(0, 1000, 50):
    m[t]["vis"] = None
check("complete: 2% isolated missing fails (< 99%)", not D.complete(m, 0, 999, ("vis",)))
m = series(1000, vis=5.0)
for t in range(0, 1000, 200):
    m[t]["vis"] = None
check("complete: 0.5% isolated missing passes", D.complete(m, 0, 999, ("vis",)))
check("complete: missing field fails", not D.complete(series(100, vis=1.0), 0, 99, ("vis", "tf")))

# ---- harmonic mean (AUM 4.2.3) ----
h = D.harmonic10({t: (10.0 if t < 9 else 0.5) for t in range(10)})
check("harmonic10: one 1/2-mile minute in ten pulls the mean to ~4.3 mi", abs(h[9] - 10 / (9 / 10 + 2)) < 1e-9)
h = D.harmonic10({t: (None if t in (1, 2, 3) else 5.0) for t in range(10)})
check("harmonic10: needs 8 of 10", 9 not in h)

# ---- conversion fit and check (section 4) ----
truth = {"D": (3.0, 1.0), "N": (6.0, 0.8)}
pairs = []
for reg, (c, k) in truth.items():
    for s in (0.3, 0.6, 1.0, 2.0, 4.0, 8.0, 15.0, 30.0):
        pairs.append((s, reg, c * s ** (-k)))
pairs.append((0.05, "D", 10.0))  # capped 10 SM report must be ignored
fit = D.fit_conversion(pairs)
check("fit: recovers day c,k", abs(fit["D"][0] - 3.0) < 1e-6 and abs(fit["D"][1] - 1.0) < 1e-6)
check("fit: recovers night c,k separately", abs(fit["N"][0] - 6.0) < 1e-6 and abs(fit["N"][1] - 0.8) < 1e-6)
ok, frac = D.check_conversion(pairs[:-1], fit)
check("check: perfect fit passes", ok and frac["all"] == 1.0)
bad = {"D": fit["D"], "N": (1.0, 1.0)}
ok, frac = D.check_conversion(pairs[:-1], bad)
check("check: a wrong night regime fails even if day is right", not ok and frac["D"] == 1.0)

many = [(s, "D", 3.0 / s) for s in [0.2 + 0.05 * i for i in range(200)]]
few = [(s, "N", 6.0 * s ** -0.8) for s in (0.5, 1.0, 2.0, 4.0, 8.0)]
ok, frac = D.check_conversion(many + few, {"D": (3.0, 1.0), "N": (60.0, 0.8)})
check("check: overall >= 95% but night < 90% still fails", not ok and frac["all"] >= 0.95 and frac["N"] < 0.9)

# ---- freezing fog (section 5) ----
r = D.fzfg_confirm(fog_night(), 100, 320)
check("fzfg: 180 min of fog below freezing, no precip -> ok", r["ok"])
check("fzfg: onset is the first fog minute", r.get("onset") == 120)
check("fzfg: end is the last fog minute before 60 clear minutes", r.get("end") == 299 and not r.get("end_censored"))
check("fzfg: dense tag at <= 1/4 SM for >= 30 min", r.get("dense") is True)
r = D.fzfg_confirm(fog_night(fog=(120, 170)), 100, 320)
check("fzfg: 50 min of fog fails (needs 60)", not r["ok"] and r["reason"] == "under_60_min")
r = D.fzfg_confirm(fog_night(tf=33), 100, 320)
check("fzfg: above freezing fails", not r["ok"] and r["reason"] == "not_below_freezing")
m = fog_night()
m[200]["pid"] = "S"
r = D.fzfg_confirm(m, 100, 320)
check("fzfg: snow during the fog fails (Landolt 2025)", not r["ok"] and r["reason"] == "precip_or_unknown")
m = fog_night()
m[200]["pid"] = None
for t in (201, 202, 203):
    m[t]["vis"] = 0.25
r = D.fzfg_confirm(m, 100, 320)
check("fzfg: a missing precip ID in a fog minute fails (missing is not 'no precip')", not r["ok"] and r["reason"] == "precip_or_unknown")
m = fog_night()
for t in range(150, 154):
    m[t]["vis"] = None
r = D.fzfg_confirm(m, 100, 320)
check("fzfg: incomplete episode fails", not r["ok"] and r["reason"] == "incomplete")
m = fog_night(fog=(120, 300), vis_fog=0.5)
for t in range(120, 300, 9):
    m[t]["vis"] = 2.0  # fog broken every 9 minutes: never 10 consecutive
r = D.fzfg_confirm(m, 100, 320)
check("fzfg: no 10 consecutive fog minutes -> no onset", not r["ok"] and r["reason"] == "no_10_min_onset")
m = fog_night(n=330)
r = D.fzfg_confirm(m, 100, 320)
check("fzfg: end censored when 60 clear minutes never arrive", r["ok"] and r["end_censored"])
m = fog_night(vis_fog=0.5)
r = D.fzfg_confirm(m, 100, 320)
check("fzfg: 1/2 SM fog is not dense", r["ok"] and r["dense"] is False)
m = fog_night()
for i, t in enumerate(range(150, 200)):
    m[t]["fz"] = 40000.0 - 2 * i
r = D.fzfg_confirm(m, 100, 320)
check("fzfg: raw freezing-rain sensor drop recorded", r["ok"] and abs(r["fzra_sensor_drop_hz"] - 98.0) < 1e-9)


# ---- snow squall (section 6) ----
def squall(n=600, t1=300, drop_over=10, vis_low=0.25, low_for=30, pid="S", gust=25, tf=(30, 30)):
    m = series(n, vis=10.0, w2=8, g5=12, pid="NP", tf=tf[0])
    for i in range(drop_over):
        m[t1 - drop_over + i]["vis"] = 3.0 - (3.0 - 0.75) * i / max(1, drop_over - 1)
    for t in range(t1, t1 + low_for):
        m[t]["vis"] = vis_low
        m[t]["pid"] = pid
        m[t]["g5"] = gust
        m[t]["tf"] = tf[1]
    return m


r = D.sq_confirm(squall(), 305)
check("sq: 3 -> 1/4 SM in 10 min with snow and 25 kt gust -> ok", r["ok"] and r["event"] == 300)
check("sq: warning_grade at <= 1/4 SM", r.get("warning_grade") is True)
r = D.sq_confirm(squall(drop_over=40), 305)
check("sq: a 40-minute drop fails the 15-minute rule", not r["ok"] and r["reason"] == "no_15_min_drop")
r = D.sq_confirm(squall(pid="NP"), 305)
check("sq: no snow ID fails", not r["ok"] and r["reason"] == "no_snow")
r = D.sq_confirm(squall(pid="NP"), 305, metar_sn_times=(306,))
check("sq: SN in a METAR/SPECI within 10 min counts as snow", r["ok"])
r = D.sq_confirm(squall(gust=15), 305)
check("sq: no gust >= 20 and no 10 kt rise fails", not r["ok"] and r["reason"] == "no_wind")
m = squall(gust=15)
for t in range(300, 330):
    m[t]["w2"] = 19
r = D.sq_confirm(m, 305)
check("sq: an 11 kt rise in the 2-minute wind counts", r["ok"])
r = D.sq_confirm(squall(low_for=90), 305)
check("sq: 90 minutes below 1 SM fails (ordinary heavy snow)", not r["ok"] and r["reason"] == "over_60_min_below_1mi")
r = D.sq_confirm(squall(vis_low=0.5), 305)
check("sq: 1/2 SM squall is not warning grade", r["ok"] and r["warning_grade"] is False)
m = squall()
for t in range(250, 254):
    m[t]["w2"] = None
r = D.sq_confirm(m, 305)
check("sq: incomplete case window fails", not r["ok"] and r["reason"] == "incomplete")
m = squall(tf=(34, 28))
for t in range(300, 600):
    m[t]["tf"] = 28
r = D.sq_confirm(m, 305)
check("sq: 6 F drop that stays down is frontal", r["ok"] and r["frontal"] is True)
r = D.sq_confirm(squall(tf=(34, 28)), 305)  # back to 34 F after 30 minutes
check("sq: a drop that recovers within 60 min is not frontal", r["ok"] and r["frontal"] is False)

# ---- separation, veto, order, clusters (sections 7, 9, 10) ----
H = 60
a = {"t": 0, "ll": (40.0, -100.0), "cls": "fzfg"}
check("separation: 48.0 h apart passes (inclusive)", D.separated({"t": 48 * H, "ll": (40.0, -100.0)}, [a]))
check("separation: 47 h and 500 km fails", not D.separated({"t": 47 * H, "ll": (44.5, -100.0)}, [a]))
check("separation: 1 h but ~1112 km passes", D.separated({"t": H, "ll": (50.0, -100.0)}, [a]))
check("veto: within 48 h and 1000 km", D.vetoed({"t": 10 * H, "ll": (41.0, -100.0)}, [a]))
check("veto: exactly 48.0 h is not vetoed (strict)", not D.vetoed({"t": 48 * H, "ll": (40.0, -100.0)}, [a]))
o1 = D.seeded_order(list(range(20)), 20261231, key=lambda x: x)
o2 = D.seeded_order(list(reversed(range(20))), 20261231, key=lambda x: x)
check("order: sorted before shuffle, so input order does not matter", o1 == o2 and o1 != list(range(20)))
cands = [{"t": i * 100 * H, "ll": (40.0, -100.0), "cls": "sq"} for i in range(3)] + [{"t": 0, "ll": (40.0, -99.0), "cls": "sq"}]
kept, counts = D.select(cands, {"sq": 5, "fzfg": 1})
check("select: honest shortfall, no relaxing", len(kept) == 3 and counts["separation"] == 1 and counts["shortfall"] == {"sq": "3 of 5", "fzfg": "0 of 1"})
kept, counts = D.select(cands, {"sq": 2})
check("select: quota respected", len(kept) == 2 and counts["quota_full"] == 2)
kept, counts = D.select(cands, {"sq": 5}, vetoes=[{"t": 0, "ll": (40.0, -100.0)}])
check("select: veto applied before separation", counts["vetoed"] == 2)
cs = [{"t": 0, "ll": (40.0, -100.0)}, {"t": 40 * H, "ll": (41.0, -95.0)}, {"t": 80 * H, "ll": (42.0, -90.0)},
      {"t": 500 * H, "ll": (40.0, -80.0)}, {"t": 900 * H, "ll": (40.0, -110.0)}]
D.clusters(cs, chrono_from=800 * H)
check("clusters: chained within 48 h and 1500 km", cs[0]["cluster"] == cs[1]["cluster"] == cs[2]["cluster"] == 0)
check("clusters: chrono holdout by first case", cs[4]["split"] == "holdout_chrono")
check("clusters: geo holdout east of 85W", cs[3]["split"] == "holdout_geo")
check("clusters: folds by cluster id mod 5", cs[0]["split"] == "fold0")
cs = [{"t": i * 100 * H, "ll": (40.0, -100.0)} for i in range(7)]
D.clusters(cs)
check("clusters: ids by time give folds 0..4 then wrap", [c["split"] for c in cs] == ["fold0", "fold1", "fold2", "fold3", "fold4", "fold0", "fold1"])


# ---- revision 2 (ws12 review 8260115457; ws8 rulings) ----
m = squall(vis_low=0.0, low_for=70)
r = D.sq_confirm(m, 305)
check("r2 item 1: 70 minutes at 0.0 SM is not a squall (0 is not clear)", not r["ok"] and r["reason"] == "over_60_min_below_1mi")
r = D.sq_confirm(squall(vis_low=0.0, low_for=30), 305)
check("r2 item 1: 0.0 SM is warning grade", r["ok"] and r["warning_grade"] is True)
r = D.fzfg_confirm(fog_night(vis_fog=0.0), 100, 320)
check("r2 item 1: 0.0 SM fog is dense", r["ok"] and r["dense"] is True)
r = D.sq_confirm(squall(vis_low=0.5), 305, vis_source="metar")
check("r2 ws8: from held METAR values, no report at <= 1/4 -> warning grade 'unconfirmed'", r["ok"] and r["warning_grade"] == "unconfirmed")
r = D.sq_confirm(squall(vis_low=0.25), 305, vis_source="metar")
check("r2 ws8: a held report at <= 1/4 confirms warning grade", r["ok"] and r["warning_grade"] is True)
r = D.fzfg_confirm(fog_night(vis_fog=0.5), 100, 320, vis_source="metar")
check("r2 ws8: METAR mode, no report at <= 1/4 -> dense 'unconfirmed'", r["ok"] and r["dense"] == "unconfirmed")
m = squall()
for u in range(280, 291):
    m[u]["vis"] = 3.0
check("r2 boundary: a drop from exactly 3 SM counts", D.sq_confirm(m, 305)["ok"])


def fog_mix(n_quarter, base=0.5):
    m = fog_night(vis_fog=base)
    for u in range(120, 120 + n_quarter):
        m[u]["vis"] = 0.25
    return m


check("r2 boundary: dense needs 30 minutes at <= 1/4 (29 no, 30 yes)",
      D.fzfg_confirm(fog_mix(29), 100, 320)["dense"] is False and D.fzfg_confirm(fog_mix(30), 100, 320)["dense"] is True)
check("r2 ws8 boundary: METAR mode, 30 held minutes at <= 1/4 -> dense, 29 -> unconfirmed",
      D.fzfg_confirm(fog_mix(30), 100, 320, vis_source="metar")["dense"] is True
      and D.fzfg_confirm(fog_mix(29), 100, 320, vis_source="metar")["dense"] == "unconfirmed")
check("r2 ws8: METAR mode, fog held at 0.6 SM never reached 1/2 -> not dense (False, not unconfirmed)",
      D.fzfg_confirm(fog_night(vis_fog=0.6), 100, 320, vis_source="metar")["dense"] is False)
ok, frac = D.check_conversion([(1.0, "D", 3.0), (1.0, "N", 6.0)], {"D": (3.0, 1.0)})
check("r2 item 8: a regime with check pairs but no fit fails", not ok)
win = [(0, 1000)]
cs = [{"t": 500, "ll": (40.0, -100.0), "cls": "sq", "win": (400, 600)}, {"t": 5000, "ll": (30.0, -80.0), "cls": "sq", "win": (900, 1100)}]
kept, counts = D.select(cs, {"sq": 5}, windows=win)
check("r2 item 2: a case window reaching past a rule window is dropped and counted", len(kept) == 1 and counts["outside_windows"] == 1)
cs = [{"t": 0, "ll": (40.0, -100.0), "cls": "sq"}, {"t": 0, "ll": (40.0, -100.0), "cls": "sq"}]
kept, counts = D.select(cs, {"sq": 1}, kept=[{"t": 99999, "ll": (30.0, -80.0), "cls": "sq"}], vetoes=[{"t": 0, "ll": (40.0, -100.0)}])
check("r2 item 11: vetoes are counted before the quota", counts["vetoed"] == 2 and counts["quota_full"] == 0)

print("%d failed" % len(FAILS))
sys.exit(1 if FAILS else 0)
