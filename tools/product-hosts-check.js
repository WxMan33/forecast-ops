#!/usr/bin/env node
/* Product hosts: every outside host the customer pages and our proxies contact has a row in the product licence table,
   which is generated from ws11's licence register (tools/product-licence.js; heads-up#84 Q-15). Test only: no page changes.
   1. docs/product-licence.md is exactly what tools/licence/register.json (its product_hosts) generates.
   2. The match rule is shown to: let the longest key win over a shorter overlapping one; compare hosts exactly (no look-alike,
      no subdomain); match a key without a trailing "/" only as that exact path; keep api-* entries off page requests.
   3. Proxies: every upstream address in functions/api/ has a row, and its proxy verdict is not REJECT or PERSONAL.
   4. Pages: the eight customer pages are opened in the default view, with ?data=commercial, and with ?data=personal (its own
      profile). Every outside request is recorded and matched. FAIL: a host with no row; a REJECT host anywhere; a PERSONAL host
      in the default or commercial view. HOLD hosts are reported by name and page, never passed silently; they do not fail the
      check until the register rules them REJECT. Controls: ?data=personal on Model Blend reaches Open-Meteo, Blend reads our
      point files from the real Pages address, and every page but Maps asks api.weather.gov.
   The analytics beacon is read statically (it never sends from localhost or an automated browser): its endpoint needs a row too.
   The pages are served as http://product-hosts.test (mapped to a local server inside the browser), not localhost, so they
   take the real site's paths. Offline: NWS answers are synthetic (tests/fixtures/source-sim.js), our own files are served from
   this checkout, and every other outside request is recorded and answered 503; nothing reaches a provider.
   Usage: node tools/product-hosts-check.js */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const PL = require('./product-licence.js');
const root = path.resolve(__dirname, '..');
const CORE = ['index.html', 'blend.html', 'severe.html', 'winter.html', 'thunder.html', 'almanac.html', 'maps.html', 'threats.html'];
/* and the Event Manager beta pages, which load the beacon too (ws13) */
const PAGES = [...CORE, 'event-beta.html', 'meteorologist-beta.html', 'docs/beta/event-sample.html'];
const PROFILES = { default: '', commercial: '?data=commercial', personal: '?data=personal' };
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };

/* outside hosts named in a proxy's source: absolute https addresses whose last label is a real top-level name
   (so the Cloudflare cache key https://cache.forecast-ops/... is not counted: it is never a network request) */
