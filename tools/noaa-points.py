#!/usr/bin/env python3
"""Native NOAA point snapshots for the shared point layer (payload schema 2, method noaa-points-v1).

Reads one model cycle from NOAA's public AWS buckets by byte range (the .idx inventory picks each GRIB message), decodes
it with ecCodes and keeps the nearest grid value at each point. No Open-Meteo, no other source is substituted: a field
or hour that is not in the native file is written as null and recorded under "missing" or "unavailableHours".
Field names match Open-Meteo's hourly names so existing client code maps one to one. Units: °C, mm, kn, J/kg, m, %.
Snowfall is not written: turning liquid precipitation into snow depth is a calculation choice left to the owner.

Local and read-only: writes only the --out directory. Requires eccodes (the collectors pin 2.50.0).
"""
import argparse, concurrent.futures as cf, datetime as dt, hashlib, json, math, re, threading, time, urllib.parse, urllib.request
from pathlib import Path

UTC = dt.timezone.utc
UA = {"User-Agent": "forecast-ops point collector (+github.com/WxMan33/forecast-ops)"}  # the project, not a person (ws11)
KN = 1.943844492  # knots per m/s

# name -> (GRIB shortName in the .idx, level text, kind). kind: inst | acc | u | v | speed | dir
COMMON = {
    "temperature_2m": ("TMP", "2 m above ground", "inst"),
    "dew_point_2m": ("DPT", "2 m above ground", "inst"),
    "precipitation": ("APCP", "surface", "acc"),
    "wind_u_10m": ("UGRD", "10 m above ground", "u"),
    "wind_v_10m": ("VGRD", "10 m above ground", "v"),
    "wind_gusts_10m": ("GUST", "surface", "inst"),
    "cape": ("CAPE", "surface", "inst"),
    "visibility": ("VIS", "surface", "inst"),
    "cloud_cover": ("TCDC", "entire atmosphere", "inst"),
}
SNOW_ODDS_IN = ((0.1, "0p1in", "0.00254"), (1, "1in", "0.0254"), (2, "2in", "0.0508"), (4, "4in", "0.1016"),
                (6, "6in", "0.1524"), (8, "8in", "0.2032"), (10, "10in", "0.254"), (12, "12in", "0.3048"))
SNOW_ODDS = {f"snowfall_probability_gt_{tag}": ("ASNOW", "surface", f"probacc6:prob >{m}") for _, tag, m in SNOW_ODDS_IN}
SNOW_ODDS_LAST = 54  # NBM publishes 6 h ASNOW exceedance windows ending f006 to f054 only

MODELS = {
    "hrrr": {"root": "https://noaa-hrrr-bdp-pds.s3.amazonaws.com/",
             "key": lambda c, h, e=None: f"hrrr.{c:%Y%m%d}/conus/hrrr.t{c:%H}z.wrfsfcf{h:02d}.grib2",
             # the pressure-level file, for fields the surface file lacks (kind "inst@prs"): read only when such a field is asked for
             "files": {"prs": lambda c, h, e=None: f"hrrr.{c:%Y%m%d}/conus/hrrr.t{c:%H}z.wrfprsf{h:02d}.grib2"},
             "hours": lambda c: list(range(0, 49 if c.hour % 6 == 0 else 19)),
             # ASNOW: HRRR's own snowfall (ws5, Winter #14), a running total from the cycle start (0-h), differenced to
             # hour-ending like GFS precipitation. Native model snowfall, never a conversion from precipitation.
             "fields": {**COMMON, "snowfall": ("ASNOW", "surface", "acc")}, "units": {"snowfall": "m"},  # ecCodes: "unknown"; GRIB2 0/1/29 is metres
             "attribution": "NOAA/NCEP HRRR"},
    "gfs": {"root": "https://noaa-gfs-bdp-pds.s3.amazonaws.com/",
            "key": lambda c, h, e=None: f"gfs.{c:%Y%m%d}/{c:%H}/atmos/gfs.t{c:%H}z.pgrb2.0p25.f{h:03d}",
            # hourly to f120, then 3-hourly to f336 (14 days; Brad, #84 via ws0). Published by about +4:58, before the +5:35 job
            "hours": lambda c: list(range(0, 121)) + list(range(123, 337, 3)),
            "fields": {**COMMON, "visibility": ("VIS", "surface", "inst"), "cape": ("CAPE", "surface", "inst")},
            "attribution": "NOAA/NCEP GFS"},
    "nbm": {"root": "https://noaa-nbm-grib2-pds.s3.amazonaws.com/",
            "key": lambda c, h, e=None: f"blend.{c:%Y%m%d}/{c:%H}/core/blend.t{c:%H}z.core.f{h:03d}.co.grib2",
            # Hourly files through f048, then 3-hourly to f192, then 6-hourly to f264 (11 days; NBM publishes no later
            # file). Only the 00/06/12/18Z cycles have 6 h precipitation windows that tile from f048 (48-54, 54-60, ...);
            # other cycles' windows end on odd hours (ws3 review, #84 8106026991). Past f192 each step is one 6 h window.
            "hours": lambda c: list(range(1, 49)) + list(range(51, 193, 3)) + list(range(198, 265, 6)),
            "fields": {"temperature_2m": ("TMP", "2 m above ground", "inst"), "dew_point_2m": ("DPT", "2 m above ground", "inst"),
                       "precipitation": ("APCP", "surface", "acc"), "wind_speed_10m": ("WIND", "10 m above ground", "speed"),
                       "wind_direction_10m": ("WDIR", "10 m above ground", "dir"), "wind_gusts_10m": ("GUST", "10 m above ground", "inst"),
                       "visibility": ("VIS", "surface", "inst"), "cloud_cover": ("TCDC", "surface", "inst"),
                       # Native NBM fields (ws4/ws0): ASNOW is the Blend's own snowfall (metres; ecCodes names its unit
                       # "unknown"), not a conversion from precipitation. TSTM is the probability of thunder in a window.
                       "snowfall": ("ASNOW", "surface", "acc"), "thunder_probability": ("TSTM", "surface", "probwin"),
                       # NBM PoP: NBM's own probability of at least 0.254 mm (0.01 in) in a window, chained end to end like
                       # TSTM (1 h windows to f048, then 6 h); labelled NBM PoP wherever it is shown, never NWS PoP. Named nbm_pop, not
                       # precipitation_probability, so no page takes it up until one is wired to show it with that label.
                       "nbm_pop": ("APCP", "surface", "probwin:prob >0.254"),
                       # NBM's own 12 h maximum and minimum 2 m temperature (ws5, Winter #14): true daily highs and lows, not the
                       # extremes of sampled hours. Fixed UTC windows: the max over 12-00Z (US daytime), the min over 00-12Z
                       # (US night), f012 to f264. Window values under intervals, never spread into hours.
                       "temperature_2m_max": ("TMAX", "2 m above ground", "ext12:max"),
                       "temperature_2m_min": ("TMIN", "2 m above ground", "ext12:min"),
                       # NBM PTYPE probabilities (code table 4.201), instantaneous at each hour, unconditional (they
                       # include the chance of no precipitation, so the four don't sum to 100). Flat fields (ws4).
                       "ptype_probability_rain": ("PTYPE", "surface", "prob:prob >=1 <2"),
                       "ptype_probability_freezing_rain": ("PTYPE", "surface", "prob:prob >=3 <4"),
                       "ptype_probability_snow": ("PTYPE", "surface", "prob:prob >=5 <7"),
                       "ptype_probability_ice_pellets": ("PTYPE", "surface", "prob:prob >=8 <9"),
                       # NBM's chance of more than N inches of its own snowfall (ASNOW) in each 6 h window ending on
                       # 00/06/12/18Z. Thresholds are published in metres; NBM has no such windows past f054.
                       **SNOW_ODDS},
            "units": {"snowfall": "m"},
            "attribution": "NOAA/NWS National Blend of Models"},
}
# RRFS (operational bucket, the one tools/rrfs-point.py reads): 3 km CONUS, hourly, 84 h at 00/06/12/18Z, else 18 h.
MODELS["rrfs"] = {"root": "https://noaa-rrfs-ops-pds.s3.amazonaws.com/",
                  "key": lambda c, h, e=None: f"rrfs.{c:%Y%m%d}/{c:%H}/rrfs.t{c:%H}z.2dfld.3km.f{h:03d}.conus.grib2",
                  "hours": lambda c: list(range(0, 85 if c.hour % 6 == 0 else 19)),
                  "fields": {**COMMON, "cloud_cover": ("TCDC", "entire atmosphere (considered as a single layer)", "inst")},
                  "attribution": "NOAA/NCEP RRFS"}
# RRFS ensemble (same bucket): five perturbed members m001-m005, 3 km CONUS, hourly to f060 at 00/06/12/18Z; one member per
# file ("2dfldnomads", ENS=+N). Members only, no control and no time-lagged REFS. The fields the blend reads.
MODELS["rrfsens"] = {"root": "https://noaa-rrfs-ops-pds.s3.amazonaws.com/",
                     "key": lambda c, h, e: f"rrfsens.{c:%Y%m%d}/{c:%H}/m{int(e[1:]):03d}/rrfs.t{c:%H}z.m{int(e[1:]):03d}.2dfldnomads.3km.f{h:03d}.conus.grib2",
                     "hours": lambda c: list(range(0, 61)), "members": [f"p{i:02d}" for i in range(1, 6)], "ens": r"ENS=\+\d+",
                     "fields": {k: COMMON[k] for k in ("temperature_2m", "dew_point_2m", "precipitation", "wind_u_10m", "wind_v_10m", "wind_gusts_10m")},
                     "attribution": "NOAA/NCEP RRFS ensemble"}
