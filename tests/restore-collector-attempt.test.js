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
  const caps0 = J({ captureId: 'c0' }), obs0 = J({ key: 'k0', v: 1 }), push0 = J({ source: 'push-event', id: 'run:1:a' });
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
    'captures/CVG.jsonl': caps0 + J({ captureId: 'c1' }),
    'obs/CVG/2026-12.jsonl': obs0 + J({ key: 'k1', v: 2 }) + J({ key: 'k2', v: 3 }),
    'receipts/pushes.jsonl': push0 + J({ source: 'push-event', id: 'run:2:b' }),
    'raw/CVG/2026-12/c1/nws.json.gz': 'raw-c1',
    'evidence/ab/abc.json': 'ev1',
    'reports/dashboard/index.json': 'x'.repeat(1000),
  });
  const a2 = mkTar('a2', { // a later failed run, also built on the same base
    'captures/CVG.jsonl': caps0 + J({ captureId: 'c2' }),
    'obs/CVG/2026-12.jsonl': obs0 + J({ key: 'k2', v: 3 }) + J({ key: 'k3', v: 4 }),
    'evidence/ab/abc.json': 'ev1',
    'raw/CVG/2026-12/c2/nws.json.gz': 'raw-c2',
  });

  /* dry run writes nothing */
  const p = R.plan({ data, base, tars: [a1, a2] });
  eq(sh(data, 'git', 'status', '--porcelain'), '', 'planning writes nothing');
  eq(p.actions.find((x) => x.rel === 'reports/dashboard/index.json').action, 'skip (derived report)');
  eq(p.actions.filter((x) => x.rel === 'obs/CVG/2026-12.jsonl').map((x) => x.action), ['append 2 line(s)', 'append 1 line(s), 1 already present']);

  /* a run that already succeeded after the failures re-collected k1: it must not be duplicated */
  fs.appendFileSync(path.join(data, 'obs/CVG/2026-12.jsonl'), J({ key: 'k1', v: 2 }));
  const p2 = R.plan({ data, base, tars: [a1, a2] }); R.apply(data, p2.state);
  eq(fs.readFileSync(path.join(data, 'captures/CVG.jsonl'), 'utf8'), caps0 + J({ captureId: 'c1' }) + J({ captureId: 'c2' }), 'captures appended in run order');
  eq(fs.readFileSync(path.join(data, 'obs/CVG/2026-12.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).key), ['k0', 'k1', 'k2', 'k3'], 'no duplicate observation keys');
  eq(fs.readFileSync(path.join(data, 'receipts/pushes.jsonl'), 'utf8').trim().split('\n').length, 2);
  eq(fs.readFileSync(path.join(data, 'raw/CVG/2026-12/c2/nws.json.gz'), 'utf8'), 'raw-c2');
  eq(fs.readFileSync(path.join(data, 'reports/dashboard/index.json'), 'utf8'), '{"old":1}', 'reports untouched');
  /* running it again is a no-op */
  const p3 = R.plan({ data, base, tars: [a1, a2] });
  eq(p3.actions.filter((x) => x.action === 'add').length, 0, 'second run adds no files');
  eq(p3.actions.filter((x) => /^append [1-9]/.test(x.action)).length, 0, 'second run appends nothing');

  /* fail closed */
  const bad1 = mkTar('bad1', { 'captures/CVG.jsonl': J({ captureId: 'zz' }) });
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
} finally { fs.rmSync(root, { recursive: true, force: true }); }
console.log(`ok - ${n} collector attempt restore checks passed (synthetic data)`);
