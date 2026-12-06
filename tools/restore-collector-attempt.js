#!/usr/bin/env node
'use strict';
/* Re-apply the evidence of a collector run whose final commit was refused (heads-up#76: run 47608673694,
   GH001) to a local checkout of the data repository. It never commits, pushes or contacts the network.

   Each failed run uploads collector-attempt-<run>.tar.gz: every path its commit staged, at its new content,
   on top of the data commit the run started from (--base). This tool:
   - skips reports/ entirely (derived files; the next scheduled run regenerates them, and the oversized
     reports/dashboard/index.json is why the commit failed);
   - for a .jsonl file, checks that the archived copy is exactly the base copy plus appended lines, then
     appends only the lines the checkout does not already hold (by captureId for captures/, by key for
     obs/, by source and id for receipts/pushes.jsonl, by the exact line elsewhere), so a run that already
     re-collected the same observations or receipts adds no duplicates;
   - adds every other file only if the checkout lacks it or already has the identical bytes;
   - refuses links, devices, absolute paths and "..", and fails closed: any conflict means nothing is written.
   Several archives may be given; they are applied in the order given (oldest run first).

   node tools/restore-collector-attempt.js --data <checkout> --base <full sha> [--apply] <attempt.tar.gz>...
   Without --apply it only prints the plan. */
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');

const SKIP = /^reports\//;
const keyFor = (rel, line) => {
  let r; try { r = JSON.parse(line); } catch { throw new Error(`${rel}: not JSON: ${line.slice(0, 80)}`); }
  if (rel.startsWith('captures/')) return 'cap|' + r.captureId;
  if (rel.startsWith('obs/')) return 'obs|' + r.key;
  if (rel === 'receipts/pushes.jsonl') return 'push|' + r.source + '|' + r.id;
  return 'line|' + line;
};
const lines = (text) => text.split('\n').filter((l) => l.length);

function listTar(tar) {
  const out = execFileSync('tar', ['-tvzf', tar], { encoding: 'utf8', maxBuffer: 1 << 28 });
  return lines(out).map((row) => {
    if (row[0] !== '-') throw new Error(`${path.basename(tar)}: only regular files are allowed: ${row}`);
    const name = row.split(/\s+/).slice(5).join(' ');
    const norm = path.posix.normalize(name);
    if (name.startsWith('/') || norm.startsWith('..') || norm !== name) throw new Error(`${path.basename(tar)}: unsafe path ${name}`);
    return name;
  });
}

function plan({ data, base, tars }) {
  if (!/^[0-9a-f]{40}$/.test(base)) throw new Error('--base must be a full commit SHA');
  const git = (...a) => execFileSync('git', ['-C', data, ...a], { encoding: 'utf8', maxBuffer: 1 << 30 });
  git('cat-file', '-e', base + '^{commit}');
  const atBase = (rel) => { try { return git('show', `${base}:${rel}`); } catch { return null; } };
  const state = new Map(); // rel -> {kind, text|buf, keys, add[]}
  const actions = [];
  for (const tar of tars) {
    const names = listTar(tar);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-attempt-'));
    try {
      execFileSync('tar', ['-xzf', tar, '-C', tmp, '--no-same-owner', '--no-same-permissions']);
      for (const rel of names) {
        if (SKIP.test(rel)) { actions.push({ tar, rel, action: 'skip (derived report)' }); continue; }
        const buf = fs.readFileSync(path.join(tmp, rel)), dest = path.join(data, rel);
        if (rel.endsWith('.jsonl')) {
          const baseText = atBase(rel) || '', text = buf.toString('utf8');
          if (!text.startsWith(baseText)) throw new Error(`${rel}: archived copy is not the base copy plus appended lines`);
          let s = state.get(rel);
          if (!s) {
            const cur = fs.existsSync(dest) ? fs.readFileSync(dest, 'utf8') : '';
            if (cur && !cur.endsWith('\n')) throw new Error(`${rel}: checkout copy does not end with a newline`);
            s = { kind: 'jsonl', keys: new Set(lines(cur).map((l) => keyFor(rel, l))), add: [] }; state.set(rel, s);
          }
          let added = 0, dup = 0;
          for (const l of lines(text.slice(baseText.length))) {
            const k = keyFor(rel, l);
            if (s.keys.has(k)) { dup++; continue; }
            s.keys.add(k); s.add.push(l); added++;
          }
          actions.push({ tar, rel, action: `append ${added} line(s)` + (dup ? `, ${dup} already present` : '') });
        } else {
          const prior = state.get(rel);
          if (prior) { if (!prior.buf.equals(buf)) throw new Error(`${rel}: two archives disagree`); continue; }
          if (fs.existsSync(dest)) {
            if (!fs.readFileSync(dest).equals(buf)) throw new Error(`${rel}: checkout already has different content`);
            actions.push({ tar, rel, action: 'present (identical)' }); state.set(rel, { kind: 'same', buf }); continue;
          }
          state.set(rel, { kind: 'file', buf }); actions.push({ tar, rel, action: 'add' });
        }
      }
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }
  return { actions, state };
}

function apply(data, state) {
  for (const [rel, s] of state) {
    const dest = path.join(data, rel);
    if (s.kind === 'file') { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, s.buf, { flag: 'wx' }); }
    if (s.kind === 'jsonl' && s.add.length) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.appendFileSync(dest, s.add.join('\n') + '\n'); }
  }
}

module.exports = { plan, apply, keyFor };

if (require.main === module) {
  const a = process.argv.slice(2), take = (f) => { const i = a.indexOf(f); if (i < 0) return null; const v = a[i + 1]; a.splice(i, 2); return v; };
  const doApply = a.includes('--apply'); if (doApply) a.splice(a.indexOf('--apply'), 1);
  const data = take('--data'), base = take('--base');
  if (!data || !base || !a.length) { console.error('usage: --data <checkout> --base <full sha> [--apply] <attempt.tar.gz>...'); process.exit(2); }
  try {
    const { actions, state } = plan({ data, base, tars: a });
    for (const x of actions) console.log(`${path.basename(x.tar)}\t${x.action}\t${x.rel}`);
    if (doApply) { apply(data, state); console.log('applied; review with git status, then commit'); } else console.log('dry run: nothing written (add --apply)');
  } catch (e) { console.error('refused, nothing written: ' + e.message); process.exit(1); }
}
