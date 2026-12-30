"""CONUS research view, National (six-product) feed: all six products, per-product expiry, stale, missing,
checksum and version mismatches, the shareable link, and phone rendering.

All feed data here is SYNTHETIC (a 4-point grid near Cincinnati with made-up probabilities and dates). It is served
from a same-origin path set through <meta name="severe-conus-feed">, so no network host is used. Each page runs its
own clock from a fixed start, so nothing depends on the wall clock.

Synthetic run issued 2026-11-21: Day 1 = 06Z HRRR, valid 21 12Z - 22 12Z; Day 2 = 12Z HRRR, valid 22 12Z - 23 12Z.
The next daily run is due by 2026-11-22 19:15Z (STALE after that)."""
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
FEED = "/__synthetic-conus-feed/"
sha = lambda b: hashlib.sha256(b).hexdigest()
enc = lambda o: json.dumps(o).encode()
utc = lambda s: datetime.fromisoformat(s.replace("Z", "+00:00"))
EMPTY = {"type": "FeatureCollection", "features": []}
COORDS = [[-84.6, 39.0], [-84.4, 39.0], [-84.6, 39.2], [-84.4, 39.2]]
grid = enc({"coordinates": COORDS, "supported": [1, 1, 1, 1]})
# A visible prebuilt band (a small square over the four points) so "drawn" can be measured on the map.
BAND = {"type": "FeatureCollection", "features": [{"type": "Feature", "properties": {"color": "#f59e0b", "threshold": 0.05},
        "geometry": {"type": "Polygon", "coordinates": [[[-84.7, 38.9], [-84.3, 38.9], [-84.3, 39.3], [-84.7, 39.3], [-84.7, 38.9]]]}}]}
HAZ = ("tornado", "wind", "hail")
CUR = "cur6-synthetic"


def t(d, h):
    return f"2026-11-{d:02d}T{h:02d}:00:00+00:00"


def legacy_case(cid, kind, init_day):
    data = enc({"id": cid, "day": 2, "model_init_time": t(init_day, 12), "valid_start": t(init_day + 1, 12),
                "valid_end": t(init_day + 2, 12), "probabilities": {"wind": [0.02, 0.05, 0.10, 0.0005]}})
    spec = {"id": cid, "file": cid + ".json", "sha256": sha(data), "kind": kind, "label": "Synthetic " + cid,
            "issue_date": f"2026-11-{init_day:02d}", "model_init_time": t(init_day, 12), "valid_start": t(init_day + 1, 12),
            "valid_end": t(init_day + 2, 12), "description": "SYNTHETIC Day 2 wind case.",
            "reports": {"status": "not_applicable", "note": "Synthetic."}}
    if kind == "replay":
        spec["case_type"] = "active"
    return spec, data


def product(day, hz, value):
    init = t(21, 6) if day == 1 else t(21, 12)
    vs, ve = (t(21, 12), t(22, 12)) if day == 1 else (t(22, 12), t(23, 12))
    fh = (6, 30) if day == 1 else (24, 48)
    key = f"day{day}-{hz}"
    data = enc({"id": CUR + ":" + key, "case_id": CUR, "product": key, "day": day, "hazard": hz, "issue_date": "2026-11-21",
                "model_init_time": init, "valid_start": vs, "valid_end": ve, "first_forecast_hour": fh[0],
                "last_forecast_hour": fh[1], "historical_public_availability_verified": False,
                "probabilities": {hz: [value, value * 2, value * 3, 0.0005]}})
    spec = {"file": f"2026-11-21-{key}.json", "sha256": sha(data), "day": day, "hazard": hz, "model_init_time": init,
            "valid_start": vs, "valid_end": ve, "first_forecast_hour": fh[0], "last_forecast_hour": fh[1],
            "model_sha256": "a" * 64, "status": "ok", "inputs_listed": t(21, 7 if day == 1 else 13)}
    return key, spec, data


