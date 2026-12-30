#!/usr/bin/env python3
"""ECMWF's two official copies (AWS and the Google Cloud mirror), offline: when the host a cycle is collected from is down
(5xx or timeouts after fetch()'s retries), noaa-points.py runs the whole cycle again from the other copy, and one cycle
never mixes hosts. A missing file (404) is not a host problem and never switches copies.

Real fetch() and real main() against two local HTTP servers: "primary" (the Google mirror the workflow uses) and "other"
(the AWS bucket), each serving ECMWF-style .index files and byte ranges. Only the GRIB decode is replaced, and it reports
which server sent the bytes, so the test sees which host served every step. No network, no eccodes."""
import contextlib, importlib.util, io, json, re, sys, tempfile, threading, time, types
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("noaa_points", ROOT / "tools" / "noaa-points.py")
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
time.sleep = lambda s: None  # fetch()'s back-off, not what is under test

fails = 0
def check(ok, what):
    global fails
    print(("ok   - " if ok else "FAIL - ") + what)
    if not ok: fails += 1

CYCLE = "2026123000"
HOURS = [0, 3, 6]


def server(tag):
    """A host serving every IFS .index and GRIB file of CYCLE. state["down"]: "all" (503 to everything), "grib6" (503 on
    the f006 GRIB only), "404" (every file missing), or None (healthy). Bytes are the tag letter, so the decode can tell."""
    state = {"down": None, "asked": []}

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a): pass

        def _answer(self, body_ok):
            p = self.path
            state["asked"].append((self.command, p))
            d = state["down"]
            if d == "all" or (d == "grib6" and p.endswith("-6h-oper-fc.grib2")):
                self.send_response(503); self.end_headers(); return
            if d == "404" or f"/{CYCLE[:8]}/00z/ifs/0p25/oper/" not in p:
                self.send_response(404); self.end_headers(); return
            if p.endswith(".index"):
                h = int(re.search(r"0000-(\d+)h-oper-fc\.index$", p).group(1))
                body = (json.dumps({"param": "2t", "levtype": "sfc", "step": str(h), "_offset": 0, "_length": 10,
                                    "date": CYCLE[:8], "time": "0000"}) + "\n").encode()
                self.send_response(200); self.send_header("Content-Length", str(len(body))); self.end_headers()
            else:
                a, b = map(int, self.headers.get("Range", "bytes=0-9")[6:].split("-"))
                body = tag.encode() * (b - a + 1)
                self.send_response(206); self.send_header("Content-Range", f"bytes {a}-{b}/10")
                self.send_header("Content-Length", str(len(body))); self.end_headers()
            if body_ok: self.wfile.write(body)

        def do_GET(self): self._answer(True)
        def do_HEAD(self): self._answer(False)

    s = ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{s.server_port}/", state, s


PRIMARY, P, ps = server("A")   # the Google mirror (--mirror gcs, the workflow's choice)
OTHER, O, os_ = server("B")    # the AWS bucket
m.MIRRORS["ifs"] = {"gcs": PRIMARY}
m.ECMWF_ROOT = OTHER
BASE = dict(m.MODELS["ifs"])
m.MODELS["ifs"] = {**BASE, "root": OTHER, "hours": lambda c: HOURS,
                   "fields": {"temperature_2m": BASE["fields"]["temperature_2m"]}}


def fake_decode(self, h, rng, var, file=None):
    blob = m.fetch(self.url(h, file), rng)
    self.grid.setdefault("g", [{"index": 0, "lat": 39.0446, "lon": -84.6723, "dist_km": 1.0}])
    self.evidence.append({"hour": h})
    return [273.15 + (1.0 if blob[:1] == b"A" else 2.0)], "K", None
m.Collector.decode = fake_decode

tmp = Path(tempfile.mkdtemp(prefix="ecmwf-fallback-"))
pts = tmp / "pts.json"
pts.write_text(json.dumps({"points": [{"id": "cvg", "name": "CVG", "lat": 39.0446, "lon": -84.6723}]}))


def run(*extra):
    """main() as the workflow runs it (--mirror gcs); returns (exit, stdout, CVG hourly temperatures or None)."""
    out = tmp / f"out{len(list(tmp.iterdir()))}"
    m.IDX_CACHE.clear(); P["asked"].clear(); O["asked"].clear()
    sys.argv = ["noaa-points.py", "--model", "ifs", "--mirror", "gcs", "--cycle", CYCLE, "--points", str(pts),
                "--workers", "2", "--out", str(out), *extra]
    buf, code = io.StringIO(), 0
    saved = m.MODELS["ifs"]
    try:
        with contextlib.redirect_stdout(buf): m.main()
    except BaseException as e:  # SystemExit or an uncaught error: both are a failed run
        code = getattr(e, "code", 1) or 1; buf.write(f"\n{type(e).__name__}: {e}")
    finally:
        m.MODELS["ifs"] = saved
    f = out / "ifs" / "latest.json"
    temps = json.loads(f.read_text())["points"][0]["members"]["deterministic"]["hourly"]["temperature_2m"] if f.exists() else None
    return code, buf.getvalue(), temps