# GEFS 0.25° "s" files: control (gec00) and 30 perturbed members (gep01..gep30), 3-hourly. Kept at f168: f240
# posts about 5.5 h after the cycle, after this job starts, so a longer list would always step back a cycle (ws3,
# heads-up#84). Records carry an ENS=
# qualifier. TCDC here is a time average, so it is left out; CPOFP (percent frozen) is kept as data for a later
# owner-approved snow method, and is not turned into snowfall.
MODELS["gefs"] = {"root": "https://noaa-gefs-pds.s3.amazonaws.com/",
                  "key": lambda c, h, e: f"gefs.{c:%Y%m%d}/{c:%H}/atmos/pgrb2sp25/ge{e}.t{c:%H}z.pgrb2s.0p25.f{h:03d}",
                  "hours": lambda c: list(range(0, 169, 3)), "members": ["c00"] + [f"p{i:02d}" for i in range(1, 31)],
                  "ens": r"ENS=(low-res ctl|hi-res ctl|[+-]\d+)",
                  # Only what the ensemble views read (blendEns, winter: temperature, precipitation, snowfall inputs).
                  # All fields would be about 10 GB a cycle; these three are about a third of that.
                  "fields": {"temperature_2m": COMMON["temperature_2m"], "precipitation": COMMON["precipitation"],
                             "frozen_precip_percent": ("CPOFP", "surface", "inst")},
                  "attribution": "NOAA/NCEP GEFS"}
# Opt-in field sets (--fields NAME), for models whose files carry them. "snowmaking" (ws3's Region tab): surface pressure
# for wet bulb, and HRRR/RRFS categorical precipitation flags (0/1 each hour). ptype is mapped one to one from the flags
# (CFRZR -> freezing_rain, else CICEP -> sleet, else CRAIN+CSNOW -> mix, CRAIN -> rain, CSNOW -> snow, none -> null); nothing is converted to snowfall.
FIELD_SETS = {"snowmaking": {"surface_pressure": ("PRES", "surface", "inst"), "rain_flag": ("CRAIN", "surface", "inst"),
                             "snow_flag": ("CSNOW", "surface", "inst"), "freezing_rain_flag": ("CFRZR", "surface", "inst"),
                             "ice_pellets_flag": ("CICEP", "surface", "inst")}}
# "soil" (ws5, Winter #14): HRRR's own skin-level soil temperature (TSOIL 0 m), for pavement and ground cold; it is only
# in HRRR's wrfprs file (1.93 MB a record, about 97 MB per 48 h run with that file's index), so it is opt-in.
FIELD_SETS["soil"] = {"soil_temperature_0cm": ("TSOIL", "0-0 m below ground", "inst@prs")}
FIELD_SET_MODELS = {"snowmaking": ("hrrr", "rrfs"), "soil": ("hrrr",)}
FLAG_TYPE = {"rain_flag": "rain", "snow_flag": "snow", "freezing_rain_flag": "freezing_rain", "ice_pellets_flag": "sleet"}

# Unit strings are exactly the ones fo-point/1's adapter accepts: °C, kn, m/s, mm, cm, m, %, °, J/kg, K.
# ECMWF open data on AWS (CC BY 4.0, attribution required; not public domain). IFS HRES 0.25°: 3-hourly to 144 h, then
# 6-hourly (00/12Z to 360 h; 06/18Z to 90 h). IFS and ENS are collected to 360 h from the 00/12Z runs (Brad, #84: ECMWF cap
# ~11.2 GB/day); ENS 00Z f360 is posted by about +8:24, before the +8:50 job. ENS: 50 perturbed members (the open ENS stream has no control member);
# collected for 2 m temperature and precipitation. 10fg is the maximum gust since the previous step; mucape is
# most-unstable CAPE. AIFS Single (ECMWF's machine-learning model, also CC BY 4.0): 6-hourly from every run, with no
# gust, CAPE or precipitation type in the open feed; collected to 168 h.
ECMWF_ROOT = "https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com/"
# The same files on ECMWF's Google Cloud open-data bucket (same paths, same bytes). --mirror gcs selects it; the AWS
# bucket throttles some clients with 503 SlowDown.
MIRRORS = {k: {"gcs": "https://storage.googleapis.com/ecmwf-open-data/"} for k in ("ifs", "ens", "aifs")}
ECMWF_HOURS = lambda c: [h for h in (list(range(0, 145, 3)) + list(range(150, 361, 6))) if h <= (360 if c.hour % 12 == 0 else 90)]
MODELS["ifs"] = {"root": ECMWF_ROOT, "index": "ecmwf", "license": "CC-BY-4.0", "workers": 3,
                 "key": lambda c, h, e=None: f"{c:%Y%m%d}/{c:%H}z/ifs/0p25/oper/{c:%Y%m%d%H}0000-{h}h-oper-fc.grib2",
                 "hours": ECMWF_HOURS, "fields":
                 {"temperature_2m": ("TMP", "2 m above ground", "inst"), "dew_point_2m": ("DPT", "2 m above ground", "inst"),
                  "precipitation": ("APCP", "surface", "acc"), "wind_u_10m": ("UGRD", "10 m above ground", "u"),
                  "wind_v_10m": ("VGRD", "10 m above ground", "v"), "wind_gusts_10m": ("GUST", "surface", "inst"),
                  "cloud_cover": ("TCDC", "entire atmosphere", "inst"), "cape": ("CAPE", "surface", "inst")},
                 "attribution": "© ECMWF, ECMWF open data (CC BY 4.0), source www.ecmwf.int"}
MODELS["ens"] = {"root": ECMWF_ROOT, "index": "ecmwf", "license": "CC-BY-4.0", "workers": 3, "ens": r"ENS=\+\d+",
                 "key": lambda c, h, e=None: f"{c:%Y%m%d}/{c:%H}z/ifs/0p25/enfo/{c:%Y%m%d%H}0000-{h}h-enfo-ef.grib2",
                 "hours": ECMWF_HOURS, "members": [f"p{i:02d}" for i in range(1, 51)],
                 "fields": {"temperature_2m": ("TMP", "2 m above ground", "inst"), "precipitation": ("APCP", "surface", "acc")},
                 "attribution": "© ECMWF, ECMWF open data (CC BY 4.0), source www.ecmwf.int"}
MODELS["aifs"] = {"root": ECMWF_ROOT, "index": "ecmwf", "license": "CC-BY-4.0", "workers": 3,
                  "key": lambda c, h, e=None: f"{c:%Y%m%d}/{c:%H}z/aifs-single/0p25/oper/{c:%Y%m%d%H}0000-{h}h-oper-fc.grib2",
                  "hours": lambda c: list(range(0, 169, 6)), "fields":
                  {"temperature_2m": ("TMP", "2 m above ground", "inst"), "dew_point_2m": ("DPT", "2 m above ground", "inst"),
                   "precipitation": ("APCP", "surface", "acc"), "wind_u_10m": ("UGRD", "10 m above ground", "u"),
                   "wind_v_10m": ("VGRD", "10 m above ground", "v"), "cloud_cover": ("TCDC", "entire atmosphere", "inst")},
                  "attribution": "© ECMWF, ECMWF open data, AIFS Single (CC BY 4.0), source www.ecmwf.int"}
UNITS = {"temperature_2m": "°C", "dew_point_2m": "°C", "precipitation": "mm", "wind_speed_10m": "kn", "wind_direction_10m": "°",
         "wind_gusts_10m": "kn", "cape": "J/kg", "visibility": "m", "cloud_cover": "%",
         "frozen_precip_percent": "%", "surface_pressure": "hPa", "rain_flag": "0/1", "snow_flag": "0/1",
         "freezing_rain_flag": "0/1", "ice_pellets_flag": "0/1", "ptype": "category", "snowfall": "cm",
         "thunder_probability": "%", "nbm_pop": "%", "temperature_2m_max": "°C", "temperature_2m_min": "°C", "soil_temperature_0cm": "°C", "ptype_probability_rain": "%", "ptype_probability_freezing_rain": "%",
         "ptype_probability_snow": "%", "ptype_probability_ice_pellets": "%", **{k: "%" for k in SNOW_ODDS}}


class HostDown(OSError):
    """A host still answering 5xx, or timing out or refusing connections, after fetch()'s retries: the host is the problem,
    not the file (a missing file is FileNotFoundError). on_one_host() then runs the whole cycle again on the other
    official copy of the files."""


HOST_DOWN = []  # URLs given up on with HostDown since on_one_host() last reset it; one entry per request


def host_down_error(e):
    """True for a failure that says the host is unwell, not that the file is missing or wrong."""
    if isinstance(e, urllib.error.HTTPError): return e.code >= 500
    return isinstance(e, (urllib.error.URLError, TimeoutError, ConnectionError))  # a dropped connection is a ConnectionError


def give_up(url, e):
    """The error to raise after the last try: HostDown (recorded) when the host is unwell, else the error itself."""
    if not host_down_error(e): return e
    HOST_DOWN.append(url)
    return HostDown(f"{urllib.parse.urlsplit(url).netloc}: {e}")


def given_up_on(url):
    """True once a request to this URL's host has been given up on as HostDown in this cycle: the cycle runs again from
    the other copy anyway, so its other requests stop at once instead of each waiting out its retries (ws3 saw a run sit
    14 minutes on AWS 503s while the Google copy answered)."""
    host = urllib.parse.urlsplit(url).netloc
    return any(urllib.parse.urlsplit(u).netloc == host for u in list(HOST_DOWN))


def fetch(url, rng=None, limit=60_000_000):
    h = dict(UA)
    if rng: h["Range"] = "bytes=%d-%d" % rng
    tries = 8 if "ecmwf" in url else 4
    for attempt in range(tries):
        if given_up_on(url): raise HostDown(f"{urllib.parse.urlsplit(url).netloc}: given up on earlier in this cycle")
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=40) as r:
                if rng and (r.status != 206 or r.headers.get("Content-Range", "").split("/")[0] != "bytes %d-%d" % rng):
                    raise ValueError("server did not return the requested byte range")
                b = r.read(limit + 1)
            if len(b) > limit: raise ValueError("response over the size bound")
            if rng and len(b) != rng[1] - rng[0] + 1: raise ValueError("truncated GRIB message")
            return b
        except urllib.error.HTTPError as e:
            if e.code == 404: raise FileNotFoundError(url)
            if attempt == tries - 1: raise give_up(url, e) from e
        except Exception as e:
            if attempt == tries - 1: raise give_up(url, e) from e
        time.sleep((1 + attempt * 2) * (2 if "ecmwf" in url else 1))