def feed(scenario):
    cur, cur_data = legacy_case("current-synthetic", "current", 21)
    rep, rep_data = legacy_case("replay-synthetic", "replay", 10)
    index = {"schema_version": 1, "status": "research_preview", "operational_forecast_eligible": False,
             "grid": {"file": "grid.json", "sha256": sha(grid)}, "coverage": {"samples": 4, "supported": 4}, "cases": [cur, rep],
             "benchmark": {"source": "SYNTHETIC", "regions": {"conus": {"report_days": 1,
                           "candidate": {"bss": 0.1, "pod_5pct": 0.5}, "nadocast": {"bss": 0.2, "pod_5pct": 0.6}}},
                           "regional_box_vs_live_v07": {"candidate_minus_live_brier": -0.001, "candidate_minus_live_brier_95": [-0.002, 0.0]}}}
    files = {"assets/severe-conus/index.json": enc(index), "assets/severe-conus/grid.json": grid,
             "assets/severe-conus/current-synthetic.json": cur_data, "assets/severe-conus/replay-synthetic.json": rep_data}
    manifest = {"cases": {}}
    for spec, data in ((cur, cur_data), (rep, rep_data)):
        disp = enc({"case_id": spec["id"], "case_sha256": sha(data), "fills": BAND, "lines": EMPTY})
        files["assets/severe-conus-display/" + spec["id"] + ".json"] = disp
        manifest["cases"][spec["id"]] = {"file": spec["id"] + ".json", "sha256": sha(disp), "case_sha256": sha(data)}
    files["assets/severe-conus-display/manifest.json"] = enc(manifest)
    if scenario == "no-six":
        return files
    products, six_display = {}, {"products": {}}
    for day in (1, 2):
        for i, hz in enumerate(HAZ):
            key, spec, data = product(day, hz, 0.01 * (i + 1) * day)
            if scenario == "missing" and key == "day1-hail":
                products[key] = {"status": "missing", "day": 1, "hazard": "hail", "reason": "SYNTHETIC: 06Z HRRR f18-f30 not listed by the deadline"}
                continue
            if scenario == "checksum" and key == "day2-tornado":
                spec["sha256"] = "0" * 64
            if scenario == "times" and key == "day2-hail":
                body = json.loads(data)
                body["valid_end"] = t(23, 18)
                data = enc(body)
                spec["sha256"] = sha(data)
            products[key] = spec
            files["assets/severe-conus-six/" + spec["file"]] = data
            disp = enc({"case_id": CUR + ":" + key, "case_sha256": sha(data), "fills": BAND, "lines": EMPTY})
            dname = f"2026-11-21-{key}.json"
            files["assets/severe-conus-six-display/" + dname] = disp
            built_from = "f" * 64 if (scenario == "geometry" and key == "day2-wind") else sha(data)
            six_display["products"][CUR + ":" + key] = {"file": dname, "sha256": sha(disp), "case_sha256": built_from}
    six = {"schema_version": 1, "status": "research_current_and_replay", "operational_forecast_eligible": False,
           "model": {"sha256": "a" * 64}, "grid": {"sha256": "0" * 64 if scenario == "other-grid" else sha(grid)},
           "cases": [{"id": CUR, "kind": "current", "case_type": "six_products", "label": "Current run · Nov 21, 2026 (SYNTHETIC)",
                      "description": "SYNTHETIC six-product run.", "issue_date": "2026-11-21", "generated_at": "2026-11-21T15:18:00+00:00",
                      "reports": {"status": "not_verified"}, "products": products}]}
    files["assets/severe-conus-six/index.json"] = enc(six)
    files["assets/severe-conus-six-display/manifest.json"] = enc(six_display)
    return files


state = {"scenario": "fresh"}
seen_external = []


def handle(route):
    url = route.request.url
    if url.startswith(origin + FEED):
        path = url[len(origin + FEED):].split("?")[0]
        body = feed(state["scenario"]).get(path)
        return route.fulfill(status=200, body=body, content_type="application/json") if body else route.fulfill(status=404)
    if url.split("?")[0] == origin + "/severe.html":
        html = (root / "severe.html").read_text()
        start = html.index('<meta name="severe-conus-feed" content="')
        end = html.index('">', start)
        html = html[:start] + '<meta name="severe-conus-feed" content="' + FEED + html[end:]
        return route.fulfill(status=200, body=html, content_type="text/html")
    if url.startswith(origin):
        return route.continue_()
    seen_external.append(url)
    return route.abort()


