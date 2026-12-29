#!/usr/bin/env python3
"""Shared HRRR ingest, local prototype (not run by any workflow).

Today two pipelines download the same HRRR GRIB messages separately:
  - forecast-ops-maps pipeline/conus.py --pack: the packed full-CONUS tiles uploaded to R2 (r2-pilot.yml);
  - forecast-ops tools/noaa-points.py --model hrrr: feeds/points/hrrr-sites.json and the Snowmaking region (noaa-points.yml).
This prototype runs both, unchanged, for one HRRR cycle in one process, with every byte-range request from either pipeline
going through one shared message cache. Each GRIB message is downloaded once; both pipelines decode the same bytes, so their
outputs must be identical to what each produces alone. The checks prove it (tiles: the live R2 manifest's SHA-256 for every
field-hour; points: the same file from a solo run).

Usage (needs a read-only clone of forecast-ops-maps; nothing is uploaded, no workflow or schedule is touched):
  python tools/hrrr-shared-ingest.py measure --maps ../forecast-ops-maps --cycle 2026122818 --out /tmp/si
      runs "maps alone", "points alone" (each with its own cache, as today) and "shared" (one cache), each in its own
      process, then compares the outputs and prints the measurements (GB downloaded, GRIB messages, CPU seconds).
  python tools/hrrr-shared-ingest.py run --what maps|points|both --maps DIR --cycle YYYYMMDDHH --out DIR
      one stage (used by measure); prints a JSON line with its counts.
  python tools/hrrr-shared-ingest.py verify --out DIR [--r2 URL]
      checks the outputs of a measure run (and, with --r2, every pack against the live R2 manifest's SHA-256).
"""
import argparse, datetime as dt, hashlib, importlib.util, json, os, resource, subprocess, sys, threading, time

HERE = os.path.dirname(os.path.abspath(__file__))
UTC = dt.timezone.utc
R2 = "https://pub-d40aeef98e1146a78125908fd1f9c48f.r2.dev"
POINTS_ARGS = ["--model", "hrrr", "--every", "6", "--fields", "snowmaking", "--also-points", os.path.join(HERE, "points", "region-snowmaking.json"),
               "--also-every", "6"]   # exactly the hrrr-sites job in .github/workflows/noaa-points.yml (plus --cycle, --out, --also-out)


class RangeCache:
    """Byte ranges of remote files, each downloaded once. A request inside a cached range is sliced from it. Concurrent
    requests for a range already being downloaded wait for that download instead of starting another. Thread-safe."""

    def __init__(self, fetch):
        self.fetch, self.lock = fetch, threading.Lock()
        self.have = {}       # url -> [(start, end_inclusive, bytes)]
        self.pending = {}    # (url, start, end) -> threading.Event
        self.net_bytes = self.net_msgs = self.hits = self.hit_bytes = self.other_bytes = 0

    def _find(self, url, s, e):
        for a, b, blob, to_eof in self.have.get(url, ()):
            if e is None:
                if a == s and to_eof: return blob   # "from s to the end of the file": only a download that also went to the end
            elif a <= s and e <= b:
                return blob[s - a:e - a + 1]
        return None

    def get(self, url, s, e):
        """bytes s..e (inclusive) of url; e None means to the end of the file."""
        key = (url, s, e)
        while True:
            with self.lock:
                got = self._find(url, s, e)
                if got is not None:
                    self.hits += 1
                    self.hit_bytes += len(got)
                    return got
                ev = self.pending.get(key)
                if ev is None:
                    ev = self.pending[key] = threading.Event()
                    mine = True
                else:
                    mine = False
            if not mine:
                ev.wait()
                continue
            try:
                blob = self.fetch(url, s, e)
                with self.lock:
                    end = s + len(blob) - 1
                    if e is not None and end != e:
                        raise ValueError(f"short range {s}-{e} of {url}: got {len(blob)} bytes")
                    self.have.setdefault(url, []).append((s, end, blob, e is None))
                    self.net_bytes += len(blob)
                    self.net_msgs += 1
                return blob
            finally:
                with self.lock:
                    self.pending.pop(key, None)
                ev.set()

    def whole(self, url, fetch_whole):
        """An index or listing (not a GRIB message): fetched once per URL, counted separately."""
        with self.lock:
            hit = self.have.get(("whole", url))
        if hit is not None:
            self.hits += 1
            return hit
        b = fetch_whole()
        with self.lock:
            self.have[("whole", url)] = b
            self.other_bytes += len(b)
        return b