def inventory(text):
    """[(fields, start, end_or_None)] from a wgrib2-style .idx."""
    rows = [x.split(":") for x in text.splitlines() if re.match(r"^\d+:\d+:", x)]
    return [(r, int(r[1]), int(rows[i + 1][1]) - 1 if i + 1 < len(rows) else None) for i, r in enumerate(rows)]


ECMWF_MAP = {  # ECMWF param -> (NOAA-style name, level text) so one selection path serves both index formats
    "2t": ("TMP", "2 m above ground"), "2d": ("DPT", "2 m above ground"), "tp": ("APCP", "surface"),
    "10u": ("UGRD", "10 m above ground"), "10v": ("VGRD", "10 m above ground"), "10fg": ("GUST", "surface"),
    "10fg3": ("GUST", "surface"),  # ECMWF posts the gust since the previous step as 10fg3 at steps 93-144 (3-hourly), 10fg elsewhere
    "tcc": ("TCDC", "entire atmosphere"), "mucape": ("CAPE", "surface")}


def ecmwf_inventory(text):
    """ECMWF open-data .index (JSON lines) -> the (fields, start, end) rows inventory() returns. tp is accumulated from
    the start of the run, so it becomes '0-h hour acc fcst'; ensemble members get an ENS=+N tag."""
    out = []
    for line in text.splitlines():
        if not line.startswith("{"): continue
        d = json.loads(line)
        if d.get("levtype") != "sfc" or d.get("param") not in ECMWF_MAP: continue
        var, level = ECMWF_MAP[d["param"]]
        h = int(d["step"])
        tt = f"0-{h} hour acc fcst" if d["param"] == "tp" else ("anl" if h == 0 else f"{h} hour fcst")
        extra = f"ENS=+{int(d['number'])}" if d.get("type") == "pf" else ""
        row = ["0", str(d["_offset"]), f"d={d['date']}{d['time'][:2]}", var, level, tt, extra]
        out.append((row, d["_offset"], d["_offset"] + d["_length"] - 1))
    return out


def plain(row, ens=None):
    """True for a single-forecast record: no probability, percentile or std-dev qualifier after the time field.
    For ensemble files (ens = regex), exactly one member tag is allowed."""
    extra = [x for x in row[6:] if x]
    if ens: return len(extra) == 1 and re.fullmatch(ens, extra[0]) is not None
    return not extra


def find_prob(rows, var, level, timetext, qualifier):
    """A probability record with exactly this qualifier, e.g. NBM 'PTYPE:surface:6 hour fcst:prob >=1 <2:prob fcst 1/1'."""
    for row, s, e in rows:
        if row[3] == var and row[4] == level and row[5] == timetext and len(row) > 6 and row[6] == qualifier:
            return (s, e)
    return None


def find(rows, var, level, timetext, ens=None):
    for row, s, e in rows:
        if row[3] == var and row[4] == level and row[5] == timetext and plain(row, ens):
            return (s, e)
    return None


def find_prob_window(rows, var, level, a, b, qualifier):
    """The 'a-b hour acc fcst' record with exactly this probability qualifier, e.g. NBM 'ASNOW:surface:0-6 hour acc fcst:prob >0.0254'."""
    return find_prob(rows, var, level, f"{a}-{b} hour acc fcst", qualifier)


def extreme_window(rows, var, level, a, b, how):
    """The single-forecast 'a-b hour max fcst' (or min) record, e.g. NBM 'TMAX:2 m above ground:6-18 hour max fcst'."""
    for row, s, e in rows:
        if row[3] == var and row[4] == level and row[5] == f"{a}-{b} hour {how} fcst" and not [x for x in row[6:] if x]:
            return (s, e)
    return None


def prob_windows(rows, var, level, hour, qualifier=None):
    """{start: byte range} for every 'a-hour hour acc fcst' window-probability record ending at this hour: NBM TSTM's
    plain "probability forecast" ones, or with a qualifier those carrying exactly it (NBM PoP: 'APCP:surface:5-6 hour acc
    fcst:prob >0.254:prob fcst 255/255')."""
    out = {}
    for row, s, e in rows:
        extra = [x for x in row[6:] if x]
        mine = (len(extra) >= 1 and extra[0] == qualifier) if qualifier else extra == ["probability forecast"]
        m = re.fullmatch(r"(\d+)-(\d+) hour acc fcst", row[5]) if row[3] == var and row[4] == level and mine else None
        if m and int(m.group(2)) == hour:
            out[int(m.group(1))] = (s, e)
    return out


def acc_windows(rows, var, level, hour, ens=None):
    """{start: byte range} for every 'a-hour hour acc fcst' single-forecast record ending at this hour. wgrib2 writes whole
    days as days ('ASNOW:surface:0-1 day acc fcst' at HRRR f024, '0-2 day' at f048). Those are read only where no
    hour-form window ends at this hour: GFS writes its running total as '0-5 day acc' at f120 beside '114-120 hour acc', and
    taking it there would switch the chain to (0-120)-(0-119) (ws9, #84)."""
    out, days = {}, {}
    for row, s, e in rows:
        m = re.fullmatch(r"(\d+)-(\d+) (hour|day) acc fcst", row[5]) if row[3] == var and row[4] == level and plain(row, ens) else None
        if not m: continue
        k = 24 if m.group(3) == "day" else 1
        if int(m.group(2)) * k == hour:
            (days if k == 24 else out)[int(m.group(1)) * k] = (s, e)
    return out or days


