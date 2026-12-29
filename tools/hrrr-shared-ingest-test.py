#!/usr/bin/env python3
"""Offline checks for tools/hrrr-shared-ingest.py (no network): the shared range cache downloads each byte range once,
serves contained ranges from it, never serves an open-ended request from a closed download, makes concurrent requests
for one range wait for a single download, and the output comparison catches a changed tile or point value.
Every "file" here is SYNTHETIC test data, not a forecast."""
import importlib.util, json, os, sys, tempfile, threading, time

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("si", os.path.join(HERE, "hrrr-shared-ingest.py"))
si = importlib.util.module_from_spec(spec); spec.loader.exec_module(si)

FILE = bytes(range(256)) * 40   # a synthetic 10,240-byte "GRIB file"
calls = []


def server(url, s, e):
    calls.append((url, s, e)); time.sleep(0.05)
    return FILE[s:] if e is None else FILE[s:e + 1]


c = si.RangeCache(server)
assert c.get("u", 100, 199) == FILE[100:200] and c.net_msgs == 1 and c.net_bytes == 100
assert c.get("u", 100, 199) == FILE[100:200] and c.net_msgs == 1 and c.hits == 1, "a repeated range is not downloaded again"
assert c.get("u", 120, 150) == FILE[120:151] and c.net_msgs == 1, "a range inside a downloaded one is sliced from it"
assert c.get("u", 150, 250) == FILE[150:251] and c.net_msgs == 2, "a range reaching outside is downloaded"
assert c.get("v", 100, 199) == FILE[100:200] and c.net_msgs == 3, "another file is another download"
assert c.get("u", 9000, None) == FILE[9000:] and c.net_msgs == 4
assert c.get("u", 9000, None) == FILE[9000:] and c.net_msgs == 4, "to-the-end reuses a to-the-end download"
c2 = si.RangeCache(server); c2.get("w", 9000, 10239)
assert c2.get("w", 9000, None) == FILE[9000:] and c2.net_msgs == 2, "to-the-end is never served from a closed download (the file may be longer)"

# a short reply is refused, not cached
bad = si.RangeCache(lambda url, s, e: FILE[s:e])
try: bad.get("u", 0, 99); raise AssertionError("short range accepted")
except ValueError: pass
assert bad.net_msgs == 0 and not bad.have.get("u")

# eight threads asking for one range at once: one download, eight equal answers
calls.clear(); c3 = si.RangeCache(server); got = []
ts = [threading.Thread(target=lambda: got.append(c3.get("x", 0, 999))) for _ in range(8)]
[t.start() for t in ts]; [t.join() for t in ts]
assert len(calls) == 1 and c3.net_msgs == 1 and len(got) == 8 and all(g == FILE[:1000] for g in got), calls
# a failed download releases the waiters, and the next request tries again
fails = [True]
def flaky(url, s, e):
    if fails[0]: fails[0] = False; raise OSError("synthetic network error")
    return FILE[s:e + 1]
c4 = si.RangeCache(flaky)
try: c4.get("y", 0, 9); raise AssertionError("error swallowed")
except OSError: pass
assert c4.get("y", 0, 9) == FILE[:10] and c4.net_msgs == 1 and not c4.pending

# indexes: once per URL, counted apart from GRIB bytes
n = [0]
def idx(): n[0] += 1; return b"1:0:d=2026122818:TMP:2 m above ground:anl:\n"
IDX = idx(); n[0] = 0
assert c.whole("i", idx) == c.whole("i", idx) == IDX and n[0] == 1 and c.other_bytes == len(IDX)

# wiring: both pipelines' functions go through the cache; listings are never cached
class Maps:
    def http(url, rng=None, *a, **k):
        return b"<ListBucketResult/>" if "list-type=2" in url else (FILE[rng[0]:(rng[1] + 1) if rng[1] is not None else None] if rng else b"idx")
class Points:
    def fetch(url, rng=None, limit=60_000_000):
        return FILE[rng[0]:rng[1] + 1] if rng else b"idx"
c5 = si.RangeCache(None); si.wire(c5, Maps, Points)
assert Points.fetch("g", (0, 99)) == FILE[:100] and Maps.http("g", (10, 20)) == FILE[10:21] and c5.net_msgs == 1, "maps reuse the points' download"
assert Maps.http("g", (5000, None)) == FILE[5000:] and c5.net_msgs == 2
Maps.http("b/?list-type=2&prefix=x"); Maps.http("b/?list-type=2&prefix=x")
assert ("whole", "b/?list-type=2&prefix=x") not in c5.have, "bucket listings are not cached"
assert Points.fetch("g.idx") == Maps.http("g.idx") == b"idx" and c5.other_bytes == 3

