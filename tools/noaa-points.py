#!/usr/bin/env python3
"""Native NOAA point snapshots for the shared point layer (payload schema 2, method noaa-points-v1).

Reads one model cycle from NOAA's public AWS buckets by byte range (the .idx inventory picks each GRIB message), decodes
it with ecCodes and keeps the nearest grid value at each point. No Open-Meteo, no other source is substituted: a field
or hour that is not in the native file is written as null and recorded under "missing" or "unavailableHours".
Field names match Open-Meteo's hourly names so existing client code maps one to one. Units: °C, mm, kn, J/kg, m, %.
Snowfall is never computed from precipitation: only a model's own snow fields are written (NBM and HRRR ASNOW as
snowfall depth; HRRR WEASD windows and ECMWF sf as snow water equivalent), each in the model's own semantics.

Local and read-only: writes only the --out directory. Requires eccodes (the collectors pin 2.50.0).
"""
import argparse, concurrent.futures as cf, datetime as dt, hashlib, json, math, re, threading, time, urllib.request
from pathlib import Path

UTC = dt.timezone.utc
UA = {"User-Agent": "forecast-ops point collector"}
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
# NBM's own snowfall percentiles (Winter parity, heads-up#84 8196818604): ASNOW at the 10th, 50th and 90th percentile of
# NBM's distribution in each 6 h window ending 00/06/12/18Z, through f054 like the odds. Per window as published: never
# added across windows (percentiles of separate windows don't add up), never split into hours.
SNOW_PCT = {f"snowfall_p{q}": ("ASNOW", "surface", f"pctacc6:{q}% level") for q in (10, 50, 90)}
# Winter fields from the HRRR's own snow and ice (heads-up#84 8196818604, ws0's go-ahead). ASNOW and FRZR are written only
# as running totals from the cycle start (0-N h, "0-1 day" at f24 and "0-2 day" at f48), so each hour is the difference of
# two totals (the "acc" path's 0-N minus 0-(N-1)). WEASD as an "(N-1)-N hour acc" window is the snowfall's water
# equivalent over that hour, not WEASD "N hour fcst" (the snowpack), which is never read.
HRRR_WINTER = {"snowfall": ("ASNOW", "surface", "acc"), "snow_water_equivalent": ("WEASD", "surface", "acc"),
               "freezing_rain": ("FRZR", "surface", "acc")}

