'use strict';
/* SYNTHETIC DATA ONLY: a throwaway local git repository and invented archives stand in for the data
   repository and the collector's failed-attempt artifacts. No network, no real data. */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const R = require('../tools/restore-collector-attempt');
let n = 0; const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; }, throws = (f, re, m) => { assert.throws(f, re, m); n++; };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-test-'));
const sh = (cwd, cmd, ...args) => execFileSync(cmd, args, { cwd, encoding: 'utf8' });
const put = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
const J = (o) => JSON.stringify(o) + '\n';
try {
  const data = path.join(root, 'data'); fs.mkdirSync(data);
  sh(data, 'git', 'init', '-q'); sh(data, 'git', 'config', 'user.email', 't@example.invalid'); sh(data, 'git', 'config', 'user.name', 'synthetic');
  const caps0 = J({ captureId: 'c0', startedAt: '2026-12-01T17:00:00Z' }), obs0 = J({ key: 'k0', v: 1, seenAt: '2026-12-01T17:01:00Z' }), push0 = J({ source: 'push-event', id: 'run:1:a', recordedAt: '2026-12-01T17:01:00Z' });
  put(data, 'captures/CVG.jsonl', caps0); put(data, 'obs/CVG/2026-12.jsonl', obs0); put(data, 'receipts/pushes.jsonl', push0);
  put(data, 'reports/dashboard/index.json', '{"old":1}');
  sh(data, 'git', 'add', '-A'); sh(data, 'git', 'commit', '-qm', 'base');
  const base = sh(data, 'git', 'rev-parse', 'HEAD').trim();

  /* an archive as the workflow builds it: the staged paths at their new content */
  const mkTar = (name, files) => {
    const dir = path.join(root, name); fs.mkdirSync(dir);
    for (const [rel, text] of Object.entries(files)) put(dir, rel, text);
    const tar = path.join(root, name + '.tar.gz'); sh(dir, 'tar', '-czf', tar, ...Object.keys(files)); return tar;
  };
  const a1 = mkTar('a1', {
    'captures/CVG.jsonl': caps0 + J({ captureId: 'c1', startedAt: '2026-12-02T17:00:00Z' }),
    'obs/CVG/2026-12.jsonl': obs0 + J({ key: 'k1', v: 2, seenAt: '2026-12-02T17:01:00Z' }) + J({ key: 'k2', v: 3, seenAt: '2026-12-02T17:01:00Z' }),
    'receipts/pushes.jsonl': push0 + J({ source: 'push-event', id: 'run:2:b', recordedAt: '2026-12-02T17:01:00Z' }),
    'raw/CVG/2026-12/c1/nws.json.gz': 'raw-c1',
    'evidence/ab/abc.json': 'ev1',
    'reports/dashboard/index.json': 'x'.repeat(1000),
  });
  const a2 = mkTar('a2', { // a later failed run, also built on the same base
    'captures/CVG.jsonl': caps0 + J({ captureId: 'c2', startedAt: '2026-12-03T17:00:00Z' }),
    'obs/CVG/2026-12.jsonl': obs0 + J({ key: 'k2', v: 3, seenAt: '2026-12-02T17:01:00Z' }) + J({ key: 'k3', v: 4, seenAt: '2026-12-03T17:01:00Z' }),
    'evidence/ab/abc.json': 'ev1',
    'raw/CVG/2026-12/c2/nws.json.gz': 'raw-c2',
  });

  /* dry run writes nothing */
  const p = R.plan({ data, base, tars: [a1, a2] });
  eq(sh(data, 'git', 'status', '--porcelain'), '', 'planning writes nothing');
  eq(p.actions.find((x) => x.rel === 'reports/dashboard/index.json').action, 'exclude: derived report, rebuilt by the next scheduled run');
  eq(p.actions.filter((x) => x.rel === 'obs/CVG/2026-12.jsonl' && x.action.startsWith('include')).map((x) => x.action.split(' (')[0]), ['include: 2 new line(s)', 'include: 1 new line(s), 1 already present']);

  /* a run that already succeeded after the failures re-collected k1: it must not be duplicated */
  fs.appendFileSync(path.join(data, 'obs/CVG/2026-12.jsonl'), J({ key: 'k1', v: 2, seenAt: '2026-12-02T17:01:00Z' }));
  const p2 = R.plan({ data, base, tars: [a1, a2] }); R.apply(data, p2.state);
  eq(fs.readFileSync(path.join(data, 'captures/CVG.jsonl'), 'utf8'), caps0 + J({ captureId: 'c1', startedAt: '2026-12-02T17:00:00Z' }) + J({ captureId: 'c2', startedAt: '2026-12-03T17:00:00Z' }), 'captures in run order');
  eq(fs.readFileSync(path.join(data, 'obs/CVG/2026-12.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).key), ['k0', 'k1', 'k2', 'k3'], 'no duplicate observation keys');
  eq(fs.readFileSync(path.join(data, 'receipts/pushes.jsonl'), 'utf8').trim().split('\n').length, 2);
  eq(fs.readFileSync(path.join(data, 'raw/CVG/2026-12/c2/nws.json.gz'), 'utf8'), 'raw-c2');
  eq(fs.readFileSync(path.join(data, 'reports/dashboard/index.json'), 'utf8'), '{"old":1}', 'reports untouched');
  /* running it again is a no-op */
  const p3 = R.plan({ data, base, tars: [a1, a2] });
  eq(p3.actions.filter((x) => x.action.startsWith('include: add')).length, 0, 'second run adds no files');
  eq(p3.actions.filter((x) => /^include: [1-9]\d* new line/.test(x.action)).length, 0, 'second run adds no lines');

  /* fail closed */
  const bad1 = mkTar('bad1', { 'captures/CVG.jsonl': J({ captureId: 'zz', startedAt: '2026-12-04T17:00:00Z' }) });
  throws(() => R.plan({ data, base, tars: [bad1] }), /not the base copy plus appended lines/, 'rewritten history is refused');
  const bad2 = mkTar('bad2', { 'raw/CVG/2026-12/c1/nws.json.gz': 'different' });
  throws(() => R.plan({ data, base, tars: [bad2] }), /different content/, 'existing file with other bytes is refused');
  const bad3 = mkTar('bad3', { 'evidence/x/y.json': 'one' }), bad4 = mkTar('bad4', { 'evidence/x/y.json': 'two' });
  throws(() => R.plan({ data, base, tars: [bad3, bad4] }), /two archives disagree/);
  fs.mkdirSync(path.join(root, 'bad5')); fs.symlinkSync('/etc/passwd', path.join(root, 'bad5', 'link'));
  const bad5 = path.join(root, 'bad5.tar.gz'); sh(path.join(root, 'bad5'), 'tar', '-czf', bad5, 'link');
  throws(() => R.plan({ data, base, tars: [bad5] }), /only regular files/, 'links are refused');
  fs.mkdirSync(path.join(root, 'bad6', 'sub'), { recursive: true }); fs.writeFileSync(path.join(root, 'bad6', 'esc'), 'x');
  const bad6 = path.join(root, 'bad6.tar.gz'); sh(path.join(root, 'bad6', 'sub'), 'tar', '-P', '-czf', bad6, '../esc'); // -P keeps the ".."
  throws(() => R.plan({ data, base, tars: [bad6] }), /unsafe path/, 'paths outside the checkout are refused');
  throws(() => R.plan({ data, base: base.slice(0, 8), tars: [a1] }), /full commit SHA/);
  const before = sh(data, 'git', 'status', '--porcelain');
  throws(() => R.plan({ data, base, tars: [a1, bad2] }), /disagree/, 'one bad archive blocks the whole set');
  eq(sh(data, 'git', 'status', '--porcelain'), before, 'a refused plan writes nothing');

  /* ---- one artifact as GitHub serves it: integrity, provenance, original capture ID, no duplicate on retry ---- */
  const data2 = path.join(root, 'data2'); fs.mkdirSync(data2);
  sh(data2, 'git', 'init', '-q'); sh(data2, 'git', 'config', 'user.email', 't@example.invalid'); sh(data2, 'git', 'config', 'user.name', 'synthetic');
  const prior = J({ captureId: '2026-12-05_midday', startedAt: '2026-12-05T17:00:16Z' });
  put(data2, 'captures/CVG.jsonl', prior); put(data2, 'obs/CVG/2026-12.jsonl', obs0); put(data2, 'reports/dashboard/index.json', '{}');
  sh(data2, 'git', 'add', '-A'); sh(data2, 'git', 'commit', '-qm', 'base'); const base2 = sh(data2, 'git', 'rev-parse', 'HEAD').trim();
  const evening = { captureId: '2026-12-05_evening', localDate: '2026-12-05', slot: 'evening', trigger: 'scheduled', startedAt: '2026-12-06T04:32:40Z', normalized: { path: 'normalized/CVG/2026/2026-12-05_evening.normalize-v4.json.gz' }, sources: { nws: { status: 'ok' } } };
  const eveningLine = JSON.stringify(evening);
  const artifact = (name, files, extra) => {
    const tar = mkTar(name, files), zdir = path.join(root, name + '-zip'); fs.mkdirSync(zdir);
    fs.copyFileSync(tar, path.join(zdir, 'collector-attempt.tar.gz')); if (extra) fs.writeFileSync(path.join(zdir, extra), 'x');
    const zip = path.join(root, name + '.zip'); sh(zdir, 'zip', '-q', '-X', zip, 'collector-attempt.tar.gz', ...(extra ? [extra] : []));
    return { zip, tar, digest: 'sha256:' + require('crypto').createHash('sha256').update(fs.readFileSync(zip)).digest('hex') };
  };
  const good = {
    'captures/CVG.jsonl': prior + eveningLine + '\n',
    'obs/CVG/2026-12.jsonl': obs0 + J({ key: 'k9', v: 9, seenAt: '2026-12-06T04:33:00Z' }),
    'normalized/CVG/2026/2026-12-05_evening.normalize-v4.json.gz': 'bundle',
    'raw/CVG/2026-12/2026-12-05_evening/nws-forecast.json.gz': 'raw',
    'reports/dashboard/index.json': 'y'.repeat(5000),
  };
  const art = artifact('art', good), win = '2026-12-06T04:31:55Z,2026-12-06T04:40:00Z';
  const opts = { data: data2, base: base2, tars: [art.zip], digest: art.digest, capture: '2026-12-05_evening', window: win };
  const g1 = R.plan(opts);
  eq(g1.actions.pop().action, 'capture 2026-12-05_evening verified: digest, normalized bundle, raw files, run window');
  R.apply(data2, g1.state);
  const caps = fs.readFileSync(path.join(data2, 'captures/CVG.jsonl'), 'utf8').trim().split('\n');
  eq(caps, [prior.trim(), eveningLine], 'restored verbatim, under its original capture ID');
  eq(fs.readFileSync(path.join(data2, 'reports/dashboard/index.json'), 'utf8'), '{}', 'the oversized report is not restored');
  const g2 = R.plan(opts);
  eq(g2.actions.pop().action, 'capture 2026-12-05_evening already restored (no duplicate)');
  eq(g2.actions.filter((x) => x.action.startsWith('include: add') || /^include: [1-9]\d* new line/.test(x.action)).length, 0, 'a second recovery writes nothing');
  R.apply(data2, g2.state);
  eq(fs.readFileSync(path.join(data2, 'captures/CVG.jsonl'), 'utf8').trim().split('\n').filter((l) => l.includes('2026-12-05_evening')).length, 1, 'still exactly one line after a second recovery');
  throws(() => R.plan({ ...opts, digest: 'sha256:' + '0'.repeat(64) }), /does not match the artifact digest/, 'tampered or wrong artifact refused');
  throws(() => R.plan({ ...opts, digest: null }), /--digest sha256/, 'a zip needs its digest');
  const extra = artifact('extra', good, 'other.txt');
  throws(() => R.plan({ ...opts, tars: [extra.zip], digest: extra.digest }), /expected only collector-attempt.tar.gz/);
  throws(() => R.plan({ ...opts, capture: '2026-12-05_midday' }), /expected exactly one new capture line/, 'wrong capture ID refused');
  throws(() => R.plan({ ...opts, window: '2026-12-05T17:00:00Z,2026-12-05T18:00:00Z' }), /outside the run window/, 'capture from another run refused');
  const nob = { ...good }; delete nob['normalized/CVG/2026/2026-12-05_evening.normalize-v4.json.gz'];
  const noBundle = artifact('nobundle', nob);
  throws(() => R.plan({ ...opts, tars: [noBundle.zip], digest: noBundle.digest }), /normalized bundle .* is not in the archive/, 'capture without its normalized evidence refused');
  throws(() => R.plan({ ...opts, tars: [art.tar] }), /applies to the artifact zip/);

  /* same capture ID (or TV row) with different content: stop, never pick one silently */
  const changed = artifact('changed', { ...good, 'captures/CVG.jsonl': prior + JSON.stringify({ ...evening, sources: { nws: { status: 'failed' } } }) + '\n' });
  throws(() => R.plan({ ...opts, tars: [changed.zip], digest: changed.digest }), /2026-12-05_evening is already present with different content/, 'differing contents for the same capture ID refused');
  const tvRow = (v) => J({ captureId: '2026-12-05_evening', slotTarget: '2026-12-06T04:30:00.000Z', product: 'wlwt-extended-10day', status: 'ok', days: [{ date: '2026-12-06', hi: v }] });
  put(data2, 'tv/CVG/2026-12.jsonl', tvRow(40)); sh(data2, 'git', 'add', '-A'); sh(data2, 'git', 'commit', '-qm', 'later run');
  const tvArt = mkTar('tvart', { 'tv/CVG/2026-12.jsonl': tvRow(41) });
  throws(() => R.plan({ data: data2, base: base2, tars: [tvArt] }), /wlwt-extended-10day is already present with different content/, 'TV rows keyed by capture and product');
  /* namespaces: runs/ and climate/ are restored; anything a collector does not write is refused */
  const ns = mkTar('ns', { 'runs/2026-12.jsonl': J({ at: '2026-12-06T04:35:00Z', code: 'ok' }), 'climate/retrievals/2026-12.jsonl': J({ id: 'oni', sha256: 'aa', at: '2026-12-06T04:33:00Z' }), 'climate/raw/oni/2026-12-06_aa.txt': 'synthetic' });
  eq(R.plan({ data: data2, base: base2, tars: [ns] }).actions.map((x) => x.action.split(' (')[0]), ['include: 1 new line(s)', 'include: 1 new line(s)', 'include: add', 'order: 1 added line(s) go at the end', 'order: 1 added line(s) go at the end']);
  const odd = mkTar('odd', { '.github/workflows/x.yml': 'on: push' });
  throws(() => R.plan({ data: data2, base: base2, tars: [odd] }), /outside the namespaces a collector run writes/, 'unknown namespace refused');
  /* apply only into a clean checkout that contains the base */
  R.checkDisposable(data2, base2); n++;
  fs.writeFileSync(path.join(data2, 'stray.txt'), 'x');
  throws(() => R.checkDisposable(data2, base2), /not clean/, 'untracked files refused'); fs.rmSync(path.join(data2, 'stray.txt'));
  sh(data, 'git', 'add', '-A'); sh(data, 'git', 'commit', '-qm', 'restored');
  throws(() => R.checkDisposable(data, base2), /does not contain base/, 'checkout without the base refused');
  /* time order and sightings (unit level; tests/restore-chronology.test.js runs the whole recovery) */
  const o = (key, seenAt, value = 1) => JSON.stringify({ key, value, seenAt, firstSeenAt: seenAt, sha: 's' + seenAt });
  eq(R.sameRecord('obs/CVG/2026-12.jsonl', o('k', '2026-12-06T04:33:00Z'), o('k', '2026-12-07T04:31:00Z')), true, 'same observation seen at two times is one record');
  eq(R.sameRecord('obs/CVG/2026-12.jsonl', o('k', '2026-12-06T04:33:00Z'), o('k', '2026-12-07T04:31:00Z', 2)), false, 'a different value under the same key is not');
  eq(R.sameRecord('captures/CVG.jsonl', J({ captureId: 'c', startedAt: 'a' }).trim(), J({ captureId: 'c', startedAt: 'b' }).trim()), false, 'captures have no sighting fields');
  const t = (id, at) => JSON.stringify({ id, at });
  eq(R.merge('runs/2026-12.jsonl', [t('a', '2026-12-05T17:00:00Z'), t('c', '2026-12-07T04:30:00Z')], [t('b1', '2026-12-06T04:30:00Z'), t('b2', '2026-12-06T17:00:00Z')]).out.map((l) => JSON.parse(l).id), ['a', 'b1', 'b2', 'c'], 'added lines placed by time');
  eq(R.merge('runs/2026-12.jsonl', [t('a', '2026-12-06T04:30:00Z')], [t('b', '2026-12-06T04:30:00Z')]).out.map((l) => JSON.parse(l).id), ['a', 'b'], 'equal times: existing line first');
  eq(R.merge('runs/2026-12.jsonl', [JSON.stringify({ id: 'x' }), t('c', '2026-12-07T04:30:00Z')], [t('b', '2026-12-01T00:00:00Z')]).out.map((l) => JSON.parse(l).id), ['x', 'b', 'c'], 'never moved past a line without a time');
  throws(() => R.merge('runs/2026-12.jsonl', [], [JSON.stringify({ id: 'no time' })]), /has no at/, 'an added line without its time field is refused');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
console.log(`ok - ${n} collector attempt restore checks passed (synthetic data)`);
