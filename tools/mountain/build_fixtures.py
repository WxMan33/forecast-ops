#!/usr/bin/env python3
"""Build a Mountain Operations fixture: HRRR point series (from hrrr_points.py), NWS gridpoint forecasts for the
three points (live snapshot, or recorded as unavailable for an archived case: api.weather.gov keeps no archive),
and station observations from IEM (Berthoud Summit SNOTEL via CO_DCP, Berthoud Pass AWOS via ASOS).
Offline fixture builder; nothing in the site calls this.

usage: build_fixtures.py CASE_ID TITLE START_UTC END_UTC HRRR.json NWS(live|none) OUT.json
"""
import csv, io, json, sys, time, urllib.request
from datetime import datetime, timedelta, timezone

HERE = __file__.rsplit("/", 1)[0]
PTS = json.load(open(HERE + "/points.json"))
UA = {"User-Agent": "forecast-ops-preview (research)", "Accept": "application/geo+json"}
NWS_KEEP = ["temperature", "dewpoint", "windSpeed", "windGust", "windDirection", "snowLevel", "snowfallAmount",
            "quantitativePrecipitation", "probabilityOfPrecipitation", "transportWindSpeed", "transportWindDirection", "visibility", "weather"]
SNOTEL = {"SDIRMZZ": "depthIn", "SWIRMZZ": "sweIn", "PCIRMZZ": "precipAccumIn", "TAIRMZZ": "tempF"}

def get(url, hdr=None, tries=4):
    for k in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=hdr or UA), timeout=60) as r: return r.read()
        except Exception:
            if k == tries - 1: raise
            time.sleep(3 * (k + 1))

def nws(p):
    pt = json.loads(get(f"https://api.weather.gov/points/{p['lat']:.4f},{p['lon']:.4f}"))["properties"]
    g = json.loads(get(pt["forecastGridData"]))["properties"]
    keep = {k: g[k] for k in NWS_KEEP if k in g}
    return {"gridId": pt["gridId"], "gridX": pt["gridX"], "gridY": pt["gridY"], "updateTime": g.get("updateTime"), "validTimes": g.get("validTimes"),
            "elevation": g.get("elevation"), "properties": keep, "fetchedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ")}

def snotel(sid, s, e):
    out, d = [], s.date()
    while d <= e.date():
        rows = json.loads(get(f"https://mesonet.agron.iastate.edu/api/1/obhistory.json?station={sid}&network=CO_DCP&date={d}&full=1", {"User-Agent": UA["User-Agent"]}))["data"]
        for r in rows:
            t = r["utc_valid"]
            if s.strftime("%Y-%m-%dT%H:%MZ") <= t <= e.strftime("%Y-%m-%dT%H:%MZ"):
                out.append({"t": t, **{v: r.get(k) for k, v in SNOTEL.items()}})
        d += timedelta(days=1)
    return sorted(out, key=lambda r: r["t"])

def awos(sid, s, e):
    """window rows, plus the station's last report in the 7 days before the window ends (to show how long it has been silent)"""
    e2, s7 = e + timedelta(days=1), min(s, e - timedelta(days=7))  # the request end date is exclusive
    u = (f"https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?station={sid}&data=tmpf&data=dwpf&data=sknt&data=drct&data=gust&data=vsby&data=wxcodes"
         f"&year1={s7.year}&month1={s7.month}&day1={s7.day}&year2={e2.year}&month2={e2.month}&day2={e2.day}"
         "&tz=Etc/UTC&format=onlycomma&latlon=no&elev=yes&missing=null&trace=null&report_type=3&report_type=4")
    out, last = [], None
    for r in csv.DictReader(io.StringIO(get(u, {"User-Agent": UA["User-Agent"]}).decode())):
        t = r["valid"].replace(" ", "T") + "Z"
        if t <= e.strftime("%Y-%m-%dT%H:%MZ"): last = t
        if not (s.strftime("%Y-%m-%dT%H:%MZ") <= t <= e.strftime("%Y-%m-%dT%H:%MZ")): continue
        n = lambda k: None if r[k] in ("null", "", "M") else float(r[k])
        out.append({"t": t, "tempF": n("tmpf"), "windKt": n("sknt"), "gustKt": n("gust"), "dirDeg": n("drct"), "visMi": n("vsby"), "wx": None if r["wxcodes"] == "null" else r["wxcodes"]})
    return out, last

def main(cid, title, s, e, hrrr, nwsmode, out):
    S, E = (datetime.strptime(x, "%Y-%m-%dT%H:%MZ").replace(tzinfo=timezone.utc) for x in (s, e))
    fx = {"id": cid, "title": title, "area": PTS["area"], "tz": PTS["tz"], "window": {"start": s, "end": e}, "points": PTS["points"],
          "builtWith": "tools/mountain/build_fixtures.py", "hrrr": json.load(open(hrrr)), "nws": {}, "obs": {}}
    for p in PTS["points"]:
        fx["nws"][p["id"]] = nws(p) if nwsmode == "live" else {"unavailable": "No NWS gridpoint archive: api.weather.gov serves only the current forecast."}
    S = S - timedelta(hours=24)  # observations start a day early so the first report period has a station trend
    fx["obs"]["BTSC2"] = {"kind": "SNOTEL", "name": "Berthoud Summit SNOTEL", "elevM": 3444, "via": "IEM CO_DCP (NRCS SNOTEL, SHEF)", "units": {"depthIn": "in", "sweIn": "in", "precipAccumIn": "in (water-year accumulation)", "tempF": "F"}, "rows": snotel("BTSC2", S, E)}
    fx["obs"]["0CO"] = {"kind": "AWOS", "name": "Berthoud Pass AWOS (Colorado Mines Peak)", "elevM": 3792, "via": "IEM ASOS archive", "units": {"tempF": "F", "windKt": "kt", "gustKt": "kt", "dirDeg": "deg", "visMi": "mi"}}
    fx["obs"]["0CO"]["rows"], fx["obs"]["0CO"]["lastReport"] = awos("0CO", S, E)
    if nwsmode == "live": fx["asOf"] = max(v["fetchedAt"] for v in fx["nws"].values())
    json.dump(fx, open(out, "w"), separators=(",", ":"))
    print(out, {k: len(v["rows"]) for k, v in fx["obs"].items()}, file=sys.stderr)

if __name__ == "__main__":
    main(*sys.argv[1:8])