MODELS = {
    "hrrr": {"root": "https://noaa-hrrr-bdp-pds.s3.amazonaws.com/",
             "key": lambda c, h, e=None: f"hrrr.{c:%Y%m%d}/conus/hrrr.t{c:%H}z.wrfsfcf{h:02d}.grib2",
             "hours": lambda c: list(range(0, 49 if c.hour % 6 == 0 else 19)), "fields": {**COMMON, **HRRR_WINTER},
             "units": {"snowfall": "m"},  # ecCodes names HRRR ASNOW's unit "unknown"; GRIB2 0/1/29 total snowfall is metres
             "attribution": "NOAA/NCEP HRRR"},
    "gfs": {"root": "https://noaa-gfs-bdp-pds.s3.amazonaws.com/",
            "key": lambda c, h, e=None: f"gfs.{c:%Y%m%d}/{c:%H}/atmos/gfs.t{c:%H}z.pgrb2.0p25.f{h:03d}",
            "hours": lambda c: list(range(0, 121)) + list(range(123, 241, 3)),  # 3-hourly to f240 (10 days; 12-hourly after)
            # Winter: the categorical type flags (instantaneous; ptype mapped as for HRRR), surface pressure and the top
            # soil layer's temperature (warm ground). The GFS has no snowfall record: none is written, none is computed.
            "fields": {**COMMON, "visibility": ("VIS", "surface", "inst"), "cape": ("CAPE", "surface", "inst"),
                       "surface_pressure": ("PRES", "surface", "inst"), "rain_flag": ("CRAIN", "surface", "inst"),
                       "snow_flag": ("CSNOW", "surface", "inst"), "freezing_rain_flag": ("CFRZR", "surface", "inst"),
                       "ice_pellets_flag": ("CICEP", "surface", "inst"),
                       "soil_temperature_0_10cm": ("TSOIL", "0-0.1 m below ground", "inst")},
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
                       # NBM PTYPE probabilities (code table 4.201), instantaneous at each hour, unconditional (they
                       # include the chance of no precipitation, so the four don't sum to 100). Flat fields (ws4).
                       "ptype_probability_rain": ("PTYPE", "surface", "prob:prob >=1 <2"),
                       "ptype_probability_freezing_rain": ("PTYPE", "surface", "prob:prob >=3 <4"),
                       "ptype_probability_snow": ("PTYPE", "surface", "prob:prob >=5 <7"),
                       "ptype_probability_ice_pellets": ("PTYPE", "surface", "prob:prob >=8 <9"),
                       # NBM's chance of more than N inches of its own snowfall (ASNOW) in each 6 h window ending on
                       # 00/06/12/18Z. Thresholds are published in metres; NBM has no such windows past f054.
                       **SNOW_ODDS,
                       # Winter: NBM ice accretion (FICEAC, mm: its probability thresholds are 0.254-25.4) and NBM's own
                       # snowfall percentiles per 6 h window.
                       "ice_accumulation": ("FICEAC", "surface", "acc"), **SNOW_PCT},
            "units": {"snowfall": "m", "ice_accumulation": "kg m**-2", **{k: "m" for k in SNOW_PCT}},
            "attribution": "NOAA/NWS National Blend of Models"},
}
# RRFS (operational bucket, the one tools/rrfs-point.py reads): 3 km CONUS, hourly, 84 h at 00/06/12/18Z, else 18 h.
MODELS["rrfs"] = {"root": "https://noaa-rrfs-ops-pds.s3.amazonaws.com/",
                  "key": lambda c, h, e=None: f"rrfs.{c:%Y%m%d}/{c:%H}/rrfs.t{c:%H}z.2dfld.3km.f{h:03d}.conus.grib2",
                  "hours": lambda c: list(range(0, 85 if c.hour % 6 == 0 else 19)),
                  "fields": {**COMMON, "cloud_cover": ("TCDC", "entire atmosphere (considered as a single layer)", "inst")},
                  "attribution": "NOAA/NCEP RRFS"}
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
# Winter fields kept opt-in until their cost or use is agreed (heads-up#84): NBM's snow-to-liquid ratio (1.2 MB a step,
# about 135 MB a cycle; its use is owner decision D2), each ECMWF ENS member's precipitation type (about 1 MB a member a
# step, about 2.6 GB a cycle) and each ENS member's snowfall water (sf, about 2.1 GB a cycle to f168: over the ECMWF
# download budget until the owner decides, ws0 8197513705 thread). "ens-snow" replaces the ENS fields rather than adding
# to them, so it makes a file of its own (ens-snow-sites.json) and Blend's ENS file stays as small as it is.
FIELD_SETS["nbm-ratio"] = {"snow_liquid_ratio": ("SNOWLR", "surface", "inst")}
FIELD_SETS["ens-ptype"] = {"ptype_code": ("PTYPE", "surface", "inst")}
FIELD_SETS["ens-snow"] = {"snow_water_equivalent": ("SF", "surface", "acc")}
FIELD_SET_MODELS = {"snowmaking": ("hrrr", "rrfs"), "nbm-ratio": ("nbm",), "ens-ptype": ("ens",), "ens-snow": ("ens",)}
FIELD_SET_ONLY = {"ens-snow"}  # these sets are the whole field list, not an addition to it
FLAG_TYPE = {"rain_flag": "rain", "snow_flag": "snow", "freezing_rain_flag": "freezing_rain", "ice_pellets_flag": "sleet"}

