/* WWA map label codes (heads-up#76 7469203956): the short codes the map draws for NWS alerts. Familiar codes kept (TOR, SVR,
   FFW), advisories as the two-letter VTEC phenomenon (Flood Advisory is FA), every code unique, and none that could be read
   as another map label (outlook categories, fire categories, ERO, MD).
   Run: node tests/threats-codes.test.js */
"use strict";
const assert = require("assert"), fs = require("fs"), path = require("path");
const C = require("../assets/nws-alert-colors.js");
const src = fs.readFileSync(path.join(__dirname, "..", "assets", "threats.js"), "utf8");
const m = /const ALERT_CODE = (\{[\s\S]*?\});/.exec(src);
assert.ok(m, "ALERT_CODE table found in assets/threats.js");
const CODE = JSON.parse(m[1]);
let n = 0; const ok = (name, fn) => { fn(); n++; console.log("ok -", name); };

ok("familiar codes kept, Flood Advisory is FA", () => {
  const want = { "Tornado Warning": "TOR", "Severe Thunderstorm Warning": "SVR", "Flash Flood Warning": "FFW", "Flood Advisory": "FA" };
  for (const [e, c] of Object.entries(want)) assert.strictEqual(CODE[e], c, e);
  assert.ok(!Object.values(CODE).includes("AFA"), "no separate AFA: the map keys codes by CAP event, and one Flood Advisory event covers FA.Y and FL.Y");
});
ok("every code is unique", () => {
  const seen = {};
  for (const [e, c] of Object.entries(CODE)) { assert.ok(!seen[c], `${c} is used by both ${seen[c]} and ${e}`); seen[c] = e; }
});
ok("codes are two or three capital letters; advisories two, warnings, watches and statements three", () => {
  for (const [e, c] of Object.entries(CODE)) {
    assert.match(c, /^[A-Z]{2,3}$/, e);
    assert.strictEqual(c.length, / Advisory$/.test(e) ? 2 : 3, `${e} → ${c}`);
  }
});
ok("no code reads as another map label", () => {
  const other = ["MRGL", "SLGT", "ENH", "MDT", "HIGH", "TSTM", "ELEV", "CRIT", "EXTM", "IDRT", "SDRT", "ERO", "MD", "NOW", "PNS", "LSR"];
  for (const c of Object.values(CODE)) assert.ok(!other.includes(c), c);
});
ok("every coded event is a real NWS event in the pinned colour table, or its older name", () => {
  for (const e of Object.keys(CODE)) assert.ok(Object.prototype.hasOwnProperty.call(C.TABLE, e) || Object.prototype.hasOwnProperty.call(C.ALIASES, e), e);
});
ok("the acceptance check's code pattern accepts every code, with a watch number", () => {
  const RE = /^[A-Z]{2,3}( \d+)?\*?( \(last known\))?$/;
  for (const c of Object.values(CODE)) { assert.match(c, RE); assert.match(c + " 612", RE); }
});
console.log(`\n${n} checks passed`);
