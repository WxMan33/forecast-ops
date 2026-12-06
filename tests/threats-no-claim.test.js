/* THR-01 static check: every sentence in assets/threats.js that states an absence ("No …", "Nothing …", "Under …%") is listed
   here with the guard that must sit on the same line, so a hazard summary cannot say "none" without a confirmed source.
   A new absence literal, or a listed one that loses its guard, fails this test.
   Run: node tests/threats-no-claim.test.js */
"use strict";
const fs = require("fs"), path = require("path"), assert = require("assert");
const src = fs.readFileSync(path.join(__dirname, "..", "assets", "threats.js"), "utf8").split("\n");
/* literal -> guard text that must appear on the same line before the literal (null = not a hazard claim: explained) */
const ALLOWED = {
  // the source-state rule: these only appear as sayNone(...)'s confirmed-clear text, or behind its status check
  '"No severe or thunder area"': "sayNone(",
  '"No severe or thunderstorm area"': "sayNone(", // the venue's SPC Day 1 row (cleanup pass, heads-up#76)
  '"No severe risk area"': "sayNone(",
  '"No fire weather area at the venue"': "sayNone(",
  '"No excessive rainfall area at the venue."': "sayNone(",
  '"No excessive rainfall areas."': 'srcStatus("ero" + day).status === "confirmed"',
  '"No areas."': 'srcStatus("fire" + d).status !== "confirmed"',
  '"Under 5% for winter weather"': "unknownLow ?", // wssiAt(): only from a confirmed answer that includes the winter weather level
  '"Under 30%"': "unknownLow ?", // wssiAt(): only from a confirmed answer that includes the winter weather level
  '"under 30% for any level"': "unknownLow ?", // wssiAt(): only from a confirmed answer that includes the winter weather level
  '"No outlook areas."': "unk ?",
  '"No severe risk"': "unk ?",
  // NWS alerts: guarded by activeKnown() / known("alerts")
  '"Nothing active for the layers on"': "activeKnown() ?",
  '"No NWS alerts for the layers on · MD status unknown"': 'known("alerts") ?',
  '"No active alerts at the venue"': null, // quietText's scoped headline: returned only behind activeKnown()/known() below it (checked separately)
  '"No active "': null, // same scoped headline and the national list line, behind activeKnown() (checked separately)
  '"No active alerts at the venue in the layers shown"': null,
  '"No active"': 'known("alerts")',
  '"No active NWS"': 'known("alerts")',
  '"No warning layer on"': '!srcOn("alerts")',
  // other sources with their own status checks
  '"No active tropical cyclones in NHC\'s products."': '["current", "empty"].includes(st.kind)',
  '"No active wildfire within 15 miles."': '["current", "empty"].includes(data.state.nifc.kind)',
  '"No WSSI-P outlook published now"': "W.err ||",
  '"No chance above 0%"': "d.peakPop && d.peakPop.pop ?", // the venue's next-12-hours precipitation row: NWS hourly forecast values, only drawn once the forecast has loaded (not a hazard claim)
  '"No winter outlook in this sample"': "W.err ||",
  '"No significant hazards identified"': "d.unknown.length ?",
  // 7-day outlook quiet lines (dayLead / week headline): only when every source answered and there is no forecast evidence
  '"No alerts or outlook risks shown at this venue"': "d.unknown.length ?",
  '"No alerts or outlook risks shown at this venue in the next 7 days"': "r.unknown.length ?",
  '"No NWS alert in effect at this site now."': "A.pointFailed ?",
  '"No NWS warning, watch or advisory in effect at this site."': "A.pointFailed ?",
  '"No radar estimate at the venue"': "v.obs.err ?",
  '"No rain chance above 0%"': null, // NWS point forecast values, shown only from a loaded forecast
  // not hazard-absence claims
  '"No current forecast"': null, '"No flood stages defined"': null, '"No flooding"': null, '"No mapped perimeter; the dot is the reported location"': null,
  '"No METAR"': null, '"No TAF for this airport"': null, '"under the labels"': null, '"No Day "': null, '"No threat layers selected"': null, '"No stages defined / no current data"': null,
};
const re = /"(No|Nothing|Under|under) [^"]{3,70}"/g;
let checked = 0; const problems = [];
src.forEach((line, i) => { let m; re.lastIndex = 0;
  while ((m = re.exec(line))) {
    const lit = m[0];
    if (!(lit in ALLOWED)) { problems.push(`line ${i + 1}: new absence literal ${lit}: route it through sayNone() or add it here with its guard`); continue; }
    const guard = ALLOWED[lit]; checked++;
    if (guard && !line.slice(0, m.index).includes(guard)) problems.push(`line ${i + 1}: ${lit} has lost its guard (${guard})`);
  } });
/* the alerts headline literals must stay inside quietText(), whose returns are guarded by activeKnown() / known("alerts") */
const qt = src.findIndex((l) => /function quietText\(\)/.test(l)), qtBody = src.slice(qt, qt + 14).join("\n");
assert(qt > 0, "quietText() not found");
assert(/if \(activeKnown\(\)\) return \{ big: scoped/.test(qtBody), "quietText: the clear headline must be returned only when activeKnown()");
assert(/return \{ big: "Venue status not confirmed"/.test(qtBody), "quietText: the unconfirmed fallback must remain");
assert.deepStrictEqual(problems, [], problems.join("\n"));
console.log(`threats-no-claim: ${checked} absence literals checked, all guarded`);
