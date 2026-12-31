#!/usr/bin/env python3
"""Point snapshots from non-NOAA global models (DWD ICON, ECCC GEM, Met Office UKMO, Météo-France ARPEGE) in the shared point-file shape.

Same payload as tools/noaa-points.py (schema 2), written by the same assembly code: hourly arrays, intervals,
quality codes, missing / unavailableHours. Only the download and decode differ, because these publishers do not post
.idx inventories:
  ICON  one GRIB2 file per field and step on DWD's native icosahedral grid, CCSDS-packed (no partial reads are
        possible), so each file is read whole (about 3 MB). Points are located once per run from DWD's CLAT/CLON files.
  GEM   one GRIB2 file per field and step on a 0.15° lat-lon grid, JPEG 2000 packed: read whole (about 1 MB).
  UKMO  one NetCDF-4 file per field and step, in 128 x 128 gzip chunks: only the file's metadata and the chunk that
        holds each point are read, by byte range (about 0.3 MB a file instead of 7 MB).
  ARPEGE  multi-field GRIB2 packages per lead window, CCSDS-packed, no index: each package is read whole once.
No Open-Meteo, no substitution: a field or hour that is not in the publisher's files is null with a quality code.

LICENCES (source-term review, heads-up#84 8197697769): each file carries its publisher's own licence ID and the terms that
licence requires, which OpsPoint.LICENSES checks before a commercial page or export may use it:
  ARPEGE  Etalab-2.0 (Licence Ouverte 2.0): credit "Météo-France", the data's last-update date, the source URL.
  GEM     ECCC-End-Use: "Data Source: Environment and Climate Change Canada" and the licence link. ECCC's usage policy asks
          systematic downloads to use its AMQPS notifications; this HTTPS reader is the prototype (see "retrieval").
  ICON    GeoNutzV: DWD's credit, the legal notice, and a notice that the values were point-extracted and blended.
  UKMO    pending-review: the Met Office feed is CC BY-SA 4.0 (ShareAlike), refused on the commercial path until reviewed.
Nothing is relabelled as public domain or CC BY.

Local and read-only: writes only the --out directory. Requires eccodes (2.50.x), numpy and h5py.
"""
import argparse, concurrent.futures as cf, datetime as dt, email.utils, hashlib, importlib.util, io, json, math, re, threading, time, urllib.parse
from pathlib import Path

_spec = importlib.util.spec_from_file_location("noaa_points", Path(__file__).with_name("noaa-points.py"))
nop = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(nop)
UTC = nop.UTC
PENDING = "pending-review"
LAST_MODIFIED = {}  # package URL -> its Last-Modified (UTC ISO), recorded as each package is read


def _q(c): return urllib.parse.quote(f"{c:%Y-%m-%dT%H:%M}")


ICON_ROOT = "https://opendata.dwd.de/weather/nwp/v1/m/icon/p/"
GEM_ROOT = "https://dd.weather.gc.ca/today/model_gdps/15km/"
GEM_PROTOTYPE = ("HTTPS reads of MSC Datamart for a named cycle (prototype). ECCC's usage policy asks systematic downloads to use "
                 "its AMQPS notification service: https://eccc-msc.github.io/open-data/en/usage-policy/")
GEM_AMQPS = ("cycle completion from ECCC's AMQPS announcements (Sarracenia sr3, the 240 h folder: tools/gem_amqp.py); the files "
             "are read over HTTPS at the announced address. Usage policy: https://eccc-msc.github.io/open-data/en/usage-policy/")
