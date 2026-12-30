// Snowmaking equipment and additive profiles (forecast-ops #223 8041044228): kept apart from the forecast, versioned,
// and never an automatic offset or uplift. Run with: node tests/snowmaking-equipment.test.js
const A = require("node:assert/strict");
const S = require("../assets/snowmaking-core.js"), K = require("../assets/snowmaking-cases.js"), Q = require("../assets/snowmaking-equipment.js");
let n = 0; const test = (s, f) => { f(); console.log("PASS " + s); n++; };
const P = S.DEMO_PROFILE, o = { now: K.NOW, horizonH: 72, tz: K.TZ }, base = (id) => S.nextUsable(S.classify(K.CASES[id].hours, P), P, o);
const full = { mode: "verified", product: "Product X", limits: { startWbF: 28, stopWbF: 30 }, evidence: "matched runs Dec 2026", validatedBy: "Night crew", validatedOn: "2026-12-10" };

test("profiles: operator values are cleaned and clamped; blanks stay unknown; stop never below start", () => {
  const g = Q.cleanGun({ type: "jet", startWbF: "99", waterTempF: "", pressurePsi: "300", quality: "x" }, 0);
  A.equal(g.type, "fan"); A.equal(g.startWbF, null); A.equal(g.waterTempF, null); A.equal(g.pressurePsi, 300); A.equal(g.quality, ""); A.equal(g.id, "g1");
  const a = Q.cleanAdditive({ mode: "magic", limits: { startWbF: 29, stopWbF: 27 } }); A.equal(a.mode, "none"); A.equal(a.limits.stopWbF, 29); });
test("profiles: demo values are labelled illustrative; a saved change bumps the version with date and author and drops the label", () => {
  A.equal(Q.cleanEquipment(Q.DEMO_EQUIPMENT).illustrative, true); A.equal(Q.cleanAdditive(Q.DEMO_ADDITIVE).illustrative, true);
  const e = Q.cleanEquipment(Q.DEMO_EQUIPMENT), v2 = Q.bump(e, e, "Ops lead", "2026-12-24");
  A.deepEqual([v2.version, v2.date, v2.by, v2.illustrative], [2, "2026-12-24", "Ops lead", false]); });
test("additive: none, unknown and an incomplete verified record are not modeled; the reason lists what is missing", () => {
  A.equal(Q.additiveStatus({ mode: "none" }).modeled, false);
  const u = Q.additiveStatus({ mode: "unknown", product: "X", limits: { startWbF: 28, stopWbF: 30 } }); A.equal(u.modeled, false); A.equal(u.line, "Additive effect not modeled.");
  const v = Q.additiveStatus({ mode: "verified", product: "X" }); A.equal(v.modeled, false);
  A.deepEqual(v.missing, ["start and stop wet bulb observed by the crew", "evidence (logs, matched runs)", "validating crew and date"]); });
test("additive: a complete verified record shows the resort's own limits, labelled not validated by this tool", () => {
  const s = Q.additiveStatus(full); A.equal(s.modeled, true); A.match(s.line, /Resort-entered limits for Product X: start at or below 28°F, stop above 30°F \(validated by Night crew, 2026-12-10\)\. Not validated by this tool\./); });
test("no automatic offset: an unmodeled additive leaves the window exactly as the baseline, for every case", () => {
  for (const id of Object.keys(K.CASES)) for (const a of [Q.EXAMPLES.unverified, { mode: "unknown" }, { mode: "verified", product: "X", limits: { startWbF: 30, stopWbF: 31 } }]) {
    const c = Q.compare(K.CASES[id].hours, P, a, o, S); A.equal(c.alt, null, id); A.equal(JSON.stringify(c.base), JSON.stringify(base(id)), id); } });
test("crew-entered limits change only start and stop; every other profile setting is the baseline's", () => {
  const c = Q.compare(S.fromBlend(K.blendInput("humid")).blend, P, Q.EXAMPLES.hypothetical, o, S), p2 = c.profile;
  A.equal(p2.startWbF, 29); A.equal(p2.stopWbF, 31); A.equal(c.base.usable, null); A.ok(c.alt.usable && c.alt.usable.net.hours > 0, "humid: the entered limits bind");
  for (const k of Object.keys(P)) if (k !== "startWbF" && k !== "stopWbF") A.deepEqual(p2[k], S.cleanProfile(P)[k], k);
  A.equal(JSON.stringify(c.alt), JSON.stringify(S.nextUsable(S.classify(S.fromBlend(K.blendInput("humid")).blend, p2), p2, o))); });
test("examples: the unverified additive says 'Additive effect not modeled'; the hypothetical one is labelled illustrative", () => {
  A.equal(Q.additiveStatus(Q.EXAMPLES.unverified).line, "Additive effect not modeled."); A.equal(Q.EXAMPLES.hypothetical.illustrative, true); A.match(Q.EXAMPLES.hypothetical.evidence, /^Hypothetical/); });
test("sources: each states what it supports and what it does not establish", () => {
  A.equal(Q.SOURCES.length, 5); for (const x of Q.SOURCES) { A.ok(x.supports && x.not && /^https:\/\//.test(x.url), x.ref); } });
console.log(`ok - ${n} snowmaking equipment checks`);
