'use strict';
/* SYNTHETIC DATA ONLY: every capture, pair and value below is invented to exercise the size rules of
   reports/dashboard/index.json. None of it is a real forecast or observation. */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
const D = require('../lib/dashboard'), V = require('../../assets/verify-core');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; }, eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };

ok(D.INDEX_BUDGET_BYTES <= 80000000, 'budget leaves at least 20 MB under the 100 MB GitHub limit');

/* --- fitIndex on a synthetic index --- */
const caps = ['c1', 'c2', 'c3'].map((id, i) => ({ captureId: id, startedAt: `2026-11-0${i + 1}T17:00:00Z` }));
const mk = () => ({
  captures: caps.slice().reverse(), // order in the file must not matter; startedAt decides "oldest"
  hourlyPairs: caps.flatMap((c) => Array.from({ length: 50 }, (_, h) => ({ captureId: c.captureId, id: 'synthetic_src', valid: `2026-11-05T${String(h % 24).padStart(2, '0')}:00:00Z`, v: h, o: h + 1 }))),
  dailyPairs: ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04'].flatMap((date) => Array.from({ length: 20 }, (_, k) => ({ captureId: 'c3', id: 'synthetic_src', date, target: 'tmax_clim', v: k, o: k }))),
});
const full = Buffer.byteLength(JSON.stringify(mk()));

{ // fits: nothing removed, trimmed is null, output is one compact line
  const idx = mk(), text = D.fitIndex(idx, full + 1000);
  eq(idx.trimmed, null, 'no trimming when it fits');
  eq(idx.hourlyPairs.length, 150); eq(idx.dailyPairs.length, 80);
  ok(!text.includes('\n'), 'compact, single line');
}
const hourBytes = Buffer.byteLength(JSON.stringify(mk().hourlyPairs.filter((p) => p.captureId === 'c1')));
{ // slightly over: only the OLDEST snapshot's hourly pairs go, daily is untouched
  const idx = mk(), budget = full - Math.floor(hourBytes / 2), text = D.fitIndex(idx, budget);
  ok(Buffer.byteLength(text) <= budget, 'fits the budget');
  eq(idx.trimmed.hourlySnapshots, ['c1'], 'oldest by startedAt is trimmed first');
  eq(idx.trimmed.hourlyRows, 50);
  eq(idx.dailyPairs.length, 80, 'daily pairs kept while hourly trimming suffices');
  eq(idx.trimmed.dailyRows, 0); eq(idx.trimmed.dailyThrough, null);
  ok(idx.hourlyPairs.every((p) => p.captureId !== 'c1'));
  eq(JSON.parse(text).trimmed.hourlySnapshots, ['c1'], 'the trim is recorded in the written index');
}
const dateBytes = Buffer.byteLength(JSON.stringify(mk().dailyPairs.filter((p) => p.date === '2026-10-01')));
for (const [label, floors, expectKeptDates] of [['default floors', undefined, ['2026-10-02', '2026-10-03', '2026-10-04']], ['hourlyFloor 1, dailyFloorDays 2', { hourlyFloor: 1, dailyFloorDays: 2 }, ['2026-10-03', '2026-10-04']]]) {
  // far over: older snapshots go first, then the oldest dates; the newest snapshot and the newest dates stay
  const idx = mk(), budget = full - 2 * hourBytes - dateBytes + 300, text = D.fitIndex(idx, budget, floors); // +300: room for the trimmed record (about 180 B)
  ok(Buffer.byteLength(text) <= budget, `${label}: fits the budget`);
  eq(idx.trimmed.hourlySnapshots, ['c1', 'c2'], `${label}: older snapshots trimmed oldest first`);
  ok(idx.hourlyPairs.length === 50 && idx.hourlyPairs.every((p) => p.captureId === 'c3'), `${label}: newest snapshot kept`);
  ok(idx.trimmed.dailyRows > 0 && idx.trimmed.dailyRows % 20 === 0, `${label}: whole dates are dropped`);
  const kept = [...new Set(idx.dailyPairs.map((p) => p.date))].sort();
  ok(expectKeptDates.every((d) => kept.includes(d)), `${label}: newest dates kept (${kept})`);
  ok(kept.every((d) => d > idx.trimmed.dailyThrough), `${label}: only dates at or before dailyThrough are gone`);
  eq(idx.trimmed.dailyRows + idx.dailyPairs.length, 80, `${label}: every daily row is either kept or counted`);
  eq(idx.captures.length, 3, `${label}: captures are never trimmed`);
}
{ // with floors 1 and 1: snapshots c1,c2, then dates oldest first (the newest date last), and the newest snapshot last of all
  const idx = mk(), budget = Buffer.byteLength(JSON.stringify({ ...mk(), hourlyPairs: mk().hourlyPairs.filter((p) => p.captureId === 'c3'), dailyPairs: [] })) + 900;
  const text = D.fitIndex(idx, budget, { hourlyFloor: 1, dailyFloorDays: 1 });
  ok(Buffer.byteLength(text) <= budget, 'fits');
  eq(idx.trimmed.hourlySnapshots, ['c1', 'c2'], 'the newest snapshot outlasts every daily date');
  eq(idx.dailyPairs.length, 0); eq(idx.trimmed.dailyThrough, '2026-10-04');
}
{ // every budget from tiny to full: either fits or fails closed
  const floor = Buffer.byteLength(JSON.stringify({ ...mk(), hourlyPairs: [], dailyPairs: [] }));
  for (let b = floor + 400; b <= full + 50; b += 397) {
    const idx = mk(), text = D.fitIndex(idx, b);
    ok(Buffer.byteLength(text) <= b, `fits budget ${b}`);
    eq(idx.trimmed ? idx.trimmed.hourlyRows + idx.hourlyPairs.length : idx.hourlyPairs.length, 150, `hourly rows accounted at ${b}`);
  }
  assert.throws(() => D.fitIndex(mk(), floor - 1), /without any pairs/, 'fails closed when even an empty index is too big'); n++;
}