def load_points_module():
    spec = importlib.util.spec_from_file_location("noaa_points", os.path.join(HERE, "noaa-points.py"))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def import_maps(maps):
    sys.path.insert(0, os.path.join(os.path.abspath(maps), "pipeline"))
    import hrrr, conus  # noqa: E401  (forecast-ops-maps, unchanged)
    return hrrr, conus


def wire(cache, hrrr=None, np=None):
    """Route both pipelines' HTTP through one cache. Ranged requests are GRIB messages; the rest are .idx files (cached per
    URL) and bucket listings (never cached: they change as NOAA posts). Downloads use the pipelines' own functions, which send
    the same Range header for a closed range and check the reply (status 206, exact length)."""
    raw_maps = hrrr.http if hrrr is not None else None
    raw_points = np.fetch if np is not None else None

    def download(url, s, e):
        if e is None or raw_points is None:
            return raw_maps(url, (s, e))
        return raw_points(url, (s, e))
    cache.fetch = download
    if hrrr is not None:
        def maps_http(url, rng=None, *a, **k):
            if rng: return cache.get(url, rng[0], rng[1])
            if "list-type=2" in url: return raw_maps(url, None, *a, **k)
            return cache.whole(url, lambda: raw_maps(url, None, *a, **k))
        hrrr.http = maps_http
    if np is not None:
        def points_fetch(url, rng=None, limit=60_000_000):
            if rng: return cache.get(url, rng[0], rng[1])
            return cache.whole(url, lambda: raw_points(url, None, limit))
        np.fetch = points_fetch


def run_maps(conus, hrrr, cycle, out):
    conus.PACK, conus.PRODUCT = True, "conus-v1-packed"
    now = dt.datetime.now(UTC)
    posted = conus.available(now).get(cycle) or {}
    n = 48 if cycle.hour % 6 == 0 else 18
    if not all(h in posted for h in range(n + 1)):
        raise SystemExit(f"HRRR {cycle:%Y%m%d%H}: not every hour 0-{n} is posted ({len(posted)} found)")
    rel = f"data/conus/hrrr/{cycle:%Y%m%d%H}/conus-v1-packed"
    dest = os.path.join(out, rel)
    man, processed = conus.build_run(cycle, "extended" if n == 48 else "complete", n, True, posted, dest, rel, None, R2, log=lambda *a: None)
    return {"hours": len(man["hours"]), "processed": processed}


def run_points(np, cycle, out):
    argv = POINTS_ARGS + ["--cycle", f"{cycle:%Y%m%d%H}", "--out", os.path.join(out, "hrrr-sites"), "--also-out", os.path.join(out, "hrrr-snowmaking-region")]
    old = sys.argv
    sys.argv = ["noaa-points.py"] + argv
    try:
        np.main()
    finally:
        sys.argv = old


def stage(a):
    cycle = dt.datetime.strptime(a.cycle, "%Y%m%d%H").replace(tzinfo=UTC)
    hrrr = conus = np = None
    if a.what in ("maps", "both"):
        hrrr, conus = import_maps(a.maps)
    if a.what in ("points", "both"):
        np = load_points_module()
    cache = RangeCache(None)
    wire(cache, hrrr, np)
    r0, t0 = resource.getrusage(resource.RUSAGE_SELF), time.time()
    out = {"what": a.what, "cycle": a.cycle}
    # points first: they read a superset of the maps' messages for the hours both use (8 of the maps' 12 per hour)
    if np is not None:
        run_points(np, cycle, os.path.join(a.out, "points"))
    if conus is not None:
        out["maps"] = run_maps(conus, hrrr, cycle, os.path.join(a.out, "maps"))
    r1 = resource.getrusage(resource.RUSAGE_SELF)
    out.update({"gribBytes": cache.net_bytes, "gribMessages": cache.net_msgs, "cacheHits": cache.hits, "cacheHitBytes": cache.hit_bytes,
                "otherBytes": cache.other_bytes,
                "cpuSeconds": round(r1.ru_utime - r0.ru_utime + r1.ru_stime - r0.ru_stime, 1), "wallSeconds": round(time.time() - t0, 1),
                "maxRssMB": round(r1.ru_maxrss / 1024)})
    print("RESULT " + json.dumps(out), flush=True)