UKMO_ROOT = "https://met-office-atmospheric-model-data.s3.eu-west-2.amazonaws.com/global-deterministic-10km/"
MODELS = {
    # ICON global (13 km): hourly to 78 h, then 3-hourly to 180 h (00/12Z) or 120 h (06/18Z). TOT_PREC is the total
    # since the run start; VMAX_10M is the maximum gust since the previous output step (none at the analysis).
    "icon": {"root": ICON_ROOT, "decoder": "grib", "locator": "icon", "acc": "total", "workers": 8,
             "url": lambda c, var, h: f"{ICON_ROOT}{var}/r/{_q(c)}/s/PT{h:03d}H00M.grib2",
             "hours": lambda c: list(range(0, 79)) + list(range(81, (181 if c.hour % 12 == 0 else 121), 3)),
             "fields": {"temperature_2m": ("T_2M", "2 m", "inst"), "dew_point_2m": ("TD_2M", "2 m", "inst"),
                        "precipitation": ("TOT_PREC", "surface", "acc"), "wind_u_10m": ("U_10M", "10 m", "u"),
                        "wind_v_10m": ("V_10M", "10 m", "v"), "wind_gusts_10m": ("VMAX_10M", "10 m", "inst"),
                        "cloud_cover": ("CLCT", "entire atmosphere", "inst")},
             "none_at_analysis": {"VMAX_10M"}, "cycles": 6,
             "license": "GeoNutzV", "attribution": "Source: Deutscher Wetterdienst (DWD), ICON global",
             "legalNotice": ("DWD open data under the Geodatennutzungsverordnung (GeoNutzV, "
                             "https://www.gesetze-im-internet.de/geonutzv/); DWD terms: https://www.dwd.de/EN/service/copyright/copyright_node.html"),
             "changeNotice": "point-extracted from the native grid and blended with other models by Forecast Ops",
             "sourceUrl": "https://opendata.dwd.de/weather/nwp/v1/m/icon/p/",
             "terms": "https://www.dwd.de/EN/service/copyright/copyright_node.html"},
    # GEM global (GDPS, 15 km) at 00/12Z: hourly files to 84 h, then 3-hourly to 240 h (the hour folders past 84 h
    # hold only every third hour). Precip-Accum is the total since the run start: a 3 h step is one 3 h interval.
    "gem": {"root": GEM_ROOT, "decoder": "grib", "locator": "nearest", "acc": "total", "workers": 16,
            # the root is the announced folder root when the run follows the AMQPS announcements (--announced)
            "url": lambda c, var, h: f"{MODELS['gem']['root']}{c:%H}/{h:03d}/{c:%Y%m%dT%H}Z_MSC_GDPS_{var}_LatLon0.15_PT{h:03d}H.grib2",
            "hours": lambda c: list(range(0, 85)) + list(range(87, 241, 3)),
            "fields": {"temperature_2m": ("AirTemp_AGL-2m", "2 m", "inst"), "dew_point_2m": ("DewPoint_AGL-2m", "2 m", "inst"),
                       "precipitation": ("Precip-Accum_Sfc", "surface", "acc"), "wind_u_10m": ("WindU_AGL-10m", "10 m", "u"),
                       "wind_v_10m": ("WindV_AGL-10m", "10 m", "v"), "wind_gusts_10m": ("WindGust_AGL-10m", "10 m", "inst"),
                       "cloud_cover": ("TotalCloudCover_Sfc", "entire atmosphere", "inst")},
            "none_at_analysis": set(), "cycles": 12,
            # ECCC End-use Licence (ws11, r23): credit line exact; values are ours, never presented as ECCC's
            "license": "ECCC-End-Use", "attribution": "Data Source: Environment and Climate Change Canada",
            "licenseUrl": "https://eccc-msc.github.io/open-data/en/licence/",
            "changeNotice": "point-extracted and processed by Forecast Ops; not an official ECCC product",
            "sourceUrl": "https://dd.weather.gc.ca/today/model_gdps/15km/",
            "retrieval": GEM_PROTOTYPE,
            "terms": "https://eccc-msc.github.io/open-data/en/licence/"},
    # UKMO global (10 km): hourly to 54 h, 3-hourly to 144 h, 6-hourly to 168 h (00/12Z; 06/18Z run to about 69 h).
    # Precipitation is published per window (PT01H, PT03H, PT06H) ending at each step. Wind is published as speed
    # and from-direction; u and v are formed from them only so the shared code can write speed and direction.
    "ukmo": {"root": UKMO_ROOT, "decoder": "nc", "acc": "window", "workers": 24,
             "url": lambda c, var, h: (f"{UKMO_ROOT}{c:%Y%m%dT%H%MZ}/{c + dt.timedelta(hours=h):%Y%m%dT%H%MZ}-PT{h:04d}H00M-"
                                       f"{var}.nc"),
             "hours": lambda c: (list(range(0, 55)) + list(range(57, 145, 3)) + list(range(150, 169, 6))) if c.hour % 12 == 0
             else list(range(0, 55)) + list(range(57, 70, 3)),
             "fields": {"temperature_2m": ("temperature_at_screen_level", "1.5 m", "inst"),
                        "dew_point_2m": ("temperature_of_dew_point_at_screen_level", "1.5 m", "inst"),
                        "precipitation": ("precipitation_accumulation-PT{n:02d}H", "surface", "acc"),
                        "wind_u_10m": ("wind_speed_at_10m+wind_direction_at_10m", "10 m", "u"),
                        "wind_v_10m": ("wind_speed_at_10m+wind_direction_at_10m", "10 m", "v"),
                        "wind_gusts_10m": ("wind_gust_at_10m", "10 m", "inst"),
                        "cloud_cover": ("cloud_amount_of_total_cloud", "entire atmosphere", "inst")},
             "none_at_analysis": set(), "cycles": 12,
             "license": "pending-review", "licenseActual": "CC-BY-SA-4.0",
             "attribution": "Met Office, global deterministic 10 km, Met Office Open Data on AWS",
             "sourceUrl": "https://registry.opendata.aws/met-office-global-deterministic/",
             "terms": "https://registry.opendata.aws/met-office-global-deterministic/"},
}
# Météo-France ARPEGE global 0.25°: hourly to 48 h, then 3-hourly to 102 h, every 6 h. Published only as large packages
# of many fields (SP1 = surface: 2 m temperature and humidity, 10 m wind and gust, precipitation, cloud) per lead
# window, CCSDS-packed and with no index, so each package is read whole once (about 0.73 GB a run) and the needed
# records are picked from it. Fields are matched by GRIB2 discipline / category / number, not by local short names.
MF_ROOT = "https://meteofrance-pnt.s3.rbx.io.cloud.ovh.net/pnt/"
MF_WINDOWS = ((0, 24), (25, 48), (49, 72), (73, 102))


