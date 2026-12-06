'use strict';
/* SYNTHETIC DATA ONLY: invented captures, bundles, observations, TV rows, run lines and climate files in a
   throwaway local git repository. Nothing here is a real forecast or observation, and nothing touches the
   network.

   heads-up#76 recovery: two scheduled captures (2026-12-05_evening, 2026-12-06_midday) failed to save and
   left artifacts built on the same base. A later scheduled run (2026-12-06_evening) then saved normally.
   Restoring the two artifacts afterwards must leave the archive as if they had saved on time:
   - every reader that takes "the last line" (report.js latest capture, last runs, TV per product; run.js
     previous TV record; climate-indices.js last saved file) still picks the true newest record;
   - scoring is unchanged except for the two restored captures' own cases;
   - a second restore is a no-op.
   It also shows that appending the restored lines at the end would break those readers. */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const R = require('../tools/restore-collector-attempt');
const U = require('../verify/lib/util'), SC = require('../verify/lib/score'), RP = require('../verify/lib/report'), CI = require('../verify/lib/climate-indices');
const NORM = require('../verify/lib/normalize'), LOC = require('../verify/config/locations').CVG;
let n = 0; const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; }, ok = (c, m) => { assert.ok(c, m); n++; };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-chrono-'));
const sh = (cwd, cmd, ...args) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const put = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
const L = (o) => JSON.stringify(o);
const NV = NORM.VERSION, PRODUCT = 'wkrc-7day', NOW = Date.parse('2026-12-10T12:00:00Z');

/* ---- one capture's worth of collector output (what its commit, or its failed-attempt archive, holds) ---- */
function capture(captureId, slot, slotTarget, startedAt, forecast) {
  const localDate = captureId.slice(0, 10), retr = new Date(Date.parse(startedAt) + 60e3).toISOString();
  const normalized = `normalized/CVG/2026/${captureId}.${NV}.json.gz`;
  const cap = { schema: 1, captureId, edition: captureId, slot, localDate, slotTarget, trigger: 'scheduled', startedAt, timeliness: { status: 'on_time', delayMin: 1 },
    outcome: 'ok', summary: { sourcesOk: 1, sourcesTotal: 1, failed: [] }, sources: { synthetic_src: { status: 'ok', retrievedAt: retr } }, normalized: { path: normalized } };
  const bundle = { version: NV, retrieval: { first: retr, last: retr }, sourceIssue: { synthetic_src: { retrievedAt: retr } },
    sources: { synthetic_src: { tmax_clim: { '2026-12-08': { v: forecast } } } }, official: {},
    blends: { synthetic_blend: { label: `blend made by ${captureId}`, configHash: captureId, requested: ['synthetic_src'], actual: ['synthetic_src'], missing: [], shares: { synthetic_src: 1 }, values: {} } } };
  const tv = { schema: 1, kind: 'tv-product', captureId, slot, slotTarget, timeliness: cap.timeliness, loc: 'CVG', station: 'SYN', product: PRODUCT, label: 'synthetic TV', status: 'ok',
    retrievedAt: retr, issuedAt: null, extractVersion: 'synthetic-1', evidence: [{ contentSha256: 'e-' + captureId }], days: [{ date: '2026-12-08', hi: forecast }] };
  const run = { at: new Date(Date.parse(startedAt) + 150e3).toISOString(), loc: 'CVG', job: 'collect', trigger: 'scheduled', captureId, outcome: 'ok', timeliness: cap.timeliness };
  return { cap, bundle, normalized, tv, run, retr, raw: `raw/CVG/2026-12/${captureId}/synthetic_src.json.gz` };
}
const obsRow = (key, seenAt, extra = {}) => ({ target: 'temp_hourly', time: Date.parse('2026-12-05T20:00:00Z') + (parseInt(key.slice(1), 36) % 50) * 3600e3, value: 40, src: 'METAR', status: 'preliminary', flags: [], obsAt: 1, key, seenAt, firstSeenAt: seenAt, sha: 'raw-' + seenAt, ...extra });
const climateRow = (at, sha, file) => ({ version: 'synthetic', id: 'oni', url: 'https://example.invalid/oni.txt', at, httpStatus: 200, bytes: 9, sha256: sha, newVersion: !!file, versionFirstRetrievedAt: at, ...(file ? { file: { path: file, sha256: sha } } : {}) });

