'use strict';
// Feed health: the reviewer's three reproductions, plus deadlines, staleness and reporting.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const H = require('../tools/severe/feed_health');

const base = 'assets/severe-daily/';
const files = Object.fromEntries(['index.json', 'grid.json', 'display-mask.json', 'models.json', 'day1.json', 'day2.json']
  .map(f => [f, fs.readFileSync(base + f)]));
const index = JSON.parse(files['index.json']);
const run = day => index.runs.find(r => r.day === day);
const latest = [run(1).date, run(2).date].sort().at(-1);
// A clock at which both committed runs are the ones feed_health expects. Each run is the expected one from its
// deadline on its initialization date (Day 1 12:00 UTC, Day 2 19:15 UTC) for 24 hours. The feed publishes Day 1
// (about 09:30 UTC) and Day 2 (about 15:30 UTC) separately, so the committed pair can be one cycle apart; the
// clock is the start of the overlap, after both were prepared. (The old "an hour before the earlier window ends"
// clock failed every morning between the two publishes.)
const DEADLINE_MIN = {1: 12 * 60, 2: 19 * 60 + 15};
const expectedFrom = d => Date.parse(run(d).model_init_time.slice(0, 10) + 'T00:00:00Z') + DEADLINE_MIN[d] * 60000;
const nowBoth = Math.max(...[1, 2].map(d => Math.max(expectedFrom(d), Date.parse(run(d).prepared_at)))) + 60000;
if (!(nowBoth < Math.min(...[1, 2].map(d => Math.min(expectedFrom(d) + 86400000, Date.parse(run(d).valid_end))))))
  throw Error(`committed Day 1 and Day 2 runs are never current together (Day 1 ${run(1).model_init_time}, Day 2 ${run(2).model_init_time})`);
const sha = b => createHash('sha256').update(b).digest('hex');

// Replace a run file and keep index.json's checksum consistent, as a bad publisher would.
function withPayload(day, change) {
  const out = {...files};
  const payload = JSON.parse(files[`day${day}.json`]);
  change(payload);
  out[`day${day}.json`] = Buffer.from(JSON.stringify(payload));
  const changed = structuredClone(index);
  changed.runs.find(r => r.day === day).sha256 = sha(out[`day${day}.json`]);
  out['index.json'] = Buffer.from(JSON.stringify(changed));
  return out;
}
const reader = set => file => { if (!(file in set)) throw Error(`${file} returned HTTP 404`); return set[file]; };
const errors = result => result.findings.filter(f => f.level === 'error').map(f => f.message);
const served = (set, now = nowBoth, extra = {}) =>
  H.run({served: 'test', servedReader: () => reader(set), attempts: 1, lagDelaysMs: [], now, ...extra});

