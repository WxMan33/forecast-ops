#!/usr/bin/env node
'use strict';
/* Re-apply the evidence of a collector run whose final commit was refused (heads-up#76: run 47608673694,
   GH001) to a local checkout of the data repository. It never commits, pushes or contacts the network.

   Each failed run uploads collector-attempt-<run>.tar.gz: every path its commit staged, at its new content,
   on top of the data commit the run started from (--base). This tool:
   - skips reports/ entirely (derived files; the next scheduled run regenerates them, and the oversized
     reports/dashboard/index.json is why the commit failed);
   - for a .jsonl file, checks that the archived copy is exactly the base copy plus appended lines, then
     adds only the lines the checkout does not already hold (by captureId for captures/, by key for
     obs/, by source and id for receipts/pushes.jsonl, by the exact line elsewhere), so a run that already
     re-collected the same observations or receipts adds no duplicates;
   - places each added line in time order (TIME_FIELDS below), not at the end of the file: several readers
     take the last line of a file as the latest (report.js latest capture, last runs and TV per product;
     run.js previous TV record; climate-indices.js last saved file), so a capture restored after a newer
     saved run must sit before that run's lines, exactly where it would have been had it saved on time;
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

/* What a collector run writes, and what a recovery takes back. Anything outside these namespaces is refused. */
const SKIP = /^reports\//; // derived: rebuilt by the next scheduled run from everything below (and the oversized index lives here)
const NAMESPACES = {
  'captures/': 'capture log: one line per capture, keyed by captureId',
  'raw/': 'raw source responses for the capture',
  'normalized/': 'normalized bundle for the capture',
  'evidence/': 'content-addressed TV evidence',
  'context/': 'issue-time context for the capture',
  'obs/': 'observation rows, keyed by observation key',
  'obs-raw/': 'raw observation downloads',
  'tv/': 'TV extraction rows, keyed by captureId and product',
  'climate/': 'climate-index retrieval log and content-addressed raw text',
  'runs/': 'run outcome log (one line per run)',
  'receipts/': 'push receipt log, keyed by source and id; processed log, keyed by file and commit',
};
const namespace = (rel) => Object.keys(NAMESPACES).find((n) => rel.startsWith(n)) || null;
/* A keyed line whose key is already present must be byte-identical; otherwise the recovery stops. */
const keyFor = (rel, line) => {
  let r; try { r = JSON.parse(line); } catch { throw new Error(`${rel}: not JSON: ${line.slice(0, 80)}`); }
  if (rel.startsWith('captures/')) return 'cap|' + r.captureId;
  if (rel.startsWith('obs/') && r.key != null) return 'obs|' + r.key;
  if (rel.startsWith('tv/') && r.captureId && r.product) return 'tv|' + r.captureId + '|' + r.product;
  if (rel === 'receipts/pushes.jsonl') return 'push|' + r.source + '|' + r.id;
  if (rel === 'receipts/personal-processed.jsonl') return 'proc|' + r.file + '|' + r.commit;
  return 'line|' + line;
};
const lines = (text) => text.split('\n').filter((l) => l.length);
/* Fields that record WHEN a run saw a record, not what it is. The same observation (its key is a hash of
   source, target, time, value, flags, status and product), push receipt or processed file can be seen by a
   failed run and again by a later saved run that never had the failed run's line. Such a pair is the same
   record: the line already there is kept and the archived sighting is skipped and counted. That never makes
   a record look available earlier than the saved history shows. Any other difference still refuses. */
const SIGHTING = [
  ['obs/', ['seenAt', 'firstSeenAt', 'sha', 'changesValue']],
  ['receipts/pushes.jsonl', ['recordedAt']],
  ['receipts/personal-processed.jsonl', ['processedAt', 'runId']],
];
const canon = (v) => Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v;
const sameRecord = (rel, a, b) => {
  const f = SIGHTING.find(([pre]) => rel.startsWith(pre)); if (!f) return false;
  const strip = (l) => { const r = JSON.parse(l); f[1].forEach((k) => delete r[k]); return JSON.stringify(canon(r)); };
  return strip(a) === strip(b);
};
/* The time each stream is appended in (every stream in the data repository is in this order today). */
const TIME_FIELDS = [
  ['captures/', ['startedAt']], ['obs/', ['seenAt']], ['tv/', ['slotTarget', 'retrievedAt']], ['runs/', ['at']],
  ['climate/', ['at']], ['receipts/pushes.jsonl', ['recordedAt']], ['receipts/personal-processed.jsonl', ['processedAt']],
];
const timeOf = (rel, line) => {
  const f = TIME_FIELDS.find(([pre]) => rel.startsWith(pre)); if (!f) return null;
  const r = JSON.parse(line), v = f[1].map((k) => r[k]).find((x) => typeof x === 'string' && Number.isFinite(Date.parse(x)));
  return v ? Date.parse(v) : null;
};
/* Existing lines keep their order; each new line goes after the last line not later than it, and never moves
   past a line without a time. Stable: a line equal in time to existing ones goes after them, in archive order. */