# Unit strings are exactly the ones fo-point/1's adapter accepts: °C, kn, m/s, mm, cm, m, %, °, J/kg, K.
# ECMWF open data on AWS (CC BY 4.0, attribution required; not public domain). IFS HRES 0.25°: 3-hourly to 144 h, then
# 6-hourly (00/12Z to 240 h; 06/18Z to 90 h). ENS: 50 perturbed members (the open ENS stream has no control member);
# collected for 2 m temperature and precipitation. 10fg is the maximum gust since the previous step; mucape is
# most-unstable CAPE. AIFS Single (ECMWF's machine-learning model, also CC BY 4.0): 6-hourly from every run, with no
# gust, CAPE or precipitation type in the open feed; collected to 168 h.
ECMWF_ROOT = "https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com/"
# The same files on ECMWF's Google Cloud open-data bucket (same paths, same bytes). --mirror gcs selects it; the AWS
# bucket throttles some clients with 503 SlowDown.
MIRRORS = {k: {"gcs": "https://storage.googleapis.com/ecmwf-open-data/"} for k in ("ifs", "ens", "aifs")}
ECMWF_HOURS = lambda c: [h for h in (list(range(0, 145, 3)) + list(range(150, 241, 6))) if h <= (168 if c.hour % 12 == 0 else 90)]
MODELS["ifs"] = {"root": ECMWF_ROOT, "index": "ecmwf", "license": "CC-BY-4.0", "workers": 3,
                 "key": lambda c, h, e=None: f"{c:%Y%m%d}/{c:%H}z/ifs/0p25/oper/{c:%Y%m%d%H}0000-{h}h-oper-fc.grib2",
                 "hours": ECMWF_HOURS, "fields":
                 {"temperature_2m": ("TMP", "2 m above ground", "inst"), "dew_point_2m": ("DPT", "2 m above ground", "inst"),
                  "precipitation": ("APCP", "surface", "acc"), "wind_u_10m": ("UGRD", "10 m above ground", "u"),
                  "wind_v_10m": ("VGRD", "10 m above ground", "v"), "wind_gusts_10m": ("GUST", "surface", "inst"),
                  "cloud_cover": ("TCDC", "entire atmosphere", "inst"), "cape": ("CAPE", "surface", "inst"),
                  # Winter: snowfall water equivalent (sf), precipitation type (ptype, kept as its code), surface
                  # pressure and the top soil layer's temperature (sot level 1)
                  "snow_water_equivalent": ("SF", "surface", "acc"), "ptype_code": ("PTYPE", "surface", "inst"),
                  "surface_pressure": ("PRES", "surface", "inst"), "soil_temperature_l1": ("TSOIL", "soil layer 1", "inst")},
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
                   "wind_v_10m": ("VGRD", "10 m above ground", "v"), "cloud_cover": ("TCDC", "entire atmosphere", "inst"),
                   "snow_water_equivalent": ("SF", "surface", "acc")},
                  "attribution": "© ECMWF, ECMWF open data, AIFS Single (CC BY 4.0), source www.ecmwf.int"}
UNITS = {"temperature_2m": "°C", "dew_point_2m": "°C", "precipitation": "mm", "wind_speed_10m": "kn", "wind_direction_10m": "°",
         "wind_gusts_10m": "kn", "cape": "J/kg", "visibility": "m", "cloud_cover": "%",
         "frozen_precip_percent": "%", "surface_pressure": "hPa", "rain_flag": "0/1", "snow_flag": "0/1",
         "freezing_rain_flag": "0/1", "ice_pellets_flag": "0/1", "ptype": "category", "snowfall": "cm",
         "thunder_probability": "%", "ptype_probability_rain": "%", "ptype_probability_freezing_rain": "%",
         "ptype_probability_snow": "%", "ptype_probability_ice_pellets": "%", **{k: "%" for k in SNOW_ODDS},
         "snow_water_equivalent": "mm", "freezing_rain": "mm", "ice_accumulation": "mm", "snow_liquid_ratio": "ratio",
         "ptype_code": "code", "soil_temperature_0_10cm": "°C", "soil_temperature_l1": "°C", **{k: "cm" for k in SNOW_PCT}}
