'use strict';
/* SYNTHETIC DATA ONLY. Daily Blend display pass (heads-up#76, Dec 8 feedback): one quiet disclosure per date
   with plain-language text instead of stacked "AM fog?", "AM vis↓", "Freeze?" and "G:20+" buttons. The flags
   themselves (assess) are unchanged; only how they are shown changes. */
const assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const C = require('../assets/ops-core.js'), I = require('../assets/impact-flags.js'), A = require('../assets/airport-visibility.js');
let n = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; }, ok = (c, m) => { assert.ok(c, m); n++; };
const H = 3600000, MILE = 1609.344, tz = 'America/New_York', day = '2026-11-06';
const ms = Array.from({ length: 24 }, (_, i) => C.time.toUtc(day + 'T' + String(i).padStart(2, '0') + ':00', tz));
const model = (ch = {}) => ({ h: Object.fromEntries(Object.entries({ temperature_2m: 50, dew_point_2m: 49, wind_speed_10m: 3, cloud_cover: 20, precipitation: 0, ...ch }).map(([k, v]) => [k, Array.isArray(v) ? v : ms.map(() => v)])) });
const cold = model({ temperature_2m: 30, dew_point_2m: 29 });
const site = (ap, m) => ({ ...ap, tz, ms, models: { gfs_hrrr: m } });
const E = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ui = I.mount({ O: { esc: E, fmtDay: x => 'Fri Nov 6' }, C });
const [CVG, LUK, HAO, MWO] = A.airports;

/* scenarios */
const S = {
  valley: { tz, ms, models: { gfs_hrrr: model({ visibility: 8.5 * MILE }) }, visibilityPoint: CVG, visibilitySites: [site(LUK, model({ visibility: MILE / 2 })), site(HAO, model({ visibility: 9 * MILE })), site(MWO, model({ visibility: 9 * MILE }))] },
  widespread: { tz, ms, models: { gfs_hrrr: model({ visibility: MILE / 4 }) }, visibilityPoint: CVG, visibilitySites: [LUK, HAO, MWO].map((a) => site(a, model({ visibility: MILE / 2 }))) },
  mixed: { tz, ms, models: { gfs_hrrr: model({ visibility: 8 * MILE }) }, visibilityPoint: CVG, visibilitySites: [site(LUK, model({ visibility: MILE / 2 })), site(HAO, model({ visibility: MILE, dew_point_2m: 40 })), site(MWO, model({ visibility: 9 * MILE }))] },
  rain: { tz, ms, models: { gfs_hrrr: model({ visibility: MILE / 2, precipitation: 0.2 }) }, visibilityPoint: CVG, visibilitySites: [LUK, HAO, MWO].map((a) => site(a, model({ visibility: MILE / 2, precipitation: 0.2 }))) },
  missing: { tz, ms, models: { gfs_hrrr: model({ visibility: null }) }, visibilityPoint: CVG, visibilitySites: [LUK, HAO, MWO].map((a) => ({ ...a, tz, ms: [], models: {} })) },
  siteVisNearbyFog: { tz, ms, models: { gfs_hrrr: model({ visibility: MILE, dew_point_2m: 40 }) }, visibilityPoint: CVG, visibilitySites: [site(LUK, model({ visibility: MILE / 2 })), site(HAO, model({ visibility: 9 * MILE }))] },
  coldfog: { tz, ms, models: { a: cold, b: cold, gfs_hrrr: model({ visibility: MILE / 2, temperature_2m: 31, dew_point_2m: 30 }) }, visibilityPoint: CVG, visibilitySites: [] },
};
const run = (d, gust = null, alerts = []) => I.assess(d, day, C, ms[0], gust, alerts);
const ALERT = { id: 'syn-1', status: 'Actual', messageType: 'Alert', event: 'Freeze Warning', effective: new Date(ms[0] - 6 * H).toISOString(), onset: new Date(ms[1]).toISOString(), ends: new Date(ms[9]).toISOString(), expires: new Date(ms[9]).toISOString(), headline: 'Synthetic freeze warning', description: 'Synthetic.' };

