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

   Integrity and provenance, for one downloaded artifact (the .zip GitHub serves):
   --digest sha256:<hex>   the artifact digest GitHub reports for it; the zip must match it and hold exactly
                           collector-attempt.tar.gz
   --capture <id>          the archive must add exactly this one capture line (restored verbatim, so under its
                           original capture ID), with its normalized bundle and at least one raw file in the archive
   --window <start>,<end>  that capture's startedAt must fall inside the run (run_started_at, updated_at)
   --base is the run's head_sha: the data commit the run started from.

   node tools/restore-collector-attempt.js --data <checkout> --base <full sha> [--digest sha256:<hex> --capture <id>
     --window <start>,<end>] [--apply] <attempt.zip | attempt.tar.gz>...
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

/* A GitHub artifact zip: check the digest, require exactly the one archive, and extract it. */
function fromZip(zip, digest, tmp) {
  const m = /^sha256:([0-9a-f]{64})$/.exec(digest || '');
  if (!m) throw new Error(`${path.basename(zip)}: --digest sha256:<64 hex> is required for an artifact zip`);
  const got = require('crypto').createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
  if (got !== m[1]) throw new Error(`${path.basename(zip)}: sha256 ${got} does not match the artifact digest ${m[1]}`);
  const names = lines(execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }));
  if (names.length !== 1 || names[0] !== 'collector-attempt.tar.gz') throw new Error(`${path.basename(zip)}: expected only collector-attempt.tar.gz, found ${names.join(', ')}`);
  const out = path.join(tmp, 'collector-attempt.tar.gz');
  fs.writeFileSync(out, execFileSync('unzip', ['-p', zip, 'collector-attempt.tar.gz'], { maxBuffer: 1 << 30 }));
  return out;
}

function plan({ data, base, tars, digest = null, capture = null, window = null }) {
  if (!/^[0-9a-f]{40}$/.test(base)) throw new Error('--base must be a full commit SHA');
  if ((digest || capture || window) && tars.length !== 1) throw new Error('--digest, --capture and --window check one artifact at a time');
  if (window && !capture) throw new Error('--window needs --capture');
  const git = (...a) => execFileSync('git', ['-C', data, ...a], { encoding: 'utf8', maxBuffer: 1 << 30 });
  git('cat-file', '-e', base + '^{commit}');
  const atBase = (rel) => { try { return git('show', `${base}:${rel}`); } catch { return null; } };
  const state = new Map(); // rel -> {kind, text|buf, keys, add[]}
  const actions = [];
  const captureLines = [], archived = new Set();
  for (const input of tars) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-attempt-')), zipTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-zip-'));
    try {
      const tar = input.endsWith('.zip') ? fromZip(input, digest, zipTmp) : input;
      if (!input.endsWith('.zip') && digest) throw new Error('--digest applies to the artifact zip GitHub serves');
      const names = listTar(tar); names.forEach((x) => archived.add(x));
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
            if (rel.startsWith('captures/')) captureLines.push({ line: l, present: s.keys.has(k) });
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
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(zipTmp, { recursive: true, force: true }); }
  }
  if (capture) {
    const recs = captureLines.map((c) => ({ ...c, rec: JSON.parse(c.line) }));
    if (recs.length !== 1 || recs[0].rec.captureId !== capture) throw new Error(`expected exactly one new capture line, ${capture}; the archive adds ${recs.map((c) => c.rec.captureId).join(', ') || 'none'}`);
    const rec = recs[0].rec, norm = rec.normalized && rec.normalized.path;
    if (!norm || !archived.has(norm)) throw new Error(`${capture}: its normalized bundle ${norm || '(none named)'} is not in the archive`);
    if (![...archived].some((x) => x.startsWith('raw/') && x.split('/').includes(capture))) throw new Error(`${capture}: no raw file for it in the archive`);
    if (window) {
      const [a, b] = window.split(',').map(Date.parse), at = Date.parse(rec.startedAt);
      if (![a, b, at].every(Number.isFinite) || at < a || at > b) throw new Error(`${capture}: startedAt ${rec.startedAt} is outside the run window ${window}`);
    }
    actions.push({ tar: tars[0], rel: 'captures/', action: recs[0].present ? `capture ${capture} already restored (no duplicate)` : `capture ${capture} verified: digest, normalized bundle, raw files${window ? ', run window' : ''}` });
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
  const data = take('--data'), base = take('--base'), digest = take('--digest'), capture = take('--capture'), window = take('--window');
  if (!data || !base || !a.length) { console.error('usage: --data <checkout> --base <full sha> [--digest sha256:<hex> --capture <id> --window <start>,<end>] [--apply] <attempt.zip | attempt.tar.gz>...'); process.exit(2); }
  try {
    const { actions, state } = plan({ data, base, tars: a, digest, capture, window });
    for (const x of actions) console.log(`${path.basename(x.tar)}\t${x.action}\t${x.rel}`);
    if (doApply) { apply(data, state); console.log('applied; review with git status, then commit'); } else console.log('dry run: nothing written (add --apply)');
  } catch (e) { console.error('refused, nothing written: ' + e.message); process.exit(1); }
}