SNOW_DEPTH = {"snowfall", *SNOW_PCT}  # a model's own snow depth, published in metres
# ECMWF ptype (WMO code table 4.201 as ECMWF uses it) -> the shared categories; 0 is "no precipitation". The raw code is
# kept as ptype_code. Freezing drizzle (12) is shown as freezing rain: a review point (heads-up#84 8196818604)
ECMWF_PTYPE = {1: "rain", 3: "freezing_rain", 5: "snow", 6: "snow", 7: "mix", 8: "sleet", 12: "freezing_rain"}


def fetch(url, rng=None, limit=60_000_000):
    h = dict(UA)
    if rng: h["Range"] = "bytes=%d-%d" % rng
    tries = 8 if "ecmwf" in url else 4
    for attempt in range(tries):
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
            if attempt == tries - 1: raise
        except Exception:
            if attempt == tries - 1: raise
        time.sleep((1 + attempt * 2) * (2 if "ecmwf" in url else 1))


def inventory(text):
    """[(fields, start, end_or_None)] from a wgrib2-style .idx."""
    rows = [x.split(":") for x in text.splitlines() if re.match(r"^\d+:\d+:", x)]
    return [(r, int(r[1]), int(rows[i + 1][1]) - 1 if i + 1 < len(rows) else None) for i, r in enumerate(rows)]


ECMWF_MAP = {  # ECMWF param -> (NOAA-style name, level text) so one selection path serves both index formats
    "2t": ("TMP", "2 m above ground"), "2d": ("DPT", "2 m above ground"), "tp": ("APCP", "surface"),
    "10u": ("UGRD", "10 m above ground"), "10v": ("VGRD", "10 m above ground"), "10fg": ("GUST", "surface"),
    "10fg3": ("GUST", "surface"),  # ECMWF posts the gust since the previous step as 10fg3 at steps 93-144 (3-hourly), 10fg elsewhere
    "tcc": ("TCDC", "entire atmosphere"), "mucape": ("CAPE", "surface"),
    "sf": ("SF", "surface"), "ptype": ("PTYPE", "surface"), "sp": ("PRES", "surface")}
ECMWF_ACC = ("tp", "sf")  # accumulated from the start of the run
ECMWF_SOIL = {("sot", "1"): ("TSOIL", "soil layer 1")}  # levtype "sol": only the top layer


def ecmwf_inventory(text):
    """ECMWF open-data .index (JSON lines) -> the (fields, start, end) rows inventory() returns. tp is accumulated from
    the start of the run, so it becomes '0-h hour acc fcst'; ensemble members get an ENS=+N tag."""
    out = []
    for line in text.splitlines():
        if not line.startswith("{"): continue
        d = json.loads(line)
        if d.get("levtype") == "sol" and (d.get("param"), d.get("levelist")) in ECMWF_SOIL: var, level = ECMWF_SOIL[(d["param"], d["levelist"])]
        elif d.get("levtype") != "sfc" or d.get("param") not in ECMWF_MAP: continue
        else: var, level = ECMWF_MAP[d["param"]]
        h = int(d["step"])
        tt = f"0-{h} hour acc fcst" if d["param"] in ECMWF_ACC else ("anl" if h == 0 else f"{h} hour fcst")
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


def prob_windows(rows, var, level, hour):
    """{start: byte range} for every 'a-hour hour acc fcst' window-probability record (e.g. NBM TSTM) ending at this hour."""
    out = {}
    for row, s, e in rows:
        extra = [x for x in row[6:] if x]
        m = re.fullmatch(r"(\d+)-(\d+) hour acc fcst", row[5]) if row[3] == var and row[4] == level and extra == ["probability forecast"] else None
        if m and int(m.group(2)) == hour:
            out[int(m.group(1))] = (s, e)
    return out