const C0 = capture('2026-12-05_midday', 'midday', '2026-12-05T17:00:00.000Z', '2026-12-05T17:01:35.209Z', 50);
const C1 = capture('2026-12-05_evening', 'evening', '2026-12-06T04:30:00.000Z', '2026-12-06T04:32:40.000Z', 51);
const C2 = capture('2026-12-06_midday', 'midday', '2026-12-06T17:00:00.000Z', '2026-12-06T17:00:16.000Z', 52);
const C3 = capture('2026-12-06_evening', 'evening', '2026-12-07T04:30:00.000Z', '2026-12-07T04:30:20.000Z', 53);
const SHA_C = U.sha256(Buffer.from('synthetic c')); // the saved run's version; the next day's fetch returns the same text
const climFile = (day, sha) => `climate/raw/oni/${day}_${sha.slice(0, 12)}.txt`;

/* the streams each run appended to, per file */
const baseLines = {
  'captures/CVG.jsonl': [C0.cap], 'tv/CVG/2026-12.jsonl': [C0.tv], 'runs/2026-12.jsonl': [C0.run],
  'obs/CVG/2026-12.jsonl': [obsRow('k0', '2026-12-05T17:01:53Z')],
  'climate/retrievals/2026-12.jsonl': [climateRow('2026-12-05T04:33:44Z', 'a'.repeat(64), climFile('2026-12-05', 'a'.repeat(64)))],
};
/* failed run 1 (2026-12-05_evening) and failed run 2 (2026-12-06_midday): both started from the base.
   Run 2 re-saw observation kS that run 1 had already seen. Each saw a new climate version. */
const a1Lines = {
  'captures/CVG.jsonl': [C1.cap], 'tv/CVG/2026-12.jsonl': [C1.tv], 'runs/2026-12.jsonl': [C1.run],
  'obs/CVG/2026-12.jsonl': [obsRow('kA', '2026-12-06T04:33:00Z'), obsRow('kS', '2026-12-06T04:33:00Z')],
  'climate/retrievals/2026-12.jsonl': [climateRow('2026-12-06T04:33:10Z', 'b'.repeat(64), climFile('2026-12-06', 'b'.repeat(64)))],
};
const a2Lines = {
  'captures/CVG.jsonl': [C2.cap], 'tv/CVG/2026-12.jsonl': [C2.tv], 'runs/2026-12.jsonl': [C2.run],
  'obs/CVG/2026-12.jsonl': [obsRow('kS', '2026-12-06T17:01:00Z'), obsRow('kB', '2026-12-06T17:01:00Z')],
  'climate/retrievals/2026-12.jsonl': [climateRow('2026-12-06T17:01:10Z', 'b'.repeat(64), climFile('2026-12-06', 'b'.repeat(64)))],
};
/* the saved run (2026-12-06_evening) never had either failed run's lines: it re-saw kS and kB itself and
   saved a newer climate version; then an observe run on 2026-12-09 added the verifying observation */
