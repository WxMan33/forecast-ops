#!/usr/bin/env python3
"""Fixed inputs for the Winter site timeline replay (preview only; heads-up#76, ChatGPT 8007757376).

Writes two fixtures that the page reads from the repository and nothing else:
  docs/beta/winter-replay/dec24-snapshot.json   ARCHIVED: the HRRR and RRFS 12Z Dec 23 2026 runs at four Tri-State
                                                points, the NWS ILN grid as issued at 1:29 PM ET Dec 23, and the
                                                hourly METARs (IEM) up to 3 PM ET Dec 23
  docs/beta/winter-replay/snow-ice-synthetic.json  SYNTHETIC: a made-up snow -> sleet -> freezing rain night crossing
                                                midnight, with a missing observation; every value is invented

Model reading (as heads-up#76 science item 6): nearest 3 km grid point; hourly snowfall = the same-run difference of
cumulative ASNOW; RRFS 7:1 = the 1-hour TSNOWP (mm water) x 0.7 cm/mm, the production baseline; hourly precipitation
= the 1-hour APCP; type = the model's categorical snow / ice pellets / freezing rain / rain. A missing record is null
(unavailable), never zero. Hour T holds the hour ending at T, as the page's other model rows do.

Usage:
  winter-replay-build.py archive RAWDIR     pull the runs, the grid and the METARs into RAWDIR (needs eccodes; network)
  winter-replay-build.py build RAWDIR       write both fixtures from RAWDIR (no network)"""
import csv, json, os, re, sys, time, datetime as dt, urllib.request, urllib.error, concurrent.futures as cf

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "docs", "beta", "winter-replay")
SITES = [("cvg", "CVG airport", 39.04456, -84.67229, "CVG"), ("cin", "Cincinnati (downtown)", 39.1031, -84.5120, "LUK"),
         ("flo", "Florence, KY", 38.9989, -84.6266, "CVG"), ("law", "Lawrenceburg, IN", 39.0909, -84.8499, None)]
INIT = dt.datetime(2026, 12, 23, 12, tzinfo=dt.timezone.utc)
RANGE = {"hrrr": 48, "rrfs": 60}
NOW = dt.datetime(2026, 12, 23, 20, tzinfo=dt.timezone.utc)          # 3 PM ET: after both runs, the grid and the 2:52 PM METAR
START, HOURS = NOW - dt.timedelta(hours=12), 64                      # 12 hours back, to the end of the RRFS run
UA = {"User-Agent": "forecast-ops-winter-replay-archive"}
GRID_KEYS = ("temperature", "probabilityOfPrecipitation", "windGust", "weather", "snowfallAmount", "iceAccumulation", "quantitativePrecipitation", "visibility")


def get(url, rng=None, accept=None):
    h = dict(UA)
    if rng: h["Range"] = "bytes=%d-%s" % (rng[0], "" if rng[1] is None else rng[1])
    if accept: h["Accept"] = accept
    for a in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=90) as r: return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404: return None
        except Exception: pass
        time.sleep(2 * (a + 1))
    return None


