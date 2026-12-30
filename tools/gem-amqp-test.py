#!/usr/bin/env python3
"""Offline checks for tools/gem_amqp.py (GEM availability from ECCC's AMQPS announcements) and its use by intl-points.

No broker and no network: announcements are synthetic. Part 1 needs nothing installed. Part 2 (a fake broker run) loads
the configuration with Sarracenia (sr3) itself, builds its subscribe flow, loads the callbacks it names and passes
synthetic messages through sr3's own accept/reject masks and callback run; it runs when sr3 is installed, and is
required when FO_REQUIRE_SR3=1 (tests.yml installs the pinned tools/requirements-gem-amqp.txt).
  python tools/gem-amqp-test.py
"""
import datetime as dt, importlib.util, io, json, os, re, subprocess, sys, tempfile
from contextlib import redirect_stdout
from pathlib import Path

HERE = Path(__file__).parent
def load(name, file):
    spec = importlib.util.spec_from_file_location(name, HERE / file); m = importlib.util.module_from_spec(spec)
    sys.modules[name] = m; spec.loader.exec_module(m); return m
ga = load("gem_amqp", "gem_amqp.py")
ip = load("intl_points", "intl-points.py")
UTC = dt.timezone.utc
DATED = "https://dd.weather.gc.ca/20261229/WXO-DD/model_gdps/15km/"
TODAY = "https://dd.weather.gc.ca/today/model_gdps/15km/"
url = lambda root, run, var, h=240: f"{root}{run[-2:]}/{h:03d}/{run}Z_MSC_GDPS_{var}_LatLon0.15_PT{h:03d}H.grib2"

# ---- part 1: no sr3 needed ----
# the fields announced are the fields intl-points reads
assert set(ga.VARS) == {v for v, _, _ in ip.MODELS["gem"]["fields"].values()}, "gem_amqp.VARS must equal intl-points' GEM fields"
assert ip.MODELS["gem"]["hours"](None)[-1] == ga.LAST_HOUR == 240

cfg = ga.config_text("/x/out.jsonl")
lines = cfg.splitlines()
assert "broker amqps://anonymous@dd.weather.gc.ca/" in lines and ga.CREDENTIALS == "amqps://anonymous:anonymous@dd.weather.gc.ca/\n"
assert f"queueName {ga.QUEUE}" in lines and ga.QUEUE.startswith("q_anonymous.subscribe.") and "forecastops" in ga.QUEUE
assert "expire 2d" in lines and "durable on" in lines and "download off" in lines and "acceptUnmatched off" in lines
subs = [l.split(" ", 1)[1] for l in lines if l.startswith("subtopic ")]
assert subs and all(s.endswith(".240") and ".model_gdps.15km." in s and "#" not in s for s in subs), \
    "bound to the 240 h folder only: a whole GDPS cycle (about 55,000 messages) would overflow the 10,000-message queue"
acc = re.compile([l for l in lines if l.startswith("accept ")][0].split(" ", 1)[1])
assert all(acc.match(url(DATED, "20261229T12", v)) for v in ga.VARS)
assert not acc.match(url(DATED, "20261229T12", "AirTemp_AGL-2m", 237)) and not acc.match(url(DATED, "20261229T12", "Snow_Sfc"))