# verify(): equal outputs pass; one changed pack byte or point value fails, a timing difference does not
with tempfile.TemporaryDirectory() as d:
    def put(path, data):
        os.makedirs(os.path.dirname(path), exist_ok=True); open(path, "wb" if isinstance(data, bytes) else "w").write(data)
    rel = "data/conus/hrrr/2026122818/conus-v1-packed"
    man = lambda sec, t: json.dumps({"updatedAt": t, "noaaPostedAt": {"0": t}, "fields": {"t2m": {"hours": {"0": {"pack": {"sha256": "ab"}, "seconds": {"download": sec}}}}}})
    for side, sec, t in (("maps-alone", 0.5, "2026-12-29T01:00:00Z"), ("shared", 0.1, "2026-12-29T02:00:00Z")):
        base = os.path.join(d, side, "maps", rel)
        put(os.path.join(base, "t2m", "f00.pack"), b"PACK0"); put(os.path.join(base, "manifest.json"), man(sec, t))
    pt = lambda gen, v: json.dumps({"generatedAt": gen, "stats": {"seconds": 3}, "points": [{"id": "cvg", "v": v}]})
    put(os.path.join(d, "points-alone", "points", "hrrr-sites", "latest.json"), pt("a", 1.5))
    put(os.path.join(d, "shared", "points", "hrrr-sites", "latest.json"), pt("b", 1.5))
    quiet = lambda *a: None
    assert si.verify(d, log=quiet) == [], si.verify(d, log=quiet)
    put(os.path.join(d, "shared", "maps", rel, "t2m", "f00.pack"), b"PACK1")
    assert si.verify(d, log=quiet) == [f"maps file differs: {rel}/t2m/f00.pack"]
    put(os.path.join(d, "shared", "maps", rel, "t2m", "f00.pack"), b"PACK0")
    put(os.path.join(d, "shared", "points", "hrrr-sites", "latest.json"), pt("b", 1.6))
    assert si.verify(d, log=quiet) == ["point file differs: hrrr-sites/latest.json"]
# the runner's gzip OS byte: only byte 9 of each member changes; contents stay equal; anything not gzip is refused
import gzip, zlib
def member(data, os_byte):
    m = bytearray(gzip.compress(data, mtime=0)); m[9] = os_byte; return bytes(m)
pack = member(b"tile one", 255) + member(b"tile two" * 50, 255) + member(b"points", 255)
norm = si.as_runner_gzip(pack)
assert len(norm) == len(pack) and [i for i in range(len(pack)) if pack[i] != norm[i]] == [9, 9 + len(member(b"tile one", 0)), 9 + len(member(b"tile one", 0)) + len(member(b"tile two" * 50, 0))]
assert all(norm[i] == 3 for i in (9,)) and si.as_runner_gzip(norm) == norm
assert si.as_runner_gzip(member(b"x", 3)) == member(b"x", 3)
for broken in (b"not gzip", pack[:-3]):
    try: si.as_runner_gzip(broken); raise AssertionError("bad pack accepted")
    except ValueError: pass

# evidence files: same records in another order are equal; a changed record is not
with tempfile.TemporaryDirectory() as d:
    ev = [{"hour": h, "var": "TMP", "bytes": [h * 10, h * 10 + 9], "sha256": f"{h:064x}"} for h in range(5)]
    pa, pb = os.path.join(d, "a.evidence.json"), os.path.join(d, "b.evidence.json")
    json.dump(ev, open(pa, "w")); json.dump(ev[::-1], open(pb, "w"))
    assert si.points_equal(pa, pb), "evidence order follows thread completion"
    ev2 = [dict(r) for r in ev]; ev2[2]["sha256"] = "f" * 64; json.dump(ev2, open(pb, "w"))
    assert not si.points_equal(pa, pb)
    pc, pd = os.path.join(d, "c.json"), os.path.join(d, "d.json")
    json.dump([1, 2], open(pc, "w")); json.dump([2, 1], open(pd, "w"))
    assert not si.points_equal(pc, pd), "only evidence files ignore order"

# today's downloads include each solo pipeline's repeat reads (neither caches today)
st = lambda b, m, hb, h, cpu: {"gribBytes": b, "gribMessages": m, "cacheHitBytes": hb, "cacheHits": h, "cpuSeconds": cpu, "otherBytes": 1}
sm = si.summarize("c", {"maps-alone": st(300, 50, 30, 5, 10.0), "points-alone": st(600, 60, 0, 0, 9.0), "shared": st(700, 80, 230, 30, 18.5)})
assert sm["today"] == {"gribBytes": 930, "gribMessages": 115, "cpuSeconds": 19.0, "otherBytes": 2}, sm["today"]
assert sm["saved"] == {"gribBytes": 230, "gribMessages": 35, "cpuSeconds": 0.5}, sm["saved"]
print("ok - shared HRRR ingest cache and comparison (offline)")