def acc_windows(rows, var, level, hour, ens=None):
    """{start: byte range} for every 'a-hour hour acc fcst' single-forecast record ending at this hour. Only when there is
    none, a total labelled in days ('0-1 day acc fcst', as HRRR writes its 24 and 48 h running totals) is read in hours,
    so models that also write hour-labelled windows keep exactly the records they used before."""
    out, days = {}, {}
    for row, s, e in rows:
        if not (row[3] == var and row[4] == level and plain(row, ens)): continue
        m = re.fullmatch(r"(\d+)-(\d+) hour acc fcst", row[5])
        if m and int(m.group(2)) == hour: out[int(m.group(1))] = (s, e)
        d = re.fullmatch(r"(\d+)-(\d+) day acc fcst", row[5])
        if d and int(d.group(2)) * 24 == hour: days[int(d.group(1)) * 24] = (s, e)
    return out or days


def find_pct_window(rows, var, level, a, b, qualifier):
    """NBM's percentile record for the 6 h window a-b, e.g. 'ASNOW:surface:18-24 hour acc@(fcst,dt=6 hour),missing=0:50% level'."""
    return find_prob(rows, var, level, f"{a}-{b} hour acc@(fcst,dt=6 hour),missing=0", qualifier)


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


IDX_CACHE, IDX_LOCK = {}, threading.Lock()  # an ensemble file's index serves every member