def snap(page):
    return page.evaluate("""()=>{const t=id=>document.getElementById(id),S=SevereConusPreview.state();return{window:t('scWindow').textContent,
      cycle:t('scCycle').textContent,status:t('scStatus').textContent,panel:!t('scUnavailable').hidden,panelState:t('scUnavailable').dataset.state||null,
      panelText:t('scUnavailable').innerText,mapState:t('scMapState').hidden?null:t('scMapState').textContent,pstate:t('scProductState').hidden?null:t('scProductState').dataset.state,
      ptext:t('scProductState').textContent,fill:SevereConusPreview.rendered('sc-fill'),src:SevereConusPreview.debug&&SevereConusPreview.style?null:null,
      contour:SevereConusPreview.contourSource?SevereConusPreview.contourSource():null,day:S.day,hazard:S.hazard,case:t('scCase').value,
      options:[...t('scCase').options].map(o=>o.textContent),hash:location.hash,six:SevereConusPreview.sixFeed()}}""")


def open_page(scenario, when, hash_="#severe-daily", device=None, click=True):
    state["scenario"] = scenario
    ctx = browser.new_context(**(device or {"viewport": {"width": 1280, "height": 900}}))
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("**/*", handle)
    page.clock.install(time=utc(when))
    page.goto(origin + "/severe.html" + hash_)
    page.wait_for_function("window.SevereConusPreview && document.querySelector('[data-sc-view=conus]')")
    if click:
        page.click("[data-sc-view=conus]")
    wait_settled(page)
    return page


def wait_settled(page):
    page.wait_for_function("document.getElementById('severe-daily').getAttribute('aria-busy')==='false' && "
                           "!/^Loading/.test(document.getElementById('scWindow').textContent) && "
                           "(document.getElementById('scMapState').hidden===false || document.getElementById('scUnavailable').hidden===false)", timeout=30000)
    page.wait_for_timeout(150)


def pick(page, day, hz):
    page.select_option("#scDay", str(day))
    page.click(f"[data-sc-hazard={hz}]")
    wait_settled(page)
    return snap(page)


def drawn(page):
    # Shading for THIS product: the link names it and the fill stays drawn for 10 frames in a row.
    # (One read right after a switch can still see the previous product's last frame.)
    want = page.evaluate("location.hash")
    page.wait_for_function("""(want)=>{const w=window.__drawn=window.__drawn||{};
      const hit=location.hash===want&&SevereConusPreview.rendered('sc-fill')>0;
      if(w.want!==want){w.want=want;w.n=0;}w.n=hit?w.n+1:0;return w.n>=10;}""", arg=want, timeout=15000)
    return True