const upstreams = (src) => [...new Set([...src.matchAll(/(https?):\/\/([^/"'`\s$?#]+)([^"'`\s$?#]*)/g)]
  .filter((m) => /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(:\d+)?$/i.test(m[2])).map((m) => `${m[1]}://${m[2]}${m[3] || '/'}`))];

const snap = PL.load(), rows = PL.rowsOf(snap), match = PL.matcher(rows), personal = PL.personalHosts(snap);
/* page requests see only rows with a page verdict (api-* entries cover our server alone) */
const pageRow = PL.pageMatcher(rows);
/* 1. the table */
check(fs.readFileSync(PL.TABLE, 'utf8') === PL.render(snap), `table: docs/product-licence.md is exactly what tools/licence/register.json (${snap.revision}) generates (run node tools/product-licence.js)`);
const strayCheck = (reg) => ({ ok: !PL.strayPaths(reg).length, name: `table: every register path is on one of its entry's hosts (${PL.strayPaths(reg).join('; ') || 'none stray'})` });
{ const c = strayCheck(snap); check(c.ok, c.name); }
/* ws9: the real verdict, pinned on the register plus one stray path in memory */
{ const ed = JSON.parse(JSON.stringify(snap)), e = ed.product_hosts.find((x) => x.id === 'page-spc-nwsmaps');
  if (e) (e.paths = e.paths || []).push('elsewhere.example.com/x/');
  const c = strayCheck(ed); check(!!e && !c.ok && c.name.includes('page-spc-nwsmaps: elsewhere.example.com/x/'), `rule: the real stray-path check fails on the register plus a stray path on page-spc-nwsmaps (${c.name})`); }
{ const st = { product_hosts: [{ id: 's', hosts: ['s.test'], paths: ['s.test/a/', 'https://s.test/d/', 'https://t.test/b/', 'u.test/c'], verdict: { P: 'CLEAR' } }, { id: 'o', hosts: ['v.test/own/'], paths: ['v.test/own/x'], verdict: { P: 'CLEAR' } }] };
  const got = PL.strayPaths(st).join('; ');
  check(got === 's: https://t.test/b/; s: u.test/c; o: v.test/own/x', `rule: a register path off its entry's hosts is named, not dropped silently (${got})`); }
check(!PL.badVerdicts(snap).length, `table: every register P verdict is exactly CLEAR, HOLD or REJECT (${PL.badVerdicts(snap).join('; ') || 'all known'})`);
check(rows.length >= 20 && rows.every((r) => { const K = ['CLEAR', 'HOLD', 'REJECT', 'PERSONAL']; return r.entries.length && (r.page === null || K.includes(r.page)) && (r.proxy === null || K.includes(r.proxy)) && (r.page || r.proxy); }), `table: ${rows.length} keys, each from a register entry with a known page or proxy verdict (proxy n/a for browser-only rows)`);
/* 2. the match rule */
const M = (s) => match(new URL(s)), P = (s) => pageRow(new URL(s));
const synth = PL.matcher(PL.rowsOf({ product_hosts: [
  { id: 'a', hosts: ['x.test'], verdict: { P: 'CLEAR' } }, { id: 'b', hosts: ['x.test'], paths: ['x.test/d/'], verdict: { P: 'HOLD' } },
  { id: 'c', hosts: ['x.test'], paths: ['x.test/d/e/'], verdict: { P: 'CLEAR' } }, { id: 'api-d', hosts: ['y.test'], verdict: { P: 'HOLD' } },
  { id: 'f', hosts: ['z.test'], verdict: { P: 'CLEAR' } }, { id: 'api-e', hosts: ['z.test'], verdict: { P: 'REJECT' } }] }));
const synthRows = PL.rowsOf({ product_hosts: [{ id: 'api-d', hosts: ['y.test'], verdict: { P: 'HOLD' } }, { id: 'f', hosts: ['z.test'], verdict: { P: 'CLEAR' } }, { id: 'api-e', hosts: ['z.test'], verdict: { P: 'REJECT' } }] });
const synthPage = PL.pageMatcher(synthRows), synthAny = PL.matcher(synthRows);
const S2 = (s) => (synth(new URL(s)) || { key: null }).key;
check(S2('https://x.test/d/e/f') === 'x.test/d/e/' && S2('https://x.test/d/z') === 'x.test/d/' && S2('https://x.test/q') === 'x.test', 'rule: the longest overlapping key wins (synthetic x.test, x.test/d/, x.test/d/e/)');
check(M('https://unlisted.example.org/x') === null, 'rule: an unlisted host has no row');
check(M('https://evil.api.weather.gov/points/1,2') === null && M('https://api.weather.gov.example.com/points/1,2') === null, 'rule: hosts compare exactly (no subdomain or suffix look-alike of api.weather.gov)');
check(M('https://services.arcgis.com/SomeOtherOrg/arcgis/rest/services/x') === null && (M('https://services.arcgis.com/cJ9YHowT8TU7DUyn/arcgis/rest/x') || {}).key === 'services.arcgis.com/cJ9YHowT8TU7DUyn/', 'rule: another owner on services.arcgis.com has no row; EPA AirNow matches its own');
check((M('https://wxman33.github.io/forecast-ops/feeds/points/nbm-sites.json?v=1') || {}).page === 'CLEAR' && M('https://wxman33.github.io/forecast-ops/feeds/points/nbm-sites.jsonx') === null && M('https://wxman33.github.io/forecast-ops/feeds/points/nbm-sites.json/x') === null, 'rule: a key without "/" at the end is that exact path (query ignored; no longer or deeper path)');
check((M('https://wxman33.github.io/forecast-ops/feeds/points/ifs-sites.json') || {}).page === 'HOLD' && M('https://raw.githubusercontent.com/someone/else/main/feeds/points/nbm-sites.json') === null, 'rule: an ECMWF point file is HOLD; another repository has no row');
check((M('https://api.open-meteo.com/v1/forecast') || {}).page === 'PERSONAL', 'rule: Open-Meteo is PERSONAL');
check(synthPage(new URL('https://y.test/')) === null && synthAny(new URL('https://y.test/')) !== null && (P('https://us1.locationiq.com/v1/search') || {}).page === 'CLEAR' && (M('https://us1.locationiq.com/v1/search') || {}).proxy === 'HOLD', 'rule: api-* entries count for proxies only: a host with only an api-* entry has no row for a page (LocationIQ: page CLEAR, proxy HOLD)');
check(!PL.proxyAllowed(synthAny(new URL('https://z.test/'))) && synthPage(new URL('https://z.test/')).page === 'CLEAR' && PL.proxyAllowed(synthAny(new URL('https://y.test/'))) && !PL.proxyAllowed(null), 'rule: a proxy upstream takes the proxy verdict (synthetic z.test: page CLEAR, an api-* entry REJECT, so a proxy may not call it)');
/* ws9: a register entry with no P verdict is HOLD (fail closed), never CLEAR */
const noP = PL.rowsOf({ product_hosts: [{ id: 'g', hosts: ['g.test'], verdict: { R: 'CLEAR' } }, { id: 'h', hosts: ['h.test'] }] }, []);
check(noP.find((r) => r.key === 'g.test').page === 'HOLD' && noP.find((r) => r.key === 'h.test').page === 'HOLD' && PL.badVerdicts({ product_hosts: [{ id: 'g', hosts: ['g.test'], verdict: { R: 'CLEAR' } }, { id: 'h', hosts: ['h.test'] }] }).length === 2, 'rule: an entry with no P verdict (or no verdict at all) is HOLD, and is reported');
/* ws9: a proxy may not call a PERSONAL host */
check(!PL.proxyAllowed(M('https://api.open-meteo.com/v1/forecast')) && !PL.proxyAllowed(M('https://nominatim.openstreetmap.org/search')), 'rule: a proxy may not call a PERSONAL host (Open-Meteo, Nominatim)');
/* ws11 and ws12: personal-only stands beside the verdict. A HOLD path key under a personal-only host (as r24's page-nominatim
   at nominatim.openstreetmap.org/search) gives that path a HOLD row, yet a default or commercial call to it still fails; and
   a register entry whose scope says "never the commercial profile" makes its host personal-only by itself. */
const r24 = { ...snap, product_hosts: [...snap.product_hosts, { id: 'page-nominatim', scope: 'venue search on the personal profile only; never the commercial profile', hosts: ['nominatim.openstreetmap.org'], paths: ['nominatim.openstreetmap.org/search'], verdict: { R: 'CLEAR', P: 'HOLD' } }] };
const r24rows = PL.rowsOf(r24), r24page = PL.pageMatcher(r24rows), r24pers = PL.personalHosts(r24), nom = new URL('https://nominatim.openstreetmap.org/search?q=x');
check((r24page(nom) || {}).page === 'HOLD' && PL.commercialViolation(nom, r24page, r24pers) !== null, 'rule: with a HOLD path key (r24-like page-nominatim /search), a commercial call to the personal-only host still fails');
/* ws9: a proxy takes personal-only from the host, not only from a PERSONAL row: a personal-only host with a HOLD row (the
   r24-like nominatim /search key) and one with a CLEAR row (a synthetic "never the commercial profile" entry) are refused */
const clearScope = { product_hosts: [{ id: 'c', scope: 'beta only; never the commercial profile', hosts: ['c.test'], verdict: { P: 'CLEAR' } }] };
const clearRow = PL.matcher(PL.rowsOf(clearScope, []))(new URL('https://c.test/x'));
check(!PL.proxyAllowed(PL.matcher(r24rows)(nom)) && PL.matcher(r24rows)(nom).proxy === 'HOLD' && clearRow.proxy === 'CLEAR' && !PL.proxyAllowed(clearRow), 'rule: a proxy may not call a personal-only host whose row is HOLD (r24-like nominatim /search) or CLEAR (synthetic scope entry)');
check(['personal profile only', 'personal-profile only', 'personal-view-only', 'never the commercial profile', 'never-the-commercial-path'].every((s) => PL.personalOnly({ scope: s })) && !PL.personalOnly({ scope: 'commercial profile; personal use allowed' }), 'rule: the personal-only wording is read with spaces or hyphens (ws12), and not from unrelated text');
/* ws13: a verdict that is not exactly CLEAR, HOLD or REJECT is HOLD (fails closed) and is reported */
const typo = { product_hosts: [{ id: 't1', hosts: ['t1.test'], verdict: { P: 'Reject' } }, { id: 't2', hosts: ['t2.test'], verdict: { P: 'PENDING' } }, { id: 't3', hosts: ['t3.test'], verdict: { P: 'CLEAR' } }] };
const typoRows = PL.rowsOf(typo, []), typoM = PL.matcher(typoRows);
check(['t1.test', 't2.test'].every((h) => { const r = typoM(new URL(`https://${h}/`)); return r.page === 'HOLD' && r.proxy === 'HOLD'; }) && typoRows.filter((r) => r.key !== 't3.test').every((r) => r.entries.every((x) => x.verdict === 'HOLD')) && PL.pVerdict({ verdict: { P: 'Reject' } }) === 'HOLD' && PL.pVerdict({}) === 'HOLD' && PL.badVerdicts(typo).length === 2, 'rule: a verdict that is not exactly CLEAR, HOLD or REJECT ("Reject", "PENDING") is read as HOLD at entry level and is reported');
/* ws13: a page request under an api-* path key falls back to the shorter key that has a page verdict */
const fb = PL.rowsOf({ product_hosts: [{ id: 'z', hosts: ['z.test'], verdict: { P: 'CLEAR' } }, { id: 'api-z', hosts: ['z.test'], paths: ['z.test/v1/'], verdict: { P: 'HOLD' } }] }, []);
check((PL.pageMatcher(fb)(new URL('https://z.test/v1/x')) || {}).key === 'z.test' && PL.matcher(fb)(new URL('https://z.test/v1/x')).key === 'z.test/v1/', 'rule: a page request under an api-* path key falls back to the page row (z.test), a proxy takes the api-* key');
/* ws11 r25: the personal_only flag counts as well as the wording */
check(PL.personalOnly({ personal_only: true, scope: 'venue search' }) && !PL.personalOnly({ personal_only: false, scope: 'venue search' }), 'rule: "personal_only": true makes an entry personal-only (r25), whatever its wording');
/* ws13: the proxy reader keeps the path (matched against path keys), reads http and ports, and skips the cache key */
check(upstreams('a("https://x.test:8443/api/v1/q?x=1"); b(`http://y.test/p/${k}`)').join() === 'https://x.test:8443/api/v1/q,http://y.test/p/', 'rule: the proxy reader keeps scheme, port and the literal path, and stops at a query or template');
/* the real register: r24's page-nominatim is personal-only by its own entry, without the marker list, and fails a commercial call */
{ const realNom = snap.product_hosts.find((e) => e.id === 'page-nominatim');
  if (realNom) check(PL.personalOnly(realNom) && PL.personalHosts(snap, []).has('nominatim.openstreetmap.org') && PL.commercialViolation(nom, PL.pageMatcher(PL.rowsOf(snap, [])), PL.personalHosts(snap, [])) !== null, `rule: the register's own page-nominatim (${snap.revision}) is personal-only without the marker list, so a commercial /search call fails`); }
/* ws13: a browser-only entry gives no proxy verdict: the real register's USNO and OpenFreeMap rows may not be called by a proxy,
   a synthetic browser-only CLEAR row with an api-* entry takes that entry's verdict, and a plain CLEAR row is allowed */
const bo = PL.rowsOf({ product_hosts: [{ id: 'b', scope: 'in-page use in the browser only', hosts: ['b.test'], verdict: { P: 'CLEAR' } },
  { id: 'b2', scope: 'whole host', hosts: ['b2.test'], verdict: { P: 'CLEAR' }, browser_only: true },
  { id: 'c', scope: 'x in the browser only', hosts: ['c2.test'], verdict: { P: 'CLEAR' } }, { id: 'api-c', hosts: ['c2.test'], verdict: { P: 'HOLD' } },
  { id: 'd', scope: 'whole host', hosts: ['d.test'], verdict: { P: 'CLEAR' } }] }, []), boM = PL.matcher(bo);
check(!PL.proxyAllowed(M('https://aa.usno.navy.mil/api/rstt/oneday')) && !PL.proxyAllowed(M('https://tiles.openfreemap.org/x')) && (P('https://aa.usno.navy.mil/api/rstt/oneday') || {}).page === 'CLEAR'
  && boM(new URL('https://b.test/')).proxy === null && !PL.proxyAllowed(boM(new URL('https://b.test/'))) && !PL.proxyAllowed(boM(new URL('https://b2.test/')))
  && boM(new URL('https://c2.test/')).proxy === 'HOLD' && PL.proxyAllowed(boM(new URL('https://d.test/'))), 'rule: a browser-only entry gives no proxy verdict (USNO, OpenFreeMap; synthetic wording and flag), an api-* entry still does, a plain row is allowed');
/* ws9: each browser-only wording on its own gives no proxy verdict, and an api-* entry never counts as browser-only */
{ const W = ['in-page use in the browser only', 'caller: the browser calls the host directly', 'client tiles, never through the API', 'never through our API', 'no proxying'];
  const one = (scope, id = 'w') => PL.matcher(PL.rowsOf({ product_hosts: [{ id, scope, hosts: ['w.test'], verdict: { P: 'CLEAR' } }] }, []))(new URL('https://w.test/'));
  const bad = W.filter((s) => { const r = one(s); return !(r && r.proxy === null && !PL.proxyAllowed(r)); });
  const api = one('served through our API; never through the API of others, in the browser only', 'api-w');
  check(!bad.length && api && api.proxy === 'CLEAR' && PL.proxyAllowed(api), `rule: each browser-only wording alone gives no proxy verdict (${bad.join('; ') || W.length + ' wordings'}), and an api-* entry with such wording still gives one`); }
const ownScope = { product_hosts: [{ id: 'q', scope: 'research; never the commercial profile', hosts: ['q.test'], paths: ['q.test/a/'], verdict: { P: 'HOLD' } }] };
check(PL.personalOnly(ownScope.product_hosts[0]) && PL.commercialViolation(new URL('https://q.test/b'), PL.pageMatcher(PL.rowsOf(ownScope, [])), PL.personalHosts(ownScope, [])) !== null && PL.commercialViolation(new URL('https://api.weather.gov/x'), pageRow, personal) === null, 'rule: a register scope "never the commercial profile" makes its whole host personal-only (the marker list is not needed)');
check(upstreams('x("https://cache.forecast-ops/" + k); fetch("https://api.weather.gov/points"); g(`https://api.weather.gov/x`)').join() === 'https://api.weather.gov/points,https://api.weather.gov/x', 'rule: the proxy reader skips the cache key and keeps the upstream');

/* 3. proxies: every file under functions/api, at any depth. ws13 (Q-20): an address is a base the proxy adds paths to, so a
   stricter key under it counts: a whole-host CLEAR with a HOLD path key under it reports HOLD, a REJECT one fails */
{ const br = PL.rowsOf({ product_hosts: [{ id: 'h', scope: 'whole host', hosts: ['h.test'], verdict: { P: 'CLEAR' } },
    { id: 'hr', hosts: ['h.test'], paths: ['h.test/radar/'], verdict: { P: 'HOLD' } }, { id: 'hx', hosts: ['h.test'], paths: ['h.test/x/secret.json'], verdict: { P: 'REJECT' } },
    { id: 'hb', scope: 'in the browser only', hosts: ['h.test'], paths: ['h.test/tiles/'], verdict: { P: 'CLEAR' } }] }, []), bm = PL.matcher(br);
  const R = (u) => PL.proxyReach(br, bm, new URL(u));
  const whole = R('https://h.test'), x = R('https://h.test/x'), radar = R('https://h.test/radar/'), rad = R('https://h.test/rad'), ok = R('https://h.test/ok/'), tiles = R('https://h.test/tiles');
  check(!whole.allowed && whole.under.length === 3 && !x.allowed && radar.allowed && radar.worst === 'HOLD' && rad.allowed && rad.worst === 'CLEAR' && rad.under.length === 0
    && ok.allowed && ok.worst === 'CLEAR' && !tiles.allowed && R('https://h.test/x/secret.json').row.key === 'h.test/x/secret.json',
    'rule: a proxy base reaches every key under it at a path-segment boundary (REJECT and browser-only keys under it fail, a HOLD key reports HOLD, /rad does not reach /radar/)'); }
/* 3. proxies: every file under functions/api, at any depth */
const walk = (p) => (fs.statSync(p).isDirectory() ? fs.readdirSync(p).sort().flatMap((f) => walk(path.join(p, f))) : [p]);
const proxyFiles = (dir) => walk(dir).filter((f) => /\.m?js$/.test(f));
{ const os = require('node:os'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'walk-'));
  fs.mkdirSync(path.join(tmp, 'a', 'b'), { recursive: true });
  for (const f of ['top.js', 'a/b/c.js', 'a/d.mjs', 'a/b/notes.txt']) fs.writeFileSync(path.join(tmp, f), '');
  const got = proxyFiles(tmp).map((f) => path.relative(tmp, f).split(path.sep).join('/')).sort(); fs.rmSync(tmp, { recursive: true, force: true });
  check(got.join() === ['a/b/c.js', 'a/d.mjs', 'top.js'].join(), `rule: the proxy file listing reaches nested folders, takes .js and .mjs, skips .txt (${got.join(', ')})`); }
const fnDir = path.join(root, 'functions/api');
/* every proxy address against a register: one result per address (ok, the line, and a HOLD line if any), shared by the real
   run and the in-memory register test below (ws9) */
const proxyChecks = (reg) => { const rs = PL.rowsOf(reg), m = PL.matcher(rs), out = [];
  for (const d of fs.readdirSync(fnDir).sort()) for (const f of proxyFiles(path.join(fnDir, d))) for (const u of upstreams(fs.readFileSync(f, 'utf8'))) {
    const x = PL.proxyReach(rs, m, new URL(u)), r = x.row, host = new URL(u).host + new URL(u).pathname;
    const under = x.under.map((k) => `${k.key} ${k.proxy || 'n/a'}${k.personalOnly ? ' personal-only' : ''}`).join(', ');
    out.push({ ok: x.allowed, name: `proxy /api/${d}: ${host} and every key under it have a proxy verdict that is not REJECT or PERSONAL (${r ? r.key + ' ' + (r.proxy || 'n/a') : 'no row'}${under ? '; under it: ' + under : ''})`,
      hold: x.allowed && x.worst === 'HOLD' ? `HOLD proxy /api/${d}: ${host} (${[r, ...x.under].filter((k) => k.proxy === 'HOLD').map((k) => k.entries.map((e) => e.id).join(', ')).join('; ')})` : null }); }
  return out; };
for (const c of proxyChecks(snap)) { check(c.ok, c.name); if (c.hold) console.log(c.hold); }
/* ws9: the real verdict, pinned on the register plus one REJECT key under the NWS proxy's base in memory */
{ const ed = JSON.parse(JSON.stringify(snap));
  ed.product_hosts.push({ id: 'test-nws-radar', scope: 'radar path only', hosts: ['api.weather.gov'], paths: ['api.weather.gov/radar/'], verdict: { P: 'REJECT' } });
  const bad = proxyChecks(ed).filter((c) => !c.ok), base = proxyChecks(snap).filter((c) => !c.ok);
  check(!base.length && bad.length > 0 && bad.every((c) => c.name.startsWith('proxy /api/nws: api.weather.gov/') && c.name.includes('api.weather.gov/radar/ REJECT')),
    `rule: the real proxy check fails /api/nws alone on the register plus a REJECT key at api.weather.gov/radar/ (${bad.length} failing: ${bad.map((c) => c.name.split(' and ')[0]).join(', ')})`); }
/* 3b. the analytics beacon, read statically: it never sends from localhost or an automated browser, so the crawl can't see
   it. A customer page that loads assets/beta-analytics.js sends to the endpoint in assets/beta-config.js for real visitors
   who have not opted out; that endpoint needs a row, and a HOLD one is reported like a page-load HOLD. */
const cfg = fs.readFileSync(path.join(root, 'assets/beta-config.js'), 'utf8'), ep = (cfg.match(/BETA_ANALYTICS\s*=\s*\{\s*endpoint:\s*"([^"]*)"/) || [])[1] || '';
const beacon = PAGES.filter((p) => /<script[^>]+src="assets\/beta-analytics\.js/.test(fs.readFileSync(path.join(root, p), 'utf8')));
const beaconHold = [];
/* the beacon's endpoint must have a row that is not REJECT or PERSONAL, and its host must not be personal-only (ws13) */
const beaconAllowed = (r, host) => !!r && !['REJECT', 'PERSONAL'].includes(r.page) && !personal.has(host);
check(!beaconAllowed(pageRow(new URL('https://nominatim.openstreetmap.org/search')), 'nominatim.openstreetmap.org') && beaconAllowed(pageRow(new URL('https://api.weather.gov/x')), 'api.weather.gov'), 'rule: a beacon endpoint on a personal-only host is refused even when its row is HOLD (nominatim /search)');
if (ep && beacon.length) { const r = pageRow(new URL(ep));
  check(beaconAllowed(r, new URL(ep).hostname), `analytics: ${new URL(ep).hostname} (loaded by ${beacon.join(', ')}) has a row whose page verdict is not REJECT or PERSONAL, and is not a personal-only host (${r ? r.key + ' ' + r.page : 'no row'})`);
  if (r && r.page === 'HOLD') beaconHold.push(`HOLD ${r.key}: analytics beacon on ${beacon.join(', ')} for real visitors who have not opted out; invisible to this crawl (${r.entries.map((e) => e.id).join(', ')})`); }
/* every page in the site that loads the beacon is crawled (ws13): none may be left out of PAGES */
const htmlIn = (d) => fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith('.html')).map((f) => path.posix.join(d === '.' ? '' : d, f));
const beaconPages = [...htmlIn('.'), ...htmlIn('docs/beta')].filter((p) => /<script[^>]+src="[^"]*beta-analytics\.js/.test(fs.readFileSync(path.join(root, p), 'utf8')));
check(beaconPages.includes('blend.html') && beaconPages.includes('docs/beta/event-sample.html') && beaconPages.every((p) => PAGES.includes(p)), `coverage: every page that loads the analytics beacon is crawled (${beaconPages.filter((p) => !PAGES.includes(p)).join(', ') || beaconPages.join(', ')})`);
check(!!ep && beacon.includes('blend.html'), `control: the static read finds the analytics endpoint and the beacon on blend.html (${beacon.join(', ') || 'none'})`);

/* 4. pages */
const sim = require('../tests/fixtures/source-sim.js');
const NOW = Date.parse('2026-11-11T13:30:00Z'), CORS = { 'Access-Control-Allow-Origin': '*' };
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain' };
const own = (u) => { let m; if (u.hostname === 'wxman33.github.io' && (m = u.pathname.match(/^\/forecast-ops\/(.+)$/))) return m[1];
  if (u.hostname === 'raw.githubusercontent.com' && (m = u.pathname.match(/^\/WxMan33\/forecast-ops\/main\/(.+)$/))) return m[1]; return null; };
/* a file under dir, by path segment (a sibling such as dir + "-evil" is not under it) */
const inside = (dir, f) => f === dir || f.startsWith(dir + path.sep);
/* the local server's request path -> a status or a file: a malformed escape is 400, not a crash, and a path that leaves root is 403 */
const resolveUnder = (dir, reqUrl) => { let p; try { p = decodeURIComponent(new URL(reqUrl, 'http://x').pathname); } catch { return { status: 400 }; }
  const f = path.resolve(dir, p.slice(1) || 'index.html'); return inside(dir, f) ? { file: f } : { status: 403 }; };
{ const d = path.join(path.sep, 'srv', 'site'), a = resolveUnder(d, '/%E0%A4%A'), b = resolveUnder(d, '/..%2Fsite-evil/x.html'), c = resolveUnder(d, '/..%2F..%2Fetc/passwd'), e = resolveUnder(d, '/docs/a%20b.html'), g = resolveUnder(d, '/');
  check(a.status === 400 && b.status === 403 && c.status === 403 && e.file === path.join(d, 'docs', 'a b.html') && g.file === path.join(d, 'index.html') && inside(d, d) && !inside(d, d + '-evil'),
    'rule: the local server answers a malformed escape with 400, refuses a sibling folder of root with 403, and serves paths under root'); }
const server = http.createServer((req, res) => { const { status, file: f } = resolveUnder(root, req.url);
  if (status) { res.writeHead(status); return res.end(); }
  fs.readFile(f, (e, d) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); res.end(d); }); });
/* never hang: a browser that dies mid-crawl must fail the step, not hold the CI job until its time limit */
setTimeout(() => { console.error('FAIL product-hosts-check: no result after 20 minutes (browser stalled or crashed)'); process.exit(2); }, 20 * 60 * 1000).unref();
(async () => {
  const { chromium } = require('playwright');
  /* the pages are served under a name that is not localhost (mapped to this server inside the browser only), so they behave
     as on the real site: on localhost, ops-data.js reads our point files from the page's own server and they would never
     show up as outside requests */
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = `http://product-hosts.test:${server.address().port}`;
  /* a page that does not load fails its view (ws13): the error, or null */
  const loadPage = (p, url) => p.goto(url, { timeout: 25000 }).then((res) => (res && res.ok() ? null : `HTTP ${res ? res.status() : 'no response'}`), (e) => e.message.split('\n')[0]);
  /* bounded: at most 60 scroll steps and 20 s, so a page that keeps growing cannot hold the crawl */
  const within = (pr, ms) => Promise.race([pr.catch(() => {}), new Promise((r) => setTimeout(r, ms))]);
  const scrollPage = (p) => within(p.evaluate(async () => { for (let i = 0, y = 0; i < 60 && y < document.body.scrollHeight; i++, y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); } }), 20000);
  const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP product-hosts.test 127.0.0.1'] }), seen = {}, holds = new Map();
  try {
    for (const page of PAGES) for (const [profile, q] of Object.entries(PROFILES)) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'America/New_York' }), hosts = new Map();
      await ctx.route('**/*', async (r) => {
        const u = new URL(r.request().url());
        if (u.origin === base || !/^https?:$/.test(u.protocol)) return r.continue();
        const row = pageRow(u), k = row ? row.key : u.hostname; if (!hosts.has(k)) hosts.set(k, { row, host: u.hostname, url: u.href, sample: u.hostname + u.pathname.slice(0, 50) });
        const lp = own(u), f = lp && path.join(root, lp.split('?')[0]);
        if (f && f.startsWith(root) && fs.existsSync(f) && fs.statSync(f).isFile()) return r.fulfill({ status: 200, headers: CORS, contentType: types[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) });
        if (u.hostname === 'api.weather.gov') { const a = await sim.answer(u.href, {}, NOW, []).catch(() => null); if (a && !a.hang) return r.fulfill({ status: a.status, headers: CORS, contentType: 'application/json', body: a.body }); }
        return r.fulfill({ status: 503, headers: CORS, body: '' });
      });
      await ctx.addInitScript(() => { localStorage.setItem('beta_analytics_optout', '1'); localStorage.setItem('fo_analytics_optout', '1'); localStorage.setItem('ops_cvg_default_v1', 'true'); });
      const p = await ctx.newPage();
      const loadErr = await loadPage(p, `${base}/${page}${q}`);
      await scrollPage(p);
      await within(p.waitForTimeout(8000), 12000);
      await within(ctx.close(), 10000);
      const all = [...hosts.values()], label = `${page}${q || ' (default)'}`;
      seen[`${page}|${profile}`] = all;
      const none = all.filter((h) => !h.row), rej = all.filter((h) => h.row && h.row.page === 'REJECT'), pers = all.filter((h) => PL.commercialViolation(new URL(h.url), pageRow, personal) !== null);
      check(!loadErr, `${label}: the page loaded (${loadErr || 'ok'})`);
      check(!none.length, `${label}: every outside host has a row (${none.map((h) => h.sample).join(', ') || all.map((h) => h.host).join(', ') || 'no outside host'})`);
      check(!rej.length, `${label}: no REJECT host (${rej.map((h) => h.host).join(', ') || 'none'})`);
      if (profile !== 'personal') check(!pers.length, `${label}: no PERSONAL host in the ${profile} view (${pers.map((h) => h.host).join(', ') || 'none'})`);
      for (const h of all.filter((h) => h.row && h.row.page === 'HOLD')) { const k = h.row.key; if (!holds.has(k)) holds.set(k, { basis: h.row.entries.map((e) => e.id).join(', '), where: new Set() }); holds.get(k).where.add(`${page}${q || ''}`); }
    }
    /* controls: a page that does not load is caught; the recorder sees outside hosts; the personal profile is a profile of its own */
    { const ctx = await browser.newContext(), p = await ctx.newPage(), e = await loadPage(p, `${base}/no-such-page.html`); await ctx.close();
      check(e !== null, `control: a page that does not load is reported (no-such-page.html: ${e || 'not reported'})`); }
    { const ctx = await browser.newContext(), p = await ctx.newPage();
      await p.route('**/__grow.html', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<body><script>setInterval(() => { const d = document.createElement("div"); d.style.height = "2000px"; document.body.appendChild(d); }, 20);</script></body>' }));
      await loadPage(p, `${base}/__grow.html`); const t0 = Date.now(); await scrollPage(p); const ms = Date.now() - t0; await within(ctx.close(), 10000);
      check(ms < 25000, `control: scrolling a page that keeps growing ends (${Math.round(ms / 1000)} s)`); }
    check((seen['blend.html|personal'] || []).some((h) => h.host === 'api.open-meteo.com'), 'control: blend.html?data=personal reaches Open-Meteo, so the recorder sees PERSONAL hosts');
    check((seen['blend.html|default'] || []).some((h) => /wxman33\.github\.io/.test(h.host)), 'control: blend.html reads our point files from the real Pages address, not the local server');
    check(CORE.filter((p) => p !== 'maps.html').every((p) => (seen[`${p}|default`] || []).some((h) => h.host === 'api.weather.gov')), 'control: every page but Maps asks api.weather.gov in the default view');
    for (const [k, h] of holds) console.log(`HOLD ${k}: contacted by ${[...h.where].join(', ')} (${h.basis})`);
    for (const l of beaconHold) console.log(l);
    console.log(`${holds.size} HOLD host(s) contacted on page load; they wait on the register's rulings and do not fail this check`);
  } finally { await Promise.race([browser.close().catch(() => {}), new Promise((r) => setTimeout(r, 10000))]); server.close(); }
  console.log(failed ? `${failed} failed` : 'ok - every product host has a licence row'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