def _mf_url(c, var, h):
    a, b = next(w for w in MF_WINDOWS if w[0] <= h <= w[1])
    t = f"{c:%Y-%m-%dT%H:%M:%SZ}"
    return f"{MF_ROOT}{t}/arpege/025/SP1/arpege__025__SP1__{a:03d}H{b:03d}H__{t}.grib2"


MODELS["arpege"] = {"root": MF_ROOT, "decoder": "package", "locator": "nearest", "acc": "total", "workers": 4,
                    "url": _mf_url, "hours": lambda c: list(range(0, 49)) + list(range(51, 103, 3)),
                    # name -> (discipline, parameterCategory, parameterNumber) of the GRIB2 record
                    "records": {"2t": (0, 0, 0), "2r": (0, 1, 1), "tp": (0, 1, 52), "10u": (0, 2, 2), "10v": (0, 2, 3),
                                "gust": (0, 2, 22), "tcc": (0, 6, 1)},
                    "units": {"tcc": "%"},  # ecCodes names the cloud record "unknown"; it is total cloud cover in %
                    "fields": {"temperature_2m": ("2t", "2 m", "inst"), "dew_point_2m": ("2t+2r", "2 m", "inst"),
                               "precipitation": ("tp", "surface", "acc"), "wind_u_10m": ("10u", "10 m", "u"),
                               "wind_v_10m": ("10v", "10 m", "v"), "wind_gusts_10m": ("gust", "10 m", "inst"),
                               "cloud_cover": ("tcc", "entire atmosphere", "inst")},
                    "none_at_analysis": {"gust"}, "cycles": 6,
                    "license": "Etalab-2.0", "attribution": "Météo-France",
                    "licenseUrl": "https://www.etalab.gouv.fr/licence-ouverte-open-licence/",
                    "sourceUrl": "https://www.data.gouv.fr/datasets/donnees-arpege-resolution-0-25deg/",
                    "terms": "https://www.etalab.gouv.fr/licence-ouverte-open-licence/"}
for _m in MODELS.values(): _m.setdefault("license", PENDING)
# source fields written into each file when the model has them (the terms its licence requires, OpsPoint.LICENSES)
TERM_KEYS = ("sourceUrl", "licenseUrl", "legalNotice", "changeNotice", "retrieval", "licenseActual")

UNIT_ALIASES = {"K": "K", "m s-1": "m s-1", "m s**-1": "m s-1", "m/s": "m s-1", "kg m-2": "kg m-2", "kg m**-2": "kg m-2",
                "%": "%", "1": "(0 - 1)", "(0 - 1)": "(0 - 1)", "degree": "°", "degrees": "°", "m": "m"}


class RangeFile(io.RawIOBase):
    """A read-only, seekable view of a remote file by HTTP byte range, in cached 64 KiB blocks (for h5py)."""
    BLOCK = 1 << 16

    def __init__(self, url, size):
        self.url, self.size, self.pos, self.blocks, self.nbytes = url, size, 0, {}, 0

    @classmethod
    def open(cls, url):
        """Read the first block and learn the file's size from its Content-Range (no separate HEAD request)."""
        import urllib.request, urllib.error
        for attempt in range(4):
            try:
                req = urllib.request.Request(url, headers={**nop.UA, "Range": f"bytes=0-{cls.BLOCK - 1}"})
                with urllib.request.urlopen(req, timeout=40) as r:
                    m = re.fullmatch(r"bytes 0-(\d+)/(\d+)", r.headers.get("Content-Range", ""))
                    if r.status != 206 or not m: raise ValueError("server did not return the requested byte range")
                    body = r.read(cls.BLOCK + 1)
                if len(body) != int(m.group(1)) + 1: raise ValueError("truncated first block")
                f = cls(url, int(m.group(2))); f.blocks[0] = body; f.nbytes = len(body)
                return f
            except urllib.error.HTTPError as e:
                if e.code == 404: raise FileNotFoundError(url)
                if attempt == 3: raise
            except Exception:
                if attempt == 3: raise
            time.sleep(1 + attempt * 2)

    def readable(self): return True
    def seekable(self): return True
    def tell(self): return self.pos

    def seek(self, off, whence=0):
        self.pos = off if whence == 0 else (self.pos + off if whence == 1 else self.size + off)
        return self.pos

    def _block(self, i):
        if i not in self.blocks:
            a = i * self.BLOCK
            b = min(a + self.BLOCK, self.size) - 1
            self.blocks[i] = nop.fetch(self.url, (a, b))
            self.nbytes += b - a + 1
        return self.blocks[i]

    def readinto(self, buf):
        n = min(len(buf), self.size - self.pos)
        if n <= 0: return 0
        out, p = bytearray(), self.pos
        while len(out) < n:
            i, off = divmod(p + len(out), self.BLOCK)
            out += self._block(i)[off:off + n - len(out)]
        buf[:n] = out
        self.pos += n
        return n