const savedLines = {
  'captures/CVG.jsonl': [C3.cap], 'tv/CVG/2026-12.jsonl': [C3.tv], 'runs/2026-12.jsonl': [C3.run, { at: '2026-12-09T12:00:00.000Z', loc: 'CVG', job: 'observe', outcome: 'ok' }],
  'obs/CVG/2026-12.jsonl': [obsRow('kS', '2026-12-07T04:31:00Z'), obsRow('kB', '2026-12-07T04:31:00Z'), obsRow('kC', '2026-12-07T04:31:00Z'),
    { target: 'tmax_clim', date: '2026-12-08', value: 52, src: 'CLI', status: 'final', flags: [], key: 'kT', seenAt: '2026-12-09T12:00:00Z', firstSeenAt: '2026-12-09T12:00:00Z', sha: 'raw-cli' }],
  'climate/retrievals/2026-12.jsonl': [climateRow('2026-12-07T04:31:10Z', SHA_C, climFile('2026-12-07', SHA_C))],
};
const files = (c) => ({ [c.normalized]: U.gz(Buffer.from(JSON.stringify(c.bundle))), [c.raw]: 'synthetic raw ' + c.cap.captureId });
const text = (recs) => recs.map(L).join('\n') + '\n';
const concat = (...sets) => { const o = {}; sets.forEach((s) => Object.entries(s).forEach(([k, v]) => (o[k] = (o[k] || []).concat(v)))); return o; };

function repo(name) {
  const d = path.join(root, name); fs.mkdirSync(d);
  sh(d, 'git', 'init', '-q'); sh(d, 'git', 'config', 'user.email', 't@example.invalid'); sh(d, 'git', 'config', 'user.name', 'synthetic');
  return d;
}
const commit = (d, m) => { sh(d, 'git', 'add', '-A'); sh(d, 'git', 'commit', '-qm', m); return sh(d, 'git', 'rev-parse', 'HEAD').trim(); };
const writeLines = (d, sets) => Object.entries(sets).forEach(([rel, recs]) => put(d, rel, text(recs)));
const writeFiles = (d, fl) => Object.entries(fl).forEach(([rel, buf]) => put(d, rel, buf));
const climRaw = (d) => [['a', 'a'.repeat(64)], ['b', 'b'.repeat(64)], ['c', SHA_C]].forEach(([x, sha], i) => put(d, climFile(`2026-12-0${5 + i}`, sha), `synthetic ${x}`));

/* failed-attempt archive as the workflow builds it: staged paths at their new content on top of the base */
function archive(name, lineSet, fl) {
  const d = path.join(root, name); fs.mkdirSync(d);
  writeLines(d, concat(baseLines, lineSet)); writeFiles(d, fl);
  put(d, 'reports/dashboard/index.json', 'x'.repeat(2000));
  const rels = [...Object.keys(lineSet), ...Object.keys(fl), 'reports/dashboard/index.json'];
  const tar = path.join(root, name + '.tar.gz'); sh(d, 'tar', '-czf', tar, ...rels); return tar;
}