/* --- writeDashboard end to end on synthetic captures --- */
const loc = require('../config/locations').CVG, t0 = Date.parse('2026-10-01T17:00:00Z');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-budget-'));
try {
  fs.mkdirSync(path.join(dir, 'captures'), { recursive: true });
  const all = Array.from({ length: 42 }, (_, i) => {
    const t = t0 + i * 86400e3, localDate = new Date(t).toISOString().slice(0, 10), captureId = localDate + '_midday';
    const rel = `normalized/CVG/2026/${captureId}.normalize-v4.json.gz`;
    fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), zlib.gzipSync(JSON.stringify({ version: 'normalize-v4', retrieval: { last: new Date(t + 1000).toISOString() }, hourly: { t0: t, stepMs: 3600e3, n: 2, temperature_2m: { nws: [50, 51] } }, sources: { nws: {} }, sourceIssue: { nws: { retrievedAt: new Date(t + 500).toISOString() } } })));
    return { captureId, edition: captureId, localDate, slot: 'midday', trigger: 'scheduled', slotTarget: new Date(t).toISOString(), startedAt: new Date(t + 100).toISOString(), normalized: { path: rel } };
  });
  fs.writeFileSync(path.join(dir, 'captures/CVG.jsonl'), all.map((c) => JSON.stringify(c)).join('\n') + '\n');
  const hourly = all.flatMap((c, i) => [0, 1].flatMap((h) => ['nws', 'synthetic_b'].map((id) => ({ captureId: c.captureId, cls: 'primary', id, valid: new Date(t0 + i * 86400e3 + (6 + h) * 3600e3).toISOString(), leadHours: 6 + h, slot: 'midday', v: 50 + h, o: 50, normVersion: 'normalize-v4', obsMeasured: 'x', leadMin: 360 }))));
  const read = () => fs.readFileSync(path.join(dir, 'reports/dashboard/index.json'), 'utf8');

  const r = D.writeDashboard(dir, loc, { normVersion: 'normalize-v4', pairs: [], hourlyPairs: hourly }, t0 + 50 * 86400e3);
  const raw = read(), idx = JSON.parse(raw);
  eq(raw.split('\n').length, 2, 'index.json is one compact line plus a newline');
  eq(r.indexBytes, Buffer.byteLength(raw), 'reported size is the written size');
  eq(idx.captures.length, 40, 'the dashboard lists the 40 newest snapshots');
  const listed = new Set(idx.captures.map((c) => c.captureId));
  ok(idx.hourlyPairs.length === 40 * 4 && idx.hourlyPairs.every((p) => listed.has(p.captureId)), 'hourly pairs only for listed snapshots');
  ok(!listed.has(all[0].captureId) && !idx.hourlyPairs.some((p) => p.captureId === all[0].captureId), 'unlisted snapshots carry no hourly pairs');
  ok(idx.hourlyPairs.every((p) => !('obsMeasured' in p) && !('leadMin' in p)), 'unused fields dropped');
  eq(idx.trimmed, null, 'nothing trimmed under the default budget');
  const cap = idx.captures[idx.captures.length - 1];
  eq(V.matched(idx.hourlyPairs, { members: ['nws', 'synthetic_b'], captureId: cap.captureId }).n, 2, 'tracking panel still matches the newest snapshot');

  const before = Buffer.byteLength(raw), budget = before - 600;
  const r2 = D.writeDashboard(dir, loc, { normVersion: 'normalize-v4', pairs: [], hourlyPairs: hourly }, t0 + 50 * 86400e3, [], { indexBudget: budget });
  const idx2 = JSON.parse(read());
  ok(r2.indexBytes <= budget + 1, 'written file respects an injected budget');
  ok(idx2.trimmed && idx2.trimmed.hourlySnapshots[0] === idx.captures[0].captureId, 'oldest listed snapshot trimmed first');
  ok(idx2.hourlyPairs.some((p) => p.captureId === cap.captureId), 'newest snapshot kept');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
console.log(`ok - ${n} dashboard index budget checks passed (synthetic data)`);