def dew_point_k(t_k, rh_pct):
    """Dew point (K) from temperature (K) and relative humidity (%), Magnus form with Alduchov and Eskridge (1996)
    coefficients over water (a = 17.625, b = 243.04 °C); RH above 100 % is capped."""
    a, b = 17.625, 243.04
    t = t_k - 273.15
    g = math.log(min(rh_pct, 100.0) / 100.0) + a * t / (b + t)
    return b * g / (a - g) + 273.15


def great_circle_km(lat1, lon1, lat2, lon2):
    import numpy as np
    p1, p2 = np.radians(lat1), np.radians(lat2)
    c = np.sin(p1) * np.sin(p2) + np.cos(p1) * np.cos(p2) * np.cos(np.radians(lon2 - lon1))
    return np.degrees(np.arccos(np.clip(c, -1, 1))) * math.pi / 180 * 6371.0


def nc_read(url, cycle_ts, h, points):
    """One NetCDF-4 field at the points, reading only its metadata and the chunks that hold them (byte ranges).
    Returns (values, units, bytes read, sha256 of the bytes read, grid key, nearest cells)."""
    import h5py, numpy as np
    rf = RangeFile.open(url)
    with h5py.File(rf, "r") as f:
        data = [k for k, v in f.items() if isinstance(v, h5py.Dataset) and v.ndim == 2 and "grid_mapping" in v.attrs]
        if len(data) != 1: raise ValueError(f"expected one 2-D field, found {data}")
        ds = f[data[0]]
        ref, period = int(f["forecast_reference_time"][()]), int(f["forecast_period"][()])
        if ref != cycle_ts or period != h * 3600: raise ValueError(f"NetCDF run/step mismatch ({ref}, {period})")
        lat, lon = f["latitude"][:].astype(float), f["longitude"][:].astype(float)
        key = ("nc", ds.shape, float(lat[0]), float(lon[0]))
        near = []
        for p in points:
            j = int(np.abs(lat - p["lat"]).argmin())
            i = int(np.abs(((lon - p["lon"] + 180) % 360) - 180).argmin())
            near.append({"index": j * ds.shape[1] + i, "lat": round(float(lat[j]), 4), "lon": round(float(((lon[i] + 180) % 360) - 180), 4),
                         "dist_km": round(float(great_circle_km(p["lat"], p["lon"], lat[j], lon[i])), 2)})
        fill = ds.attrs.get("_FillValue")
        vals = []
        for n in near:
            v = float(ds[divmod(n["index"], ds.shape[1])])
            vals.append(None if (not math.isfinite(v) or (fill is not None and v == float(fill))) else v)
        txt = lambda x: x.decode() if isinstance(x, bytes) else str(x)
        units = txt(ds.attrs.get("units", b""))
        if txt(ds.attrs.get("standard_name", b"")) == "wind_from_direction": units = "°"
    return vals, units, rf.nbytes, hashlib.sha256(b"".join(rf.blocks[k] for k in sorted(rf.blocks))).hexdigest(), key, near