def lambert_cone(lat1, lat2):
    """The cone constant of a Lambert conformal grid (sin of the standard latitude when there is one)."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    if abs(lat1 - lat2) < 1e-9: return math.sin(p1)
    return math.log(math.cos(p1) / math.cos(p2)) / math.log(math.tan(math.pi / 4 + p2 / 2) / math.tan(math.pi / 4 + p1 / 2))


def earth_relative(u, v, lon, cone, lov):
    """Grid-relative (u, v) on a Lambert conformal grid -> earth-relative, at this longitude (the NCEP/WRF rotation:
    angle = cone x (lon - LoV); u_e = u cos + v sin, v_e = -u sin + v cos)."""
    a = math.radians(cone * ((((lon - lov) + 180) % 360) - 180))
    return u * math.cos(a) + v * math.sin(a), -u * math.sin(a) + v * math.cos(a)


def _wrap180(x): return ((x + 180) % 360) - 180


def _dist_km(lat1, lon1, lat2, lon2, r_km):
    a = math.sin(math.radians(lat2 - lat1) / 2) ** 2 + \
        math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 2 * r_km * math.asin(min(1.0, math.sqrt(a)))


def grid_geometry(get):
    """The grid's shape for nearest_cell, from GRIB keys (get(key) -> value), or None for a grid it does not handle (the
    caller then asks ecCodes for every point). Distances use the grid's own earth radius, as ecCodes does. ws6's port (#88 8226572275): Lambert conformal on a sphere (HRRR, RRFS, NBM)
    and regular lat/lon (GFS, GEFS, ECMWF), stored in the usual scanning order only."""
    t = get("gridType")
    if t == "lambert":
        if get("shapeOfTheEarth") not in (1, 6) or get("iScansNegatively") != 0 or get("jScansPositively") != 1 \
                or get("jPointsAreConsecutive") != 0:
            return None
        return {"type": "lambert", "Ni": get("Nx"), "Nj": get("Ny"), "lat1": get("latitudeOfFirstGridPointInDegrees"),
                "lon1": get("longitudeOfFirstGridPointInDegrees"), "LaD": get("LaDInDegrees"), "LoV": get("LoVInDegrees"),
                "Latin1": get("Latin1InDegrees"), "Latin2": get("Latin2InDegrees"), "Dx": get("DxInMetres"), "Dy": get("DyInMetres"),
                "R": float(get("radius"))}
    if t == "regular_ll":
        if get("shapeOfTheEarth") not in (0, 1, 6) or get("iScansNegatively") != 0 or get("jPointsAreConsecutive") != 0: return None
        return {"type": "regular_ll", "R": float(get("radius")), "Ni": get("Ni"), "Nj": get("Nj"), "lat0": get("latitudeOfFirstGridPointInDegrees"),
                "lon0": get("longitudeOfFirstGridPointInDegrees"), "di": get("iDirectionIncrementInDegrees"),
                "dj": get("jDirectionIncrementInDegrees"), "jsign": 1 if get("jScansPositively") == 1 else -1}
    return None


def _lambert(g):
    """Forward (lat, lon -> x, y metres) and inverse Lambert conformal on the grid's sphere, origin at the first grid point."""
    p1, p2, R = math.radians(g["Latin1"]), math.radians(g["Latin2"]), g["R"]
    t = lambda p: math.tan(math.pi / 4 + p / 2)
    n = lambert_cone(g["Latin1"], g["Latin2"])
    F = math.cos(p1) * t(p1) ** n / n
    rho = lambda lat: R * F / t(math.radians(lat)) ** n
    rho0 = rho(g["LaD"])

    def fwd(lat, lon):
        th, r = n * math.radians(_wrap180(lon - g["LoV"])), rho(lat)
        return r * math.sin(th), rho0 - r * math.cos(th)

    def inv(x, y):
        sg = 1 if n > 0 else -1
        r, th = sg * math.hypot(x, rho0 - y), math.atan2(sg * x, sg * (rho0 - y))
        return math.degrees(2 * math.atan((R * F / r) ** (1 / n)) - math.pi / 2), _wrap180(g["LoV"] + math.degrees(th) / n)
    x1, y1 = fwd(g["lat1"], g["lon1"])
    return fwd, inv, x1, y1


def off_grid_km(g):
    """Farther than this from its nearest cell, a point is off the grid (one grid step)."""
    return max(g["Dx"], g["Dy"]) / 1000 if g["type"] == "lambert" else max(g["di"], g["dj"]) * 111.2


def nearest_cell(g, lat, lon):
    """ecCodes' nearest grid point without ecCodes' search: the closest by great-circle distance among the candidates around
    the point (the 4 surrounding on lat/lon; a 4x4 window in Lambert x/y, clamped onto the grid, which is ecCodes' edge
    answer). Returns (index on the regular grid, as codes_grib_find_nearest gives it, lat, lon, km), or None. ws6 matched ecCodes at
    54 points on NBM and HRRR; the collector still checks one point per grid against ecCodes and refuses on a mismatch."""
    best = None

    def consider(j, i, plat, plon, r_km):
        nonlocal best
        d = _dist_km(lat, lon, plat, plon, r_km)
        if best is None or d < best[4]: best = (j, i, plat, plon, d)
    if g["type"] == "regular_ll":
        fj, fi = (lat - g["lat0"]) / (g["jsign"] * g["dj"]), ((lon - g["lon0"]) % 360) / g["di"]
        for j in (math.floor(fj), math.ceil(fj)):
            for i0 in (math.floor(fi), math.ceil(fi)):
                i = i0 % g["Ni"]
                if 0 <= j < g["Nj"]: consider(j, i, g["lat0"] + g["jsign"] * g["dj"] * j, _wrap180(g["lon0"] + g["di"] * i), g["R"] / 1000)
    else:
        fwd, inv, x1, y1 = g.get("_proj") or _lambert(g)
        x, y = fwd(lat, lon)
        fi = min(max((x - x1) / g["Dx"], 0), g["Ni"] - 1)
        fj = min(max((y - y1) / g["Dy"], 0), g["Nj"] - 1)
        for j in range(math.floor(fj) - 1, math.floor(fj) + 3):
            for i in range(math.floor(fi) - 1, math.floor(fi) + 3):
                if 0 <= j < g["Nj"] and 0 <= i < g["Ni"]:
                    plat, plon = inv(x1 + i * g["Dx"], y1 + j * g["Dy"]); consider(j, i, plat, plon, g["R"] / 1000)
    if best is None: return None  # a regional grid that doesn't hold the point: the caller asks ecCodes (ws6's review)
    j, i, plat, plon, d = best
    return j * g["Ni"] + i, plat, plon, d


IDX_CACHE, IDX_LOCK = {}, threading.Lock()  # an ensemble file's index serves every member


def mirror_odd_row_index(idx, nx):
    """NBM writes alternate rows in opposite directions (GRIB alternativeRowScanning). ecCodes locates a point on the regular
    grid, but the values array keeps file order, so on odd rows the column is mirrored. Shared with tools/grid-pack.py."""
    row, col = divmod(idx, nx)
    return row * nx + (nx - 1 - col) if row % 2 else idx


def odd_rows_mirrored(a):
    """Check on the data that mirroring the odd rows of a 2-D field (rows x nx, missing as NaN) is what makes neighbouring
    rows agree. True: mirrored rows agree better. None: a tie (e.g. an all-zero precipitation field), so the caller can't tell
    and must not cache. Raises if the plain order agrees better, or nothing can be compared: ecCodes may already re-order
    values, and guessing would put every odd-row point on the wrong side of the grid."""
    import numpy as np
    even = a[0:-1:2][: a[1::2].shape[0]]
    plain = np.nanmean(np.abs(a[1::2] - even)) if a.shape[0] > 1 else np.nan
    flip = np.nanmean(np.abs(a[1::2, ::-1] - even)) if a.shape[0] > 1 else np.nan
    if not (np.isfinite(flip) and np.isfinite(plain)) or flip > plain:
        raise ValueError(f"alternate-row check failed (mirrored {flip:.3f} vs plain {plain:.3f}): "
                         "ecCodes may already re-order values; refusing to guess")
    return None if flip == plain else True


class Collector:
    def __init__(self, model, cycle, points, workers=12, member=None, grid=None):
        self.m, self.name, self.cycle, self.points, self.workers, self.member = MODELS[model], model, cycle, points, workers, member
        self.ens = self.m.get("ens")
        if self.ens and member is not None:  # the tag must name THIS member (ECMWF ENS keeps all members in one file)
            self.ens = r"ENS=(low-res ctl|hi-res ctl)" if member.startswith("c") else rf"ENS=\+{int(member[1:])}"
        self.grid, self.lock, self.evidence, self.bytes = grid if grid is not None else {}, threading.Lock(), [], 0
        self.rot, self.rot_lons = {}, None  # grid-relative winds: {var: (cone, LoV)} and the grid-cell longitudes

    def url(self, h, file=None):
        return self.m["root"] + (self.m["files"][file] if file else self.m["key"])(self.cycle, h, self.member)

    def decode(self, h, rng, var, file=None):
        from eccodes import codes_new_from_message, codes_get, codes_grib_find_nearest, codes_release
        blob = fetch(self.url(h, file), rng)
        g = codes_new_from_message(blob)
        try:
            if codes_get(g, "dataDate") != int(self.cycle.strftime("%Y%m%d")) or codes_get(g, "dataTime") != self.cycle.hour * 100:
                raise ValueError("GRIB cycle mismatch")
            if codes_get(g, "endStep") != h:
                raise ValueError(f"GRIB valid time mismatch (endStep {codes_get(g, 'endStep')}, want {h})")
            if self.member is not None and codes_get(g, "perturbationNumber") != int(self.member[1:]):
                raise ValueError(f"GRIB member mismatch ({codes_get(g, 'perturbationNumber')}, want {self.member})")
            gid = (codes_get(g, "gridType"), codes_get(g, "numberOfDataPoints"), codes_get(g, "latitudeOfFirstGridPointInDegrees"),
                   codes_get(g, "longitudeOfFirstGridPointInDegrees"))
            with self.lock:
                field = None
                if gid not in self.grid:
                    near = []
                    # NBM writes alternate rows in opposite directions (scanning mode bit 0x10). ecCodes 2.50 locates the
                    # point on the regular grid, but the values array keeps file order, so odd rows are mirrored here.
                    # Checked against NBM's own station text at KCVG, KORD, KIND and KDEN (within 1 °F after the fix).
                    boustro = codes_get(g, "alternativeRowScanning") == 1
                    nx = codes_get(g, "Nx") if boustro else None
                    if boustro:  # guard: re-check on the data that mirroring odd rows is what makes neighbours agree
                        import numpy as np
                        from eccodes import codes_get_values
                        field = codes_get_values(g)
                        a = np.asarray(field, dtype=float).reshape(-1, nx)
                        a[a == codes_get(g, "missingValue")] = np.nan
                        undecided = odd_rows_mirrored(a) is None  # e.g. an all-zero precipitation field: can't tell, so don't cache
                    # ecCodes' find_nearest costs ~1.3 s a point on NBM, 0.6 s on HRRR (ws6, #88): it is asked for the first
                    # point only, as a check on nearest_cell, which places the rest. Any disagreement stops the run.
                    geo = grid_geometry(lambda k: codes_get(g, k))
                    if geo and geo["type"] == "lambert": geo["_proj"] = _lambert(geo)
                    checked = False  # the first point on the grid is checked against ecCodes
                    for p in self.points:
                        mine = nearest_cell(geo, p["lat"], p["lon"]) if geo else None
                        on = mine is not None and mine[3] <= off_grid_km(geo)
                        # off the grid (more than one grid step from any cell) ecCodes' edge answer can differ: ask ecCodes
                        if not on or not checked:
                            n = dict(codes_grib_find_nearest(g, p["lat"], p["lon"] % 360, npoints=1)[0])
                            idx, plat, plon, dist = n["index"], n["lat"], n["lon"], n["distance"]
                            if on:
                                checked = True
                                if mine[0] != idx or abs(_wrap180(mine[2] - plon)) > 1e-3 or abs(mine[1] - plat) > 1e-3 \
                                        or abs(mine[3] - dist) > 0.01:
                                    raise ValueError(f"nearest_cell disagrees with ecCodes at {p['id']}: {mine} vs "
                                                     f"{(idx, plat, plon, dist)} ({geo['type']})")
                        else:
                            idx, plat, plon, dist = mine
                        if boustro: idx = mirror_odd_row_index(idx, nx)
                        near.append({"index": idx, "lat": round(plat, 4), "lon": round(_wrap180(plon), 4), "dist_km": round(dist, 2)})
                    if not (boustro and undecided):
                        self.grid[gid] = near
                else:
                    near = self.grid[gid]
            miss = codes_get(g, "missingValue")
            # Unpack the field once and index it: codes_get_double_element unpacks the whole field on every call,
            # which made a 90-point run 20x slower than a 3-point one.
            from eccodes import codes_get_values
            if field is None: field = codes_get_values(g)
            vals = []
            for n in near:
                v = float(field[n["index"]])
                vals.append(None if (not math.isfinite(v) or v == miss or abs(v) > 1e10) else v)
            units = codes_get(g, "units")
            if var in ("UGRD", "VGRD") and codes_get(g, "uvRelativeToGrid") == 1:
                # HRRR and RRFS write u and v along their Lambert grid's axes, not east and north (ws3, heads-up#84)
                if codes_get(g, "gridType") != "lambert":
                    raise ValueError(f"{var} is grid-relative on a {codes_get(g, 'gridType')} grid: no rotation is known, so it is not used")
                rot = (lambert_cone(codes_get(g, "Latin1InDegrees"), codes_get(g, "Latin2InDegrees")), codes_get(g, "LoVInDegrees"))
                with self.lock:
                    if self.rot.setdefault(var, rot) != rot: raise ValueError(f"{var}: the grid's rotation differs between records")
                    self.rot_lons = [n["lon"] for n in near]
            with self.lock:
                self.bytes += len(blob)
                self.evidence.append({"hour": h, "var": var, "bytes": [rng[0], rng[1]], "sha256": hashlib.sha256(blob).hexdigest(), "units": units,
                                      **({"file": file} if file else {})})
            return vals, units, near
        finally:
            codes_release(g)

    def run(self):
        hours = self.m["hours"](self.cycle)
        idx = {}
        with cf.ThreadPoolExecutor(self.workers) as ex:
            for h, res in zip(hours, ex.map(lambda h: self._idx(h), hours)):
                idx[h] = res
        alt = {}  # other files' indexes per hour, only for files a field asks for ("inst@prs")
        for f in sorted({k.split("@", 1)[1] for (_, _, k) in self.m["fields"].values() if "@" in k}):
            with cf.ThreadPoolExecutor(self.workers) as ex:
                alt[f] = dict(zip(hours, ex.map(lambda h: self._idx(h, f), hours)))
        have = [h for h in hours if idx[h] is not None]
        if not have: raise SystemExit(f"{self.name} {self.cycle:%Y%m%d%H}: no .idx files found")
        jobs, missing, unavailable, why = [], {}, {}, {}
        self.spans = {}  # accumulation field -> {step index: (start hour, end hour)} of the window actually used

        def gap(name, i, reason):
            unavailable.setdefault(name, []).append(i)
            why.setdefault(name, {}).setdefault(reason, 0)
            why[name][reason] += 1
        for name, (var, level, kind) in self.m["fields"].items():
            kind, _, file = kind.partition("@")
            file = file or None
            covered = 0  # probwin: windows are chained end to end from the cycle start, never overlapping
            for i, h in enumerate(hours):
                rows = idx[h] if file is None else alt[file][h]
                if rows is None:
                    gap(name, i, "forecast-hour file not published" if file is None else f"{file} file not published for this hour"); continue
                if kind == "probwin" or kind.startswith("probwin:"):
                    win = prob_windows(rows, var, level, h, kind[8:] or None)
                    if covered in win:
                        jobs.append((name, i, h, [(h, win[covered], var, +1)])); self.spans.setdefault(name, {})[i] = (covered, h); covered = h
                    else:
                        gap(name, i, f"no {var} window from f{covered:03d} to this hour (file has {sorted(f'{x}-{h}' for x in win)})")
                    continue
                if kind.startswith("ext12:"):
                    # a 12 h window ending at 00Z (max) or 12Z (min) valid time; other hours have none
                    how = kind[6:]
                    if h < 12 or (self.cycle.hour + h) % 24 != (0 if how == "max" else 12): continue
                    rng = extreme_window(rows, var, level, h - 12, h, how)
                    if rng is not None:
                        jobs.append((name, i, h, [(h, rng, var, +1)])); self.spans.setdefault(name, {})[i] = (h - 12, h)
                    else:
                        gap(name, i, f"no {var} {h-12}-{h} h {how} record")
                    continue
                if kind.startswith("probacc6:"):
                    # one 6 h window ending on a synoptic hour (00/06/12/18Z valid), never chained or summed
                    if h < 6 or (self.cycle.hour + h) % 6: continue
                    rng = find_prob_window(rows, var, level, h - 6, h, kind[9:])
                    if rng is not None:
                        jobs.append((name, i, h, [(h, rng, var, +1)])); self.spans.setdefault(name, {})[i] = (h - 6, h)
                    elif h <= SNOW_ODDS_LAST:
                        gap(name, i, f"no {var} {h-6}-{h} h {kind[9:]} record")
                    continue
                if kind.startswith("prob:"):
                    tt = "anl" if h == 0 else f"{h} hour fcst"
                    rng = find_prob(rows, var, level, tt, kind[5:])
                    if rng is None: gap(name, i, f"no {var} {kind[5:]} record at this hour")
                    else: jobs.append((name, i, h, [(h, rng, var, +1)]))
                    continue
                if kind == "acc":
                    if i == 0 and h == 0: continue
                    prev = hours[i - 1] if i else 0  # NBM starts at f001: its first window runs from the cycle start
                    win = acc_windows(rows, var, level, h, self.ens)
                    longest = {a: r for a, r in win.items() if h - a == 6 and a < prev}  # NBM 6 h chain after f036
                    if prev is not None and prev in win:
                        jobs.append((name, i, h, [(h, win[prev], var, +1)])); self.spans.setdefault(name, {})[i] = (prev, h)
                    elif win and prev is not None and idx.get(prev):
                        a = min(win)  # e.g. GFS 0-2 minus 0-1
                        sub = acc_windows(idx[prev], var, level, prev, self.ens).get(a) if a < prev else None
                        if a < prev and sub:
                            jobs.append((name, i, h, [(h, win[a], var, +1), (prev, sub, var, -1)])); self.spans.setdefault(name, {})[i] = (prev, h)
                        elif longest:
                            a = min(longest); jobs.append((name, i, h, [(h, longest[a], var, +1)])); self.spans.setdefault(name, {})[i] = (a, h)
                        else:
                            gap(name, i, f"no accumulation window covers the whole step (file has {sorted(f'{x}-{h}' for x in win)})")
                    else:
                        gap(name, i, "no accumulation record ending at this hour")
                else:
                    tt = "anl" if h == 0 else f"{h} hour fcst"
                    rng = find(rows, var, level, tt, self.ens)
                    if rng is None: gap(name, i, f"no {var} {level} record at this hour")
                    else: jobs.append((name, i, h, [(h, rng, var, +1) + ((file,) if file else ())]))
        n = len(hours)
        raw = {name: [[None] * n for _ in self.points] for name in self.m["fields"]}
        units = {}

        def do(job):
            name, i, h, parts = job
            tot = None
            for (hh, rng, var, sign, *f) in parts:
                vals, u, _ = self.decode(hh, rng, var, *f)
                units[name] = self.m.get("units", {}).get(name, u) if u in ("unknown", "") else u
                tot = [None if v is None else sign * v for v in vals] if tot is None else \
                      [None if (a is None or b is None) else a + sign * b for a, b in zip(tot, vals)]
            return name, i, tot

        errors = []
        self.failed = {}  # field -> step indices whose decode raised (value left null, classified error)
        with cf.ThreadPoolExecutor(self.workers) as ex:
            futs = {ex.submit(do, j): j for j in jobs}
            for fut in cf.as_completed(futs):
                try:
                    name, i, vals = fut.result()
                    for k, v in enumerate(vals): raw[name][k][i] = v
                except Exception as e:  # recorded, never filled
                    errors.append(str(e)[:200]); self.failed.setdefault(futs[fut][0], set()).add(futs[fut][1])
        self.rotate_winds(raw)
        missing = missing_in(self.name, self.m["fields"], raw, range(len(self.points)))
        self.why = {k: [f"{r} ({n} steps)" for r, n in sorted(v.items(), key=lambda x: -x[1])[:3]] for k, v in why.items()}
        return hours, raw, units, missing, unavailable, errors

    def rotate_winds(self, raw):
        """Earth-relative u and v for every wind pair read grid-relative (needs both components of the same grid)."""
        if not self.rot: return
        if self.rot.get("UGRD") != self.rot.get("VGRD") or self.rot_lons is None:
            raise SystemExit(f"{self.name} {self.cycle:%Y%m%d%H}: only one wind component is grid-relative; refusing to guess")
        cone, lov = self.rot["UGRD"]
        f = self.m["fields"]
        for un, (uvar, ulev, _) in f.items():
            vn = next((n for n, (var, lev, _) in f.items() if var == "VGRD" and lev == ulev), None) if uvar == "UGRD" else None
            if vn is None: continue
            for k, lon in enumerate(self.rot_lons):
                for i, (u, v) in enumerate(zip(raw[un][k], raw[vn][k])):
                    if u is not None and v is not None: raw[un][k][i], raw[vn][k][i] = earth_relative(u, v, lon, cone, lov)
        self.rotated = {"cone": round(cone, 6), "LoV": lov}

    def _idx(self, h, file=None):
        ecm = self.m.get("index") == "ecmwf"
        u = self.url(h, file)[:-len(".grib2")] + ".index" if ecm else self.url(h, file) + ".idx"
        with IDX_LOCK:
            if u in IDX_CACHE: return IDX_CACHE[u]
        try:
            text = fetch(u, limit=20_000_000).decode()
            rows = ecmwf_inventory(text) if ecm else inventory(text)
        except FileNotFoundError:
            rows = None
        with IDX_LOCK:
            IDX_CACHE[u] = rows
        return rows


def convert(name, v, unit):
    if v is None: return None
    if unit == "K": v -= 273.15
    elif unit in ("m s**-1", "m s-1"): v *= KN
    elif unit in ("kg m**-2", "kg m-2") and name == "precipitation": v = max(v, 0.0)  # mm; tiny negatives from differencing
    elif unit == "m" and name == "precipitation": v = max(v * 1000.0, 0.0)  # ECMWF tp is metres of water
    elif name == "snowfall":
        if unit != "m": raise ValueError(f"snowfall in {unit!r}: only metres (NBM and HRRR ASNOW) are known")
        return round(max(v * 100.0, 0.0), 2)  # cm
    elif name in ("thunder_probability", "nbm_pop") or name.startswith(("ptype_probability_", "snowfall_probability_gt_")): return round(min(max(v, 0.0), 100.0), 1)
    elif unit == "(0 - 1)" and name == "cloud_cover": v *= 100.0
    if name == "cloud_cover": v = min(max(v, 0.0), 100.0)
    if name == "surface_pressure": return round(v / 100.0, 1) if unit == "Pa" else round(v, 1)
    if name in FLAG_TYPE: return 1 if v >= 0.5 else 0
    if name == "frozen_precip_percent":
        if v < 0: return None  # GEFS writes -50 where no precipitation falls: undefined, not a percentage
        v = min(v, 100.0)
    return round(v, 2 if name == "precipitation" else 1)


def hourly_for(raw, units, k, hours=None, spans=None, cycle=None):
    """(hourly, intervals). Accumulations over one hour stay in the hourly array (hour-ending). Longer source windows
    (GFS after f120, GEFS, the NBM 6 h chain) go to intervals [{s, e, v}] with the hourly value null, and an hourly
    value inside any interval is nulled too, so a total is never counted twice or spread over invented hours."""
    hourly, intervals = {}, {}
    for name in raw:
        if name in ("wind_u_10m", "wind_v_10m"): continue
        vals = [convert(name, v, units.get(name, "")) for v in raw[name][k]]
        sp = (spans or {}).get(name)
        if sp:
            iv = []
            for i, (a, b) in sorted(sp.items()):
                if b - a > 1:
                    if vals[i] is not None:
                        iv.append({"s": (cycle + dt.timedelta(hours=a)).strftime("%Y-%m-%dT%H:00Z"),
                                   "e": (cycle + dt.timedelta(hours=b)).strftime("%Y-%m-%dT%H:00Z"), "v": vals[i]})
                    vals[i] = None
            for i, h in enumerate(hours):
                if i in sp and sp[i][1] - sp[i][0] == 1 and any(a <= h - 1 and h <= b for a, b in sp.values() if b - a > 1):
                    vals[i] = None
            if iv: intervals[name] = iv
        hourly[name] = vals
    if "wind_u_10m" in raw:
        us, vs = raw["wind_u_10m"][k], raw["wind_v_10m"][k]
        hourly["wind_speed_10m"] = [None if u is None or v is None else round(math.hypot(u, v) * KN, 1) for u, v in zip(us, vs)]
        hourly["wind_direction_10m"] = [None if u is None or v is None else round((math.degrees(math.atan2(-u, -v)) + 360) % 360)
                                        for u, v in zip(us, vs)]
    if all(f in hourly for f in FLAG_TYPE):
        def kind(i):
            vals = {FLAG_TYPE[f]: hourly[f][i] for f in FLAG_TYPE}
            if any(v is None for v in vals.values()): return None
            # ws3's mechanical order (#84): freezing rain, then sleet, then rain + snow = mix, then rain, then snow.
            if vals["freezing_rain"] == 1: return "freezing_rain"
            if vals["sleet"] == 1: return "sleet"
            if vals["rain"] == 1 and vals["snow"] == 1: return "mix"
            if vals["rain"] == 1: return "rain"
            if vals["snow"] == 1: return "snow"
            return None
        hourly["ptype"] = [kind(i) for i in range(len(hourly["rain_flag"]))]
    return hourly, intervals


QUALITY_CODES = ("na", "upstream_unavailable", "missing", "stale", "error")  # v1; "ok" is implicit (any non-null value)
NA_WHY = {"interval": "the source window is longer than an hour: the total is under this member's intervals, never split into hours",
          "analysis": "no accumulation window at the analysis time (f000)",
          "dry": "no precipitation flag set at this hour (CRAIN, CSNOW, CFRZR and CICEP all 0): nothing falling, so no type",
          "cpofp": "the model writes -50 where no precipitation falls: percent frozen is undefined there"}


def quality_for(hourly, intervals, raw_k, times, hours, unav, failed, why, acc):
    """Data-quality contract v1 for one point and member: ({field: {code: [time indices]}}, {field: {code: {reason, ...}}}).
    Every null in hourly gets exactly one code; non-null values get none (ok is implicit). Values are never changed here.
    raw_k: this point's decoded values before conversion; unav/failed: step indices per field from the collector;
    acc: accumulation and window fields (no value at f000)."""
    q, why_out = {}, {}

    def mark(f, i, code, text):
        q.setdefault(f, {}).setdefault(code, []).append(i)
        why_out.setdefault(f, {}).setdefault(code, set()).add(text)

    def gap_code(f, i):  # a null that came straight from the collector's own step bookkeeping
        if i in failed.get(f, ()): return "error", "decode failed (see stats.errors)"
        if i in unav.get(f, ()): return "upstream_unavailable", "; ".join(why.get(f, [])) or "not in the source files"
        return "missing", "expected but absent; cause unknown"
    for f, vals in hourly.items():
        spans = [(x["s"], x["e"]) for x in intervals.get(f, [])]
        for i, v in enumerate(vals):
            if v is not None: continue
            if f in ("wind_speed_10m", "wind_direction_10m"):
                c = next((gap_code(u, i) for u in ("wind_u_10m", "wind_v_10m") if raw_k.get(u, [0] * len(vals))[i] is None), None)
                mark(f, i, *(c or ("missing", "expected but absent; cause unknown")))
            elif f == "ptype":
                flags = [x for x in FLAG_TYPE if hourly.get(x, [None])[i] is None]
                if flags: mark(f, i, *gap_code(flags[0], i))
                else: mark(f, i, "na", NA_WHY["dry"])  # kind() returns a type whenever any flag is 1
            elif any(s < times[i] <= e for s, e in spans): mark(f, i, "na", NA_WHY["interval"])
            elif f in acc and hours[i] == 0: mark(f, i, "na", NA_WHY["analysis"])
            elif f == "frozen_precip_percent" and raw_k.get(f, [None] * len(vals))[i] is not None and raw_k[f][i] < 0:
                mark(f, i, "na", NA_WHY["cpofp"])
            else: mark(f, i, *gap_code(f, i))
    return q, why_out


def missing_in(model, fields, raw, rows):
    """Fields with no value at any step for these points (rows: indexes into the run's points)."""
    return {name: f"not in the native {model} files for this cycle" for name in fields
            if all(v is None for k in rows for v in raw[name][k])}


def label(member):
    """GEFS c00 -> control, p07 -> member07 (the member keys the existing RRFS feed uses)."""
    return "deterministic" if member is None else ("control" if member.startswith("c") else f"member{int(member[1:]):02d}")


def build(model, cycle, points, workers):
    return build_sets(model, cycle, [points], workers)[0]


def build_sets(model, cycle, point_sets, workers):
    """One download and decode pass over every point set together; one feed (and the shared evidence) per set.
    Each feed is what build() would give for that set alone: the same messages are fetched either way, each point's
    values come from its own grid cell, and "missing" is worked out per set."""
    t0 = time.time()
    spec = MODELS[model]
    members = spec.get("members") or [None]
    points = [p for ps in point_sets for p in ps]
    bounds, lo = [], 0
    for ps in point_sets: bounds.append(range(lo, lo + len(ps))); lo += len(ps)
    grid, out_members, unavailable, why, errors, ev, nbytes, hours = {}, {}, {}, {}, [], [], 0, None
    quality, reasons = {}, {}  # member label -> [per point {field: {code: [indices]}}]; field -> code -> {reason}
    acc = {n for n, (_, _, kind) in spec["fields"].items() if kind in ("acc", "probwin") or kind.startswith(("probwin:", "ext12:"))}
    missing = [{} for _ in point_sets]
    rotated = None
    for mem in members:
        c = Collector(model, cycle, points, min(workers, spec.get("workers", workers)), member=mem, grid=grid)
        try:
            hrs, raw, units, _, unav, errs = c.run()
        except SystemExit as e:  # a member with no files is recorded, the others still count
            for ms in missing: ms[label(mem)] = str(e)
            continue
        hours = hours or hrs
        out_members[label(mem)] = [hourly_for(raw, units, k, hrs, c.spans, cycle) for k in range(len(points))]
        times_m = [(cycle + dt.timedelta(hours=h)).strftime("%Y-%m-%dT%H:00Z") for h in hrs]
        unav_sets = {n: set(ix) for n, ix in unav.items()}
        quality[label(mem)] = []
        for k, (hv, iv) in enumerate(out_members[label(mem)]):
            qk, rk = quality_for(hv, iv, {n: raw[n][k] for n in raw}, times_m, hrs, unav_sets, c.failed, c.why, acc)
            quality[label(mem)].append(qk)
            for f, codes in rk.items():
                for code, texts in codes.items(): reasons.setdefault(f, {}).setdefault(code, set()).update(texts)
        for ms, rows in zip(missing, bounds):
            for name, r in missing_in(model, spec["fields"], raw, rows).items():
                ms.setdefault(name, r if mem is None else f"{r} ({label(mem)})")
        for name, ix in unav.items():
            key = name if mem is None else f"{name}@{label(mem)}"
            unavailable[key] = sorted(set(ix))
        for name, r in c.why.items(): why.setdefault(name, r)
        errors += [f"{label(mem)}: {e}" for e in errs]
        ev += [{**x, "member": mem} for x in c.evidence]; nbytes += c.bytes
        rotated = getattr(c, "rotated", None) or rotated
    if hours is None: raise SystemExit(f"{model} {cycle:%Y%m%d%H}: no member files found")
    for d in (*missing, unavailable, why):
        for name in [n for n in d if n.split("@")[0] in ("wind_u_10m", "wind_v_10m")]: d.pop(name)
    times = [(cycle + dt.timedelta(hours=h)).strftime("%Y-%m-%dT%H:00Z") for h in hours]
    stats = {"messages": len(ev), "bytes": nbytes, "seconds": round(time.time() - t0, 1), "errors": errors[:20], "errorCount": len(errors),
             **({"windRotation": rotated} if rotated else {})}
    generated = dt.datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    feeds = []
    for rows, ms in zip(bounds, missing):
        out_points = []
        for k in rows:
            p, near = points[k], (next(iter(grid.values()))[k] if grid else None)
            keep = (lambda d: {n: v for n, v in (d or {}).items() if n in p["fields"]}) if "fields" in p else (lambda d: d or {})
            out_points.append({**{x: p[x] for x in ("id", "name", "lat", "lon")}, "grid": near,
                               "members": {lab: {"hourly": keep(per[k][0]), **({"intervals": keep(per[k][1])} if keep(per[k][1]) else {}),
                                                 "quality": keep(quality[lab][k])}
                                           for lab, per in out_members.items()}})
        used = {(f, code) for p in out_points for mm in p["members"].values() for f, codes in mm["quality"].items() for code in codes}
        qr = {}  # reasons for the codes this file uses only (one pass can serve several files)
        for f, code in sorted(used): qr.setdefault(f, {})[code] = " / ".join(sorted(reasons[f][code]))
        feeds.append(feed_dict(model, cycle, spec, generated, times, out_points, out_members, ms, unavailable, why, stats, qr))
    return [(f, ev) for f in feeds]


def feed_dict(model, cycle, spec, generated, times, out_points, out_members, missing, unavailable, why, stats, quality_reasons=None):
    names = sorted({n for p in out_points for m in p["members"].values() for n in m["hourly"]})
    return {"schema": 2, "method": "noaa-points-v1", "model": model, "cycle": cycle.strftime("%Y-%m-%dT%H:00:00Z"),
            "generatedAt": generated, "source": spec["root"],
            "attribution": spec["attribution"] + ("" if spec.get("index") == "ecmwf" else " via NOAA Open Data Dissemination") + "; point values extracted by Forecast Ops",
            "timezone": "UTC", "times": times, "units": {n: UNITS[n] for n in names if n in UNITS},
            "memberCount": len(out_members), "license": spec.get("license", "public-domain"), "accumulation": "hour-ending",
            "precipitation": "liquid-equivalent total for the hour ending at each time; longer source windows (3 h or 6 h) are under each member's intervals, never split into hours",
            "snowfall": (f"the model's own snowfall ({model.upper()} ASNOW), in cm; hour-ending, longer windows under intervals. Never "
                         "converted from precipitation") if "snowfall" in spec["fields"] else
                        "not written: converting precipitation to snowfall is an owner decision",
            **({"temperatureExtremes": "NBM's own 12 h maximum (12-00Z) and minimum (00-12Z) 2 m temperature, in °C, as "
                                       "window values under intervals: true highs and lows, not the extremes of sampled hours"}
               if "temperature_2m_max" in spec["fields"] else {}),
            **({"soilTemperature": "HRRR's own soil temperature at 0 m (TSOIL from the wrfprs file), in °C, at each hour: the "
                                   "ground's skin temperature, not air or pavement"} if "soil_temperature_0cm" in spec["fields"] else {}),
            **({"thunderProbability": "NBM TSTM: the chance of thunder at any time in the window. One-hour windows are in "
                                      "the hourly array (hour-ending); longer windows (3 h, 6 h, 12 h) are under intervals and "
                                      "are window probabilities, never split, summed or averaged into hours"}
               if "thunder_probability" in spec["fields"] else {}),
            **({"nbmPop": "NBM PoP: NBM's own probability of at least 0.254 mm (0.01 in) of precipitation in the "
                                            "window, in %. One-hour windows are in the hourly array (hour-ending, to f048); longer "
                                            "windows (6 h) are under intervals and are window probabilities, never split, summed or "
                                            "averaged into hours. It is NBM PoP, not the NWS forecast's PoP"}
               if "nbm_pop" in spec["fields"] else {}),
            **({"ptypeProbability": "NBM PTYPE probabilities (code table 4.201: rain 1, freezing rain 3, snow 5-6, ice pellets 8), "
                                    "instantaneous at each time, in %. Unconditional: they include the chance of no "
                                    "precipitation, so the four do not sum to 100"} if "ptype_probability_rain" in spec["fields"] else {}),
            **({"snowfallProbability": "exceedance probability per published window, never summed. NBM's chance of more than "
                                       "0.1, 1, 2, 4, 6, 8, 10 or 12 in of its own snowfall (ASNOW) in each 6 h window ending "
                                       "00/06/12/18Z, through f054 (NBM publishes no later window), in %. Under each member's "
                                       "intervals only; never split into hours, averaged or added across windows"}
               if "snowfall_probability_gt_1in" in spec["fields"] else {}),
            **({"derived": {"cape": "most-unstable CAPE (ECMWF mucape)", "wind_gusts_10m": "maximum gust since the previous step (ECMWF 10fg; 10fg3 at steps 93-144): a 1 h window through 90 h, 3 h to 144 h, 6 h after"}}
               if spec.get("index") == "ecmwf" and "cape" in spec["fields"] else {}),
            **({"ptype": "from the model's categorical flags at each hour, in this order: CFRZR freezing_rain, else CICEP sleet, "
                         "else CRAIN and CSNOW mix, else CRAIN rain, else CSNOW snow, else null; null too when any flag is "
                         "unavailable (see the flag's unavailableWhy)",
                "flagTiming": "rain_flag, snow_flag, freezing_rain_flag and ice_pellets_flag (and so ptype) are instantaneous at each "
                         "time, while precipitation is the total for the hour ending at that time"} if "rain_flag" in spec["fields"] else {}),
            **({"wind": "the model writes u and v along its Lambert grid's axes; they are rotated to east and north at each "
                        f"point (cone {stats['windRotation']['cone']}, LoV {stats['windRotation']['LoV']}) before speed and direction"}
               if stats.get("windRotation") else {}),
            "frozen_precip_percent": "GEFS CPOFP as published; null where the model has no precipitation (it writes -50 there)",
            "qualityVersion": 1,
            "quality": ("each member's quality gives, for every field with a null, {code: [indices into times]}: na (not "
                        "applicable: no accumulation at f000, an hour represented by an interval, no precipitation type when "
                        "nothing is falling, percent frozen where nothing falls), upstream_unavailable (the source has no record "
                        "for that step, checked against its index), missing (expected but absent, cause unknown), stale (carried "
                        "from an older cycle) or error (our decode failed). Every null has exactly one code; any value with no "
                        "code is ok, so a 0 is a real zero. qualityReasons gives the reason text per field and code"),
            "qualityReasons": quality_reasons or {},
            "indexing": "unavailableHours and quality list indices into times (0-based), not forecast hours",
            "points": out_points, "missing": missing, "unavailableHours": unavailable, "unavailableWhy": why,
            "stats": dict(stats)}


def exists(url):
    """True if the object is there (HEAD: no body is downloaded), False on 404; other errors retry, then raise."""
    for attempt in range(4):
        if given_up_on(url): raise HostDown(f"{urllib.parse.urlsplit(url).netloc}: given up on earlier in this cycle")
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=dict(UA), method="HEAD"), timeout=40) as r:
                return 200 <= r.status < 300
        except urllib.error.HTTPError as e:
            if e.code == 404: return False
            if attempt == 3: raise give_up(url, e) from e
        except Exception as e:
            if attempt == 3: raise give_up(url, e) from e
        time.sleep(1 + attempt * 2)


