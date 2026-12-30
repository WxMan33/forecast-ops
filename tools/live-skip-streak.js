/* Consecutive-skip guard for the scheduled live test (heads-up#84, after tests/live-outage.js).
   A block may be skipped when its provider is down (SKIP provider unavailable), and that run passes with a warning.
   A provider that stays down must not turn into a green job forever: this counts, per block, how many scheduled runs
   in a row skipped it, carrying the count from the previous scheduled run's live-summary artifact, and fails the run
   once the same block has been skipped on LIMIT consecutive scheduled runs.
   Usage: node tools/live-skip-streak.js <this run's live-summary.json> [previous scheduled run's live-summary.json]
   Writes skipStreak into this run's summary (so the next run can carry it) and exits 1 at the limit. */
const fs = require("fs");
const LIMIT = 3;
const read = (f) => { try { return f && fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null; } catch (e) { return null; } };
/* the new count per block: +1 for every block skipped in this run (counting on from the previous run), and a block
   that ran (not skipped) drops out. A run whose summary carries no skip list (it crashed before writing one) says
   nothing about the blocks, so the previous counts are kept as they were rather than reset. */
function nextStreak(cur, prev) {
  const before = (prev && prev.skipStreak && typeof prev.skipStreak === "object") ? prev.skipStreak : {};
  if (!cur || !Array.isArray(cur.skipped)) return { ...before };
  const out = {};
  for (const k of new Set(cur.skipped)) out[k] = (Number.isInteger(before[k]) && before[k] > 0 ? before[k] : 0) + 1;
  return out;
}
const atLimit = (streak) => Object.entries(streak).filter(([, n]) => n >= LIMIT);
if (require.main === module) {
  const [curFile, prevFile] = process.argv.slice(2);
  const cur = read(curFile), prev = read(prevFile);
  if (!cur) { console.log(`::error::live summary missing or unreadable: ${curFile}`); process.exit(1); }
  const streak = nextStreak(cur, prev);
  fs.writeFileSync(curFile, JSON.stringify({ ...cur, skipStreak: streak, skipStreakFrom: prev ? (prev.at || "previous run") : null }, null, 2));
  console.log(prev ? `previous scheduled run: ${prev.at || "unknown time"}` : "no previous scheduled summary: counts start here");
  for (const [k, n] of Object.entries(streak)) console.log(`  ${k}: skipped on ${n} scheduled run(s) in a row`);
  const bad = atLimit(streak);
  bad.forEach(([k, n]) => console.log(`::error::Skipped on ${n} consecutive scheduled runs (limit ${LIMIT}): ${k}. The provider has been unavailable too long to keep passing with a warning.`));
  process.exit(bad.length ? 1 : 0);
}
module.exports = { LIMIT, nextStreak, atLimit };