/* 1. flags are intact: assess() output is identical to main's copy for every scenario */
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'impact-main-')), f = path.join(tmp, 'impact-flags.js');
  let main = null;
  try { fs.writeFileSync(f, cp.execFileSync('git', ['show', 'origin/main:assets/impact-flags.js'], { cwd: path.join(__dirname, '..') })); main = require(f); } catch { /* no git history (e.g. shallow export): skip */ }
  if (!main) console.log('impact-disclosure: origin/main not available here; the assess-unchanged comparison was skipped');
  if (main) for (const [k, d] of Object.entries(S)) for (const g of [null, 19.9, 20, 22, 26, 41]) for (const al of [[], [ALERT]]) eq(main.assess(d, day, C, ms[0], g, al), run(d, g, al), `assess unchanged: ${k} gust=${g} alerts=${al.length}`);
}

/* 2. plain-language closed-row text */
const text = (flags) => I.plain(flags).map((x) => x.text);
eq(text(run(S.valley)), ['AM fog nearby'], 'CVG clear, Lunken qualifies: no airport code, says nearby');
eq(text(run(S.widespread)), ['AM fog'], 'fog at the selected point');
eq(text(run(S.mixed)), ['AM fog nearby'], 'fog at one site and low visibility at another merge into one cue');
eq(text(run(S.rain)), [], 'rain-obscured low visibility gives no fog cue');
eq(text(run(S.missing)), [], 'missing visibility is not a cue and not an all-clear');
eq(text(run(S.coldfog, 26)), ['AM fog', 'Freeze possible', 'Gusts 26 mph'], 'order: fog, cold, wind; model cold cues say possible');
eq(text(run(S.coldfog, 26, [ALERT])), ['Freeze Warning', 'AM fog', 'Gusts 26 mph'], 'NWS first and replaces the model freeze cue');
eq(I.plain(run(S.coldfog, 26, [ALERT]))[0].official, true);
{ const pointVis = { ...S.widespread, models: { gfs_hrrr: model({ visibility: MILE, dew_point_2m: 40 }) }, visibilitySites: [] };
  eq(text(run(pointVis)), ['Low AM visibility'], 'cause unresolved at the point'); }
{ const nearVis = { ...S.valley, visibilitySites: [site(HAO, model({ visibility: MILE, dew_point_2m: 40 }))] };
  eq(text(run(nearVis)), ['Low AM visibility nearby']); }
eq(text(run({ tz, ms, models: { a: model({ temperature_2m: 35, dew_point_2m: 34 }), b: model({ temperature_2m: 35, dew_point_2m: 34 }) } })), ['Frost possible']);
eq(text(run(S.missing, 29.6)), ['Gusts 30 mph'], 'gust rounds to the nearest mph, no band jargon');