def index_url(m, c, h, member):
    k = m["key"](c, h, member)
    return m["root"] + (k[:-len(".grib2")] + ".index" if m.get("index") == "ecmwf" else k + ".idx")


def all_hours_indexed(m, c, hrs, member):
    """NOAA can post a later hour's index before earlier hours are out (HRRR 01Z, Dec 28): a cycle counts as complete only
    when every hour's index answers. HEAD requests only, so this downloads no data."""
    with cf.ThreadPoolExecutor(16) as ex:
        return all(ex.map(lambda h: exists(index_url(m, c, h, member)), hrs[:-1]))


def latest_cycle(model, now=None, every=None):
    now = now or dt.datetime.now(UTC)
    step = every or (1 if model in ("hrrr", "rrfs") else (12 if model in ("ifs", "ens") else 6))
    c = now.replace(minute=0, second=0, microsecond=0)
    c -= dt.timedelta(hours=c.hour % step)
    m = MODELS[model]
    for _ in range(12):
        hrs = m["hours"](c)
        k = m["key"](c, hrs[-1], (m.get("members") or [None])[-1])
        try:
            fetch(m["root"] + (k[:-len(".grib2")] + ".index" if m.get("index") == "ecmwf" else k + ".idx"), limit=20_000_000)
            if all_hours_indexed(m, c, hrs, (m.get("members") or [None])[-1]): return c
            print(f"{model} {c:%Y%m%d%H}: last hour indexed but an earlier hour is not yet; trying the run before")
        except FileNotFoundError:
            pass
        c -= dt.timedelta(hours=step)
    raise SystemExit(f"no complete {model} cycle in the last {12 * step} h")


