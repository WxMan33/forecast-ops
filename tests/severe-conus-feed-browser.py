"""CONUS research view: feed address, and how failed, stale, expired and checksum-invalid data look.

All feed data here is SYNTHETIC (a 4-point grid near Cincinnati with made-up probabilities and dates); it is
served from a same-origin path set through <meta name="severe-conus-feed">, so no network host is used.
Each page runs its own clock from a fixed start (2026-11-21 20:00Z unless stated), so nothing depends on the wall clock."""
import functools
import hashlib
import http.server
import json
import threading
from datetime import datetime, timezone
from pathlib import Path

from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
origin = f"http://127.0.0.1:{server.server_port}"
NOW = datetime(2026, 11, 21, 20, 0, tzinfo=timezone.utc)
FEED = "/__synthetic-conus-feed/"
sha = lambda b: hashlib.sha256(b).hexdigest()
enc = lambda o: json.dumps(o).encode()
EMPTY = {"type": "FeatureCollection", "features": []}

grid = enc({"coordinates": [[-84.6, 39.0], [-84.4, 39.0], [-84.6, 39.2], [-84.4, 39.2]], "supported": [1, 1, 1, 1]})


def case(cid, kind, init_day):
    """A synthetic Day 2 case initialized at 12Z on 2026-11-<init_day>."""
    t = lambda d: f"2026-11-{d:02d}T12:00:00+00:00"
    data = enc({"id": cid, "day": 2, "model_init_time": t(init_day), "valid_start": t(init_day + 1),
                "valid_end": t(init_day + 2), "probabilities": {"wind": [0.02, 0.05, 0.10, 0.0005]}})
    spec = {"id": cid, "file": cid + ".json", "sha256": sha(data), "kind": kind, "label": "Synthetic " + cid,
            "issue_date": f"2026-11-{init_day:02d}", "model_init_time": t(init_day), "valid_start": t(init_day + 1),
            "valid_end": t(init_day + 2), "description": "SYNTHETIC test case.",
            "reports": {"status": "not_applicable", "note": "Synthetic."}}
    if kind == "replay":
        spec["case_type"] = "active"
    return spec, data


def feed(scenario, grid_changed=False):
    """Files for one scenario: fresh (init Nov 21), stale (Nov 20), expired (Nov 19), checksum, failed, invalid."""
    day = {"stale": 20, "expired": 19, "next-day": 22}.get(scenario, 21)
    cur, cur_data = case("current-synthetic", "current", day)
    rep, rep_data = case("replay-synthetic", "replay", 10)
    if scenario == "checksum":
        cur["sha256"] = "0" * 64
    if scenario == "no-checksum":
        del cur["sha256"]
    if scenario == "mismatched-times":
        body = json.loads(cur_data)
        body["valid_end"] = "2026-11-23T18:00:00+00:00"
        cur_data = enc(body)
        cur["sha256"] = sha(cur_data)
    if scenario == "bad-time":
        cur["valid_end"] = "not-a-time"
    index = {"schema_version": 2 if scenario == "invalid" else 1, "status": "research_preview",
             "operational_forecast_eligible": False,
             "grid": {"file": "grid.json", **({} if scenario == "no-grid-checksum" else {"sha256": sha(grid + b" " if grid_changed else grid)})},
             "coverage": {"samples": 4, "supported": 4}, "cases": [cur, rep],
             "benchmark": {"source": "SYNTHETIC", "regions": {"conus": {"report_days": 1,
                           "candidate": {"bss": 0.1, "pod_5pct": 0.5}, "nadocast": {"bss": 0.2, "pod_5pct": 0.6}}},
                           "regional_box_vs_live_v07": {"candidate_minus_live_brier": -0.001,
                                                        "candidate_minus_live_brier_95": [-0.002, 0.0]}}}
    if scenario in ("no-current", "no-current-unreported"):  # replays only; only the first says why
        index["cases"] = [rep]
        if scenario == "no-current":
            index["current_run"] = {"status": "unavailable", "blocker": "SYNTHETIC: HRRR not listed by the retry deadline"}
    files = {"assets/severe-conus/index.json": enc(index), "assets/severe-conus/grid.json": grid,
             "assets/severe-conus/replay-synthetic.json": rep_data}
    if not scenario.startswith("no-current"):
        files["assets/severe-conus/current-synthetic.json"] = cur_data
    manifest = {"cases": {}}
    for spec, data in (((cur, cur_data),) if not scenario.startswith("no-current") else ()) + ((rep, rep_data),):
        disp = enc({"case_id": spec["id"], "case_sha256": sha(data), "fills": EMPTY, "lines": EMPTY})
        files["assets/severe-conus-display/" + spec["id"] + ".json"] = disp
        manifest["cases"][spec["id"]] = {"file": spec["id"] + ".json", "sha256": sha(disp), "case_sha256": spec.get("sha256", sha(data))}
    files["assets/severe-conus-display/manifest.json"] = enc(manifest)
    return files