def archive(raw):
    from eccodes import codes_new_from_message, codes_get, codes_grib_find_nearest, codes_get_double_element, codes_release
    os.makedirs(raw, exist_ok=True)
    near, idxc = {}, {}

    def url(m, f):
        if m == "hrrr": return f"https://noaa-hrrr-bdp-pds.s3.amazonaws.com/hrrr.20261223/conus/hrrr.t12z.wrfsfcf{f:02d}.grib2"
        return f"https://noaa-rrfs-ops-pds.s3.amazonaws.com/rrfs.20261223/12/rrfs.t12z.2dfld.3km.f{f:03d}.conus.grib2"

    def idx(u):
        if u not in idxc:
            t = get(u + ".idx")
            r = [x.split(":") for x in t.decode().splitlines() if re.match(r"^\d+:\d+:", x)] if t else None
            idxc[u] = [(x, int(x[1]), int(r[i + 1][1]) - 1 if i + 1 < len(r) else None) for i, x in enumerate(r)] if r else None
        return idxc[u]

    def read(u, rows, field, level, steps):
        m = [(s, e) for x, s, e in rows if x[3] == field and x[4] == level and x[5] in steps]
        msg = get(u, m[0]) if m else None
        if msg is None: return None
        g = codes_new_from_message(msg)
        try:
            key = (codes_get(g, "Nx"), codes_get(g, "Ny"), codes_get(g, "latitudeOfFirstGridPointInDegrees"))
            if key not in near: near[key] = {k: codes_grib_find_nearest(g, la, lo % 360, npoints=1)[0]["index"] for k, _, la, lo, _ in SITES}
            out = {}
            for k, ix in near[key].items():
                v = float(codes_get_double_element(g, "values", ix)); out[k] = None if v > 9e20 else v
            return out
        finally: codes_release(g)

    def hour(m, f):
        u = url(m, f); rows = idx(u)
        if rows is None: return dict(f=f, missing=True)
        inst, one = (f"{f} hour fcst",), (f"{f - 1}-{f} hour acc fcst",)
        cum = (f"0-{f // 24} day acc fcst", f"0-{f} hour acc fcst") if f % 24 == 0 else (f"0-{f} hour acc fcst",)
        r = dict(f=f, asnow=read(u, rows, "ASNOW", "surface", cum), apcp=read(u, rows, "APCP", "surface", one), t2=read(u, rows, "TMP", "2 m above ground", inst))
        for c in ("CSNOW", "CICEP", "CFRZR", "CRAIN"): r[c.lower()] = read(u, rows, c, "surface", inst)
        if m == "rrfs": r["tsnowp"] = read(u, rows, "TSNOWP", "surface", one)
        return r
    jobs = [(m, f) for m in RANGE for f in range(0, RANGE[m] + 1)]
    with cf.ThreadPoolExecutor(12) as ex: hours = {f"{m}|{f}": h for (m, f), h in zip(jobs, ex.map(lambda j: hour(*j), jobs))}
    json.dump(dict(init=INIT.isoformat(), hours=hours), open(os.path.join(raw, "models.json"), "w"))
    nws = {}
    for k, _, la, lo, _ in SITES:
        p = json.loads(get(f"https://api.weather.gov/points/{la},{lo}", accept="application/geo+json"))["properties"]
        g = json.loads(get(p["forecastGridData"], accept="application/geo+json"))["properties"]
        nws[k] = dict(office=f'{p["gridId"]} {p["gridX"]},{p["gridY"]}', grid=dict(updateTime=g["updateTime"], validTimes=g["validTimes"], **{x: g[x] for x in GRID_KEYS if x in g}))
    json.dump(nws, open(os.path.join(raw, "nws.json"), "w"))
    for st in sorted({s for *_, s in SITES if s}):
        q = f"station={st}&data=wxcodes&year1=2026&month1=12&day1=23&hour1=5&year2=2026&month2=12&day2=23&hour2=21&tz=Etc/UTC&format=onlycomma"
        open(os.path.join(raw, f"obs_{st}.csv"), "wb").write(get("https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?" + q) or b"")


def iso(t): return t.strftime("%Y-%m-%dT%H:%M:%SZ")


def trim_grid(g, s, e):
    """The grid's own layers, cut to the values that overlap [s, e); units and wording untouched."""
    def overlaps(vt):
        a, d = vt.split("/"); a = dt.datetime.fromisoformat(a.replace("Z", "+00:00"))
        m = re.match(r"P(?:(\d+)D)?(?:T(?:(\d+)H)?)?", d); b = a + dt.timedelta(days=int(m.group(1) or 0), hours=int(m.group(2) or 0))
        return a < e and b > s
    out = dict(updateTime=g["updateTime"], validTimes=g["validTimes"])
    for k in GRID_KEYS:
        if k in g: out[k] = dict(uom=g[k].get("uom"), values=[v for v in g[k]["values"] if overlaps(v["validTime"])])
    return out


TYPES = (("csnow", "snow"), ("cicep", "sleet"), ("cfrzr", "freezing"), ("crain", "rain"))


