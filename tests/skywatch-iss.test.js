'use strict';
/* Skywatch's ISS column (assets/skywatch.js), rendered offline against a SYNTHETIC NASA-shaped table (made-up passes; not
   a schedule). Brad, #84 8241167715: the next pass leads with its time, duration, peak and where it appears; passes
   already over fold into a closed "Past opportunities" list, so two past cards never stretch the panel; the columns sit
   at the top with no full-height rule between them. Locality, time zone, source and the viewing caveat stay. */
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '..');
globalThis.AstronomyCore = require('../assets/astronomy-core.js');
require('../assets/skywatch.js');
let n = 0; const ok = (x, m) => { assert.ok(x, m); n++; };
const NOW = Date.parse('2026-12-31T02:00:00Z'); Date.now = () => NOW; // 9 PM EST, Dec 30
const pass = (id, start, dur, peak, app, dis) => ({ id, date: new Date(Date.parse(start) - 5 * 3600e3).toISOString().slice(0, 10), start, duration: dur, durationMinutes: parseInt(dur, 10) || 0, durationLessThan: /</.test(dur), maxElevation: peak, appears: app, disappears: dis });
const FEED = { schema: 1, location: { name: 'Cincinnati, Ohio', timeZone: 'America/New_York' }, source: 'https://iss-sts.hqmce.nasa.gov/synthetic-test', retrievedAt: '2026-12-30T18:00:00.000Z', from: '2026-12-29', through: '2027-01-05',
  passes: [pass('p1', '2026-12-30T10:20:00.000Z', '< 1 min', 12, { elevation: 12, direction: 'ENE' }, { elevation: 10, direction: 'ENE' }),
    pass('p2', '2026-12-30T11:53:00.000Z', '5 min', 57, { elevation: 21, direction: 'WNW' }, { elevation: 10, direction: 'SE' }),
    pass('p3', '2026-12-31T11:07:00.000Z', '3 min', 71, { elevation: 71, direction: 'E' }, { elevation: 10, direction: 'SE' }),
    pass('p4', '2027-01-01T10:15:00.000Z', '2 min', 20, { elevation: 15, direction: 'N' }, { elevation: 10, direction: 'NE' }),
    pass('p5', '2027-01-01T23:40:00.000Z', '6 min', 80, { elevation: 30, direction: 'SW' }, { elevation: 10, direction: 'NE' })] };
FEED.note = 'SYNTHETIC test table for tests/skywatch-iss.test.js, not a schedule';
const CAT = { reviewedThrough: '2027-01-31', events: [] };
const el = { dataset: {}, innerHTML: '', setAttribute() {}, removeAttribute() {}, querySelectorAll: () => [], querySelector: () => null };
const O = { $: (id) => (id === 'skyCard' ? el : { value: '', dispatchEvent() {} }), esc: (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])) };
const getJSON = async (u) => (/iss-cincinnati/.test(u) ? FEED : /sky-events/.test(u) ? CAT : null);
const station = (h) => { const i = h.indexOf('International Space Station'); return h.slice(i, h.indexOf('</section>', i)); };
(async () => {
  const S = globalThis.Skywatch.mount({ O, getJSON });
  /* 1. a date whose two passes are over (Dec 30, 9 PM): no full card for either; they sit in a closed list; the next pass
        (Dec 31) leads with its details */
  await S.load('2026-12-30'); let h = el.innerHTML, st = station(h);
  ok(el.dataset.state === 'ready', 'the card renders');
  const hist = st.match(/<details class="iss-history">([\s\S]*?)<\/details>/);
  ok(hist && /<summary>Past opportunities \(2\)<\/summary>/.test(hist[0]), 'the two past passes fold into a closed "Past opportunities (2)" list');
  ok(!/<details class="iss-history" open/.test(st), 'the past list starts closed');
  ok((hist[1].match(/class="iss-pass"/g) || []).length === 2 && (st.match(/class="iss-pass"/g) || []).length === 2, 'no past pass is drawn outside the list');
  const nx = st.match(/<button type="button" class="sky-next-pass"[\s\S]*?<\/button>/);
  ok(nx && /Thu, Dec 31 · 6:07\sAM EST/.test(nx[0]) && /Duration 3 min · Peak height 71° · Appears 71° E/.test(nx[0]), `the next pass leads with its time, duration, peak and where it appears (${nx && nx[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')})`);
  ok(st.indexOf('sky-next-pass') < st.indexOf('iss-history'), 'the next pass comes before the past list');
  ok(/Cincinnati, Ohio · local times/.test(h) && /Viewing depends on clouds and your horizon\. NASA may revise pass times\./.test(st) && /spot-the-station/.test(st) && /NASA table checked/.test(st), 'locality, time zone, viewing caveat and source stay');
  /* 2. a date with one pass still ahead and none over: the pass is a full card, no past list, no "next listed" button */
  await S.load('2026-12-31'); st = station(el.innerHTML);
  ok((st.match(/class="iss-pass"/g) || []).length === 1 && !/iss-history/.test(st) && !/sky-next-pass/.test(st), 'an upcoming pass on the date is its own card, with no past list or next-pass button');
  /* 3. a date with a pass over and one ahead: the one ahead first, the past one folded under it */
  Date.now = () => Date.parse('2027-01-01T15:00:00Z');
  await S.load('2027-01-01'); st = station(el.innerHTML);
  const ahead = st.indexOf('6:40'), past = st.indexOf('iss-history');
  ok(ahead > 0 && past > ahead && /<summary>Past opportunity<\/summary>/.test(st) && st.slice(past).includes('5:15'), 'the pass still ahead leads; the one already over folds into "Past opportunity" beneath it');
  /* 4. the layout: top-aligned columns, no full-height rule between them */
  const css = fs.readFileSync(path.join(root, 'assets/climate-report.css'), 'utf8'), last = (sel) => { const m = [...css.matchAll(new RegExp(sel.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&') + '\\s*\\{([^}]*)\\}', 'g'))]; return m.length ? m[m.length - 1][1] : ''; };
  ok(/align-items:\s*start/.test(last('.sky-columns')), 'the two columns sit at the top with their own heights');
  ok(/border-left:\s*0/.test(last('.sky-columns>.sky-group+.sky-group')), 'no full-height rule between the columns');
  console.log(`${n} skywatch ISS checks passed`);
})().catch((e) => { console.error(e.message); process.exit(1); });