def files_under(d):
    out = {}
    for root, _, names in os.walk(d):
        for n in names:
            p = os.path.join(root, n)
            out[os.path.relpath(p, d)] = p
    return out


VOLATILE_POINTS = ("generatedAt", "stats")   # run time and download timings; everything else must be equal


def points_equal(pa, pb):
    a, b = json.load(open(pa)), json.load(open(pb))
    if isinstance(a, dict) and isinstance(b, dict):
        for k in VOLATILE_POINTS:
            a.pop(k, None); b.pop(k, None)
    if pa.endswith(".evidence.json") and isinstance(a, list) and isinstance(b, list):
        # one record per downloaded message, listed as the collector's threads finish: the order differs between any two
        # runs, so the records are compared as a set (each carries the message's byte range and SHA-256)
        key = lambda r: json.dumps(r, sort_keys=True)
        return sorted(map(key, a)) == sorted(map(key, b))
    return a == b


RUNNER_GZIP_OS = 3   # the gzip header's OS byte as the GitHub runner's zlib writes it (Unix); some zlib builds write 255


def as_runner_gzip(blob):
    """The pack with byte 9 (OS) of every gzip member set to the runner's value. A pack is a chain of gzip members; their
    contents never change here, only that header byte, which depends on how zlib was built (not on the data)."""
    import zlib
    out, o = bytearray(blob), 0
    while o < len(blob):
        if blob[o:o + 2] != b"\x1f\x8b": raise ValueError(f"not a gzip member at byte {o}")
        z = zlib.decompressobj(31)
        z.decompress(blob[o:])
        if not z.eof: raise ValueError(f"truncated gzip member at byte {o}")
        out[o + 9] = RUNNER_GZIP_OS
        o = len(blob) - len(z.unused_data)
    return bytes(out)


def verify(out, r2=None, log=print):
    """[] when every check passes, else the failures."""
    bad = []
    base_maps, shared_maps = os.path.join(out, "maps-alone", "maps"), os.path.join(out, "shared", "maps")
    A, B = files_under(base_maps), files_under(shared_maps)
    packs = sorted(k for k in A if k.endswith(".pack"))
    if not packs: bad.append("no packed tiles in the maps-alone output")
    if set(A) != set(B): bad.append(f"maps file lists differ: {sorted(set(A) ^ set(B))[:5]}")
    for k in sorted(set(A) & set(B)):
        if k.endswith("manifest.json"): continue
        if open(A[k], "rb").read() != open(B[k], "rb").read(): bad.append(f"maps file differs: {k}")
    for man in (k for k in A if k.endswith("manifest.json")):
        ma, mb = json.load(open(A[man])), json.load(open(B[man]))
        for m in (ma, mb):
            m.pop("updatedAt", None)
            for f in m["fields"].values():
                for rec in f["hours"].values(): rec.pop("seconds", None)
            m.pop("noaaPostedAt", None)
        if ma != mb: bad.append(f"maps manifest differs beyond timings: {man}")
    if r2:
        import urllib.request
        for man in (k for k in A if k.endswith("manifest.json")):
            live = json.load(urllib.request.urlopen(urllib.request.Request(f"{r2}/{man}", headers={"User-Agent": "forecast-ops-shared-ingest-check"}), timeout=60))
            mine = json.load(open(A[man]))
            n = same = raw_same = unpublished = 0
            for f, spec in mine["fields"].items():
                for h, rec in spec["hours"].items():
                    if "pack" not in rec: continue
                    n += 1
                    lr = live["fields"].get(f, {}).get("hours", {}).get(h, {}).get("pack", {})
                    if not lr:   # R2 hasn't published this hour yet (a run still being built there): counted, not compared
                        n -= 1; unpublished += 1; continue
                    blob = open(os.path.join(os.path.dirname(A[man]), rec["pack"]["file"]), "rb").read()
                    if lr.get("sha256") == hashlib.sha256(as_runner_gzip(blob)).hexdigest(): same += 1
                    else: bad.append(f"pack {f} f{h} differs from the live R2 manifest")
                    if lr.get("sha256") == rec["pack"]["sha256"]: raw_same += 1
            log(f"R2 {man.split('/')[3]}: {same}/{n} packs hash-equal to the live manifest with the runner's gzip OS byte "
                f"({raw_same} as written here)" + (f"; {unpublished} not yet published on R2" if unpublished else ""))
            if not n: bad.append(f"R2 has none of {man}'s packs yet")
    PA, PB = files_under(os.path.join(out, "points-alone", "points")), files_under(os.path.join(out, "shared", "points"))
    pts = sorted(k for k in PA if k.endswith(".json"))
    if not pts: bad.append("no point files in the points-alone output")
    if set(PA) != set(PB): bad.append(f"point file lists differ: {sorted(set(PA) ^ set(PB))[:5]}")
    for k in sorted(set(PA) & set(PB)):
        if k.endswith(".json") and not points_equal(PA[k], PB[k]): bad.append(f"point file differs: {k}")
    log(f"maps: {len(packs)} packs, {len(set(A) & set(B))} files compared; points: {len(pts)} files compared")
    return bad


