"""M-14 winter event set: ISD and 1-minute readers and ISD screens, on synthetic records built from the
ISD format document and the DSI 6405/6406 documentation examples (rule #84 8259514969). No data is read."""
import datetime as dt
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
from winterset import parse as P  # noqa: E402
from winterset import screen as S  # noqa: E402

FAILS = []


def check(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        FAILS.append(name)


def isd(time="202101150652", rtype="FM-15", vis="000400", visq="1", t="-0050", tq="1", td="-0060", tdq="1", rest=""):
    line = ("0000" + "724210" + "93814" + time + "4" + "+39043" + "-084672" + rtype + "+0269" + "KCVG " + "V020"
            + "999" + "9" + "C" + "0000" + "1" + "99999" + "9" + "9" + "N" + vis + visq + "N" + "9"
            + t + tq + td + tdq + "99999" + "9")
    assert len(line) == 105, len(line)
    return line + rest


def met(text):
    return "REM" + "MET" + "%03d" % len(text) + text


r = P.parse_isd(isd(rest=met("METAR KCVG 150652Z 00000KT 1/4SM FZFG VV001 M05/M06 A3020 RMK AO2")))
check("isd: time, station, type", r["time"] == dt.datetime(2021, 1, 15, 6, 52, tzinfo=dt.timezone.utc) and r["usaf"] == "724210" and r["wban"] == "93814" and r["rtype"] == "FM-15")
check("isd: lat/lon scaled", r["lat"] == 39.043 and r["lon"] == -84.672)
check("isd: vis metres, temperature and dew point tenths", r["vis_m"] == 400 and r["t_c"] == -5.0 and r["td_c"] == -6.0)
check("isd: FZFG from the METAR text when there is no AU", r["wx"]["fzfg"] and r["wx"]["fg"] and not r["wx"]["precip"])
check("isd: FM-12 (SYNOP) is skipped", P.parse_isd(isd(rtype="FM-12")) is None)
check("isd: FM-16 (SPECI) is kept", P.parse_isd(isd(rtype="FM-16", rest=met("SPECI KCVG 1/2SM FG")))["rtype"] == "FM-16")
check("isd: suspect visibility (qc 2) is missing", P.parse_isd(isd(visq="2"))["vis_m"] is None)
check("isd: erroneous temperature (qc 7) is missing", P.parse_isd(isd(tq="7"))["t_c"] is None)
check("isd: 999999 visibility is missing", P.parse_isd(isd(vis="999999", visq="9"))["vis_m"] is None)
check("isd: +9999 temperature is missing", P.parse_isd(isd(t="+9999", tq="9"))["t_c"] is None)
check("isd: no AU and no MET text -> wx unknown (never 'no weather')", P.parse_isd(isd())["wx"] is None)
r = P.parse_isd(isd(rest="ADD" + "AU1" + "28002011" + "MA1101361999999"))
check("isd: AU FZFG (descriptor 8, obscuration 2)", r["wx"]["fzfg"] and not r["wx"]["precip"])
r = P.parse_isd(isd(rest="ADD" + "AU1" + "10030011" + "AU2" + "20001011"))
check("isd: AU light snow plus mist", r["wx"]["sn"] and r["wx"]["br"] and r["wx"]["precip"] == {"SN"})
r = P.parse_isd(isd(rest="ADD" + "AU1" + "40030011" + met("METAR KCVG VCSN")))
check("isd: AU vicinity snow is not at the station", not r["wx"]["sn"] and not r["wx"]["precip"])
r = P.parse_isd(isd(rest="ADD" + "AU1" + "25030011"))
check("isd: AU blowing snow", r["wx"]["blsn"] and r["wx"]["sn"])
r = P.parse_isd(isd(rest="ADD" + "AU1" + "10030013" + met("METAR KCVG 2SM -RA BR")))
check("isd: AU with a bad quality code falls back to the METAR text", r["wx"]["precip"] == {"RA"} and not r["wx"]["sn"])
r = P.parse_isd(isd(rest="ADD" + "AU1" + "10030013"))
check("isd: AU bad quality and no METAR text -> unknown", r["wx"] is None)
w = P.wx_from_metar("METAR KXYZ 3/4SM -SHSN BLSN BR OVC010 M02/M03 RMK AO2 SLP123 FZFG")
check("metar: SHSN and BLSN and BR; remarks ignored", w["sn"] and w["blsn"] and w["br"] and not w["fzfg"])
w = P.wx_from_metar("METAR KXYZ 10SM VCSH FEW050 M01/M08")
check("metar: VCSH is not precipitation at the station", not w["precip"])
w = P.wx_from_metar("METAR KXYZ 6SM VCFG BR")
check("metar: VCFG is not fog at the station", not w["fg"] and w["br"])
w = P.wx_from_metar("METAR KXYZ 1/4SM FZDZ FZFG")
check("metar: FZDZ with FZFG is precipitation", w["precip"] == {"DZ"} and w["fzfg"])

p = P.parse_pg1("94789KJFK JFK2021060207401240   0.074    D   0.110   D   227   2   211   2   04R60+")
check("pg1: documentation example", p["icao"] == "KJFK" and p["sigma"] == 0.074 and p["dn"] == "D" and p["sigma2"] == 0.110
      and p["d2"] == 227 and p["w2"] == 2 and p["dg"] == 211 and p["g5"] == 2)
check("pg1: UTC time from the header", p["time"] == dt.datetime(2021, 6, 2, 12, 40, tzinfo=dt.timezone.utc))
p = P.parse_pg1("94789KJFK JFK2021060223400440   0.074    N   0.110   N   227   2   211   2")
check("pg1: UTC rolls to the next day", p["time"] == dt.datetime(2021, 6, 3, 4, 40, tzinfo=dt.timezone.utc) and p["dn"] == "N")
p = P.parse_pg1("94789KJFK JFK2021060207401240                         227   2   211   2")
check("pg1: missing extinction stays missing, wind still read", p["sigma"] is None and p["w2"] == 2 and p["g5"] == 2)
p = P.parse_pg1("94789KJFK JFK2021060207401240   0.074         0.110   D   227   2   211   2")
check("pg1: extinction without its day/night flag is unusable (missing)", p["sigma"] is None and p["w2"] == 2)
p = P.parse_pg1("94789KJFK JFK2021060207401240   0.074    D   0.110   D")
check("pg1: missing wind stays missing", p["w2"] is None and p["g5"] is None)
p = P.parse_pg2("94789KJFK JFK2021020100110511   S     0000    0.01     39997    30.051 30.053 30.047    26   23")
check("pg2: documentation example", p["pid"] == "S" and p["fz"] == 39997.0 and p["tf"] == 26 and p["tdf"] == 23
      and p["time"] == dt.datetime(2021, 2, 1, 5, 11, tzinfo=dt.timezone.utc))
p = P.parse_pg2("94789KJFK JFK2021020100110511   NP    0000    0.00     40012    30.051 30.053 30.047   -12  -15")
check("pg2: NP and negative temperatures", p["pid"] == "NP" and p["tf"] == -12 and p["tdf"] == -15)
p = P.parse_pg2("94789KJFK JFK2021020100110511         0000    0.00     40012    30.051 30.053 30.047")
check("pg2: missing ID and temperature stay missing", p["pid"] is None and p["tf"] is None)
p = P.parse_pg2("94789KJFK JFK2021020100110511   S     0000    0.01     39997    26   23")
check("pg2: pressures missing -> temperature column ambiguous -> missing", p["tf"] is None and p["fz"] == 39997.0)
p = P.parse_pg2("94789KJFK JFK2021020100110511   S -   0000    0.01     39997    30.051 30.053 30.047    26   23")
check("pg2: light intensity token", p["pid"] == "S" and p["intensity"] == "-" and p["tf"] == 26)

# ---- revision 2: parser items 4, 5, 10 ----
w = P.wx_from_metar("METAR KXYZ 1/2SM OVC002 M03/M04 A3001 RMK AO2 PWINO")
check("r2 item 4: PWINO in the remarks -> weather unknown", w is None)
r = P.parse_isd(isd(rest="ADD" + "AU1" + "28002011" + met("METAR KCVG 1/4SM FZFG RMK AO2 PWINO")))
check("r2 item 4: PWINO with AU groups -> weather unknown", r["wx"] is None)
r = P.parse_isd(isd(rest="ADD" + "AU1" + "20992011"))
check("r2 item 4: AU precipitation code 99 (missing) -> unknown", r["wx"] is None)
r = P.parse_isd(isd(rest="ADD" + "AU1" + "20009011"))
check("r2 item 4: AU obscuration 9 (missing) -> unknown", r["wx"] is None)
p = P.parse_pg2("94789KJFK JFK2021020100110511   M     0000    0.00     40012    30.051 30.053 30.047    20   18")
check("r2 item 5: an undocumented precipitation ID is missing", p["pid"] is None and p["tf"] == 20)
p = P.parse_pg2("94789KJFK JFK2021020100110511   UP    0000    0.00     40012    30.051 30.053 30.047    20   18")
check("r2 item 5: only NP, R and S are accepted", p["pid"] is None)
import tempfile  # noqa: E402
shadow = tempfile.mkdtemp()
for nm in ("detect", "parse", "screen", "pipeline", "winterset"):
    open(os.path.join(shadow, nm + ".py"), "w").write("raise RuntimeError('shadow module used')\n")
sys.path.insert(0, shadow)
for k in [k for k in sys.modules if k == "winterset" or k.startswith("winterset.")]:
    del sys.modules[k]
_load_winterset()
from winterset import pipeline as _PL  # noqa: E402
from winterset import parse as _P  # noqa: E402
check("r2 item 10: same-named modules first on sys.path are never used", _PL.D.__file__.endswith(os.path.join("winterset", "detect.py")) and _P.__file__.endswith(os.path.join("winterset", "parse.py")))
sys.path.remove(shadow)

# ---- screens (sections 5, 6, 8) ----
T0 = dt.datetime(2021, 1, 15, 0, 52, tzinfo=dt.timezone.utc)


def rep(h, vis, t_c, fzfg=False, fg=None, br=False, precip=(), sn=None, blsn=False, unknown=False, minute=0):
    wx = None if unknown else {"precip": set(precip), "fg": fzfg if fg is None else fg, "br": br, "fzfg": fzfg,
                               "blsn": blsn, "sn": ("SN" in precip) if sn is None else sn}
    return {"time": T0 + dt.timedelta(hours=h, minutes=minute), "vis_m": vis, "t_c": t_c, "wx": wx}


reps = [rep(0, 16000, -3), rep(1, 400, -4, fzfg=True), rep(2, 400, -4, fzfg=True), rep(3, 800, -4, fzfg=True), rep(4, 8000, -2)]
eps, c = S.fzfg_screen(reps)
check("screen fzfg: one run, ends at the next report", len(eps) == 1 and eps[0]["start"] == reps[1]["time"] and eps[0]["end"] == reps[4]["time"])
reps2 = reps[:2] + [rep(2, 400, -4, fzfg=True, precip=("SN",))] + reps[3:]
eps, c = S.fzfg_screen(reps2)
check("screen fzfg: snow splits the run, is counted, and the two runs < 6 h apart merge (1-minute confirmation then rejects the snow)", len(eps) == 1 and eps[0]["start"] == reps[1]["time"] and eps[0]["end"] == reps2[4]["time"] and c["fzfg_with_precip"] == 1)
eps, _ = S.fzfg_screen(reps2[:3])
check("screen fzfg: a run ends at the snow report", len(eps) == 1 and eps[0]["end"] == reps2[2]["time"])
eps, c = S.fzfg_screen([rep(0, 400, -4, fzfg=True, precip=("SN",), blsn=True)])
check("screen fzfg: FZFG with BLSN counted separately", eps == [] and c["fzfg_with_blsn"] == 1 and c["fzfg_with_precip"] == 0)
eps, _ = S.fzfg_screen([rep(0, 400, -4, fzfg=True), rep(1, 9000, -4), rep(4, 400, -4, fzfg=True), rep(5, 9000, -4)])
check("screen fzfg: runs < 6 h apart merge", len(eps) == 1)
eps, _ = S.fzfg_screen([rep(0, 400, -4, fzfg=True), rep(1, 9000, -4), rep(8, 400, -4, fzfg=True), rep(9, 9000, -4)])
check("screen fzfg: runs 7 h apart stay separate", len(eps) == 2)
eps, _ = S.fzfg_screen([rep(0, 400, -4, fg=True), rep(1, 9000, -4)])
check("screen fzfg: no FZFG token -> no episode", eps == [])
eps, _ = S.fzfg_screen([rep(0, 400, 1, fzfg=True), rep(1, 9000, -4)])
check("screen fzfg: T >= 0 C fails", eps == [])
eps, _ = S.fzfg_screen([rep(0, 400, -4, fzfg=True, unknown=True)])
check("screen fzfg: unknown weather fails", eps == [])

sq = [rep(0, 16000, -2), rep(0, 4828, -2, minute=20), rep(0, 400, -3, precip=("SN",), minute=45)]
check("screen sq: SN at 1/4 SM 25 min after 3 SM", S.sq_screen(sq) == [sq[2]["time"]])
sq = [rep(0, 4828, -2), rep(1, 400, -3, precip=("SN",), minute=5)]
check("screen sq: 3 SM 65 min before is too early", S.sq_screen(sq) == [])
sq = [rep(0, 4828, -2), rep(1, 400, -3, precip=("SN",))]
check("screen sq: 3 SM exactly 60 min before counts (inclusive)", S.sq_screen(sq) == [sq[1]["time"]])
sq = [rep(0, 4828, -2), rep(0, 1200, -3, precip=("SN",), minute=10)]
check("screen sq: 3/4 SM is not low enough", S.sq_screen(sq) == [])
sq = [rep(0, 4828, -2), rep(0, 400, -3, minute=10)]
check("screen sq: no snow, no candidate", S.sq_screen(sq) == [])

w = [rep(h, v, -3) for h, v in ((0, 9000), (1, 1000), (2, 4828))]
check("marginal fzfg: 1000 m minimum counts (inclusive)", S.fzfg_marginal(w))
check("marginal fzfg: 999 m is fog, not marginal", not S.fzfg_marginal([rep(0, 999, -3)]))
check("marginal fzfg: 4829 m is left out, not marginal", not S.fzfg_marginal([rep(0, 4829, -3)]) and S.fzfg_left_out_br([rep(0, 4829, -3)]))
check("marginal fzfg: one report at 0 C fails", not S.fzfg_marginal(w + [rep(3, 9000, 0)]))
check("marginal fzfg: precipitation fails", not S.fzfg_marginal(w + [rep(3, 9000, -3, precip=("SN",))]))
check("marginal fzfg: unknown weather fails", not S.fzfg_marginal(w + [rep(3, 9000, -3, unknown=True)]))
check("marginal fzfg: missing visibility fails", not S.fzfg_marginal(w + [rep(3, None, -3)]))
n = [rep(0, 16000, 2), rep(1, 11265, -1)]
check("null fzfg: cold at one report, >= 11265 m, no weather", S.fzfg_null(n))
check("null fzfg: BR fails", not S.fzfg_null(n + [rep(2, 16000, -1, br=True)]))
check("null fzfg: 11264 m fails", not S.fzfg_null([rep(0, 11264, -1)]))
check("null fzfg: never below freezing fails", not S.fzfg_null([rep(0, 16000, 0)]))
check("marginal sq (reports): SN somewhere", S.sq_marginal_reports([rep(0, 16000, -1), rep(1, 2000, -1, precip=("SN",))]))
check("null sq: T <= 2 C, no SN, >= 4828 m", S.sq_null([rep(0, 4828, 2)]))
check("null sq: SN fails", not S.sq_null([rep(0, 9000, 0, precip=("SN",))]))
check("null sq: 3 C everywhere fails", not S.sq_null([rep(0, 9000, 3)]))
check("null sq: unknown weather fails", not S.sq_null([rep(0, 9000, 0, unknown=True)]))
check("null sq: empty window fails", not S.sq_null([]))
check("marginal and null fzfg: empty window fails", not S.fzfg_marginal([]) and not S.fzfg_null([]))

print("%d failed" % len(FAILS))
sys.exit(1 if FAILS else 0)