with tempfile.TemporaryDirectory() as t:
    f = Path(t, "ann.jsonl")
    write = lambda rows: f.write_text("".join(json.dumps(r) + "\n" for r in rows))
    # 12Z complete under the dated root; 00Z missing one field; a status line and junk are ignored
    rows = [{"url": url(DATED, "20261229T12", v), "pubTime": "20261229T170409"} for v in ga.VARS]
    rows += [{"url": url(DATED, "20261229T00", v)} for v in ga.VARS[:-1]] + [{"status": "x"}, {"url": "https://dd.weather.gc.ca/a.txt"}]
    write(rows); f.write_text(f.read_text() + "not json\n")
    assert ga.complete(f) == (dt.datetime(2026, 12, 29, 12, tzinfo=UTC), DATED)
    # the newest complete cycle wins; an incomplete newer one does not
    write([{"url": url(TODAY, "20261229T00", v)} for v in ga.VARS] + [{"url": url(TODAY, "20261229T12", v)} for v in ga.VARS[1:]])
    assert ga.complete(f) == (dt.datetime(2026, 12, 29, 0, tzinfo=UTC), TODAY)
    # fields announced under two different roots are not one cycle; a 240 h name outside a 240 h folder is ignored
    write([{"url": url(DATED if i % 2 else TODAY, "20261229T12", v)} for i, v in enumerate(ga.VARS)])
    assert ga.complete(f) is None
    write([{"url": url(DATED, "20261229T12", v).replace("/240/", "/084/")} for v in ga.VARS])
    assert ga.complete(f) is None
    # ECCC's mirrors serve one tree: the 7 fields announced across dd1 and dd2 (probe 2, run 52685577751) are one cycle,
    # read from the host most of them named
    mirror = lambda h: DATED.replace("//dd.", f"//{h}.")
    write([{"url": url(mirror("dd2" if i < 4 else "dd1"), "20261230T00", v)} for i, v in enumerate(ga.VARS)])
    assert ga.complete(f) == (dt.datetime(2026, 12, 30, 0, tzinfo=UTC), mirror("dd2")), ga.complete(f)
    # without sr3 the listener says upstream_unavailable, in its file and on stdout
    buf = io.StringIO()
    with redirect_stdout(buf): ga.listen(1, f, sr3="no-such-sr3-here")
    assert json.loads(f.read_text()) == {"status": "upstream_unavailable", "reason": "sr3 is not installed"}
    assert "gem: upstream_unavailable: sr3 is not installed" in buf.getvalue()
    # a listener that connected but heard nothing says so plainly and shows sr3's own lines; a refused broker is named
    fake = Path(t, "sr3"); fake.write_text("#!/bin/sh\necho \"$FAKE_SR3_LINE\" >&2\nsleep 30\n"); fake.chmod(0o755)
    for line, failed in (("[INFO] sarracenia.moth.amqp connected to amqps://anonymous@dd.weather.gc.ca/", False),
                         ("[ERROR] sarracenia.moth.amqp getSetup failed connection to amqps://anonymous@dd.weather.gc.ca/: [Errno 111] Connection refused", True)):
        buf = io.StringIO(); os.environ["FAKE_SR3_LINE"] = line
        g = Path(t, "listen.jsonl")
        with redirect_stdout(buf): ga.listen(2, g, sr3=str(fake))
        assert line in buf.getvalue(), "sr3's log tail is printed: " + buf.getvalue()
        assert ("(broker connection failed)" in g.read_text()) == failed, (line, g.read_text())
    del os.environ["FAKE_SR3_LINE"]

    # intl-points: GEM without --cycle needs --announced (never polls); none complete -> exit 4, upstream_unavailable
    run = lambda *a: subprocess.run([sys.executable, str(HERE / "intl-points.py"), "--model", "gem", "--out", t, *a], capture_output=True, text=True)
    r = run(); assert r.returncode != 0 and "give --announced" in r.stderr, r.stderr
    r = run("--announced", str(f)); assert r.returncode == 4 and "gem: upstream_unavailable: sr3 is not installed; nothing downloaded" in r.stdout, (r.returncode, r.stdout, r.stderr)
    write([{"url": url(DATED, "20261229T12", v)} for v in ga.VARS[1:]])
    r = run("--announced", str(f)); assert r.returncode == 4 and "no complete cycle announced" in r.stdout, r.stdout
    # a complete cycle: the files are read at the announced root, the feed says how GEM was found; and --newer-than still skips
    write([{"url": url(DATED, "20261229T12", v)} for v in ga.VARS])
    old = {k: ip.MODELS["gem"][k] for k in ("root", "retrieval")}
    assert ip.announced_cycle(str(f)) == dt.datetime(2026, 12, 29, 12, tzinfo=UTC)
    assert ip.MODELS["gem"]["url"](dt.datetime(2026, 12, 29, 12, tzinfo=UTC), "AirTemp_AGL-2m", 87) == url(DATED, "20261229T12", "AirTemp_AGL-2m", 87)
    assert ip.MODELS["gem"]["root"] == DATED and "AMQPS announcements" in ip.MODELS["gem"]["retrieval"]
    ip.MODELS["gem"].update(old)
    pub = Path(t, "pub.json"); pub.write_text(json.dumps({"cycle": "2026-12-29T12:00:00Z"}))
    r = run("--announced", str(f), "--newer-than", str(pub)); assert r.returncode == 4 and "not newer" in r.stdout, r.stdout