# 1. healthy primary: every step from it, the other copy never asked
P["down"] = O["down"] = None
code, log, t = run()
check(code == 0 and t == [1.0, 1.0, 1.0] and not O["asked"], "healthy: every step from the primary, the other copy never asked")
check(f"every step from 127.0.0.1:{ps.server_port}" in log, "and the log names the host")

# 2. primary down for everything (503): the whole cycle from the other copy
P["down"] = "all"
code, log, t = run()
check(code == 0 and t == [2.0, 2.0, 2.0], f"primary 503: the file is still written, every step from the other copy ({t}, exit {code})")
check(f"every step from 127.0.0.1:{os_.server_port} (fallback)" in log and "running all of it again" in log, "and the log says so")
check(len(P["asked"]) <= 8, f"and the down host stops being asked once one request gives up ({len(P['asked'])} requests; "
      "without that, every request waits out its own retries)")

# 2b. ws3's case: the AWS bucket (no --mirror) throttling with 503 while the Google copy answers
P["down"], O["down"] = None, "all"
def run_aws():
    out = tmp / f"aws{len(list(tmp.iterdir()))}"
    m.IDX_CACHE.clear(); P["asked"].clear(); O["asked"].clear()
    sys.argv = ["noaa-points.py", "--model", "ifs", "--cycle", CYCLE, "--points", str(pts), "--workers", "2", "--out", str(out)]
    buf, saved = io.StringIO(), m.MODELS["ifs"]
    try:
        with contextlib.redirect_stdout(buf): m.main()
    finally:
        m.MODELS["ifs"] = saved
    f = out / "ifs" / "latest.json"
    return buf.getvalue(), json.loads(f.read_text())["points"][0]["members"]["deterministic"]["hourly"]["temperature_2m"]
log, t = run_aws()
check(t == [1.0, 1.0, 1.0] and f"every step from 127.0.0.1:{ps.server_port} (fallback)" in log,
      f"AWS 503 (no --mirror): every step from the Google copy ({t})")
O["down"] = None

# 3. primary down for one GRIB range only: still never a mix, the whole cycle again from the other copy
P["down"] = "grib6"
code, log, t = run()
check(code == 0 and t == [2.0, 2.0, 2.0], f"one step 503: no mix of hosts in the cycle ({t})")
check(any(p.endswith("-6h-oper-fc.grib2") for _, p in P["asked"]) and any(p.endswith("-0h-oper-fc.grib2") for _, p in O["asked"]),
      "the primary was tried first, then the other copy served the steps the primary had answered too")

# 4. a missing file (404) is not a host problem: no switch
P["down"] = "404"
code, log, t = run()
check(not O["asked"], "404 on the primary: the other copy is never asked")

# 5. --no-fallback: the primary only, as before this change
P["down"] = "all"
code, log, t = run("--no-fallback")
check(code != 0 and not O["asked"], "--no-fallback: the primary only, and a down primary fails the run")

# 6. both copies down: the run fails, no file, no mix
P["down"] = O["down"] = "all"
code, log, t = run()
check(code != 0 and t is None and "down too" in log, "both copies down: the run fails and writes nothing")

# 7. finding the latest cycle falls back the same way
P["down"], O["down"] = "all", None
m.IDX_CACHE.clear()
saved = m.MODELS["ifs"]
m.MODELS["ifs"] = {**saved, "root": PRIMARY, "workers": 12}
buf = io.StringIO()
with contextlib.redirect_stdout(buf):
    c = m.on_one_host("ifs", "latest cycle", lambda: m.latest_cycle("ifs", now=m.dt.datetime(2026, 12, 30, 9, tzinfo=m.UTC)))
check(f"{c:%Y%m%d%H}" == CYCLE and "(fallback)" in buf.getvalue(), f"latest cycle found on the other copy when the primary is down ({c:%Y%m%d%H})")
check(m.MODELS["ifs"]["root"] == PRIMARY and m.MODELS["ifs"]["workers"] == 12, "and the model is left as it was")
m.MODELS["ifs"] = saved

# 8. the classifier
import urllib.error
E = lambda code: urllib.error.HTTPError("u", code, "x", {}, None)
check(m.host_down_error(E(503)) and m.host_down_error(E(500)) and m.host_down_error(TimeoutError())
      and m.host_down_error(urllib.error.URLError("refused")) and not m.host_down_error(E(403))
      and not m.host_down_error(ValueError("truncated GRIB message")), "5xx, timeouts and refused connections are the host; 403 and bad bytes are not")

ps.shutdown(); os_.shutdown()
print(f"passed: {fails} failure(s)" if not fails else f"FAILED: {fails} failure(s)")
sys.exit(1 if fails else 0)