async function main() {
  // Baseline: the committed feed is healthy while both runs are in effect or upcoming.
  const good = await served(files);
  assert.deepEqual(errors(good), [], good.report);
  assert.equal(good.days[1].state, 'current');
  assert.equal(good.days[2].state, 'current');
  // The same files a cycle later: a Day 2 that was not replaced is stale, never quiet.
  const later = await served(files, nowBoth + 86400000);
  assert.match(errors(later).join('\n'), /Day \d is stale/, later.report);

  // Reviewer 1a: Day 1 payload without hail probabilities (checksum kept consistent).
  const noHail = await served(withPayload(1, p => { delete p.probabilities.hail; }));
  assert.match(errors(noHail).join('\n'), /Day 1 fails the viewer's checks \(served\): Incomplete daily probability field/);
  assert.equal(noHail.days[1].state, 'invalid');
  // Reviewer 1b: payload initialization disagrees with index.json.
  const otherInit = await served(withPayload(1, p => { p.model_init_time = '2026-11-01T06:00:00+00:00'; }));
  assert.match(errors(otherInit).join('\n'), /Day 1 fails the viewer's checks.*identity mismatch/);
  // Checksum mismatch without index update.
  const tampered = await served({...files, 'day2.json': Buffer.from('{}')});
  assert.match(errors(tampered).join('\n'), /Day 2 fails.*checksum differs/);

  // Raw-CDN window after a publish (run 49324144335): the new index.json with the previous payload.
  // Mixed reads that clear within the backoff are healthy; a mismatch that persists is still an error.
  const mixed = {...files, 'day2.json': Buffer.from('{"previous":"generation"}')};
  const lag = async (sets, extra = {}) => {
    const slept = [];
    const result = await H.run({served: 'test', servedReader: a => reader(sets[Math.min(a, sets.length) - 1]),
                                now: nowBoth, sleep: ms => { slept.push(ms); }, ...extra});
    return {result, slept};
  };
  let w = await lag([mixed, mixed, mixed, files]);
  assert.deepEqual(errors(w.result), [], w.result.report);
  assert.deepEqual(w.slept, [5000, 15000, 30000], 'backs off past the old 3-read, 10 s window');
  w = await lag([mixed]);
  assert.equal(w.result.healthy, false);
  assert.match(errors(w.result).join('\n'), /Day 2 fails.*checksum differs from index\.json \(still after 7 reads over 350 s\)/);
  assert.equal(w.slept.reduce((a, b) => a + b, 0), 350000, 'persistent mismatch reported once the raw cache (300 s) has expired');
  // An error that is not CDN lag keeps the quick retry only.
  w = await lag([withPayload(1, p => { delete p.probabilities.hail; })]);
  assert.deepEqual(w.slept, [5000, 5000]);
  assert.match(errors(w.result).join('\n'), /Incomplete daily probability field.*\(still after 3 reads over 10 s\)/);
  // A served index that is consistent but older than a valid committed one is retried, then accepted with a warning.
  const older = withPayload(2, p => { p.note = 'older'; });
  w = await lag([older, files], {local: base});
  assert.deepEqual(errors(w.result), []);
  assert.deepEqual(w.slept, []);

  // Re-review: one malformed coordinate pair, with the grid checksum updated in both
  // index.json and display-mask.json, must fail exactly as the viewer would.
  const grid = JSON.parse(files['grid.json']);
  grid.coordinates[0] = [null, 'invalid'];
  const badGrid = Buffer.from(JSON.stringify(grid));
  const regridded = structuredClone(index);
  regridded.grid.sha256 = sha(badGrid);
  const mask = JSON.parse(files['display-mask.json']);
  mask.grid_sha256 = regridded.grid.sha256;
  const malformed = await served({...files, 'grid.json': badGrid, 'index.json': Buffer.from(JSON.stringify(regridded)),
                                  'display-mask.json': Buffer.from(JSON.stringify(mask))});
  assert.equal(malformed.healthy, false, malformed.report);
  assert.match(errors(malformed)[0], /served feed is unusable: Invalid archive coordinates/);

  // Reviewer 2: invalid or unreachable public responses are errors, not warnings.
  for (const broken of [{...files, 'index.json': Buffer.from('<html>rate limited</html>')},
                        (({'models.json': _, ...rest}) => rest)(files)]) {
    const result = await served(broken);
    assert.equal(result.healthy, false);
    assert.match(errors(result)[0], /served feed is unusable/);
  }
  // The committed copy is checked the same way.
  const local = await H.run({local: base, served: null, now: nowBoth});
  assert.equal(local.healthy, true, local.report);

  // Reviewer 3: a success on another branch must not downgrade a failed main run.
  const now = Date.parse('2026-11-18T12:00:00Z');
  const r = (id, created, conclusion, branch = 'main', status = 'completed') =>
    ({id, created_at: created, conclusion, status, head_branch: branch, event: 'schedule', html_url: `u/${id}`});
  let checked = H.checkRuns([r(1, '2026-11-18T09:30:00Z', 'failure'),
                             r(2, '2026-11-18T10:00:00Z', 'success', 'claude/severe-publish-hardening')], now);
  assert.deepEqual(checked.findings.map(f => f.level), ['error']);
  assert.equal(checked.completed, 1);
  checked = H.checkRuns([r(1, '2026-11-18T09:30:00Z', 'timed_out'), r(2, '2026-11-18T10:30:00Z', 'success')], now);
  assert.deepEqual(checked.findings.map(f => f.level), ['warning']);
  checked = H.checkRuns([r(1, '2026-11-16T09:30:00Z', 'failure'), r(2, '2026-11-18T09:30:00Z', 'success'),
                         r(3, '2026-11-18T10:30:00Z', null, 'main', 'in_progress')], now);
  assert.deepEqual(checked.findings, []);
  assert.equal(checked.inProgress, 1);

  // Deadlines and staleness, relative to the committed runs.
  for (const [day, [h, m]] of [[1, [12, 0]], [2, [19, 15]]]) {
    const next = new Date(Date.parse(run(day).model_init_time) + 86400000).toISOString().slice(0, 10);
    const cutoff = Date.parse(`${next}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`);
    assert.equal(H.leadStatus(run(day), day, cutoff - 1).state, 'current');
    assert.match(H.leadStatus(run(day), day, cutoff).error, new RegExp(`Day ${day} is stale`));
  }
  const missing = await served({...files, 'index.json': Buffer.from(JSON.stringify({...index, runs: [run(1)]}))});
  assert.match(errors(missing).join('\n'), /Day 2 is missing/);
  assert.match(H.leadStatus({...run(1), model_init_time: '2099-01-01T06:00:00+00:00'}, 1, nowBoth).error, /future/);

  // Report and exit status.
  const failing = await served(withPayload(1, p => { delete p.probabilities.hail; }), nowBoth,
                               {runs: [r(9, new Date(nowBoth - 3600000).toISOString(), 'failure')]});
  assert.equal(failing.healthy, false);
  assert.match(failing.report, /\| Day 1 \| none \| .* \| invalid \|/);
  assert.match(failing.report, /\*\*ERROR\*\* \(runs\): Publishing run 9 on main/);
  console.log('Severe feed health: viewer validation of served and committed files, branch-filtered runs, deadlines');
}

main().catch(e => { console.error(e); process.exitCode = 1; });