with sync_playwright() as p:
    browser = p.chromium.launch()
    errors = []

    # Default stays Regional v0.7: nothing national loads until the person picks it.
    state["scenario"] = "fresh"
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    page = ctx.new_page()
    page.route("**/*", handle)
    page.clock.install(time=utc("2026-11-21T20:00:00Z"))
    page.goto(origin + "/severe.html")
    page.wait_for_function("window.SevereConusPreview")
    assert page.evaluate("document.querySelector('[data-sc-view=regional]').getAttribute('aria-pressed')") == "true"
    assert page.evaluate("document.getElementById('scBody').hidden") is True
    assert "NATIONAL (CONUS) RESEARCH" in page.inner_text("[data-sc-view=conus]")
    ctx.close()
    print("default: Regional v0.7 stays selected; the National (CONUS) research button is offered, not opened")

    # Fresh run: opens the six-product saved run on Day 2 damaging wind; all six products draw with their own cycle.
    page = open_page("fresh", "2026-11-21T20:00:00Z")
    s = snap(page)
    assert s["case"] == CUR and s["day"] == 2 and s["hazard"] == "wind", s
    assert s["options"][0].startswith("SAVED FORECAST · Current run · Nov 21, 2026"), s
    assert s["pstate"] == "current" and "SAVED FORECAST" in s["ptext"] and "HRRR only" in s["ptext"], s
    assert s["mapState"] == "EXPERIMENTAL · HRRR 2026-11-21 12:00Z run · Day 2 damaging wind", s
    assert "fixed snapshot, does not update" in s["cycle"] and "HRRR only, research" in s["cycle"], s
    for day in (1, 2):
        for hz in HAZ:
            pick(page, day, hz)
            drawn(page)
            s = snap(page)  # read after the draw: a snapshot taken before drawn() can predate the contour source
            init = "06:00Z" if day == 1 else "12:00Z"
            assert s["pstate"] == "current" and s["panel"] is False, (day, hz, s)
            assert s["cycle"].startswith(f"HRRR 2026-11-21 {init} run (f{'06' if day == 1 else '24'}–{30 if day == 1 else 48}) · Day {day}"), (day, hz, s)
            assert s["contour"] == "prebuilt", (day, hz, s)
            assert s["hash"] == f"#severe-conus?day={day}&hazard={hz}&case={CUR}", s
    page.close()
    print("six products: Day 1 and Day 2 tornado, damaging wind and severe hail each load, draw prebuilt contours, show their own cycle and window; link tracks the choice")

    # Midnight (ET and UTC) changes nothing; Day 1 expires at its own 12Z end while Day 2 stays current.
    page = open_page("fresh", "2026-11-22T04:58:00Z")   # 11:58 PM ET
    s = pick(page, 1, "tornado")
    drawn(page)
    page.clock.run_for(5 * 60 * 1000)                   # past ET midnight (05Z) with the tab open
    s = snap(page)
    assert s["pstate"] == "current" and not s["panel"] and s["fill"] > 0, s
    page.close()
    page = open_page("fresh", "2026-11-22T11:58:00Z")
    s = pick(page, 1, "wind")
    drawn(page)
    page.clock.run_for(3 * 60 * 1000)                   # crosses Day 1 valid_end (12Z) with the tab open
    page.wait_for_function("document.getElementById('scUnavailable').dataset.state==='expired'")
    s = snap(page)
    assert s["panel"] and s["panelState"] == "expired" and "EXPIRED" in s["window"] and s["mapState"] is None, s
    assert "2026-11-21 12:00Z – 2026-11-22 12:00Z" in s["cycle"] and s["fill"] in (0, -1), s
    s = pick(page, 2, "wind")
    drawn(page)
    assert s["pstate"] == "current" and not s["panel"], s
    page.close()
    print("expiry: ET/UTC midnight leaves the run current; Day 1 clears at 12Z (EXPIRED, nothing drawn) while Day 2 still draws")

    # STALE after the next run was due (19:15Z next day); EXPIRED for Day 2 after 23 12Z.
    page = open_page("fresh", "2026-11-22T19:30:00Z")
    s = snap(page)
    assert "STALE" in s["window"] and s["mapState"].startswith("STALE · ") and "reload to see the latest" in s["cycle"], s
    drawn(page)
    page.close()
    page = open_page("fresh", "2026-11-23T12:05:00Z")
    s = snap(page)
    assert s["options"][0].startswith("SAVED FORECAST · EXPIRED"), s
    assert s["case"] != CUR or (s["panel"] and s["panelState"] == "expired"), s
    page.close()
    print("stale and expired: STALE after 19:15Z next day with a reload hint; a fully ended run is labeled EXPIRED and not drawn")

    # A product the run marks missing is UNAVAILABLE with its reason; nothing else is substituted.
    page = open_page("missing", "2026-11-21T20:00:00Z")
    s = pick(page, 1, "hail")
    assert s["pstate"] == "unavailable" and "06Z HRRR f18-f30 not listed" in s["ptext"] and "No other cycle or model is substituted" in s["ptext"], s
    assert s["fill"] in (0, -1) and "MISSING" in s["cycle"], s
    page.close()
    print("missing: UNAVAILABLE with the run's own reason; no other cycle or model substituted; nothing drawn")

    # Checksum mismatch: retried as a publish race, then CHECKSUM FAILED; never drawn.
    page = open_page("checksum", "2026-11-21T20:00:00Z")
    page.select_option("#scDay", "2")
    page.click("[data-sc-hazard=tornado]")
    for n, wait in enumerate((20, 60, 120, 150), 1):
        page.wait_for_function(f"/attempt {n} of 4/.test(document.getElementById('scCycle').textContent)")
        page.clock.fast_forward(wait * 1000 + 1000)
    page.wait_for_function("document.getElementById('scUnavailable').dataset.state==='checksum'")
    s = snap(page)
    assert "CHECKSUM FAILED" in s["window"] and s["fill"] in (0, -1), s
    page.close()
    print("checksum: a product whose bytes differ from the index retries 4 times, then CHECKSUM FAILED; nothing drawn")

    # Index/product version mismatch: the product's window differs from the index -> FEED INVALID.
    page = open_page("times", "2026-11-21T20:00:00Z")
    s = pick(page, 2, "hail")
    assert s["panelState"] == "invalid" and "does not match the six-product index" in s["cycle"], s
    page.close()
    # Index/contour version mismatch: prebuilt geometry built from another file -> STALE; desktop computes, phone withholds.
    page = open_page("geometry", "2026-11-21T20:00:00Z")
    s = snap(page)
    assert s["pstate"] == "stale" and "prebuilt map geometry does not match" in s["ptext"], s
    page.wait_for_function("SevereConusPreview.contourSource()==='browser'")
    page.close()
    phone = dict(p.devices["iPhone 13"])
    page = open_page("geometry", "2026-11-21T20:00:00Z", device=phone)
    page.wait_for_function("SevereConusPreview.contourSource()==='withheld'")
    st = page.inner_text("#scStatus"); assert "shading is withheld on this device" in st, st
    page.close()
    print("version mismatch: product vs index -> FEED INVALID; contours vs product -> STALE, browser-built on desktop, withheld on phones")

    # A Day-2-wind-only replay: its storm-report box shows on Day 2 wind, and goes away (no count, no note) on a product
    # the case doesn't carry, which reads UNAVAILABLE.
    page = open_page("fresh", "2026-11-21T20:00:00Z")
    page.select_option("#scCase", "replay-synthetic")
    s = pick(page, 2, "wind")
    box = lambda: page.evaluate("({box:!document.getElementById('scReportsWrap').hidden,note:document.getElementById('scReportNote').textContent,count:document.getElementById('scReportCount').textContent})")
    r = box(); assert r["box"] and r["note"] == "Reports unavailable for this replay.", r
    # a count left from an earlier view must not survive behind the hidden box (screen readers, ws4 on #209)
    page.evaluate("document.getElementById('scReportCount').textContent='(12)';document.getElementById('scReports').disabled=false")
    s = pick(page, 1, "tornado")
    assert s["pstate"] == "unavailable", s
    r = box(); assert not r["box"] and r["note"] == "" and r["count"] == "", r
    assert page.evaluate("document.getElementById('scReports').disabled"), "hidden storm-report checkbox stays enabled"
    s = pick(page, 2, "wind")
    r = box(); assert r["box"] and r["note"] == "Reports unavailable for this replay.", r
    page.close()
    print("Day-2-wind-only replay: storm-report box on Day 2 wind, hidden on an UNAVAILABLE product, back on Day 2 wind")

    # Six-product feed on another grid: dropped, and the case list says so; Day 2 wind still works.
    page = open_page("other-grid", "2026-11-21T20:00:00Z")
    s = snap(page)
    assert s["six"]["loaded"] is False and "different grid" in s["six"]["error"], s
    assert any("Day 1 and tornado/hail cases unavailable" in o for o in s["options"]), s
    assert s["case"] == "current-synthetic" and s["mapState"] == "EXPERIMENTAL · HRRR 2026-11-21 12:00Z run", s
    page.close()
    page = open_page("no-six", "2026-11-21T20:00:00Z")
    s = snap(page)
    assert any("Day 1 and tornado/hail cases unavailable" in o for o in s["options"]) and s["case"] == "current-synthetic", s
    page.close()
    print("six-product feed missing or on another grid: named in the case list; the Day 2 wind view is unchanged")

    # Shareable link: opens the linked day, hazard and case; a case no longer in the feed is named, not swapped silently.
    page = open_page("fresh", "2026-11-21T20:00:00Z", hash_=f"#severe-conus?day=1&hazard=tornado&case={CUR}", click=False)
    s = snap(page)
    assert s["day"] == 1 and s["hazard"] == "tornado" and s["case"] == CUR and s["pstate"] == "current", s
    drawn(page)
    page.close()
    page = open_page("fresh", "2026-11-21T20:00:00Z", hash_="#severe-conus?day=2&hazard=hail&case=cur6-2026-01-01", click=False)
    s = snap(page)
    assert s["case"] == CUR and "The shared case cur6-2026-01-01 is no longer in this feed; showing " in s["status"], s
    drawn(page)
    page.wait_for_timeout(1500)  # after the run has loaded and written its own status, the note is still there
    s = snap(page)
    assert "no longer in this feed" in s["status"] and "click the map to read a point" in s["status"], s
    page.select_option("#scCase", index=1)
    page.wait_for_timeout(1500)
    assert "no longer in this feed" not in snap(page)["status"], "choosing another case clears the note"
    page.close()
    page = open_page("fresh", "2026-11-21T20:00:00Z", hash_="#severe-conus", click=False)
    s = snap(page)
    assert s["day"] == 2 and s["hazard"] == "wind", s
    page.close()
    print("link: #severe-conus?day&hazard&case opens that product; a gone case is named; bare #severe-conus keeps the Day 2 wind default")

    # Superseded wind-only saved forecast (SYNTHETIC "current-synthetic", same issue date as the six-product run): it is not
    # offered as a second SAVED FORECAST, and an old link or saved hash to it opens the six-product run with a one-line
    # note, so Day 2 tornado and hail draw instead of reading UNAVAILABLE. Desktop and phone.
    for dev in (None, phone):
        page = open_page("fresh", "2026-11-21T20:00:00Z", hash_="#severe-conus?day=1&hazard=wind&case=current-synthetic", device=dev, click=False)
        s = snap(page)
        assert sum(o.startswith("SAVED FORECAST") for o in s["options"]) == 1, s
        assert s["case"] == CUR and s["day"] == 1 and s["hazard"] == "wind" and s["pstate"] == "current", s
        assert "wind-only saved forecast current-synthetic is part of the six-product run" in s["status"], s
        drawn(page)
        for hz in ("tornado", "hail"):
            s = pick(page, 2, hz)
            drawn(page)
            assert s["case"] == CUR and s["pstate"] == "current" and not s["panel"], (hz, s)
            assert s["hash"] == f"#severe-conus?day=2&hazard={hz}&case={CUR}", s
        page.close()
    print("superseded wind-only case: hidden from the picker; its old link opens the six-product run with a note and Day 2 tornado and hail draw (desktop and phone)")

    # Phone: the national view renders prebuilt shading for all six products without page overflow.
    page = open_page("fresh", "2026-11-21T20:00:00Z", device=phone)
    for day in (1, 2):
        for hz in HAZ:
            pick(page, day, hz)
            drawn(page)
            s = snap(page)  # read after the draw (CI #265: a pre-draw snapshot read contour None while Day 2 tornado was drawing)
            assert s["contour"] == "prebuilt", (day, hz, s)
    over = page.evaluate("document.documentElement.scrollWidth-document.documentElement.clientWidth")
    assert over <= 1, over
    page.screenshot(path=str(root / "tests/out/conus-six-phone.png")) if (root / "tests/out").exists() else None
    page.close()
    print("phone (iPhone 13): all six products draw prebuilt shading; no horizontal page overflow")

    assert not errors, errors
    # Other page features call their own public sources (aborted here); no CONUS feed request ever leaves the synthetic path.
    assert not [u for u in seen_external if "severe-conus" in u or "pages.dev" in u], seen_external
    browser.close()
server.shutdown()
print("CONUS National six-product feed states pass (synthetic fixtures)")