state = {"scenario": "fresh", "meta": FEED, "stale_payloads": 0, "grid_changed": False, "hold": None}
held = []  # requests parked by the test (state["hold"] names the file) and answered later with release()
seen_external = []


def handle(route):
    url = route.request.url
    if url.startswith(origin + FEED):
        if state["scenario"] == "failed":
            return route.fulfill(status=503, body="synthetic outage")
        path = url[len(origin + FEED):].split("?")[0]
        if state["hold"] and path.endswith(state["hold"]):
            state["hold"] = None
            return held.append((route, path))
        body = feed(state["scenario"], state["grid_changed"]).get(path)
        if path.endswith("current-synthetic.json") and state["stale_payloads"] > 0:
            state["stale_payloads"] -= 1
            body = enc({"id": "current-synthetic", "day": 2, "note": "previous publication (cached)"})
        return route.fulfill(status=200, body=body, content_type="application/json") if body else route.fulfill(status=404)
    if url.split("?")[0] == origin + "/severe.html":
        html = (root / "severe.html").read_text()
        start = html.index('<meta name="severe-conus-feed" content="')
        end = html.index('">', start)
        html = html[:start] + '<meta name="severe-conus-feed" content="' + state["meta"] + html[end:]
        return route.fulfill(status=200, body=html, content_type="text/html")
    if url.startswith(origin):
        return route.continue_()
    seen_external.append(url)
    return route.abort()


def release(status=200):
    """Answer the parked request (with the scenario's bytes, or an error status)."""
    route, path = held.pop()
    body = feed(state["scenario"], state["grid_changed"]).get(path)
    route.fulfill(status=status, body=body if status == 200 else "synthetic outage", content_type="application/json")


def watch_drawn(page):
    """Record whether a probability layer (map badge) is ever shown from now on."""
    page.evaluate("""()=>{window.__drawn=[];new MutationObserver(()=>{const m=document.getElementById('scMapState');
      if(!m.hidden)window.__drawn.push(m.textContent);}).observe(document.getElementById('scMapState'),{attributes:true,childList:true,characterData:true,subtree:true});}""")


def snapshot(page):
    return page.evaluate("""()=>{const t=id=>document.getElementById(id);return{window:t('scWindow').textContent,
      cycle:t('scCycle').textContent,status:t('scStatus').textContent,statusError:t('scStatus').dataset.error,
      panel:!t('scUnavailable').hidden,panelState:t('scUnavailable').dataset.state||null,panelText:t('scUnavailable').innerText,
      back:!t('scBack').hidden,wind:!t('scWind').hidden,mapState:t('scMapState').hidden?null:t('scMapState').textContent,
      mapStateKind:t('scMapState').dataset.state||null,fill:SevereConusPreview.rendered('sc-fill'),
      regional:document.querySelector('[data-sc-view=regional]').offsetParent!==null}}""")