class FileCollector:
    """Drop-in for noaa-points' Collector (same run() result and attributes) for publishers that post one file per
    field and step and no .idx: every needed file is decoded once, then steps and accumulations are assembled."""

    def __init__(self, model, cycle, points, workers=8, member=None, grid=None):
        self.m, self.name, self.cycle, self.points, self.workers, self.member = MODELS[model], model, cycle, points, workers, member
        self.grid, self.lock, self.evidence, self.bytes = grid if grid is not None else {}, threading.Lock(), [], 0
        self.spans, self.failed, self.why = {}, {}, {}
        self.icon_cells, self.pkgs, self.pkg_locks = None, {}, {}

    def _icon_locate(self):
        """Nearest ICON cell to each point, from DWD's own cell-centre files (CLAT/CLON) for this run."""
        import numpy as np
        from eccodes import codes_new_from_message, codes_get, codes_get_values, codes_release
        arrs = {}
        for var in ("CLAT", "CLON"):
            blob = nop.fetch(self.m["url"](self.cycle, var, 0))
            g = codes_new_from_message(blob)
            try:
                arrs[var], uuid = np.asarray(codes_get_values(g), dtype=float), codes_get(g, "uuidOfHGrid")
            finally:
                codes_release(g)
            arrs[var + "_uuid"] = uuid
            with self.lock: self.bytes += len(blob); self.evidence.append({"hour": 0, "var": var, "bytes": [0, len(blob) - 1],
                                                                          "sha256": hashlib.sha256(blob).hexdigest(), "units": "deg"})
        if arrs["CLAT_uuid"] != arrs["CLON_uuid"]: raise SystemExit("icon: CLAT and CLON are on different grids")
        near = []
        for p in self.points:
            d = great_circle_km(p["lat"], p["lon"], arrs["CLAT"], arrs["CLON"])
            i = int(d.argmin())
            near.append({"index": i, "lat": round(float(arrs["CLAT"][i]), 4), "lon": round(float(arrs["CLON"][i]), 4),
                         "dist_km": round(float(d[i]), 2)})
        self.icon_cells = (arrs["CLAT_uuid"], near)
        self.grid[("icon", arrs["CLAT_uuid"])] = near

    def _grib(self, url, h):
        from eccodes import codes_new_from_message, codes_get, codes_set, codes_get_values, codes_grib_find_nearest, codes_release, codes_is_defined
        blob = nop.fetch(url)
        g = codes_new_from_message(blob)
        try:
            if codes_get(g, "dataDate") != int(self.cycle.strftime("%Y%m%d")) or codes_get(g, "dataTime") != self.cycle.hour * 100:
                raise ValueError("GRIB cycle mismatch")
            codes_set(g, "stepUnits", 1)  # DWD writes the analysis step in minutes ("0m"): compare in hours
            if codes_get(g, "endStep", ktype=int) != h: raise ValueError(f"GRIB valid time mismatch (endStep {codes_get(g, 'endStep')}, want {h})")
            if self.m["locator"] == "icon":
                if codes_get(g, "uuidOfHGrid") != self.icon_cells[0]: raise ValueError("ICON field is not on the CLAT/CLON grid")
                near = self.icon_cells[1]
            else:
                gid = (codes_get(g, "gridType"), codes_get(g, "numberOfDataPoints"), codes_get(g, "latitudeOfFirstGridPointInDegrees"),
                       codes_get(g, "longitudeOfFirstGridPointInDegrees"))
                if codes_get(g, "gridType") != "regular_ll": raise ValueError(f"unexpected grid {codes_get(g, 'gridType')}")
                with self.lock:
                    if gid not in self.grid:
                        self.grid[gid] = [{"index": n["index"], "lat": round(n["lat"], 4), "lon": round(((n["lon"] + 180) % 360) - 180, 4),
                                           "dist_km": round(n["distance"], 2)}
                                          for n in (dict(codes_grib_find_nearest(g, p["lat"], p["lon"] % 360, npoints=1)[0]) for p in self.points)]
                    near = self.grid[gid]
            field, miss, units = codes_get_values(g), codes_get(g, "missingValue"), codes_get(g, "units")
            if codes_get(g, "shortName") in ("10u", "10v", "u", "v") and codes_is_defined(g, "uvRelativeToGrid") and codes_get(g, "uvRelativeToGrid") == 1:
                raise ValueError("grid-relative wind on a lat-lon or icosahedral grid: refusing to guess")
            vals = [None if (not math.isfinite(v) or v == miss or abs(v) > 1e10) else v for v in (float(field[n["index"]]) for n in near)]
        finally:
            codes_release(g)
        return vals, units, len(blob), hashlib.sha256(blob).hexdigest()

    def _nc(self, url, h):
        # h5py serialises every call behind one global lock, so remote reads in threads run one at a time: each file
        # is read in its own process instead (self.procs, started in run()).
        vals, units, n, sha, key, near = self.procs.submit(nc_read, url, int(self.cycle.timestamp()), h, self.points).result()
        with self.lock:
            if self.grid.setdefault(key, near) != near: raise ValueError("NetCDF grid differs between files")
        return vals, units, n, sha

    def _package(self, url, h, var):
        """One record from a multi-field package: the package is downloaded once (streamed to a temporary file),
        every record this model needs is read from it in one pass, and later calls are answered from that pass."""
        with self.lock:
            plock = self.pkg_locks.setdefault(url, threading.Lock())
        with plock:
            if url not in self.pkgs:
                try:
                    self.pkgs[url] = self._read_package(url)
                except Exception as e:  # remembered: every record of a failed package fails the same way, with no re-download
                    self.pkgs[url] = e
            if isinstance(self.pkgs[url], Exception): raise self.pkgs[url]
            table, n, sha = self.pkgs[url]
        if (var, h) not in table: raise LookupError(f"no {var} record ending at f{h:03d} in the package")
        vals, units = table[(var, h)]
        first = getattr(self, "_counted", set())
        with self.lock:
            if url in first: n = 0
            first.add(url); self._counted = first
        return vals, units, n, sha

    def _read_package(self, url):
        import tempfile, urllib.request, urllib.error
        from eccodes import codes_grib_new_from_file, codes_get, codes_get_values, codes_grib_find_nearest, codes_release
        want = {v: k for k, v in self.m["records"].items()}
        h_ = hashlib.sha256(); n = 0
        with tempfile.TemporaryFile() as tmp:
            for attempt in range(4):
                try:
                    tmp.seek(0); tmp.truncate(); h_ = hashlib.sha256(); n = 0
                    with urllib.request.urlopen(urllib.request.Request(url, headers=dict(nop.UA)), timeout=120) as r:
                        size = int(r.headers.get("Content-Length", -1))
                        if r.headers.get("Last-Modified"):  # Licence Ouverte asks for the date of the data's last update
                            with self.lock:
                                LAST_MODIFIED[url] = email.utils.parsedate_to_datetime(r.headers["Last-Modified"]).astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
                        while True:
                            b = r.read(1 << 20)
                            if not b: break
                            tmp.write(b); h_.update(b); n += len(b)
                    if size >= 0 and n != size: raise ValueError("truncated package")
                    break
                except urllib.error.HTTPError as e:
                    if e.code == 404: raise FileNotFoundError(url)
                    if attempt == 3: raise
                except Exception:
                    if attempt == 3: raise
                time.sleep(2 + attempt * 4)
            tmp.seek(0); table = {}
            while True:
                g = codes_grib_new_from_file(tmp)
                if g is None: break
                try:
                    name = want.get((codes_get(g, "discipline"), codes_get(g, "parameterCategory"), codes_get(g, "parameterNumber")))
                    if name is None: continue
                    if codes_get(g, "dataDate") != int(self.cycle.strftime("%Y%m%d")) or codes_get(g, "dataTime") != self.cycle.hour * 100:
                        raise ValueError("GRIB cycle mismatch")
                    a, b = codes_get(g, "startStep", ktype=int), codes_get(g, "endStep", ktype=int)
                    acc = codes_get(g, "stepType") == "accum"
                    if acc and a != 0: continue  # running totals only (the package also has 1 h windows)
                    if codes_get(g, "gridType") != "regular_ll": raise ValueError(f"unexpected grid {codes_get(g, 'gridType')}")
                    gid = (codes_get(g, "gridType"), codes_get(g, "numberOfDataPoints"))
                    with self.lock:
                        if gid not in self.grid:
                            self.grid[gid] = [{"index": q["index"], "lat": round(q["lat"], 4), "lon": round(((q["lon"] + 180) % 360) - 180, 4),
                                               "dist_km": round(q["distance"], 2)}
                                              for q in (dict(codes_grib_find_nearest(g, p["lat"], p["lon"] % 360, npoints=1)[0]) for p in self.points)]
                        near = self.grid[gid]
                    field, miss = codes_get_values(g), codes_get(g, "missingValue")
                    vals = [None if (not math.isfinite(v) or v == miss or abs(v) > 1e10) else v for v in (float(field[q["index"]]) for q in near)]
                    table[(name, b)] = (vals, self.m.get("units", {}).get(name, codes_get(g, "units")))
                finally:
                    codes_release(g)
        return table, n, h_.hexdigest()

    def decode(self, var, h):
        url = self.m["url"](self.cycle, var, h)
        reader = {"nc": self._nc, "grib": self._grib, "package": lambda u, hh: self._package(u, hh, var)}[self.m["decoder"]]
        vals, units, n, sha = reader(url, h)
        units = UNIT_ALIASES.get(units, units)
        with self.lock:
            self.bytes += n
            self.evidence.append({"hour": h, "var": var, "bytes": n, "sha256": sha, "units": units})
        return vals, units

    def _window_var(self, var, a, b):
        return var.format(n=b - a) if "{n" in var else var

    def run(self):
        hours = self.m["hours"](self.cycle)
        if self.m.get("locator") == "icon": self._icon_locate()
        need, plan, unavailable, why = set(), {}, {}, {}

        def gap(name, i, reason):
            unavailable.setdefault(name, []).append(i); why.setdefault(name, {}).setdefault(reason, 0); why[name][reason] += 1
        for name, (var, _, kind) in self.m["fields"].items():
            for i, h in enumerate(hours):
                if kind == "acc":
                    if h == 0: continue
                    prev = hours[i - 1]
                    if self.m["acc"] == "total":
                        parts = [(var, h, +1)] + ([(var, prev, -1)] if prev else [])
                    else:
                        parts = [(self._window_var(var, prev, h), h, +1)]
                    self.spans.setdefault(name, {})[i] = (prev, h)
                elif var in self.m["none_at_analysis"] and h == 0:
                    gap(name, i, f"{var} has no value at the analysis time (it is a maximum since the previous step)"); continue
                elif "+" in var:  # UKMO speed + from-direction -> u, v; ARPEGE T + RH -> dew point
                    parts = [(x, h, 0) for x in var.split("+")]
                else:
                    parts = [(var, h, +1)]
                plan[(name, i)] = parts; need.update((v, hh) for v, hh, _ in parts)
        got, errors = {}, []

        def do(vh):
            return vh, self.decode(*vh)
        self.procs = cf.ProcessPoolExecutor(self.workers) if self.m["decoder"] == "nc" else None
        with cf.ThreadPoolExecutor(self.workers) as ex:
            futs = {ex.submit(do, vh): vh for vh in sorted(need, key=lambda x: (x[1], x[0]))}
            for fut in cf.as_completed(futs):
                try:
                    vh, res = fut.result(); got[vh] = res
                except FileNotFoundError:
                    got[futs[fut]] = "unpublished"
                except Exception as e:
                    got[futs[fut]] = "error"; errors.append(f"{futs[fut][0]} f{futs[fut][1]:03d}: {str(e)[:160]}")
        if self.procs: self.procs.shutdown()
        n = len(hours)
        raw = {name: [[None] * n for _ in self.points] for name in self.m["fields"]}
        units = {}
        for (name, i), parts in plan.items():
            res = [got[(v, hh)] for v, hh, _ in parts]
            if "unpublished" in res: gap(name, i, "forecast-hour file not published"); continue
            if "error" in res: self.failed.setdefault(name, set()).add(i); continue
            kind = self.m["fields"][name][2]
            if name == "dew_point_2m" and parts[0][2] == 0:  # 2 m temperature (K) and relative humidity (%) -> dew point
                (tk, tu), (rh, ru) = res
                if (tu, ru) != ("K", "%"): raise SystemExit(f"{self.name}: dew point from {tu!r} and {ru!r}")
                raw_td = [None if t is None or r is None or r <= 0 else dew_point_k(t, r) for t, r in zip(tk, rh)]
                for k, v in enumerate(raw_td): raw[name][k][i] = v
                units[name] = "K"; continue
            if kind in ("u", "v") and parts[0][2] == 0:  # speed and from-direction -> earth-relative u, v (m s-1)
                (sp, su), (dr, _) = res
                if su != "m s-1": raise SystemExit(f"{self.name}: wind speed in {su!r}")
                f = (lambda s, d: -s * math.sin(math.radians(d))) if kind == "u" else (lambda s, d: -s * math.cos(math.radians(d)))
                vals = [None if s is None or d is None else f(s, d) for s, d in zip(sp, dr)]
                units[name] = "m s-1"
            else:
                vals, u0 = None, res[0][1]
                for (pv, pu), (_, _, sign) in zip(res, parts):
                    if pu != u0: raise SystemExit(f"{self.name} {name}: units differ between steps ({u0!r}, {pu!r})")
                    vals = [None if v is None else sign * v for v in pv] if vals is None else \
                           [None if (a is None or b is None) else a + sign * b for a, b in zip(vals, pv)]
                units[name] = u0
            for k, v in enumerate(vals): raw[name][k][i] = v
        missing = nop.missing_in(self.name, self.m["fields"], raw, range(len(self.points)))
        self.why = {k: [f"{r} ({c} steps)" for r, c in sorted(v.items(), key=lambda x: -x[1])[:3]] for k, v in why.items()}
        return hours, raw, units, missing, unavailable, errors


