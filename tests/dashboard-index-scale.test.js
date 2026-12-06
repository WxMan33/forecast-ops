'use strict';
/* SYNTHETIC DATA ONLY, at production size. Row shapes, counts and value widths copy the real CVG archive at
   data commit 4d969cd4 (heads-up#76): about 6,400 primary hourly pairs per fully verified snapshot, about 700
   daily pairs per capture, 52 snapshots with hourly pairs and 49 with daily pairs. Every value is invented.

   Phase 1 runs the real writeDashboard on that volume and checks the index, the readers' inputs and that no
   file outside reports/ changes. Phase 2 adds simulated captures twice a day for a year (and a doubled-source
   case) through the same projection and the real fitIndex: the file never passes the budget, daily history is never
   pruned, and the run fails closed once the newest snapshot plus full daily history no longer fit.
   Writes tests/out/dashboard-scale-data/ and tests/out/dashboard-scale-trimmed.json for tests/verify-dashboard-scale-browser.py. */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const D = require('../verify/lib/dashboard'), V = require('../assets/verify-core'), loc = require('../verify/config/locations').CVG;
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const t0 = Date.parse('2026-10-15T17:00:00Z'), H = 3600e3;
let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const HOURLY_IDS = ['nws', 'ecmwf_ens', 'ecmwf_ifs025', 'ecmwf_aifs025_single', 'gefs', 'gem_seamless', 'gfs_hrrr', 'gfs_seamless', 'icon_seamless', 'jma_seamless', 'meteofrance_seamless', 'ncep_nbm_conus', 'ncep_rrfs_conus', 'rrfs_ens', 'ukmo_seamless', 'blend:synthetic-custom-v1'];
/* the page preselects the preferred blend, so the synthetic daily set includes that id (values still invented) */
const PREFERRED = 'blend:' + require('../verify/lib/util').Core.blend.PREFERRED.id;
const DAILY_IDS = HOURLY_IDS.concat([PREFERRED, 'blend:synthetic-b2', 'blend:synthetic-b3', 'blend:synthetic-b4', 'blend:synthetic-b5', 'blend:synthetic-b6', 'blend:synthetic-b7', 'blend:synthetic-b8', 'blend:synthetic-b9', 'blend:synthetic-b10']);
const capAt = (i) => { const t = t0 + Math.floor(i / 2) * 86400e3 + (i % 2 ? 6.5 * H : 0); return { t, localDate: new Date(t - 5 * H).toISOString().slice(0, 10), slot: i % 2 ? 'evening' : 'midday' }; };
const capId = (i) => { const c = capAt(i); return `${c.localDate}_${c.slot}`; };
/* observations are one value per valid hour or date, shared by every source, as in production */
/* raw pairs as score.js hands them to writeDashboard (hourly keeps obsMeasured/leadMin, which the index drops) */
function hourlyFor(i, mult = 1) {
  const c = capAt(i), out = [];
  for (let m = 0; m < mult; m++) for (const id of HOURLY_IDS) for (let h = 1; h <= 400; h++) {
    const valid = c.t + h * H;
    out.push({ captureId: capId(i), cls: 'primary', id: m ? id + '_x' + m : id, valid: new Date(valid).toISOString(), leadHours: +(h + 0.4).toFixed(1), slot: c.slot, v: +(40 + rnd() * 30).toFixed(1), o: 40 + (valid / H) % 30, normVersion: 'normalize-v4', obsMeasured: new Date(valid - 8 * 60e3).toISOString(), leadMin: +(h * 60 + 24.4).toFixed(1) });
  }
  return out;
}
function dailyFor(i) {
  const c = capAt(i), out = [];
  for (const id of DAILY_IDS) for (const target of ['tmax_clim', 'tmin_clim', 'precip_clim']) for (let lead = 0; lead < 9; lead++) {
    const date = new Date(Date.parse(c.localDate) + lead * 86400e3).toISOString().slice(0, 10), blend = id.startsWith('blend:');
    out.push({ track: blend ? 'blend' : 'source', captureId: capId(i), id: blend ? id.slice(6) : id, target, date, lead, leadHours: +(lead * 24 + 12.3).toFixed(1), slot: c.slot, cls: 'primary', v: target === 'precip_clim' ? +(rnd()).toFixed(3) : +(30 + rnd() * 40).toFixed(1), o: target === 'precip_clim' ? (Date.parse(date) / 864e5 % 7) / 10 : 30 + (Date.parse(date) / 864e5) % 40 + (target === 'tmax_clim' ? 10 : 0), normVersion: 'normalize-v4', obsStatus: 'revised', obsRevised: false, obsSrc: 'ACIS', flags: target === 'precip_clim' ? ['nws-prorated'] : [] });
  }
  return out.slice(0, 700);
}
const treeHash = (dir) => {
  const h = crypto.createHash('sha256'), walk = (d) => fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).forEach((e) => {
    const p = path.join(d, e.name), rel = path.relative(dir, p);
    if (rel === 'reports') return; if (e.isDirectory()) return walk(p); h.update(rel + '\0'); h.update(fs.readFileSync(p));
  }); walk(dir); return h.digest('hex');
};