# ---- part 2: a fake broker run through sr3's own flow ----
try:
    import sarracenia, sarracenia.config as sc
    from sarracenia.flow import Flow
except ImportError as e:
    # name what failed to import, so a broken install is told apart from a missing one
    if os.environ.get("FO_REQUIRE_SR3") == "1": raise SystemExit(f"FO_REQUIRE_SR3=1 but sr3 did not import ({type(e).__name__}: {e}) under {sys.executable}")
    print("ok - gem-amqp offline checks (sr3 not installed: the fake-broker run skipped)"); raise SystemExit(0)

with tempfile.TemporaryDirectory() as home:
    out = Path(home, "ann.jsonl")
    conf = Path(home, "config", "sr3", "subscribe"); conf.mkdir(parents=True)
    (conf / f"{ga.CONFIG}.conf").write_text(ga.config_text(out)); (conf.parent / "credentials.conf").write_text(ga.CREDENTIALS)
    Path(home, "cache", "sr3", "subscribe", ga.CONFIG).mkdir(parents=True)
    os.environ.update(XDG_CONFIG_HOME=str(Path(home, "config")), XDG_CACHE_HOME=str(Path(home, "cache")))
    sys.path.insert(0, str(HERE))
    o = sc.one_config("subscribe", ga.CONFIG, "foreground")
    assert o.queueName == ga.QUEUE and o.expire == 2 * 86400 and o.download is False and o.acceptUnmatched is False
    b = o.subscriptions[0]["bindings"]
    assert sorted(x["topic"] for x in b) == sorted("v02.post." + x for x in subs) and all(x["exchange"] == "xpublic" for x in b), b
    f = Flow.factory(o)
    assert f.loadCallbacks(f.plugins["load"]), "sr3 could not load the callbacks the configuration names"
    assert any(type(p).__name__ == "Announce" for p in [getattr(m, "__self__", None) for m in f.plugins["after_accept"]]), f.plugins["after_accept"]
    msgs = []
    for u in [url(DATED, "20261229T12", v) for v in ga.VARS] + [url(DATED, "20261229T12", "Snow_Sfc"), url(DATED, "20261229T12", "AirTemp_AGL-2m", 237)]:
        m = sarracenia.Message(); m["baseUrl"] = "https://dd.weather.gc.ca/"; m["relPath"] = u.split("dd.weather.gc.ca/", 1)[1]
        m["pubTime"] = "20261229T170409"; m["subtopic"] = m["relPath"].split("/")[:-1]; m["_deleteOnPost"] = set(); msgs.append(m)
    f.worklist.incoming = msgs
    f.have_vip = True  # set by sr3 run() on a single-node subscriber
    f.filter()  # sr3's own accept / reject masks
    assert len(f.worklist.incoming) == len(ga.VARS), [m["relPath"] for m in f.worklist.incoming]
    f._runCallbacksWorklist("after_accept")
    assert ga.complete(out) == (dt.datetime(2026, 12, 29, 12, tzinfo=UTC), DATED), out.read_text()
print("ok - gem-amqp offline checks, with the fake-broker run through sr3 " + sarracenia.__version__)