def latest_cycle(model, now=None):
    """The newest cycle whose last step is published for every field (HEAD requests only)."""
    m = MODELS[model]
    now = now or dt.datetime.now(UTC)
    c = now.replace(minute=0, second=0, microsecond=0); c -= dt.timedelta(hours=c.hour % m["cycles"])
    for _ in range(8):
        last = m["hours"](c)[-1]
        if m["decoder"] == "package":
            if nop.exists(m["url"](c, None, last)): return c
            c -= dt.timedelta(hours=m["cycles"]); continue
        vars_ = {p for v, _, kind in m["fields"].values() for p in v.split("+")}
        vars_ = {v.format(n=last - m["hours"](c)[-2]) if "{n" in v else v for v in vars_}
        if all(nop.exists(m["url"](c, v, last)) for v in sorted(vars_)): return c
        c -= dt.timedelta(hours=m["cycles"])
    raise SystemExit(f"no complete {model} cycle in the last {8 * m['cycles']} h")


def announced_cycle(path):
    """GEM's cycle from ECCC's AMQPS announcements (tools/gem_amqp.py): the newest complete one, with the file root set to
    the announced address. Exit 4 (skipped, the published file kept) and say upstream_unavailable when there is none."""
    if not path:
        raise SystemExit("gem: give --announced (tools/gem_amqp.py listen): ECCC asks systematic downloads to follow its AMQPS "
                         "announcements, not poll; --cycle YYYYMMDDHH reads one named cycle as a prototype")
    spec = importlib.util.spec_from_file_location("gem_amqp", Path(__file__).with_name("gem_amqp.py"))
    ga = importlib.util.module_from_spec(spec); spec.loader.exec_module(ga)
    got = ga.complete(path) if Path(path).exists() else None
    if not got:
        why = [d.get("reason") for d in map(_json_line, Path(path).read_text().splitlines() if Path(path).exists() else []) if d.get("status")]
        print(f"gem: upstream_unavailable: {why[-1] if why else 'no complete cycle announced'}; nothing downloaded")
        raise SystemExit(4)
    cycle, root = got
    MODELS["gem"].update(root=root, retrieval=GEM_AMQPS)
    return cycle