(async () => { try {
  /* the archive as it stands: base, then the saved run */
  const data = repo('data');
  writeLines(data, baseLines); writeFiles(data, files(C0)); climRaw(data);
  const base = commit(data, 'base: 2026-12-05_midday');
  writeLines(data, concat(baseLines, savedLines)); writeFiles(data, files(C3));
  commit(data, 'saved: 2026-12-06_evening');
  const t1 = archive('a1', a1Lines, files(C1)), t2 = archive('a2', a2Lines, files(C2));

  /* reference: the archive had both failed runs saved on time (each run sees the earlier ones) */
  const ref = repo('ref');
  const refObs = [obsRow('k0', '2026-12-05T17:01:53Z'), obsRow('kA', '2026-12-06T04:33:00Z'), obsRow('kS', '2026-12-06T04:33:00Z'), obsRow('kB', '2026-12-06T17:01:00Z'), obsRow('kC', '2026-12-07T04:31:00Z'), savedLines['obs/CVG/2026-12.jsonl'][3]];
  writeLines(ref, { ...concat(baseLines, a1Lines, a2Lines, savedLines), 'obs/CVG/2026-12.jsonl': refObs });
  [C0, C1, C2, C3].forEach((c) => writeFiles(ref, files(c))); climRaw(ref); commit(ref, 'reference');

  /* ---- restore both artifacts after the newer saved run ---- */
  const p = R.plan({ data, base, tars: [t1, t2] });
  const act = (rel) => p.actions.filter((x) => x.rel === rel).map((x) => x.action.split(' (')[0]);
  eq(act('captures/CVG.jsonl'), ['include: 1 new line(s)', 'include: 1 new line(s)', 'order: 2 of 2 added line(s) placed before later lines already in the checkout'], 'both captures go before the saved run');
  eq(act('obs/CVG/2026-12.jsonl'), ['include: 1 new line(s), 1 same record already there from another sighting', 'include: 0 new line(s), 2 same record already there from another sighting', 'order: 1 of 1 added line(s) placed before later lines already in the checkout'],
    'an observation the saved run re-saw is kept once; only kA is new');
  R.checkDisposable(data, base); R.apply(data, p.state); n++;

  const read = (d, rel) => U.readJSONL(path.join(d, rel));
  eq(read(data, 'captures/CVG.jsonl').map((c) => c.captureId), ['2026-12-05_midday', '2026-12-05_evening', '2026-12-06_midday', '2026-12-06_evening'], 'capture log in time order, restored under original IDs');
  for (const rel of Object.keys(baseLines)) {
    const field = R.TIME_FIELDS.find(([pre]) => rel.startsWith(pre))[1][0], ts = read(data, rel).map((r) => r[field]);
    eq(ts, ts.slice().sort(), `${rel} is in time order after the restore`);
  }
  eq(read(data, 'obs/CVG/2026-12.jsonl').map((r) => r.key), ['k0', 'kA', 'kS', 'kB', 'kC', 'kT'], 'no observation key twice');
  eq(read(data, 'obs/CVG/2026-12.jsonl').find((r) => r.key === 'kS').seenAt, '2026-12-07T04:31:00Z', 'the saved line is kept: nothing is made to look available earlier than the saved history shows');
  eq(read(data, 'tv/CVG/2026-12.jsonl').map((r) => r.captureId), [C0, C1, C2, C3].map((c) => c.cap.captureId));
  eq(fs.readFileSync(path.join(data, C1.normalized)).equals(files(C1)[C1.normalized]), true, 'bundle restored byte for byte');
  eq(fs.existsSync(path.join(data, 'reports/dashboard/index.json')), false, 'derived reports are not restored');

  /* ---- latest-capture readers: real report.js, real climate-indices.js, run.js's TV lookup ---- */
  const reportOf = (d) => { const res = SC.scoreAll(d, LOC, NOW, NV); RP.writeReports(d, LOC, res, NOW); return { res, idx: U.readJSON(path.join(d, 'reports/index.json')) }; };
  const got = reportOf(data), want = reportOf(ref);
  eq(got.idx.captures.map((c) => c.captureId).pop(), '2026-12-06_evening', 'reports/index.json: newest capture listed last');
  eq(got.idx.latestBlendInfo.synthetic_blend.label, 'blend made by 2026-12-06_evening', 'latest blend info comes from the newest capture');
  eq(got.idx.lastRuns.collect.captureId, '2026-12-06_evening', 'last collect run is the saved run');
  eq(got.idx.tvLatest.map((t) => [t.product, t.captureId]), [[PRODUCT, '2026-12-06_evening']], 'latest TV per product is the newest capture');
  const strip = (i) => ({ ...i, at: null, health: { ...i.health, slots: i.health.slots.map((s) => ({ ...s })) } });
  eq(strip(got.idx), strip(want.idx), 'reports/index.json equals the one an on-time archive would produce');
  /* run.js:73-74 (inline in the collector): the previous ok TV record per product, for unchangedSince */
  const prevTV = (d) => { const prev = {}; U.readJSONLDir(path.join(d, 'tv', 'CVG')).forEach((r) => { if (r.status === 'ok') prev[r.product] = r; }); return prev; };
  eq(prevTV(data)[PRODUCT].captureId, '2026-12-06_evening', 'the next capture compares TV evidence with the newest record');
  /* climate-indices.js run(): the next day's retrieval compares with the last saved version */
  const fetchSame = async () => ({ ok: true, status: 200, retrievedAt: '2026-12-10T04:30:00.000Z', buf: Buffer.from('synthetic c'), text: 'synthetic c' });
  const climOut = (d) => CI.run(d, NOW, { fetchRaw: fetchSame, list: [{ id: 'oni', url: 'https://example.invalid/oni.txt', format: 'none' }] });

  /* ---- scoring: only the restored captures' own cases change, and they match the on-time archive ---- */
  const pairKey = (p) => [p.captureId, p.track, p.id, p.target, p.date, p.cls, p.v, p.o].join('|');
  eq(got.res.pairs.map(pairKey).sort(), want.res.pairs.map(pairKey).sort(), 'scored pairs equal the on-time archive');
  eq(got.res.summary, want.res.summary, 'score summary equals the on-time archive');
  ok(got.res.pairs.some((p) => p.captureId === '2026-12-05_evening') && got.res.pairs.some((p) => p.captureId === '2026-12-06_midday'), 'both restored captures are scored');
  eq(got.res.pairs.filter((p) => p.target === 'tmax_clim' && p.track === 'source').map((p) => [p.captureId, p.cls]).sort(),
    [['2026-12-05_evening', 'primary'], ['2026-12-05_midday', 'primary'], ['2026-12-06_evening', 'primary'], ['2026-12-06_midday', 'primary']], 'each capture scored once as its own edition');

  /* ---- a second restore is a no-op ---- */
  const before = sh(data, 'git', 'status', '--porcelain'); commit(data, 'restored');
  const snap = (d) => Object.keys(baseLines).map((rel) => fs.readFileSync(path.join(d, rel), 'utf8')).join('\0');
  const s0 = snap(data), p2 = R.plan({ data, base, tars: [t1, t2] });
  eq(p2.actions.filter((x) => /new line|^include: add|^order/.test(x.action) && !/^include: 0 new line/.test(x.action)), [], 'second plan adds nothing');
  R.apply(data, p2.state);
  eq(snap(data), s0, 'second apply leaves every stream byte-identical'); eq(sh(data, 'git', 'status', '--porcelain'), '', 'and the checkout clean');
  ok(before.length > 0);

  { const c = await climOut(data);
    eq(c.results[0].status, 'unchanged', 'climate: same content as the last saved version (the saved run\'s), not a new version');
    eq(read(data, 'climate/retrievals/2026-12.jsonl').pop().sameAs, climFile('2026-12-07', SHA_C), 'compared with the newest saved file');

    /* ---- what plain appending would have done (why the restore places lines in time order) ---- */
    const bad = repo('appended');
    writeLines(bad, concat(baseLines, savedLines, { ...a1Lines, 'obs/CVG/2026-12.jsonl': [obsRow('kA', '2026-12-06T04:33:00Z')] }, { ...a2Lines, 'obs/CVG/2026-12.jsonl': [] }));
    [C0, C1, C2, C3].forEach((x) => writeFiles(bad, files(x))); climRaw(bad); commit(bad, 'appended');
    const b = reportOf(bad);
    eq(b.idx.latestBlendInfo.synthetic_blend.label, 'blend made by 2026-12-06_midday', 'appended: latest blend info would come from a restored, older capture');
    eq(b.idx.tvLatest[0].captureId, '2026-12-06_midday', 'appended: latest TV would be an older capture');
    eq(b.idx.lastRuns.collect.captureId, '2026-12-06_midday', 'appended: last collect run would be an older run');
    eq(prevTV(bad)[PRODUCT].captureId, '2026-12-06_midday', 'appended: the next capture would compare TV with an older record');
    const bc = await climOut(bad);
    eq(bc.results[0].status, 'new version saved', 'appended: climate would save a duplicate version (it compares with an older file)');
    eq(b.res.pairs.map(pairKey).sort(), want.res.pairs.map(pairKey).sort(), 'scoring itself does not depend on line order');
  }
} finally { fs.rmSync(root, { recursive: true, force: true }); }
console.log(`ok - ${n} restore chronology checks passed (synthetic data)`);
})().catch((e) => { console.error(e); process.exit(1); });