class Collector:
    def __init__(self, model, cycle, points, workers=12, member=None, grid=None):
        self.m, self.name, self.cycle, self.points, self.workers, self.member = MODELS[model], model, cycle, points, workers, member
        self.ens = self.m.get("ens")
        if self.ens and member is not None:  # the tag must name THIS member (ECMWF ENS keeps all members in one file)
            self.ens = r"ENS=(low-res ctl|hi-res ctl)" if member.startswith("c") else rf"ENS=\+{int(member[1:])}"
        self.grid, self.lock, self.evidence, self.bytes = grid if grid is not None else {}, threading.Lock(), [], 0
        self.rot, self.rot_lons = {}, None  # grid-relative winds: {var: (cone, LoV)} and the grid-cell longitudes

    def url(self, h): return self.m["root"] + self.m["key"](self.cycle, h, self.member)

    def decode(self, h, rng, var):
        from eccodes import codes_new_from_message, codes_get, codes_grib_find_nearest, codes_release
        blob = fetch(self.url(h), rng)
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
                        plain = np.nanmean(np.abs(a[1::2] - a[0:-1:2][: a[1::2].shape[0]]))
                        flip = np.nanmean(np.abs(a[1::2, ::-1] - a[0:-1:2][: a[1::2].shape[0]]))
                        if flip > plain or not (np.isfinite(flip) and np.isfinite(plain)):
                            raise ValueError(f"alternate-row check failed (mirrored {flip:.3f} vs plain {plain:.3f}): "
                                             "ecCodes may already re-order values; refusing to guess")
                        undecided = flip == plain  # e.g. an all-zero precipitation field: can't tell, so don't cache
                    for p in self.points:
                        n = dict(codes_grib_find_nearest(g, p["lat"], p["lon"] % 360, npoints=1)[0])
                        idx = n["index"]
                        if boustro:
                            row, col = divmod(idx, nx)
                            if row % 2: idx = row * nx + (nx - 1 - col)
                        near.append({"index": idx, "lat": round(n["lat"], 4), "lon": round(((n["lon"] + 180) % 360) - 180, 4),
                                     "dist_km": round(n["distance"], 2)})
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
                self.evidence.append({"hour": h, "var": var, "bytes": [rng[0], rng[1]], "sha256": hashlib.sha256(blob).hexdigest(), "units": units})
            return vals, units, near
        finally:
            codes_release(g)

    def run(self):
        hours = self.m["hours"](self.cycle)
        idx = {}
        with cf.ThreadPoolExecutor(self.workers) as ex:
            for h, res in zip(hours, ex.map(lambda h: self._idx(h), hours)):
                idx[h] = res
        have = [h for h in hours if idx[h] is not None]
        if not have: raise SystemExit(f"{self.name} {self.cycle:%Y%m%d%H}: no .idx files found")
        jobs, missing, unavailable, why = [], {}, {}, {}
        self.spans = {}  # accumulation field -> {step index: (start hour, end hour)} of the window actually used

        def gap(name, i, reason):
            unavailable.setdefault(name, []).append(i)
            why.setdefault(name, {}).setdefault(reason, 0)
            why[name][reason] += 1
        for name, (var, level, kind) in self.m["fields"].items():
            covered = 0  # probwin: windows are chained end to end from the cycle start, never overlapping
            for i, h in enumerate(hours):
                rows = idx[h]
                if rows is None:
                    gap(name, i, "forecast-hour file not published"); continue
                if kind == "probwin":
                    win = prob_windows(rows, var, level, h)
                    if covered in win:
                        jobs.append((name, i, h, [(h, win[covered], var, +1)])); self.spans.setdefault(name, {})[i] = (covered, h); covered = h
                    else:
                        gap(name, i, f"no {var} window from f{covered:03d} to this hour (file has {sorted(f'{x}-{h}' for x in win)})")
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
                if kind.startswith("pctacc6:"):
                    # NBM percentiles: one 6 h window ending on a synoptic hour, read exactly like the odds above
                    if h < 6 or (self.cycle.hour + h) % 6: continue
                    rng = find_pct_window(rows, var, level, h - 6, h, kind[8:])
                    if rng is not None:
                        jobs.append((name, i, h, [(h, rng, var, +1)])); self.spans.setdefault(name, {})[i] = (h - 6, h)
                    elif h <= SNOW_ODDS_LAST:
                        gap(name, i, f"no {var} {h-6}-{h} h {kind[8:]} record")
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
                    else: jobs.append((name, i, h, [(h, rng, var, +1)]))
        n = len(hours)
        raw = {name: [[None] * n for _ in self.points] for name in self.m["fields"]}
        units = {}

        def do(job):
            name, i, h, parts = job
            tot = None
            for (hh, rng, var, sign) in parts:
                vals, u, _ = self.decode(hh, rng, var)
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

    def _idx(self, h):
        ecm = self.m.get("index") == "ecmwf"
        u = self.url(h)[:-len(".grib2")] + ".index" if ecm else self.url(h) + ".idx"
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
    elif name in SNOW_DEPTH:
        if unit != "m": raise ValueError(f"{name} in {unit!r}: only metres (NBM and HRRR ASNOW) are known")
        return round(max(v * 100.0, 0.0), 2)  # cm; tiny negatives from differencing two running totals
    elif name == "snow_water_equivalent":
        if unit == "m of water equivalent": v *= 1000.0  # ECMWF IFS/ENS sf
        elif unit not in ("kg m**-2", "kg m-2"): raise ValueError(f"snow water in {unit!r}: only kg m**-2 and m of water equivalent are known")
        return round(max(v, 0.0), 2)  # mm
    elif name in ("freezing_rain", "ice_accumulation"):
        if unit not in ("kg m**-2", "kg m-2"): raise ValueError(f"{name} in {unit!r}: only kg m**-2 (mm) is known")
        return round(max(v, 0.0), 2)  # mm
    elif name == "ptype_code": return int(round(v))
    elif name == "thunder_probability" or name.startswith(("ptype_probability_", "snowfall_probability_gt_")): return round(min(max(v, 0.0), 100.0), 1)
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
    elif "ptype_code" in hourly:  # ECMWF: the model's own type code at each time (0 = nothing falling)
        hourly["ptype"] = [None if c is None else ECMWF_PTYPE.get(c) for c in hourly["ptype_code"]]
    return hourly, intervals


