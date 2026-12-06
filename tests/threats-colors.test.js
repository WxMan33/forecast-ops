/* NWS base alert colours (heads-up#76, Dec 6): the shared table against the pinned NWS Hazards Map values, the regression
   colours, every event the map requests, aliases, the unknown treatment, legible ink, and the map's wiring.
   Run: node tests/threats-colors.test.js */
"use strict";
const assert = require("assert"), fs = require("fs"), path = require("path");
const C = require("../assets/nws-alert-colors.js"), F = require("../assets/threats-feeds.js");
const PIN = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "threats", "nws-hazard-map-colors-20261206.json"), "utf8"));
let n = 0; const ok = (name, fn) => { fn(); n++; console.log("ok -", name); };

ok("the table is the pinned NWS Hazards Map table, every row and colour", () => {
  assert.strictEqual(PIN.rows.length, 111);
  assert.deepStrictEqual(Object.keys(C.TABLE).sort(), PIN.rows.map((r) => r.event).sort());
  for (const r of PIN.rows) assert.strictEqual(C.TABLE[r.event], r.hex, r.event);
});
ok("regression colours", () => {
  const want = { "Flood Advisory": "#00FF7F", "Flood Watch": "#2E8B57", "Flood Warning": "#00FF00", "Flash Flood Warning": "#8B0000", "Tornado Warning": "#FF0000", "Severe Thunderstorm Warning": "#FFA500" };
  for (const [e, h] of Object.entries(want)) assert.strictEqual(C.color(e), h, e);
  assert.notStrictEqual(C.color("Flood Warning"), C.color("Flash Flood Warning")); // no longer one family colour
  assert.notStrictEqual(C.color("Flood Watch"), C.color("Severe Thunderstorm Watch")); // not the severe-watch pink
});
ok("every event the map requests has an official colour", () => {
  const missing = F.EVENTS.filter((e) => !C.known(e));
  assert.deepStrictEqual(missing, []);
});
ok("aliases and spacing/case differences resolve to the current table", () => {
  for (const [a, e] of Object.entries(C.ALIASES)) { assert.ok(C.TABLE[e], a + " -> " + e); assert.strictEqual(C.color(a), C.TABLE[e]); }
  assert.strictEqual(C.color("Excessive Heat Warning"), C.color("Extreme Heat Warning"));
  assert.strictEqual(C.color("  flood   ADVISORY "), "#00FF7F");
});
ok("an unknown event is a visible neutral grey, never black, missing or another hazard's colour", () => {
  for (const e of ["Made Up Warning", "", null, undefined]) assert.strictEqual(C.color(e), C.UNKNOWN);
  assert.match(C.UNKNOWN, /^#[0-9A-F]{6}$/);
  assert.ok(!Object.values(C.TABLE).includes(C.UNKNOWN));
  assert.notStrictEqual(C.UNKNOWN.toUpperCase(), "#000000");
});
ok("ink: text and casing contrast at least 4.5:1 with every table colour", () => {
  const lum = (h) => { const v = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  for (const [e, h] of Object.entries(C.TABLE)) assert.ok(cr(h, C.ink(h)) >= 4.5, e + " " + h + " " + C.ink(h) + " " + cr(h, C.ink(h)).toFixed(2));
});
ok("the map: NWS base alerts take the table colour; casings and labels use the alert's colour and ink; the page loads the table first", () => {
  const js = fs.readFileSync(path.join(__dirname, "..", "assets", "threats.js"), "utf8"), html = fs.readFileSync(path.join(__dirname, "..", "threats.html"), "utf8");
  assert.match(js, /function colorOf\(p\) \{\n    if \(nwsAlert\(p\)\) return NC\.color\(p\.event\);/);
  assert.match(js, /const nwsAlert = \(p\) => \["warning", "watch", "advisory", "statement"\]\.includes\(p\.kind\) && !p\.program;/);
  for (const id of ["warn-case", "watch-case", "adv-case"]) assert.match(js, new RegExp('id: "' + id + '"[^\\n]*"line-color": \\["get", "case"\\]'), id);
  assert.ok(!/set\("warn-case", "line-color"/.test(js), "the theme no longer repaints the warning casing");
  assert.match(js, /tc: NC\.ink\(colorOf\(p\)\), hc: colorOf\(p\) \}/);
  const a = html.indexOf("assets/nws-alert-colors.js"), b = html.indexOf('src="assets/threats.js');
  assert.ok(a > 0 && b > a, "nws-alert-colors.js loads before threats.js");
});
console.log(`\n${n} passed`);
