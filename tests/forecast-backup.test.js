'use strict';
/* The last good forecast as a backup (OpsData.fetchModel): a fresh answer is kept in this browser; when the same request
   later fails, the kept answer stands in for up to 12 hours, marked as a backup with its original time and age, never as
   current. Older than that, the source is missing (the page falls back to the NWS forecast). Synthetic responses only. */
const A = require('node:assert/strict');
const sim = require('./fixtures/source-sim.js');
function storage(limit = 1e9) {
  const m = new Map(); const size = () => [...m].reduce((a, [k, v]) => a + k.length + v.length, 0);
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { const old = m.get(k); m.set(k, String(v)); if (size() > limit) { if (old == null) m.delete(k); else m.set(k, old); const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; } },
    removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; }, _m: m };
}
const Data = require('../assets/ops-data.js');
const spec = { id: 'blend', base: 'https://api.open-meteo.com/v1/forecast', params: { temperature_unit: 'fahrenheit' }, days: 2, require: ['temperature_2m'],
  models: [{ id: 'gfs_seamless', name: 'GFS' }, { id: 'ecmwf_ifs025', name: 'ECMWF IFS' }], hourly: ['temperature_2m'], daily: [] };
const where = { lat: sim.VENUES.cmh.lat, lon: sim.VENUES.cmh.lon };
let mode = 'ok';
globalThis.fetch = async (url) => {
  const u = new URL(url);
  if (mode === 'abort') { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
  if (mode === 503 || (mode === 'gfs503' && u.searchParams.get('models') === 'gfs_seamless')) return new Response(JSON.stringify({ error: true, reason: 'The service is overloaded' }), { status: 503 });
  return new Response(JSON.stringify(sim.forecast(u, {})), { status: 200 });
};
let n = 0; const tests = []; const test = (name, f) => tests.push([name, f]);
const fresh = () => { globalThis.localStorage = storage(); mode = 'ok'; };
const t0 = Date.now;
test('a fresh answer is kept; when the same request fails (HTTP 503) the kept one stands in, named as a backup with its age', async () => {
  fresh(); const a = await Data.loadModels(spec, { ...where, backup: true }); A.equal(a.status.gfs_seamless, 'ok');
  mode = 'gfs503'; const b = await Data.loadModels(spec, { ...where, backup: true });
  A.equal(b.status.gfs_seamless, 'ok'); A.deepEqual(b.models.gfs_seamless.h.temperature_2m, a.models.gfs_seamless.h.temperature_2m, 'the backup carries the earlier values unchanged');
  const note = b.problems.find((p) => /GFS/.test(p));
  A.match(note, /^Backup · GFS: Open-Meteo answered HTTP 503; using its forecast retrieved .+ \(under 1 h old\)$/);
  A.ok(!b.problems.some((p) => /ECMWF/.test(p)), 'a model that loaded fresh is not called a backup');
});
test('a timeout also falls back to the kept answer', async () => {
  fresh(); await Data.loadModels(spec, { ...where, backup: true }); mode = 'abort';
  const b = await Data.loadModels(spec, { ...where, backup: true }); A.equal(b.status.gfs_seamless, 'ok'); A.ok(b.problems.every((p) => /^Backup · /.test(p)) && b.problems.length === 2);
});
test('a backup older than 12 hours is not used: the source counts as failed', async () => {
  fresh(); await Data.loadModels(spec, { ...where, backup: true }); mode = 503;
  Date.now = () => t0() + 13 * 3600e3;
  try { const b = await Data.loadModels(spec, { ...where, backup: true }); A.equal(b.status.gfs_seamless, 'failed'); A.equal(b.empty, true); } finally { Date.now = t0; }
});
test('between 1 and 12 hours old: used, with its age in hours', async () => {
  fresh(); await Data.loadModels(spec, { ...where, backup: true }); mode = 503;
  Date.now = () => t0() + 5.2 * 3600e3;
  try { const b = await Data.loadModels(spec, { ...where, backup: true }); A.equal(b.status.gfs_seamless, 'ok'); A.ok(b.problems.some((p) => /\(5 h old\)$/.test(p))); } finally { Date.now = t0; }
});
test('no browser storage: nothing kept, a failure stays a failure', async () => {
  globalThis.localStorage = undefined; mode = 'ok'; await Data.loadModels(spec, { ...where, backup: true }); mode = 503;
  const b = await Data.loadModels(spec, { ...where, backup: true }); A.equal(b.status.gfs_seamless, 'failed');
});
test('room is limited: the oldest backups go first, and other saved data is never removed', async () => {
  globalThis.localStorage = storage(9000); const st = globalThis.localStorage; mode = 'ok';
  st.setItem('beta_events_v2', 'x'.repeat(500));
  for (const lat of [39.1, 39.2, 39.3, 39.4, 39.5, 39.6]) await Data.loadModels({ ...spec, models: [spec.models[0]] }, { lat, lon: -84.5, backup: true });
  const keys = [...st._m.keys()].filter((k) => k.startsWith('ops_bk:'));
  A.ok(st.getItem('beta_events_v2'), "the planner's own data is untouched"); A.ok(keys.length >= 1 && keys.some((k) => k.includes('latitude=39.6')), 'the newest backup is kept');
});
(async () => {
  for (const [name, f] of tests) { try { await f(); n++; console.log('PASS ' + name); } catch (e) { console.log('FAIL ' + name + ' — ' + String(e.message || e).split('\n')[0]); process.exitCode = 1; } }
  console.log(process.exitCode ? 'forecast backup checks failed' : `ok - ${n} forecast backup checks passed`);
})();