/* ---------- Phase 1: real writeDashboard at production volume ---------- */
const NCAP = 52, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-scale-'));
const out = path.join(__dirname, 'out'); fs.mkdirSync(out, { recursive: true });
try {
  const caps = [];
  for (let i = 0; i < NCAP; i++) {
    const c = capAt(i), id = capId(i), rel = `normalized/CVG/${c.localDate.slice(0, 4)}/${id}.normalize-v4.json.gz`;
    fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), zlib.gzipSync(JSON.stringify({ version: 'normalize-v4', retrieval: { last: new Date(c.t + 4 * 60e3).toISOString() }, hourly: { t0: c.t, stepMs: H, n: 3, temperature_2m: Object.fromEntries(HOURLY_IDS.slice(0, 15).map((s) => [s, [50, 51, 52]])) }, sources: Object.fromEntries(HOURLY_IDS.slice(0, 15).map((s) => [s, { tmax_clim: { [c.localDate]: { v: 55 } } }])), sourceIssue: Object.fromEntries(HOURLY_IDS.slice(0, 15).map((s) => [s, { retrievedAt: new Date(c.t + 60e3).toISOString() }])) })));
    fs.mkdirSync(path.join(dir, 'raw', id), { recursive: true }); fs.writeFileSync(path.join(dir, 'raw', id, 'nws.json.gz'), zlib.gzipSync('synthetic raw ' + id));
    caps.push({ captureId: id, edition: id, localDate: c.localDate, slot: c.slot, trigger: 'scheduled', slotTarget: new Date(c.t).toISOString(), startedAt: new Date(c.t + 100).toISOString(), normalized: { path: rel }, sources: { nws: { status: 'ok' } } });
  }
  fs.mkdirSync(path.join(dir, 'captures')); fs.writeFileSync(path.join(dir, 'captures/CVG.jsonl'), caps.map((c) => JSON.stringify(c)).join('\n') + '\n');
  const hourly = []; for (let i = 0; i < NCAP; i++) hourly.push(...hourlyFor(i));
  const daily = []; for (let i = 3; i < NCAP; i++) daily.push(...dailyFor(i));
  const oldStyle = Buffer.byteLength(JSON.stringify({ dailyPairs: daily, hourlyPairs: hourly }, null, 1));
  const before = treeHash(dir), t = Date.now();
  const r = D.writeDashboard(dir, loc, { normVersion: 'normalize-v4', pairs: daily, hourlyPairs: hourly }, t0 + 40 * 86400e3);
  const ms = Date.now() - t, file = path.join(dir, 'reports/dashboard/index.json'), size = fs.statSync(file).size;
  const idx = JSON.parse(fs.readFileSync(file, 'utf8'));
  console.log(`phase 1: input ${hourly.length} hourly + ${daily.length} daily pairs; old-style pairs alone ${(oldStyle / 1e6).toFixed(1)} MB; new index.json ${(size / 1e6).toFixed(1)} MB in ${ms} ms; trimmed ${JSON.stringify(idx.trimmed)}`);
  ok(oldStyle > 100e6, 'the synthetic input reproduces the failure size (pairs alone over 100 MB the old way)');
  ok(size <= D.INDEX_BUDGET_BYTES + 1, 'production volume (every listed snapshot fully verified) fits the budget');
  ok(treeHash(dir) === before, 'raw captures, normalized evidence and captures/ are untouched');
  ok(idx.captures.length === 40 && idx.hourlyPairs.length === 40 * 16 * 400, 'hourly pairs for exactly the 40 listed snapshots');
  ok(idx.dailyPairs.length === daily.length, 'every daily pair kept');
  const newest = idx.captures[idx.captures.length - 1].captureId;
  ok(V.matched(idx.hourlyPairs, { members: ['nws', 'gfs_seamless'], captureId: newest }).n === 400, 'tracking panel input still matches');
  ok(V.matched(idx.dailyPairs.map((p) => p), { members: ['nws', 'gfs_seamless'], target: 'tmax_clim', lead: 1 }).n > 0, 'all-history daily input still matches');
  ok(fs.statSync(path.join(dir, 'reports/dashboard/scorecard.json')).size > 0 && Object.keys(idx.historyFiles).every((d) => fs.existsSync(path.join(dir, idx.historyFiles[d]))), 'scorecard and forecast-history files still written');
  /* for tests/verify-dashboard-scale-browser.py: the whole synthetic data folder, plus a copy of the index cut to a 30 MB budget */
  const keep = path.join(out, 'dashboard-scale-data'); fs.rmSync(keep, { recursive: true, force: true }); fs.cpSync(dir, keep, { recursive: true });
  const small = JSON.parse(fs.readFileSync(file, 'utf8')); fs.writeFileSync(path.join(out, 'dashboard-scale-trimmed.json'), D.fitIndex(small, 30e6) + '\n');
  ok(small.trimmed && small.trimmed.snapshots.length > 0 && small.captures.length === 40 - small.trimmed.snapshots.length && small.dailyPairs.length === daily.length, 'a 30 MB budget drops only older snapshots and keeps every daily pair');

  /* ---------- Phase 2: captures twice a day for a year, through the same projection and the real fitIndex ----------
     Daily history is never pruned, so the run must either fit or fail closed (throw before committing). */
  for (const [label, mult] of [['current sources', 1], ['double the sources', 2]]) {
    const base = { ...idx, hourlyPairs: [], dailyPairs: idx.dailyPairs.slice(), trimmed: undefined };
    let maxSize = 0, firstDrop = null, failAt = null, last = null; const strip = ({ obsMeasured, leadMin, ...p }) => p;
    const hourlyCache = new Map(), startedOf = new Map(); // newest 40 snapshots, fully verified (worst case)
    for (let i = NCAP; i < NCAP + 730; i++) {
      base.dailyPairs.push(...dailyFor(i).map((p) => ({ ...p, id: p.track === 'blend' ? 'blend:' + p.id : p.id })));
      hourlyCache.set(capId(i), hourlyFor(i, mult).map(strip)); startedOf.set(capId(i), new Date(capAt(i).t + 100).toISOString()); if (hourlyCache.size > 40) hourlyCache.delete(hourlyCache.keys().next().value);
      if ((i - NCAP) % 20 !== 19) continue; // checked every 10 days
      const snap = { ...base, captures: [...hourlyCache.keys()].map((id) => ({ captureId: id, startedAt: startedOf.get(id) })), hourlyPairs: [...hourlyCache.values()].flat(), dailyPairs: base.dailyPairs.slice() };
      const nDaily = snap.dailyPairs.length;
      let text;
      try { text = D.fitIndex(snap); } catch (e) {
        const minimal = Buffer.byteLength(JSON.stringify({ ...snap, captures: snap.captures.slice(-1), hourlyPairs: hourlyCache.get(capId(i)) }));
        ok(/only the newest snapshot and full daily history/.test(e.message) && minimal > D.INDEX_BUDGET_BYTES, `${label}: fails closed only when the newest snapshot plus full daily history no longer fit`);
        failAt = i - NCAP + 1; break;
      }
      const sz = Buffer.byteLength(text) + 1; maxSize = Math.max(maxSize, sz);
      if (snap.trimmed && firstDrop == null) firstDrop = i - NCAP + 1;
      last = { at: i - NCAP + 1, sz, listed: snap.captures.length };
      ok(sz <= D.INDEX_BUDGET_BYTES + 1, `${label}: capture ${i - NCAP + 1} fits (${sz})`);
      ok(snap.dailyPairs.length === nDaily, `${label}: daily history complete at capture ${i - NCAP + 1}`);
      ok(snap.captures.at(-1).captureId === capId(i) && snap.hourlyPairs.some((p) => p.captureId === capId(i)), `${label}: newest snapshot kept`);
      ok(snap.captures.every((c) => snap.hourlyPairs.some((p) => p.captureId === c.captureId)), `${label}: every listed snapshot still has its hourly pairs`);
    }
    console.log(`phase 2 (${label}): max ${(maxSize / 1e6).toFixed(1)} MB; oldest snapshots first dropped by capture ${firstDrop}; last fit at capture ${last.at} with ${last.listed} snapshots listed; ${failAt ? `fails closed by capture ${failAt} (about ${Math.round(failAt / 2)} days)` : 'fits all 730 captures'} (checked every 20)`);
    ok(maxSize <= D.INDEX_BUDGET_BYTES + 1 && D.INDEX_BUDGET_BYTES <= 100e6 - 20e6, `${label}: at least 20 MB under GitHub's limit whenever it writes`);
  }
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
console.log(`ok - ${n} production-size dashboard index checks passed (synthetic data)`);
