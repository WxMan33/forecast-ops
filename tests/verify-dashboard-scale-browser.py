"""Dashboard readers at production size: SYNTHETIC data only, written by tests/dashboard-index-scale.test.js (run it
first). verify.html is the only reader of reports/dashboard/index.json (assets/verify-ui.js and verify-panels.js).
This loads that page against the production-sized synthetic data folder through a mocked GitHub API and checks
that every view handed the index still loads, along with the TV (news) forecasts and the comparison that come
from other report files; then it swaps in an index cut to a 30 MB budget and checks the page lists only the
snapshots it still has, with daily metrics unchanged. The page code is forecast-ops main's, as deployed."""
import json, threading, http.server, functools, os
from pathlib import Path
from playwright.sync_api import sync_playwright
root = Path(__file__).resolve().parents[1]
data = root / 'tests/out/dashboard-scale-data'
trimmed = root / 'tests/out/dashboard-scale-trimmed.json'
assert (data / 'reports/dashboard/index.json').exists() and trimmed.exists(), 'run node tests/dashboard-index-scale.test.js first'
class Handler(http.server.SimpleHTTPRequestHandler):
    """Static files plus CORS. The large index files stream from here (the page's fetch is redirected by an init
    script) instead of through Playwright's route fulfil, which sends headers only after the whole body: about 40 s
    for 69 MB, past the page's 30 s header timeout. GitHub itself streams."""
    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*'); self.send_header('Access-Control-Allow-Headers', 'Authorization, Accept, X-GitHub-Api-Version'); super().end_headers()
    def do_OPTIONS(self): self.send_response(204); self.end_headers()
    def log_message(self, *a): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
dash = json.loads((data / 'reports/dashboard/index.json').read_text())
newest = dash['captures'][-1]['captureId']
idx = {'at': 'synthetic fixture', 'loc': {'name': 'CVG'}, 'reviewQueue': 0, 'health': {'expected': 0, 'slots': [], 'gaps': [], 'manual': 0}, 'lastRuns': {}, 'captures': [], 'runs': [], 'latestBlendInfo': {},
       'tvLatest': [{'product': 'wlwt-extended-10day', 'station': 'WLWT', 'label': 'WLWT Extended 10 Day Forecast', 'captureId': newest, 'reviewStatus': 'auto-accepted', 'days': [{'date': '2026-12-01', 'hi': 55, 'lo': 40, 'pop': 20}], 'evidence': []}]}
fixtures = {'reports/index.json': json.dumps(idx), 'reports/scores.json': json.dumps({'summary': [], 'comparisons': [], 'hourly': [], 'minDates': 30, 'pairsCount': 0, 'pendingCount': 0}),
            'reports/review-queue.json': json.dumps({'items': []}), 'reports/precip.json': json.dumps({'schema': 1, 'at': 'synthetic', 'minDates': 30, 'pairs': [], 'excluded': {}, 'pendingCount': 0}),
            'reports/my-forecast.json': json.dumps({'entries': [], 'pairs': [], 'pending': []})}
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None)
    page = browser.new_page(viewport={'width': 1280, 'height': 900}); errors = []; missing = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    def route(r):
        rel = r.request.url.split('/contents/')[1].split('?')[0]
        if r.request.method != 'GET': r.fulfill(status=403, body='read-only'); return
        f = data / rel
        if rel in fixtures: r.fulfill(status=200, content_type='application/json', body=fixtures[rel]); return
        if f.is_file(): r.fulfill(status=200, content_type='application/octet-stream', body=f.read_bytes()); return
        missing.append(rel); r.fulfill(status=404, body='{}')
    page.route('https://api.github.com/**', route)
    # the two large index files stream from the local server (same request headers, same response body)
    big = {'trimmed': f'http://127.0.0.1:{server.server_port}/' + str(trimmed.relative_to(root)), 'full': f'http://127.0.0.1:{server.server_port}/' + str((data / 'reports/dashboard/index.json').relative_to(root))}
    page.add_init_script('''(() => { const f = window.fetch, big = %s;
      window.fetch = (u, o) => { const s = String(u); if (s.startsWith('https://api.github.com/') && s.includes('/contents/reports/dashboard/index.json?')) return f(big[localStorage.getItem('scaleIndex') || 'full'], o); return f(u, o); }; })()''' % json.dumps(big))
    def load():
        page.goto(f'http://127.0.0.1:{server.server_port}/verify.html')
        page.locator('#tok').fill('synthetic-test-token'); page.locator('#load').click()
        page.get_by_text('Reports generated').wait_for(timeout=120000)
    load()
    # temperature tracking: the 40 listed snapshots, newest selected, hourly pairs drawn from the compact index
    page.get_by_role('button', name='Temperature tracking', exact=True).click(); page.locator('.vchart').wait_for(timeout=60000)
    assert page.locator('#tcap option').count() == 40, page.locator('#tcap option').count()
    assert page.locator('#tcap').input_value() == newest
    # daily verification across all history
    page.get_by_role('button', name='Daily verification', exact=True).click()
    txt = page.locator('#pane').inner_text(); assert 'matched cases' in txt and '0 matched cases' not in txt, txt[-1500:]
    daily_full = page.locator('#pane .msg', has_text='matched cases').inner_text()
    # forecast history files
    page.get_by_role('button', name='Forecast history', exact=True).click(); page.locator('#hdate').wait_for()
    # TV (news) forecasts come from reports/index.json, unchanged by the fix
    page.get_by_role('button', name='TV products & review').click(); page.locator('#tvItems').wait_for()
    assert 'WLWT Extended 10 Day Forecast' in page.locator('#tvItems').inner_text()
    # source comparison reads scorecard.json
    page.get_by_role('button', name='Compare sources', exact=True).click(); page.locator('.vcompare').wait_for(timeout=60000)
    # the other two views handed the index: My Forecast (snapshot list, labels, history files) and Precipitation
    page.get_by_role('button', name='My Forecast', exact=True).click(); page.get_by_role('button', name='Use this blend', exact=True).wait_for(timeout=60000)
    page.get_by_role('button', name='Precipitation', exact=True).click(); page.get_by_text('Precipitation verification').first.wait_for(timeout=60000)
    # the trimmed index: the page states what it leaves out, and the newest snapshot still draws
    page.evaluate("localStorage.setItem('scaleIndex', 'trimmed')"); load()
    # the over-budget index: older snapshots are no longer listed (none shows up half-empty); daily metrics unchanged
    cut = json.loads(trimmed.read_text()); assert cut['trimmed']['snapshots'] and cut['trimmed']['dailyRows'] == 0
    page.get_by_role('button', name='Temperature tracking', exact=True).click(); page.locator('.vchart').wait_for(timeout=60000)
    assert page.locator('#tcap option').count() == len(cut['captures']) == 40 - len(cut['trimmed']['snapshots'])
    assert page.locator('#tcap').input_value() == newest
    page.get_by_role('button', name='Daily verification', exact=True).click()
    assert page.locator('#pane .msg', has_text='matched cases').inner_text() == daily_full, 'daily metrics identical with the cut index'
    assert not errors, errors
    assert not [m for m in missing if m.startswith('reports/dashboard/')], missing
    browser.close()
print('Deployed Verify reader at production size: tracking (40 snapshots), daily verification, forecast history, TV forecasts, compare sources, My Forecast, precipitation; over-budget index lists fewer snapshots with identical daily metrics; no page errors (synthetic data)')
