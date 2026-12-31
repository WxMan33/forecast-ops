/* Weekday with hour reads the same in every browser: older ICU (CI's Chromium 130) joins
   toLocaleString({ weekday, hour }) as "Thu, 5 PM", newer ICU as "Thu 5 PM" (heads-up#84, the PR 323 failure).
   The Products pages format the weekday and the time apart. This test fails if any of these scripts asks for a
   weekday and an hour in one call, and checks the apart form gives the same text under an emulated older ICU.
   Run: node tests/weekday-hour-products.test.js */
const A = require("node:assert/strict"), fs = require("fs"), path = require("path");
const root = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(root, f), "utf8");
let n = 0; const ok = (c, msg) => { A.ok(c, msg); n++; };
const FILES = ["assets/ops.js", "assets/beta-ui.js", "assets/blend.js", "assets/forecast-focus.js", "assets/impact-flags.js", "assets/severe.js"];
/* one options object holding both weekday and hour */
const both = (src) => (src.match(/\{[^{}]*\}/g) || []).filter((o) => /\bweekday\s*:/.test(o) && /\bhour\s*:/.test(o));
for (const f of FILES) { const hits = both(read(f)); ok(!hits.length, `${f} asks for weekday and hour in one call: ${hits.join(" | ")}`); }
ok(both('x.toLocaleString("en-US", { weekday: "short", hour: "numeric" })').length === 1, "the rule finds a joined call");
ok(both('x.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric" })').length === 0, "a date with a weekday and no hour is fine");
/* the apart form under an emulated older ICU: weekday+hour in one call gets a comma; apart calls never do */
const real = Date.prototype.toLocaleString;
Date.prototype.toLocaleString = function (loc, o) { const s = real.call(this, loc, o); return o && o.weekday && o.hour ? s.replace(/^(\w{3}) /, "$1, ") : s; };
try {
  const ms = Date.parse("2026-12-31T22:00:00Z"), z = "America/New_York";
  const apart = `${new Date(ms).toLocaleString("en-US", { timeZone: z, weekday: "short" })} ${new Date(ms).toLocaleString("en-US", { timeZone: z, hour: "numeric", minute: "2-digit", timeZoneName: "short" })}`;
  const joined = new Date(ms).toLocaleString("en-US", { timeZone: z, weekday: "short", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  ok(joined === "Thu, 5:00 PM EST", `the emulation adds the comma: ${joined}`);
  ok(apart === "Thu 5:00 PM EST", `apart reads "Thu 5:00 PM EST" under older ICU: ${apart}`);
  /* BetaUI.fmt.time as written in beta-ui.js (the page needs OpsCore to load, so its one-line body is run here alone) */
  const body = /time\(ms, tz\) \{ (const d = new Date\(ms\); return [^\n]*?); \}, \/\//.exec(read("assets/beta-ui.js"));
  ok(!!body, "BetaUI.fmt.time found");
  const time = new Function("ms", "tz", body[1] + ";");
  ok(time(ms, z) === "Thu 5 PM" && time(ms + 30 * 60e3, z) === "Thu 5:30 PM", `BetaUI time under older ICU: ${time(ms, z)}, ${time(ms + 30 * 60e3, z)}`);
} finally { Date.prototype.toLocaleString = real; }
console.log(`ok - ${n} weekday-hour checks passed (Products pages)`);