def model_rows(H, m, k):
    rows = []
    for i in range(HOURS):
        t = START + dt.timedelta(hours=i); f = int((t - INIT).total_seconds() // 3600)
        a, b = H.get(f"{m}|{f}"), H.get(f"{m}|{f - 1}")
        def v(h, key): return None if not h or h.get("missing") or not h.get(key) else h[key].get(k)
        if f < 1 or f > RANGE[m] or v(a, "apcp") is None or v(a, "t2") is None: rows.append(None); continue
        an, bn = v(a, "asnow"), v(b, "asnow") if f > 1 else 0.0
        ty = next((n for key, n in TYPES if (v(a, key) or 0) >= 0.5), None)
        r = dict(p=round(v(a, "apcp") / 25.4, 3), t=round((v(a, "t2") - 273.15) * 9 / 5 + 32, 1), ty=ty,
                 sn=None if an is None or bn is None else round(max(0.0, an - bn) * 39.3701, 3))
        if m == "rrfs": r["s7"] = None if v(a, "tsnowp") is None else round(v(a, "tsnowp") * 0.7 / 2.54, 3)
        rows.append(r)
    return rows


def metar_types(code):
    c = (code or "").upper()
    if not c or c == "M": return ["none"]
    out = []
    if re.search(r"FZ(RA|DZ)", c): out.append("freezing_rain")
    if re.search(r"(^|[^A-Z])[-+]?(VC)?(SH|BL|DR)?(SN|SG)", c) or "SNPL" in c: out.append("snow")
    if "PL" in c: out.append("sleet")
    if re.search(r"(^|[^Z])(RA|DZ|SHRA)", c) and not re.search(r"FZ(RA|DZ)", c): out.append("rain")
    return out or ["none"]


def observed(raw, st):
    """One report per hour (the one nearest :53, as routine METARs are); an hour with no report is null (missing)."""
    if not st: return None
    path = os.path.join(raw, f"obs_{st}.csv")
    rows = list(csv.DictReader(open(path))) if os.path.exists(path) else []
    hours = []
    for i in range(HOURS):
        t = START + dt.timedelta(hours=i)
        if t >= NOW: break
        c = [r for r in rows if t <= dt.datetime.strptime(r["valid"], "%Y-%m-%d %H:%M").replace(tzinfo=dt.timezone.utc) < t + dt.timedelta(hours=1)]
        c.sort(key=lambda r: abs(int(r["valid"][14:16]) - 53))
        hours.append(None if not c else dict(types=metar_types(c[0]["wxcodes"]), raw=c[0]["wxcodes"]))
    return dict(station=st, hours=hours)


def build_dec24(raw):
    H = json.load(open(os.path.join(raw, "models.json")))["hours"]; N = json.load(open(os.path.join(raw, "nws.json")))
    end = START + dt.timedelta(hours=HOURS)
    sites = []
    for k, name, la, lo, st in SITES:
        sites.append(dict(key=k, name=name, lat=la, lon=lo, office=N[k]["office"], obs=observed(raw, st),
                          models=dict(hrrr=model_rows(H, "hrrr", k), rrfs=model_rows(H, "rrfs", k)), grid=trim_grid(N[k]["grid"], START, end)))
    upd = dt.datetime.fromisoformat(N["cvg"]["grid"]["updateTime"])
    return dict(schema=1, kind="archived", key="dec24", title="Dec 24 forecast snapshot",
                label="Inputs as of 3 PM ET Wed Dec 23 2026. Not the live forecast.", short="inputs as of 3 PM ET Wed Dec 23",
                nowUtc=iso(NOW), startUtc=iso(START), hours=HOURS, tz="America/New_York",
                sources=dict(hrrr="HRRR 12Z Dec 23 run (NOAA open data), runs to 7 AM ET Fri Dec 25",
                             rrfs="RRFS 12Z Dec 23 run (NOAA open data), runs to 7 PM ET Fri Dec 25",
                             nws=f"NWS ILN grid issued {upd.astimezone(dt.timezone(dt.timedelta(hours=-5))).strftime('%-I:%M %p')} ET Dec 23",
                             obs="Hourly METARs via the Iowa Environmental Mesonet: CVG (also used for Florence, 6 mi), LUK for downtown Cincinnati; no station near Lawrenceburg"),
                validate="Score after the Dec 24-25 observations are in.", sites=sites)


def build_synthetic():
    """Invented values only. Mon Dec 28 2026 (ET): snow from 6 PM, sleet from 10 PM, freezing rain from 1 AM Tuesday,
    ending at 6 AM; NOW is 8 PM Monday, two hours into the snow. Site offsets: Cincinnati an hour later, Florence an hour
    earlier, Lawrenceburg colder (snow lasts to 1 AM, sleet, then a little freezing rain). The 7 PM observation is missing
    at CVG and Florence."""
    now = dt.datetime(2026, 12, 29, 1, tzinfo=dt.timezone.utc); start = now - dt.timedelta(hours=12); n = 36
    def stage(i, off, cold):
        h = i + 8 + off                                             # local hour since midnight Monday (EST), shifted by site offset
        if 18 <= h < 22 + cold: return "snow"
        if 22 + cold <= h < 25 + min(cold, 1): return "sleet"
        if 25 + min(cold, 1) <= h < 30: return "freezing"
        return None
    sites = []
    for (k, name, la, lo, st), off, cold in zip(SITES, (0, -1, 1, 0), (0, 0, 0, 3)):   # off: hours ahead of CVG
        hr, rr, obs = [], [], []
        for i in range(n):
            s = stage(i, off, cold); s2 = stage(i - 1, off, cold)           # RRFS an hour later
            def row(ty, model):
                if not ty: return dict(p=0.0, t=34.0 if i < 8 else 30.0, ty=None, sn=0.0, **({"s7": 0.0} if model == "rrfs" else {}))
                sn = 0.35 if ty == "snow" else 0.0
                r = dict(p=0.06, t=30.0 if ty == "snow" else 31.0, ty=ty if model == "hrrr" or ty != "sleet" else "freezing", sn=sn)
                if model == "rrfs": r["s7"] = round(0.06 * 25.4 * 0.7 / 2.54, 3) if ty == "snow" else 0.0
                return r
            hr.append(row(s, "hrrr") if i < 30 else None)                  # HRRR ends 6 h before RRFS, as a real run would
            rr.append(row(s2, "rrfs"))
            t = start + dt.timedelta(hours=i)
            if st and t < now:
                miss = k in ("cvg", "flo") and i == 11                       # 7 PM: no report at all (missing, not dry)
                code = {"snow": "-SN", "sleet": "PL", "freezing": "FZRA"}.get(stage(i, off, cold)) or "M"
                obs.append(None if miss else dict(types=metar_types(code), raw=code))
        def iv(i0, hrs, v): return dict(validTime=f"{iso(start + dt.timedelta(hours=i0)).replace('Z', '+00:00')}/PT{hrs}H", value=v)
        wx = []
        for i in range(n):
            s = stage(i, off, cold)
            wx.append(iv(i, 1, [dict(coverage="likely", weather={"snow": "snow", "sleet": "sleet", "freezing": "freezing_rain"}[s], intensity="light", attributes=[])] if s
                         else [dict(coverage=None, weather=None, intensity=None, attributes=[])]))
        six = lambda f: [iv(j, 6, round(sum(f(stage(x, off, cold)) for x in range(j, j + 6)), 1)) for j in range(0, n, 6)]
        grid = dict(updateTime=iso(now - dt.timedelta(hours=2)), validTimes=f"{iso(start).replace('Z', '+00:00')}/P2D",
                    temperature=dict(uom="wmoUnit:degC", values=[iv(i, 1, -1.0) for i in range(n)]),
                    probabilityOfPrecipitation=dict(uom="wmoUnit:percent", values=[iv(i, 1, 80 if stage(i, off, cold) else 20) for i in range(n)]),
                    windGust=dict(uom="wmoUnit:km_h-1", values=[iv(i, 1, 45.0 if 14 <= i < 26 else 25.0) for i in range(n)]),
                    weather=dict(values=wx),
                    snowfallAmount=dict(uom="wmoUnit:mm", values=six(lambda s: 9.0 if s == "snow" else 0.0)),
                    iceAccumulation=dict(uom="wmoUnit:mm", values=six(lambda s: 1.3 if s == "freezing" else 0.0)),
                    quantitativePrecipitation=dict(uom="wmoUnit:mm", values=six(lambda s: 1.5 if s else 0.0)))
        sites.append(dict(key=k, name=name, lat=la, lon=lo, office="synthetic", obs=dict(station=st, hours=obs) if st else None,
                          models=dict(hrrr=hr, rrfs=rr), grid=grid))
    return dict(schema=1, kind="synthetic", key="snowice", title="Snow-to-ice replay (SYNTHETIC)",
                label="Every value is invented to test the layout. Not a forecast and not observed.", short="invented values",
                nowUtc=iso(now), startUtc=iso(start), hours=n, tz="America/New_York",
                sources=dict(hrrr="synthetic HRRR-like rows (end 6 h before RRFS)", rrfs="synthetic RRFS-like rows (an hour behind HRRR)",
                             nws="synthetic NWS grid (no visibility layer)", obs="synthetic METARs; the 7 PM report is missing at CVG and Florence; no station near Lawrenceburg"),
                validate="Replace with a real snow-to-ice case before any scoring.", sites=sites)


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] not in ("archive", "build"): sys.exit(__doc__)
    if sys.argv[1] == "archive": archive(sys.argv[2]); sys.exit(0)
    os.makedirs(OUT, exist_ok=True)
    for name, data in (("dec24-snapshot.json", build_dec24(sys.argv[2])), ("snow-ice-synthetic.json", build_synthetic())):
        open(os.path.join(OUT, name), "w").write(json.dumps(data, separators=(",", ":")) + "\n")
        print(name, os.path.getsize(os.path.join(OUT, name)), "bytes")
