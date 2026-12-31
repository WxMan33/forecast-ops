/* A weekday with an hour reads "Thu 5 PM" in every browser. An older ICU (Chromium 130, CI's browser, and users on older
   browsers) writes one toLocaleString call with both as "Thu, 5 PM" (PR 323, ws4 8259055762), so these pages format the
   weekday and the time apart. This test fails if any of them joins the two in one call again, and checks that the
   formatting used gives the same text under an emulated older ICU.
   Run: node tests/weekday-hour.test.js */
"use strict";
const assert = require("assert"), fs = require("fs"), path = require("path");
const FILES = ["assets/threats.js", "assets/trend-archive-ui.js", "assets/severe.js"]; // severe.js: fixed in 075cc9ef, kept so here
/* every toLocaleString / Intl.DateTimeFormat options object that asks for a weekday and an hour but no month */
const joined = (src) => [...src.matchAll(/(?:toLocaleString|DateTimeFormat)\(\s*[^,()]*,\s*(\{[^{}]*\})/g)].map((m) => m[1]).filter((o) => /weekday\s*:/.test(o) && /hour\s*:/.test(o) && !/month\s*:/.test(o));
for (const f of FILES) {
  const hits = joined(fs.readFileSync(path.join(__dirname, "..", f), "utf8"));
  assert.deepStrictEqual(hits, [], `${f}: weekday and hour asked for in one call (an older ICU adds a comma): ${hits.join(" | ")}`);
}
/* the apart formatting under an emulated older ICU: unchanged text */
const real = Date.prototype.toLocaleString, at = Date.parse("2026-12-31T22:00:00Z"), tz = "America/New_York";
const apart = (ms) => { const d = new Date(ms); return `${d.toLocaleString("en-US", { timeZone: tz, weekday: "short" })} ${d.toLocaleString("en-US", { timeZone: tz, hour: "numeric" })}`; };
const before = apart(at);
Date.prototype.toLocaleString = function (l, o) { const s = real.call(this, l, o); return o && o.weekday && o.hour && !o.month ? s.replace(/^(\w{3}),? /, "$1, ") : s; };
try {
  assert.strictEqual(new Date(at).toLocaleString("en-US", { timeZone: tz, weekday: "short", hour: "numeric" }), "Thu, 5 PM", "the emulation reproduces the older ICU");
  assert.strictEqual(apart(at), before, "apart: same text under the older ICU");
  assert.strictEqual(before, "Thu 5 PM");
} finally { Date.prototype.toLocaleString = real; }
console.log(`ok - weekday-hour: ${FILES.length} files format a weekday and an hour apart (no older-ICU comma)`);