# ---- point files: one entry per site, validated before anything is downloaded ----
# A site is exactly {id, name, lat, lon} plus an optional kind. Anything else is refused, so no customer, event,
# booking or contact detail can ride along. kind "venue" is a publicly cleared venue (Brad's standing rule,
# heads-up#84 8136347406): its name must be its public point ID and nothing more. Uncleared venues are never listed.
# An optional "models" list limits a site to those collectors (e.g. airports only HRRR's visibility needs), so the
# other files don't grow for it; downloads don't change either way, since whole fields are read. An optional "fields"
# list keeps only those output fields for the site (the Broadcast PoP ring needs precipitation alone).
POINT_KEYS, POINT_KINDS, FILE_KEYS = {"id", "name", "lat", "lon"}, {"reference", "venue"}, {"note", "points"}
POINT_ID = re.compile(r"[a-z0-9][a-z0-9_-]{1,31}")
VENUE_ID = re.compile(r"v\d{3,}")  # a venue's public point ID: v001, v002, ... never a name
DOMAIN = {"lat": (20.0, 53.0), "lon": (-135.0, -60.0)}  # inside the HRRR/NBM CONUS grids
MIN_APART_KM = 0.5


def km_apart(a, b):
    la1, la2, dl = map(math.radians, (a["lat"], b["lat"], b["lon"] - a["lon"]))
    return 6371.0 * 2 * math.asin(math.sqrt(math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin(dl / 2) ** 2))