def open_conus(scenario, meta=FEED, when=NOW, stale_payloads=0, settle=True, hold=None):
    """A new page with its own running clock starting at `when`, opened on the CONUS view."""
    state.update(scenario=scenario, meta=meta, stale_payloads=stale_payloads, grid_changed=False, hold=hold)
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("**/*", handle)
    page.clock.install(time=when)
    page.goto(origin + "/severe.html#severe-daily")
    page.wait_for_function("window.SevereConusPreview && document.querySelector('[data-sc-view=conus]')")
    page.click("[data-sc-view=conus]")
    if settle:
        settled(page)
    return page


def through_retries(page):
    """Step the page clock through each bounded retry (20, 60, 120, 150 s) once it is scheduled."""
    for n, wait in enumerate((20, 60, 120, 150), 1):
        page.wait_for_function(f"/attempt {n} of 4/.test(document.getElementById('scCycle').textContent)")
        page.clock.fast_forward(wait * 1000 + 1000)


def settled(page, want=None):
    page.wait_for_function("document.getElementById('severe-daily').getAttribute('aria-busy')==='false' && "
                           "!/^Loading/.test(document.getElementById('scWindow').textContent) && "
                           "(document.getElementById('scMapState').hidden===false || document.getElementById('scUnavailable').hidden===false)"
                           + (f" && document.getElementById('scUnavailable').dataset.state{want}" if want else ""), timeout=30000)
    return snapshot(page)