def summarize(cycle, res):
    """Today's two pipelines against the shared run. Today neither pipeline caches, so a message one of them reads twice (the
    maps read some APCP/ASNOW messages for both a 1-hour and a run-total field) is downloaded twice: a solo run's cache hits
    are counted as today's downloads."""
    today = {k: res["maps-alone"][k] + res["points-alone"][k] for k in ("gribBytes", "gribMessages", "cpuSeconds", "otherBytes")}
    for k in ("maps-alone", "points-alone"):
        today["gribBytes"] += res[k]["cacheHitBytes"]; today["gribMessages"] += res[k]["cacheHits"]
    sh = res["shared"]
    return {"cycle": cycle, "today": today, "shared": {k: sh[k] for k in today},
            "saved": {"gribBytes": today["gribBytes"] - sh["gribBytes"], "gribMessages": today["gribMessages"] - sh["gribMessages"],
                      "cpuSeconds": round(today["cpuSeconds"] - sh["cpuSeconds"], 1)}, "stages": res}


def measure(a):
    os.makedirs(a.out, exist_ok=True)
    res = {}
    for name, what in (("maps-alone", "maps"), ("points-alone", "points"), ("shared", "both")):
        d = os.path.join(a.out, name)
        p = subprocess.run([sys.executable, "-B", os.path.abspath(__file__), "run", "--what", what, "--maps", a.maps, "--cycle", a.cycle, "--out", d],
                           capture_output=True, text=True)
        line = [l for l in p.stdout.splitlines() if l.startswith("RESULT ")]
        if p.returncode or not line:
            raise SystemExit(f"{name} failed ({p.returncode}): {(p.stderr or p.stdout)[-1500:]}")
        res[name] = json.loads(line[-1][7:])
        print(f"{name}: {json.dumps(res[name])}", flush=True)
    summary = summarize(a.cycle, res)
    today, sh = summary["today"], res["shared"]
    bad = verify(a.out, R2 if a.r2 else None)
    summary["checks"] = "pass" if not bad else bad
    json.dump(summary, open(os.path.join(a.out, "summary.json"), "w"), indent=1)
    gb = lambda x: f"{x / 1e9:.2f} GB"
    print(f"today (two pipelines): {gb(today['gribBytes'])}, {today['gribMessages']} messages, {today['cpuSeconds']} CPU s")
    print(f"shared (one fetch):    {gb(sh['gribBytes'])}, {sh['gribMessages']} messages, {sh['cpuSeconds']} CPU s")
    print("checks: " + ("pass" if not bad else "FAIL\n  " + "\n  ".join(bad[:20])))
    if bad: sys.exit(1)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for c in ("measure", "run"):
        p = sub.add_parser(c)
        p.add_argument("--maps", required=True, help="read-only clone of forecast-ops-maps")
        p.add_argument("--cycle", required=True, help="HRRR cycle YYYYMMDDHH (every hour must be posted)")
        p.add_argument("--out", required=True)
        if c == "run": p.add_argument("--what", choices=("maps", "points", "both"), required=True)
        if c == "measure": p.add_argument("--r2", action="store_true", help="also check every pack against the live R2 manifest")
    p = sub.add_parser("verify")
    p.add_argument("--out", required=True)
    p.add_argument("--r2", action="store_true")
    a = ap.parse_args()
    if a.cmd == "run": stage(a)
    elif a.cmd == "measure": measure(a)
    else:
        bad = verify(a.out, R2 if a.r2 else None)
        print("checks: " + ("pass" if not bad else "FAIL\n  " + "\n  ".join(bad[:20])))
        sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