def check_points(doc, where="points file"):
    """The validated site list, or SystemExit naming the first problem."""
    def bad(msg): raise SystemExit(f"{where}: {msg}")
    if not isinstance(doc, dict): bad("must be a JSON object")
    if set(doc) - FILE_KEYS: bad(f"unexpected top-level keys {sorted(set(doc) - FILE_KEYS)}")
    pts = doc.get("points")
    if not isinstance(pts, list) or not pts: bad("points must be a non-empty list")
    seen = {}
    for i, p in enumerate(pts):
        at = f"points[{i}]"
        if not isinstance(p, dict): bad(f"{at} must be an object")
        extra, missing = set(p) - POINT_KEYS - {"kind", "models", "fields"}, POINT_KEYS - set(p)
        if extra: bad(f"{at} has fields that are not allowed: {sorted(extra)} (allowed: id, name, lat, lon, kind, models, fields)")
        if "models" in p and (not isinstance(p["models"], list) or not p["models"] or any(m not in MODELS for m in p["models"])):
            bad(f"{at} models must be a non-empty list of {sorted(MODELS)}")
        if "fields" in p:
            known = {f for m in (p.get("models") or MODELS) if m in MODELS for f in MODELS[m]["fields"]}
            if not isinstance(p["fields"], list) or not p["fields"] or any(f not in known for f in p["fields"]):
                bad(f"{at} fields must be a non-empty list of its collectors' fields")
        if missing: bad(f"{at} is missing {sorted(missing)}")
        if not isinstance(p["id"], str) or not POINT_ID.fullmatch(p["id"]): bad(f"{at} id {p['id']!r} must be 2-32 of a-z 0-9 _ -")
        if p["id"] in seen: bad(f"{at} repeats id {p['id']!r}")
        if not isinstance(p["name"], str) or not p["name"].strip() or len(p["name"]) > 40: bad(f"{at} name must be 1-40 characters")
        kind = p.get("kind", "reference")
        if kind not in POINT_KINDS: bad(f"{at} kind {kind!r} must be one of {sorted(POINT_KINDS)}")
        if kind == "venue" and not VENUE_ID.fullmatch(p["id"]): bad(f"{at} is a venue: its id {p['id']!r} must be v followed by 3 or more digits")
        if kind != "venue" and VENUE_ID.fullmatch(p["id"]): bad(f"{at} id {p['id']!r} is a venue ID: it needs kind \"venue\"")
        if kind == "venue" and p["name"] != p["id"]: bad(f"{at} is a venue: its name must be its public point ID ({p['id']!r})")
        for k, (lo, hi) in DOMAIN.items():
            v = p[k]
            if isinstance(v, bool) or not isinstance(v, (int, float)) or not lo <= v <= hi: bad(f"{at} {k} {v!r} is outside {lo}..{hi}")
        for q in seen.values():
            if km_apart(p, q) < MIN_APART_KM: bad(f"{at} {p['id']!r} is within {MIN_APART_KM} km of {q['id']!r}")
        seen[p["id"]] = p
    return pts