with sync_playwright() as p:
    browser = p.chromium.launch()
    errors = []

    def problem(s, kind, label, text):
        assert s["panel"] and s["panelState"] == kind, s
        assert label in s["window"] and "No probability is shown" in s["window"], s
        assert text in s["cycle"] and text in s["panelText"], s
        assert s["back"] and not s["wind"] and s["mapState"] is None and s["regional"], s
        assert s["statusError"] == "true" and "No probability is shown" in s["status"], s
        assert s["fill"] in (0, -1), s

    def one(scenario, kind, label, text, **kw):
        page = open_conus(scenario, **kw)
        problem(snapshot(page), kind, label, text)
        page.close()

    page = open_conus("fresh")
    s = snapshot(page)
    assert not s["panel"] and s["regional"], s
    assert s["window"].startswith("EXPERIMENTALSAVED FORECAST") and "STALE" not in s["window"], s
    assert s["cycle"].startswith("HRRR 2026-11-21 12:00Z run (f24–48)") and "fixed snapshot" in s["cycle"], s
    assert s["mapState"] == "EXPERIMENTAL · HRRR 2026-11-21 12:00Z run" and s["mapStateKind"] == "current", s
    assert page.evaluate("SevereConusPreview.feed()") == {"base": origin + FEED, "problem": None, "freshness": "current"}
    page.wait_for_function("SevereConusPreview.rendered('sc-states')>0")
    assert page.evaluate("SevereConusPreview.rendered('sc-box')") == -1  # the legacy dashed box layer is gone
    assert "Verified inside this box; outside it skill is limited or untested" in page.inner_text("#scBoxNote")
    assert "Florida and the Gulf Coast show no skill" in page.inner_text("#scBoxNote")
    page.close()
    print("fresh: experimental label and source cycle in the window line and on the map; no dashed box drawn; regional bounds still explained")

    # Without a link anchor, the daily research card is open and shows Regional (Day 1/Day 2) first,
    # with the experimental CONUS choice next to it.
    state.update(scenario="fresh", meta=FEED, stale_payloads=0, grid_changed=False, hold=None)
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    page.route("**/*", handle)
    page.goto(origin + "/severe.html")
    page.wait_for_function("window.SevereConusPreview")
    s = page.evaluate("""()=>({open:document.getElementById('severe-daily').open,
      regional:document.querySelector('[data-sc-view=regional]').getAttribute('aria-pressed'),
      conus:document.querySelector('[data-sc-view=conus]').innerText,
      lead:document.getElementById('sdRun').offsetParent!==null})""")
    assert s["open"] and s["regional"] == "true" and s["lead"] and "CONUS" in s["conus"] and "EXPERIMENTAL" in s["conus"], s
    page.close()
    print("default page: research card open on Regional, CONUS (experimental) offered next to it")

    page = open_conus("stale")
    s = snapshot(page)
    assert not s["panel"] and "STALE" in s["window"] and "EXPERIMENTAL" in s["window"], s
    assert "STALE: the next daily run was due by 19:15Z" in s["cycle"] and s["cycle"].startswith("HRRR 2026-11-20 12:00Z"), s
    assert s["mapState"] == "STALE · HRRR 2026-11-20 12:00Z run" and s["mapStateKind"] == "stale", s
    page.close()
    print("stale: values shown, STALE in the window line and on the map")

    page = open_conus("expired")
    page.select_option("#scCase", "current-synthetic")  # never preselected; selecting it shows the expired state
    page.wait_for_function("document.getElementById('scUnavailable').dataset.state==='expired'")
    problem(snapshot(page), "expired", "EXPIRED", "has expired")
    page.close()
    print("expired: no probability, EXPIRED panel with Back to Regional")

    # a persistent mismatch is retried (it may be a publish in progress), then fails
    page = open_conus("checksum", settle=False)
    settled(page, "==='updating'")
    through_retries(page)
    page.wait_for_function("document.getElementById('scUnavailable').dataset.state==='checksum'")
    problem(snapshot(page), "checksum", "CHECKSUM FAILED", "current-synthetic.json does not match its published checksum")
    page.close()
    one("no-checksum", "checksum", "CHECKSUM FAILED", "current-synthetic.json has no published checksum")
    one("no-grid-checksum", "checksum", "CHECKSUM FAILED", "grid.json has no published checksum")
    print("checksum: a mismatch or a missing checksum (payload or grid) draws nothing")

    one("mismatched-times", "invalid", "FEED INVALID", "run or valid window does not match index.json")
    one("bad-time", "invalid", "FEED INVALID", "case current-synthetic has missing or out-of-order times")
    print("times: payload/index mismatch and unparseable index times are refused before use")

    one("failed", "failed", "FEED UNAVAILABLE", "request failed (503)")
    one("invalid", "invalid", "FEED INVALID", "unsupported CONUS preview feed")
    one("fresh", "unconfigured", "FEED NOT CONFIGURED", "no CONUS feed address is configured", meta="")
    one("fresh", "unconfigured", "FEED NOT CONFIGURED", "no CONUS feed address is configured", meta="http://example.invalid/feed/")
    print("failed, invalid and unconfigured feeds are named, not left on Loading")

    # Publish race: the payload is still the previous publication for two fetches. The view says it is updating,
    # re-reads index.json and retries (bounded), and draws only once every byte matches.
    page = open_conus("fresh", stale_payloads=2, settle=False)
    s = settled(page, "==='updating'")
    assert s["panel"] and "FEED UPDATING" in s["window"] and "attempt 1 of 4" in s["cycle"] and s["fill"] in (0, -1), s
    page.clock.fast_forward(21000)
    page.wait_for_function("/attempt 2 of 4/.test(document.getElementById('scCycle').textContent)")
    page.clock.fast_forward(61000)
    page.wait_for_function("document.getElementById('scMapState').hidden===false")
    s = snapshot(page)
    assert not s["panel"] and s["mapStateKind"] == "current" and "EXPERIMENTAL" in s["window"], s
    page.close()
    page = open_conus("fresh", stale_payloads=99, settle=False)
    settled(page, "==='updating'")
    through_retries(page)
    page.wait_for_function("document.getElementById('scUnavailable').dataset.state==='checksum'")
    problem(snapshot(page), "checksum", "CHECKSUM FAILED", "does not match its published checksum")
    page.close()
    print("publish race: FEED UPDATING with bounded retries; draws after a clean re-read, else CHECKSUM FAILED")

    # An open tab crossing the boundaries: current at 19:10Z, relabeled STALE after the 19:15Z deadline,
    # cleared from the map when the valid window ends, with Back to Regional still offered.
    page = open_conus("fresh", when=datetime(2026, 11, 22, 19, 10, tzinfo=timezone.utc))
    assert snapshot(page)["mapStateKind"] == "current"
    page.clock.fast_forward(6 * 60 * 1000)
    page.wait_for_function("document.getElementById('scMapState').dataset.state==='stale'")
    s = snapshot(page)
    assert "STALE" in s["window"] and "STALE" in s["cycle"] and not s["panel"], s
    page.clock.fast_forward((16 * 60 + 46) * 60 * 1000)
    page.wait_for_function("document.getElementById('scUnavailable').dataset.state==='expired'")
    problem(snapshot(page), "expired", "EXPIRED", "has expired")
    page.click("#scBack")
    assert page.evaluate("document.querySelector('[data-sc-view=regional]').getAttribute('aria-pressed')") == "true"
    page.close()
    print("open tab: current, then STALE after 19:15Z, then EXPIRED and off the map; Back to Regional works")

    # Missing publication: the feed holds no saved forecast. The replay shown instead says so, about this feed only,
    # in an error-styled status; "blocked" appears only when the feed itself reports a blocked run.
    def replay_flag(scenario, want, **kw):
        page = open_conus(scenario, **kw)
        s = snapshot(page)
        assert not s["panel"] and s["window"].startswith("EXPERIMENTALREPLAY") and s["mapStateKind"] == "replay", s
        assert s["statusError"] == "true" and s["status"].startswith(want), s
        assert "SAVED FORECAST" not in s["window"] and "not published" not in s["status"], s
        page.close()
        return s
    s = replay_flag("no-current", "No saved forecast in this feed. Showing an archived replay (the feed reports its latest run as blocked)")
    s = replay_flag("no-current-unreported", "No saved forecast in this feed. Showing an archived replay · Replay of")
    assert "blocked" not in s["status"], s
    s = replay_flag("expired", "The saved forecast in this feed has expired. Showing an archived replay · Replay of")
    assert "blocked" not in s["status"], s
    page = open_conus("fresh")  # a feed WITH a live saved forecast: a replay picked by hand carries no such flag
    page.select_option("#scCase", "replay-synthetic")
    page.wait_for_function("/Replay of/.test(document.getElementById('scStatus').textContent)")
    s = snapshot(page)
    assert "Showing an archived replay" not in s["status"] and s["statusError"] == "false", s
    page.close()
    print("missing publication: replay-only and expired-only feeds flag the archived replay (blocked only when reported); normal replays do not")

    # Delayed publication: at 17:00Z the next run is late but not yet due (19:15Z), so the previous run is shown as
    # current, not stale; once the late run is published, a reload shows the new run.
    page = open_conus("fresh", when=datetime(2026, 11, 22, 17, 0, tzinfo=timezone.utc))
    s = snapshot(page)
    assert s["mapStateKind"] == "current" and "STALE" not in s["window"] and "2026-11-21 12:00Z" in s["cycle"], s
    state["scenario"] = "next-day"
    page.reload()
    page.wait_for_function("window.SevereConusPreview && document.querySelector('[data-sc-view=conus]')")
    page.click("[data-sc-view=conus]")
    s = settled(page)
    assert s["mapStateKind"] == "current" and "2026-11-22 12:00Z" in s["cycle"] and "STALE" not in s["window"], s
    page.close()
    print("delayed publication: previous run current until 19:15Z; the late run replaces it on reload")

    # A request that crosses the validity cutoff while its payload is in flight is never drawn.
    page = open_conus("fresh", when=datetime(2026, 11, 23, 11, 59, 50, tzinfo=timezone.utc), settle=False, hold="current-synthetic.json")
    page.wait_for_function("document.getElementById('severe-daily').getAttribute('aria-busy')==='true'")
    while not held:
        page.wait_for_timeout(50)
    watch_drawn(page)
    page.clock.fast_forward(15 * 1000)  # now 12:00:05Z, past valid_end 12:00Z (and inside the 30 s fetch timeout)
    release()
    page.wait_for_function("document.getElementById('scUnavailable').dataset.state==='expired'")
    problem(snapshot(page), "expired", "EXPIRED", "has expired")
    assert page.evaluate("window.__drawn") == [], page.evaluate("window.__drawn")
    page.close()
    print("cutoff in flight: a payload that arrives after valid_end shows EXPIRED and is never drawn")

    # A late retry cannot overwrite a newer selection, even when its index re-read is already in flight.
    for answer in (503, 200):
        page = open_conus("fresh", stale_payloads=1, settle=False)
        settled(page, "==='updating'")
        state["hold"] = "index.json"
        page.clock.fast_forward(21000)  # the retry fires and its index re-read is parked
        while not held:
            page.wait_for_timeout(50)
        page.select_option("#scCase", "replay-synthetic")  # the person moves on meanwhile
        page.wait_for_function("document.getElementById('scMapState').hidden===false")
        watch_drawn(page)
        release(answer)
        page.clock.fast_forward(200 * 1000)
        page.wait_for_timeout(300)
        s = snapshot(page)
        assert not s["panel"] and "REPLAY" in s["window"] and s["mapState"].endswith("· replay"), (answer, s)
        assert page.evaluate("document.getElementById('scCase').value") == "replay-synthetic"
        assert page.evaluate("SevereConusPreview.feed().problem") is None
        page.click("[data-sc-view=regional]")
        assert page.evaluate("document.querySelector('[data-sc-view=regional]').getAttribute('aria-pressed')") == "true"
        page.close()
    print("stale retry: a re-read answered after the person picked another case (error or success) changes nothing")

    # A grid republished under an open page is not swapped in: FEED INVALID, reload asked, no further retries.
    page = open_conus("fresh", stale_payloads=1, settle=False)
    settled(page, "==='updating'")
    state["grid_changed"] = True
    page.clock.fast_forward(21000)
    page.wait_for_function("document.getElementById('scUnavailable').dataset.state==='invalid'")
    page.clock.fast_forward(400 * 1000)
    page.wait_for_timeout(300)
    problem(snapshot(page), "invalid", "FEED INVALID", "the grid changed since this page loaded; reload the page")
    page.click("#scBack")
    assert page.evaluate("document.querySelector('[data-sc-view=regional]').getAttribute('aria-pressed')") == "true"
    page.close()
    print("grid change: FEED INVALID with a reload request; not retried; Back to Regional works")

    page = open_conus("failed")
    page.click("#scBack")
    assert page.evaluate("document.querySelector('[data-sc-view=regional]').getAttribute('aria-pressed')") == "true"
    assert page.evaluate("document.getElementById('scBody').hidden") is True
    page.close()
    page = open_conus("fresh")
    page.click("[data-sc-hazard=hail]")
    s = page.evaluate("({panel:!scUnavailable.hidden,state:scUnavailable.dataset.state||null,wind:!scWind.hidden,back:!scBack.hidden})")
    assert s == {"panel": True, "state": None, "wind": True, "back": True}, s
    page.close()
    print("return path: Back to Regional from a failure; unsupported choices still offer Day 2 wind and Regional")

    assert not errors, errors
    assert not seen_external or all("pages.dev" not in u for u in seen_external), seen_external
    browser.close()
server.shutdown()
print("CONUS feed states pass (synthetic fixtures)")