def _json_line(line):
    import json
    try: return json.loads(line)
    except ValueError: return {}


def is_newer(cycle, published):
    """True when cycle is strictly newer than the published file's cycle, or there is no readable published file."""
    import json
    try:
        have = dt.datetime.strptime(json.loads(Path(published).read_text())["cycle"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=UTC)
    except (OSError, ValueError, KeyError):
        return True
    return cycle > have


def build(model, cycle, points, workers):
    """One feed in the shared shape, assembled by noaa-points' own build code with this file collector."""
    nop.MODELS[model] = MODELS[model]
    real = nop.Collector
    nop.Collector = FileCollector
    try:
        (feed, ev), = nop.build_sets(model, cycle, [points], workers)
    finally:
        nop.Collector = real
    m = MODELS[model]
    feed.update({"method": "intl-points-v1", "source": m["root"], "license": m["license"], "licenseTerms": m["terms"],
                 "attribution": m["attribution"]})
    feed.update({k: m[k] for k in TERM_KEYS if m.get(k)})
    if model == "arpege":  # Licence Ouverte: the date of the last update of the data used (the newest package's Last-Modified)
        used = {m["url"](cycle, None, h) for h in m["hours"](cycle)}
        stamps = [LAST_MODIFIED[u] for u in used if u in LAST_MODIFIED]
        if len(stamps) != len(used): raise SystemExit("arpege: a package used has no Last-Modified; the licence needs the update date")
        feed["dataUpdated"] = max(stamps)
    if m["license"] == PENDING:
        feed["licenseNote"] = ("not cleared for commercial use: the commercial profile refuses this file"
                               + (f" (the feed is {m['licenseActual']}, under review)" if m.get("licenseActual") else ""))
    feed.pop("frozen_precip_percent", None)
    if model == "ukmo":
        feed["wind"] = "published as 10 m speed and from-direction; u and v are formed from them only to write speed and direction"
        feed["temperatureHeight"] = "the Met Office 'screen level' temperature and dew point (1.5 m), written as temperature_2m and dew_point_2m"
    if model == "arpege":
        feed["derived"] = {"dew_point_2m": "from ARPEGE 2 m temperature and relative humidity (Magnus form, Alduchov and Eskridge 1996, over water)",
                           "wind_gusts_10m": "ARPEGE maximum gust in the hour ending at each step (also at the 3-hourly steps)"}
    if m["fields"].get("wind_gusts_10m", ("",))[0] == "VMAX_10M":
        feed["derived"] = {"wind_gusts_10m": "ICON VMAX_10M: the maximum gust since the previous output step (1 h to 78 h, 3 h after)"}
    return feed, ev


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--model", choices=sorted(MODELS), required=True)
    ap.add_argument("--cycle", help="YYYYMMDDHH (default: the newest complete cycle)")
    ap.add_argument("--points", default=str(Path(__file__).with_name("points") / "points.json"))
    ap.add_argument("--max-hour", type=int, help="stop after this forecast hour (for quick checks)")
    ap.add_argument("--workers", type=int, default=24, help="upper bound; each model caps its own (ICON 8, GEM 4, UKMO 24)")
    ap.add_argument("--out", required=True)
    ap.add_argument("--newer-than", help="a published point file: exit 4 without downloading anything when the newest "
                    "complete cycle is not newer than its cycle (a run that would only repeat the published one)")
    ap.add_argument("--announced", help="GEM: the announcements tools/gem_amqp.py listen wrote; the newest cycle they show "
                    "complete is read, at the announced address. Without --cycle, GEM needs this (no HTTPS polling)")
    ap.add_argument("--manifest", help="write the licence preflight manifest (tools/licence) for this run: every file URL it "
                    "would read, scope P; download nothing. The workflow checks it before the read")
    a = ap.parse_args()
    pts = nop.load_points(a.points, a.model)  # sites limited to other collectors (the cvg-r* ring: GEFS and ENS) stay out
    if a.model == "gem" and not a.cycle:
        cycle = announced_cycle(a.announced)
    else:
        cycle = dt.datetime.strptime(a.cycle, "%Y%m%d%H").replace(tzinfo=UTC) if a.cycle else latest_cycle(a.model)
    if a.newer_than and not is_newer(cycle, a.newer_than):
        print(f"{a.model} {cycle:%Y%m%d%H}: not newer than {a.newer_than}; nothing downloaded"); raise SystemExit(4)
    if a.max_hour is not None:
        orig = MODELS[a.model]["hours"]
        MODELS[a.model]["hours"] = lambda c: [h for h in orig(c) if h <= a.max_hour]
    if a.manifest:
        m = MODELS[a.model]
        urls = sorted({m["url"](cycle, f[0], h) for h in m["hours"](cycle) for f in m["fields"].values()})
        Path(a.manifest).write_text(json.dumps({"job": f"{a.model}-sites {cycle:%Y%m%d%H}", "worker": "noaa-points workflow",
                                                "action": "download", "scope": "P", "cost_estimate_usd": 0, "data": urls}, indent=1))
        print(f"{a.model} {cycle:%Y%m%d%H}: manifest of {len(urls)} files written to {a.manifest}; nothing downloaded"); return
    nop.write(a.model, cycle, *build(a.model, cycle, pts, a.workers), a.out)


if __name__ == "__main__":
    main()