def load_points(path, model=None):
    """The validated sites for this model: those with no "models" list, or whose list names it (without the list)."""
    try: doc = json.loads(Path(path).read_text())
    except (OSError, ValueError) as e: raise SystemExit(f"{path}: cannot read ({e})")
    pts = [{k: v for k, v in p.items() if k != "models"} for p in check_points(doc, str(path)) if model is None or model in p.get("models", [model])]
    if not pts: raise SystemExit(f"{path}: no sites for {model}")
    return pts


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--model", choices=sorted(MODELS), required=True)
    ap.add_argument("--cycle", help="YYYYMMDDHH (default: the newest complete cycle)")
    ap.add_argument("--points", default=str(Path(__file__).with_name("points") / "points.json"))
    ap.add_argument("--every", type=int, choices=(1, 3, 6, 12), help="only consider cycles at multiples of this many hours "
                    "(e.g. 6 for HRRR's 48 h runs)")
    ap.add_argument("--max-hour", type=int, help="stop after this forecast hour (for quick checks)")
    ap.add_argument("--workers", type=int, default=12)
    ap.add_argument("--fields", action="append", default=[], choices=sorted(FIELD_SETS), help="add an opt-in field set")
    ap.add_argument("--mirror", default="aws", help="aws (default) or another official mirror listed in MIRRORS for the model")
    ap.add_argument("--no-fallback", action="store_true", help="don't run a cycle again from the other official copy of the "
                    "files (ECMWF: AWS and Google Cloud) when this one is down")
    ap.add_argument("--out", required=True, help="output directory; writes <model>/<cycle>.json, <model>/latest.json and evidence")
    ap.add_argument("--also-points", help="a second points file, written to --also-out from the same download and decode "
                    "pass when its cycle (picked with --also-every) is the same; otherwise it gets its own pass, as a separate run would")
    ap.add_argument("--also-out", help="output directory for --also-points")
    ap.add_argument("--also-every", type=int, choices=(1, 3, 6, 12), help="--every for --also-points")
    a = ap.parse_args()
    if bool(a.also_points) != bool(a.also_out): ap.error("--also-points and --also-out go together")
    pts = load_points(a.points, a.model)
    for fs in a.fields:
        if a.model not in FIELD_SET_MODELS[fs]: ap.error(f"--fields {fs} is for {', '.join(FIELD_SET_MODELS[fs])}")
        MODELS[a.model] = {**MODELS[a.model], "fields": {**MODELS[a.model]["fields"], **FIELD_SETS[fs]}}
    if a.mirror != "aws":
        root = MIRRORS.get(a.model, {}).get(a.mirror) or ap.error(f"no {a.mirror} mirror for {a.model}")
        MODELS[a.model] = {**MODELS[a.model], "root": root, "workers": 12}
    global FALLBACK
    FALLBACK = not a.no_fallback
    cycle = dt.datetime.strptime(a.cycle, "%Y%m%d%H").replace(tzinfo=UTC) if a.cycle else \
        on_one_host(a.model, "latest cycle", lambda: latest_cycle(a.model, every=a.every))
    if a.max_hour is not None:
        orig = MODELS[a.model]["hours"]
        MODELS[a.model]["hours"] = lambda c: [h for h in orig(c) if h <= a.max_hour]
    one = lambda c, ps: on_one_host(a.model, f"{c:%Y%m%d%H}", lambda: build(a.model, c, ps, a.workers))
    if not a.also_points:
        write(a.model, cycle, *one(cycle, pts), a.out); return
    also = load_points(a.also_points, a.model)
    try:
        also_cycle = cycle if a.cycle else on_one_host(a.model, "latest cycle (--also-points)", lambda: latest_cycle(a.model, every=a.also_every))
    except SystemExit as e:
        also_cycle = None; print(f"--also-points: {e}")
    if also_cycle == cycle:  # one pass for both
        (f1, ev), (f2, _) = on_one_host(a.model, f"{cycle:%Y%m%d%H}", lambda: build_sets(a.model, cycle, [pts, also], a.workers))
        write(a.model, cycle, f1, ev, a.out, "shared pass"); write(a.model, cycle, f2, ev, a.also_out, "shared pass"); return
    write(a.model, cycle, *one(cycle, pts), a.out)
    if also_cycle is None: return
    try:  # its own pass, exactly as a separate run; a failure here leaves --also-out empty and does not fail the main file
        write(a.model, also_cycle, *one(also_cycle, also), a.also_out, "own pass, different cycle")
    except (Exception, SystemExit) as e:  # the collector's own failures are SystemExit ("no .idx files found")
        print(f"--also-points {also_cycle:%Y%m%d%H}: failed ({str(e)[:200]})")


FALLBACK = True  # --no-fallback turns it off
BASE_WORKERS = {k: v.get("workers", 12) for k, v in MODELS.items()}  # as defined, before --mirror changes a model


def other_copy(model):
    """The other official copy of this model's files (ECMWF's AWS bucket <-> its Google Cloud mirror: same paths, same
    bytes), with the worker count that copy is run with, or None for a model with one copy."""
    gcs = MIRRORS.get(model, {}).get("gcs")
    if not gcs: return None
    return (ECMWF_ROOT, BASE_WORKERS[model]) if MODELS[model]["root"] == gcs else (gcs, 12)


def on_one_host(model, what, fn):
    """fn() is one cycle's work (finding the cycle, or building it). If the model's host is down for any of it (HostDown
    raised, or any request given up on as HostDown), all of it runs again on the other official copy, never a mix: one
    cycle's steps all come from one host. Prints which host served every step."""
    host = lambda r: urllib.parse.urlsplit(r).netloc
    first, alt = MODELS[model]["root"], other_copy(model) if FALLBACK else None
    del HOST_DOWN[:]
    try:
        r, err = fn(), None
    except HostDown as e:
        r, err = None, e
    down = list(HOST_DOWN) or ([str(err)] if err else [])
    if not down:
        print(f"{model} {what}: every step from {host(first)}"); return r
    if not alt:
        print(f"{model} {what}: {host(first)} down for {len(down)} request(s); no other copy of these files")
        if err: raise err
        return r
    print(f"{model} {what}: {host(first)} down for {len(down)} request(s) (first {down[0][:160]}); "
          f"running all of it again from {host(alt[0])}")
    saved = MODELS[model]
    MODELS[model] = {**saved, "root": alt[0], "workers": alt[1]}
    del HOST_DOWN[:]
    try:
        r2, err2 = fn(), None
    except HostDown as e:
        r2, err2 = None, e
    finally:
        MODELS[model] = saved
    down2 = list(HOST_DOWN) or ([str(err2)] if err2 else [])
    if not down2:
        print(f"{model} {what}: every step from {host(alt[0])} (fallback)"); return r2
    print(f"{model} {what}: {host(alt[0])} down too for {len(down2)} request(s)")
    if r is not None and (r2 is None or len(down) <= len(down2)):
        print(f"{model} {what}: keeping the {host(first)} result, every step from {host(first)}"); return r
    if r2 is not None:
        print(f"{model} {what}: keeping the {host(alt[0])} result, every step from {host(alt[0])}"); return r2
    raise err2 or err


def write(model, cycle, feed, ev, out, note=None):
    d = Path(out) / model
    d.mkdir(parents=True, exist_ok=True)
    body = json.dumps(feed, separators=(",", ":"), ensure_ascii=False)
    (d / f"{cycle:%Y%m%d%H}.json").write_text(body)
    (d / "latest.json").write_text(body)
    (d / f"{cycle:%Y%m%d%H}.evidence.json").write_text(json.dumps(ev))
    s = feed["stats"]
    print(f"{model} {cycle:%Y%m%d%H}: {len(feed['times'])} steps, {s['messages']} messages, {s['bytes']/1e6:.1f} MB, {s['seconds']} s, "
          f"errors {s['errorCount']}, missing {sorted(feed['missing'])}" + (f" [{note}]" if note else ""))


if __name__ == "__main__":
    main()
