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
let idx0;
const snapBytes = Buffer.byteLength(JSON.stringify(mk().hourlyPairs.filter((p) => p.captureId === 'c1')));

{ // fits: nothing removed, trimmed is null, output is one compact line
  const idx = mk(), text = D.fitIndex(idx, full + 1000);
  eq(idx.trimmed, null, 'no trimming when it fits');
  eq(idx.hourlyPairs.length, 150); eq(idx.dailyPairs.length, 80); eq(idx.captures.length, 3);
  ok(!text.includes('\n'), 'compact, single line');
}
{ // slightly over: the OLDEST snapshot goes, pairs and listing together; daily untouched
  const idx = mk(), budget = full - Math.floor(snapBytes / 2), text = D.fitIndex(idx, budget);
  ok(Buffer.byteLength(text) <= budget, 'fits the budget');
  eq(idx.trimmed.snapshots, ['c1'], 'oldest by startedAt is dropped first');
  eq(idx.trimmed.hourlyRows, 50); eq(idx.trimmed.dailyRows, 0);
  eq(idx.captures.map((c) => c.captureId).sort(), ['c2', 'c3'], 'a dropped snapshot is no longer listed, so the reader cannot show it half-empty');
  ok(idx.hourlyPairs.every((p) => p.captureId !== 'c1'));
  eq(idx.dailyPairs.length, 80, 'daily history kept in full');
  eq(JSON.parse(text).trimmed.snapshots, ['c1'], 'the drop is recorded in the written index');
}
{ // far over: every snapshot but the newest goes; daily still complete
  const daily = Buffer.byteLength(JSON.stringify(mk().dailyPairs)), budget = full - 2 * snapBytes + 300, text = D.fitIndex(idx0 = mk(), budget);
  ok(Buffer.byteLength(text) <= budget, 'fits the budget');
  eq(idx0.trimmed.snapshots, ['c1', 'c2'], 'oldest first');
  eq(idx0.captures.map((c) => c.captureId), ['c3']); eq(idx0.dailyPairs.length, 80, 'daily never pruned');
  ok(daily > 0);
}
{ // newest snapshot + full daily history over budget: fail closed instead of pruning daily or writing too much
  const floor = Buffer.byteLength(JSON.stringify({ ...mk(), captures: [caps[2]], hourlyPairs: mk().hourlyPairs.filter((p) => p.captureId === 'c3') }));
  assert.throws(() => D.fitIndex(mk(), floor - 50), /only the newest snapshot and full daily history/, 'fails closed'); n++;
  for (let b = floor + 300; b <= full + 50; b += 211) { // every budget in between fits, never touching daily
    const idx = mk(), text = D.fitIndex(idx, b);
    ok(Buffer.byteLength(text) <= b, `fits budget ${b}`);
    eq(idx.dailyPairs.length, 80, `daily intact at ${b}`);
    ok(idx.captures.some((c) => c.captureId === 'c3') && idx.hourlyPairs.some((p) => p.captureId === 'c3'), `newest snapshot kept at ${b}`);
    eq(idx.captures.length + (idx.trimmed ? idx.trimmed.snapshots.length : 0), 3, `every snapshot listed or recorded at ${b}`);
  }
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
  ok(idx2.trimmed && idx2.trimmed.snapshots[0] === idx.captures[0].captureId, 'oldest listed snapshot dropped first');
  ok(idx2.captures.length === 40 - idx2.trimmed.snapshots.length && !idx2.captures.some((c) => idx2.trimmed.snapshots.includes(c.captureId)), 'dropped snapshots are not listed');
  ok(idx2.hourlyPairs.some((p) => p.captureId === cap.captureId), 'newest snapshot kept');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
console.log(`ok - ${n} dashboard index budget checks passed (synthetic data)`);