function merge(rel, existing, add) {
  if (!add.length) return { out: existing, inserted: 0 };
  const out = existing.slice(); let inserted = 0;
  for (const l of add) {
    const t = timeOf(rel, l);
    if (t == null) throw new Error(`${rel}: added line has no ${(TIME_FIELDS.find(([p]) => rel.startsWith(p)) || [0, ['time field']])[1].join(' or ')}; cannot place it in time order`);
    let at = out.length;
    while (at > 0) { const u = timeOf(rel, out[at - 1]); if (u == null || u <= t) break; at--; }
    if (at < out.length) inserted++;
    out.splice(at, 0, l);
  }
  return { out, inserted };
}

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
        if (SKIP.test(rel)) { actions.push({ tar, rel, action: 'exclude: derived report, rebuilt by the next scheduled run' }); continue; }
        if (!namespace(rel)) throw new Error(`${rel}: outside the namespaces a collector run writes; refusing`);
        const buf = fs.readFileSync(path.join(tmp, rel)), dest = path.join(data, rel);
        if (rel.endsWith('.jsonl')) {
          const baseText = atBase(rel) || '', text = buf.toString('utf8');
          if (!text.startsWith(baseText)) throw new Error(`${rel}: archived copy is not the base copy plus appended lines`);
          let s = state.get(rel);
          if (!s) {
            const cur = fs.existsSync(dest) ? fs.readFileSync(dest, 'utf8') : '';
            if (cur && !cur.endsWith('\n')) throw new Error(`${rel}: checkout copy does not end with a newline`);
            s = { kind: 'jsonl', cur: lines(cur), keys: new Map(lines(cur).map((l) => [keyFor(rel, l), l])), add: [] }; state.set(rel, s);
          }
          let added = 0, dup = 0, seen = 0;
          for (const l of lines(text.slice(baseText.length))) {
            const k = keyFor(rel, l);
            if (s.keys.has(k) && s.keys.get(k) !== l) {
              if (sameRecord(rel, s.keys.get(k), l)) { seen++; continue; }
              throw new Error(`${rel}: ${k.split('|').slice(1).join(' ')} is already present with different content; refusing`);
            }
            if (rel.startsWith('captures/')) captureLines.push({ line: l, present: s.keys.has(k) });
            if (s.keys.has(k)) { dup++; continue; }
            s.keys.set(k, l); s.add.push(l); added++;
          }
          actions.push({ tar, rel, action: `include: ${added} new line(s)` + (dup ? `, ${dup} already present` : '') + (seen ? `, ${seen} same record already there from another sighting (kept that line)` : '') + ` (${NAMESPACES[namespace(rel)]})` });
        } else {
          const prior = state.get(rel);
          if (prior) { if (!prior.buf.equals(buf)) throw new Error(`${rel}: two archives disagree`); continue; }
          if (fs.existsSync(dest)) {
            if (!fs.readFileSync(dest).equals(buf)) throw new Error(`${rel}: checkout already has different content`);
            actions.push({ tar, rel, action: 'include: already present, identical' }); state.set(rel, { kind: 'same', buf }); continue;
          }
          state.set(rel, { kind: 'file', buf }); actions.push({ tar, rel, action: `include: add (${NAMESPACES[namespace(rel)]})` });
        }
      }
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(zipTmp, { recursive: true, force: true }); }
  }
  for (const [rel, s] of state) if (s.kind === 'jsonl' && s.add.length) {
    const { out, inserted } = merge(rel, s.cur, s.add); s.out = out;
    actions.push({ tar: tars[tars.length - 1], rel, action: inserted ? `order: ${inserted} of ${s.add.length} added line(s) placed before later lines already in the checkout` : `order: ${s.add.length} added line(s) go at the end (nothing later in the checkout)` });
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

/* Only into a clean checkout whose history contains the run's base: nothing uncommitted can be mixed in. */
function checkDisposable(data, base) {
  const git = (...a) => execFileSync('git', ['-C', data, ...a], { encoding: 'utf8' });
  if (git('status', '--porcelain', '--untracked-files=all').trim()) throw new Error('the data checkout is not clean; use a fresh disposable clone');
  try { execFileSync('git', ['-C', data, 'merge-base', '--is-ancestor', base, 'HEAD']); } catch { throw new Error(`the checkout's HEAD does not contain base ${base}`); }
}

function apply(data, state) {
  for (const [rel, s] of state) {
    const dest = path.join(data, rel);
    if (s.kind === 'file') { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, s.buf, { flag: 'wx' }); }
    if (s.kind === 'jsonl' && s.add.length) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, s.out.join('\n') + '\n'); }
  }
}

module.exports = { plan, apply, keyFor, timeOf, merge, sameRecord, checkDisposable, NAMESPACES, TIME_FIELDS, SIGHTING };

if (require.main === module) {
  const a = process.argv.slice(2), take = (f) => { const i = a.indexOf(f); if (i < 0) return null; const v = a[i + 1]; a.splice(i, 2); return v; };
  const doApply = a.includes('--apply'); if (doApply) a.splice(a.indexOf('--apply'), 1);
  const data = take('--data'), base = take('--base'), digest = take('--digest'), capture = take('--capture'), window = take('--window');
  if (!data || !base || !a.length) { console.error('usage: --data <checkout> --base <full sha> [--digest sha256:<hex> --capture <id> --window <start>,<end>] [--apply] <attempt.zip | attempt.tar.gz>...'); process.exit(2); }
  try {
    const { actions, state } = plan({ data, base, tars: a, digest, capture, window });
    for (const x of actions) console.log(`${path.basename(x.tar)}\t${x.action}\t${x.rel}`);
    if (doApply) { checkDisposable(data, base); apply(data, state); console.log('applied; review with git status, then commit'); } else console.log('dry run: nothing written (add --apply)');
  } catch (e) { console.error('refused, nothing written: ' + e.message); process.exit(1); }
}