QUALITY_CODES = ("na", "upstream_unavailable", "missing", "stale", "error")  # v1; "ok" is implicit (any non-null value)
NA_WHY = {"interval": "the source window is longer than an hour: the total is under this member's intervals, never split into hours",
          "analysis": "no accumulation window at the analysis time (f000)",
          "dry": "no precipitation flag set at this hour (CRAIN, CSNOW, CFRZR and CICEP all 0): nothing falling, so no type",
          "cpofp": "the model writes -50 where no precipitation falls: percent frozen is undefined there",
          "dry_code": "precipitation type code 0 (no precipitation): nothing falling, so no type"}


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
            elif f == "ptype" and "ptype_code" in hourly:
                code = hourly["ptype_code"][i]
                if code is None: mark(f, i, *gap_code("ptype_code", i))
                elif code == 0: mark(f, i, "na", NA_WHY["dry_code"])
                else: mark(f, i, "missing", f"precipitation type code {code} has no category here; the raw code is kept in ptype_code")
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
    acc = {n for n, (_, _, kind) in spec["fields"].items() if kind in ("acc", "probwin")}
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
            out_points.append({**{x: p[x] for x in ("id", "name", "lat", "lon")}, "grid": near,
                               "members": {lab: {"hourly": per[k][0], **({"intervals": per[k][1]} if per[k][1] else {}),
                                                 "quality": quality[lab][k]}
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
            "snowfall": (f"the model's own snowfall ({model.upper()} ASNOW, a depth), in cm; hour-ending, longer windows under "
                         "intervals" + (" (each hour is the difference of two of the HRRR's running totals from the cycle start)"
                                        if model == "hrrr" else "") + ". Never converted from precipitation")
                        if "snowfall" in spec["fields"] else
                        "not written: this model publishes no snowfall depth, and converting precipitation to snowfall is an owner decision",
            **({"snowWaterEquivalent": ("the model's own snowfall as water, in mm: " + (
                    "HRRR WEASD accumulated over each hour (the '(N-1)-N hour acc' record), not WEASD the snowpack"
                    if model == "hrrr" else "ECMWF sf (snowfall water equivalent), accumulated from the run start and differenced "
                    "per step; steps longer than an hour are under intervals, never split into hours") +
                    ". Not a depth: no ratio is applied")} if "snow_water_equivalent" in spec["fields"] else {}),
            **({"freezingRain": "HRRR FRZR: freezing-rain water in mm for the hour ending at each time (the difference of two "
                                "running totals from the cycle start). Water that fell as freezing rain, not ice accretion"}
               if "freezing_rain" in spec["fields"] else {}),
            **({"iceAccumulation": "NBM FICEAC: ice accretion in mm, hour-ending; longer windows under intervals"}
               if "ice_accumulation" in spec["fields"] else {}),
            **({"snowfallPercentiles": "NBM's own snowfall (ASNOW) at the 10th, 50th and 90th percentile of its distribution "
                                       "(snowfall_p10, _p50, _p90), in cm, for each 6 h window ending 00/06/12/18Z through f054. "
                                       "Under each member's intervals only; percentiles of separate windows are never added up"}
               if "snowfall_p50" in spec["fields"] else {}),
            **({"snowLiquidRatio": "NBM SNOWLR: NBM's own snow-to-liquid ratio, instantaneous. Not applied to any other model"}
               if "snow_liquid_ratio" in spec["fields"] else {}),
            **({"soilTemperature": "the top soil layer's temperature as the model writes it ("
                                   + ("GFS TSOIL 0-0.1 m" if model == "gfs" else "ECMWF sot level 1, 0-7 cm") + "), °C"}
               if any(k.startswith("soil_temperature") for k in spec["fields"]) else {}),
            **({"thunderProbability": "NBM TSTM: the chance of thunder at any time in the window. One-hour windows are in "
                                      "the hourly array (hour-ending); longer windows (3 h, 6 h, 12 h) are under intervals and "
                                      "are window probabilities, never split, summed or averaged into hours"}
               if "thunder_probability" in spec["fields"] else {}),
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
            **({"ptype": "from ECMWF ptype (code table 4.201), kept as ptype_code, instantaneous at each time: 1 rain, 3 freezing "
                         "rain, 5 snow, 6 wet snow -> snow, 7 rain and snow -> mix, 8 ice pellets -> sleet, 12 freezing drizzle -> "
                         "freezing_rain; 0 (nothing falling) and any other code -> null",
                "flagTiming": "ptype_code (and so ptype) is instantaneous at each time, while precipitation is the total for the "
                              "hour ending at that time"} if "ptype_code" in spec["fields"] else {}),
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
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=dict(UA), method="HEAD"), timeout=40) as r:
                return 200 <= r.status < 300
        except urllib.error.HTTPError as e:
            if e.code == 404: return False
            if attempt == 3: raise
        except Exception:
            if attempt == 3: raise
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
        extra, missing = set(p) - POINT_KEYS - {"kind"}, POINT_KEYS - set(p)
        if extra: bad(f"{at} has fields that are not allowed: {sorted(extra)} (allowed: id, name, lat, lon, kind)")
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


def load_points(path):
    try: doc = json.loads(Path(path).read_text())
    except (OSError, ValueError) as e: raise SystemExit(f"{path}: cannot read ({e})")
    return check_points(doc, str(path))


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
    ap.add_argument("--out", required=True, help="output directory; writes <model>/<cycle>.json, <model>/latest.json and evidence")
    ap.add_argument("--also-points", help="a second points file, written to --also-out from the same download and decode "
                    "pass when its cycle (picked with --also-every) is the same; otherwise it gets its own pass, as a separate run would")
    ap.add_argument("--also-out", help="output directory for --also-points")
    ap.add_argument("--also-every", type=int, choices=(1, 3, 6, 12), help="--every for --also-points")
    a = ap.parse_args()
    if bool(a.also_points) != bool(a.also_out): ap.error("--also-points and --also-out go together")
    pts = load_points(a.points)
    for fs in a.fields:
        if a.model not in FIELD_SET_MODELS[fs]: ap.error(f"--fields {fs} is for {', '.join(FIELD_SET_MODELS[fs])}")
        base = {} if fs in FIELD_SET_ONLY else MODELS[a.model]["fields"]
        if fs in FIELD_SET_ONLY and len(a.fields) > 1: ap.error(f"--fields {fs} makes a file of its own: give it alone")
        MODELS[a.model] = {**MODELS[a.model], "fields": {**base, **FIELD_SETS[fs]}}
    if a.mirror != "aws":
        root = MIRRORS.get(a.model, {}).get(a.mirror) or ap.error(f"no {a.mirror} mirror for {a.model}")
        MODELS[a.model] = {**MODELS[a.model], "root": root, "workers": 12}
    cycle = dt.datetime.strptime(a.cycle, "%Y%m%d%H").replace(tzinfo=UTC) if a.cycle else latest_cycle(a.model, every=a.every)
    if a.max_hour is not None:
        orig = MODELS[a.model]["hours"]
        MODELS[a.model]["hours"] = lambda c: [h for h in orig(c) if h <= a.max_hour]
    if not a.also_points:
        write(a.model, cycle, *build(a.model, cycle, pts, a.workers), a.out); return
    also = load_points(a.also_points)
    try:
        also_cycle = cycle if a.cycle else latest_cycle(a.model, every=a.also_every)
    except SystemExit as e:
        also_cycle = None; print(f"--also-points: {e}")
    if also_cycle == cycle:  # one pass for both
        (f1, ev), (f2, _) = build_sets(a.model, cycle, [pts, also], a.workers)
        write(a.model, cycle, f1, ev, a.out, "shared pass"); write(a.model, cycle, f2, ev, a.also_out, "shared pass"); return
    write(a.model, cycle, *build(a.model, cycle, pts, a.workers), a.out)
    if also_cycle is None: return
    try:  # its own pass, exactly as a separate run; a failure here leaves --also-out empty and does not fail the main file
        write(a.model, also_cycle, *build(a.model, also_cycle, also, a.workers), a.also_out, "own pass, different cycle")
    except (Exception, SystemExit) as e:  # the collector's own failures are SystemExit ("no .idx files found")
        print(f"--also-points {also_cycle:%Y%m%d%H}: failed ({str(e)[:200]})")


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