/* 2b. mixed: the selected point has low visibility of uncertain cause, a nearby airport has fog. The site cue leads. */
{
  const flags = run(S.siteVisNearbyFog, 26);
  eq(flags.filter((f) => f.kind === 'fog').map((f) => f.signal).sort(), ['fog', 'visibility'], 'fixture: one fog flag (LUK) and one visibility flag (point)');
  eq(text(flags), ['Low AM visibility', 'AM fog nearby', 'Gusts 26 mph'], 'site cue first, nearby fog after it, never in its place');
  const html = ui.badges(day, flags);
  ok(/<span class="impact-item impact-fog">Low AM visibility<\/span>/.test(html), 'site cue is the first, always-visible item (phones too)');
  ok(/impact-item impact-fog impact-second">AM fog nearby</.test(html), 'nearby fog is the second item');
  const d = ui.details(day, flags, {}, tz, 12);
  eq((d.match(/Sustained visibility of 3 miles or less/g) || []).length, 1, 'details render the fog block once');
  ok(d.includes('<b>Low AM visibility · AM fog nearby</b>'), 'details heading names both cues');
  ok(d.includes('Fog ingredients with low visibility: LUK · Lunken Field') && d.includes('Low visibility, cause uncertain: CVG · '), 'details keep both sites apart');
  const [overview, evidence] = d.split('<details class="impact-source-details">');
  ok(overview.includes('Low visibility at CVG') && overview.includes('Fog possible nearby (LUK)') &&
    overview.indexOf('Low visibility at CVG') < overview.indexOf('Fog possible nearby (LUK)'), 'short expansion keeps the selected point ahead of nearby fog');
  ok(/<li><b>Low visibility at CVG<\/b> · .+AM<\/li>/.test(overview), 'short expansion gives the local model hours');
  ok(evidence.includes('Supporting forecast hours') && !overview.includes('Sustained visibility'), 'criteria and grids start behind a closed disclosure');
  ok(overview.includes('<p class="msg impact-caveat">Model guidance · local times · No flag is not an all-clear.</p>') && !evidence.includes('all-clear'), 'safety caveat is visible on first expansion, once');
  ok(evidence.includes('NWS tags are official point alerts; other flags are model guidance for investigation.'), 'source note stays in the details');
  // with fog at the point as well, nothing extra is added
  const both = { ...S.siteVisNearbyFog, models: { gfs_hrrr: model({ visibility: MILE / 2 }) } };
  eq(text(run(both)), ['AM fog']);
}

/* 3. closed row: one disclosure, no codes, no "?", no G: jargon, +N for extras */
for (const [k, d] of Object.entries(S)) for (const al of [[], [ALERT]]) {
  const flags = run(d, 41, al), html = ui.badges(day, flags);
  if (!flags.length) { eq(html, ''); continue; }
  eq((html.match(/<button/g) || []).length, 1, `${k}: exactly one control per date`);
  ok(!/\b(CVG|LUK|HAO|MWO)\b/.test(html), `${k}: no airport codes in the closed row`);
  ok(!html.includes('?') && !/G:\d/.test(html) && !html.includes('vis↓'), `${k}: no shorthand in the closed row`);
  ok(html.includes('aria-expanded="false"') && html.includes(`aria-controls="impact-${day}"`), `${k}: disclosure semantics`);
}
{
  const flags = run(S.coldfog, 41, [ALERT]), html = ui.badges(day, flags);
  ok(/<span class="impact-agency">NWS<\/span>/.test(html), 'NWS alert labelled NWS');
  ok(html.includes('impact-official'), 'NWS alert styled distinctly');
  ok(html.includes('class="impact-more impact-more-wide">+1<') && html.includes('class="impact-more impact-more-narrow">+2<'), '+N: two shown on wide screens, one on phones');
  ok(html.includes('aria-label="Heads-up for Fri Nov 6: NWS Freeze Warning, AM fog, Gusts 41 mph. Show details"'), 'accessible name lists every item');
  eq((ui.badges(day, run(S.missing, 41)).match(/impact-more/g) || []).length, 0, 'no +N for a single item');
}
{ // escaping in the closed row
  const html = ui.badges(day, [{ kind: 'freeze', origin: 'nws', label: '<b>x</b>', sources: [] }]);
  ok(html.includes('&lt;b&gt;x&lt;/b&gt;') && !html.includes('<b>x'), 'labels are escaped');
}

/* 4. expanded details keep the distinction and the evidence */
{
  const d = ui.details(day, run(S.mixed), {}, tz, 12);
  ok(d.includes('Fog ingredients with low visibility: LUK · Lunken Field'), 'fog site named in details');
  ok(d.includes('Low visibility, cause uncertain: HAO · Butler County Regional'), 'unresolved site named separately');
  eq((d.match(/Sustained visibility of 3 miles or less/g) || []).length, 1, 'merged: criteria shown once');
  ok(d.includes('class="impact-visibility"') && d.includes('impact-visibility-diagnostics'), 'per-airport evidence and full values kept');
  const w = ui.details(day, run(S.coldfog, 26, [ALERT]), { a: 'Model A', b: 'Model B' }, tz, 12);
  const overview = w.split('<details class="impact-source-details">')[0];
  ok(overview.includes('NWS Freeze Warning</b> · Ends') && overview.includes('Gusts 26 mph'), 'official alert and gust stay visible in the short expansion');
  ok(ui.details(day, run(S.missing, null, [ALERT]), {}, tz, 12).split('<details')[0].includes('<p class="msg impact-caveat">No flag is not an all-clear.</p>'), 'official-only expansion still shows the caveat, without the model note');
  ok(overview.includes('<p class="impact-official-text">Synthetic.</p>') && (w.match(/>Synthetic\.</g) || []).length === 1, 'NWS alert text is visible on first expansion, once');
  ok(w.includes('NWS Freeze Warning') && w.includes('Gusts 26 mph (blended peak)'), 'plain headings in details');
  ok(ui.details(day, run(S.coldfog, 26), {}, tz, 12).includes('<b>Freeze possible (model screen)</b>'), 'model freeze heading says possible');
  ok(w.includes('Upcoming blended peak hourly gust 26 mph') && !w.includes('10-mph bands'), 'gust details match the exact mph shown, no band wording');
}

/* 5. labels inside the flag objects are unchanged (the next-48-hours strip still reads them) */
eq(run(S.valley)[0].label, 'AM fog? · LUK'); eq(run(S.missing, 26)[0].label, 'G:20+');

console.log(`impact-disclosure: ${n} checks passed (synthetic data)`);

/* 6. Next 48 hours chips: same plain wording; which chips appear, their keys and time windows are identical to main */
{
  const N = require('../assets/next48-heads-up.js');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'next48-main-'));
  let mainN = null;
  try {
    fs.writeFileSync(path.join(tmp, 'impact-flags.js'), cp.execFileSync('git', ['show', 'origin/main:assets/impact-flags.js'], { cwd: path.join(__dirname, '..') }));
    fs.writeFileSync(path.join(tmp, 'next48-heads-up.js'), cp.execFileSync('git', ['show', 'origin/main:assets/next48-heads-up.js'], { cwd: path.join(__dirname, '..') }));
    mainN = require(path.join(tmp, 'next48-heads-up.js'));
  } catch { /* no git history */ }
  const strip = (items) => items.map(({ label, flag, ...rest }) => ({ ...rest, flag: flag && (({ label: _l, gust: _g, ...f }) => f)(flag) }));
  const now = ms[0];
  const cases = [];
  for (const [k, d] of Object.entries(S)) for (const g of [null, 19.9, 20, 26, 41]) for (const al of [[], [ALERT]]) {
    const flags = I.assess(d, day, C, now, g, al);
    const gusts = Number.isFinite(g) ? { [day]: { value: g, times: [ms[10], ms[11], ms[12]] } } : {};
    cases.push([`${k} gust=${g} alerts=${al.length}`, { data: { tz }, rows: [{ k: day }], impacts: new Map([[day, flags]]), gusts, C, now }]);
  }
  // gust hours at the edge of the 48-hour window
  cases.push(['window edge', { data: { tz }, rows: [{ k: day }, { k: '2026-11-08' }], impacts: new Map(), gusts: { '2026-11-08': { value: 30, times: [now + 46 * H, now + 47 * H, now + 48 * H] } }, C, now }]);
  if (!mainN) console.log('impact-disclosure: origin/main not available here; the Next 48 hours comparison was skipped');
  for (const [name, args] of cases) {
    const items = N.collect(args);
    if (mainN) eq(strip(items), strip(mainN.collect(args)), `next48 chips unchanged apart from wording: ${name}`);
    for (const it of items) ok(!it.label.includes('?') && !/G:\d/.test(it.label) && !/\b(CVG|LUK|HAO|MWO)\b/.test(it.label) && !it.label.includes('↓'), `plain chip label: ${it.label}`);
  }
  const labels = (args) => N.collect(args).map((i) => i.label);
  eq(labels(cases.find(([n]) => n === 'valley gust=41 alerts=0')[1]), ['Fog nearby', 'Gusts 41 mph']);
  eq(labels(cases.find(([n]) => n === 'widespread gust=null alerts=0')[1]), ['Fog']);
  // every chip opens non-empty details with a plain heading (the wind chip has no gust on main's flag shape)
  for (const [name, args] of cases) for (const it of N.collect(args)) {
    if (it.origin === 'record') continue;
    const html = ui.content(it.day, [it.flag], {}, tz, false);
    ok(/class="impact-explanation"><b>[^<]+<\/b>/.test(html), `chip details render: ${name} ${it.label}`);
  }
  eq(I.plain([{ kind: 'wind', label: 'G:20+', sources: [] }]).map((i) => i.text), ['Gusts'], 'a wind flag without a value still shows, without band jargon');
  eq(I.plain([{ kind: 'other', label: 'Something new', sources: [] }]).map((i) => i.text), ['Something new'], 'unknown kinds are never dropped');
}
console.log(`impact-disclosure: ${n} checks passed after the Next 48 hours checks (synthetic data)`);
