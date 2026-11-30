/* SPC Mesoscale Discussion topics: severe storms, winter weather or heavy rain, from the bulletin's "Concerning..." line; unclear
   or unreadable stays "Topic unavailable" (its own family, never counted as severe). Real bulletins: MD 2465 (heavy snow,
   Nov 25, 2026) and MD 2474 (severe potential, Nov 29, 2026), with the NOAA map service's answers for both.
   Run: node tests/threats-md.test.js */
"use strict";
const assert = require("assert"), fs = require("fs"), path = require("path");
const F = require("../assets/threats-feeds.js"), T = require("../assets/threats-core.js");
const FX = (f) => fs.readFileSync(path.join(__dirname, "fixtures", "threats", "md", f), "utf8");
let n = 0; const ok = (name, fn) => { fn(); n++; console.log("ok -", name); };

ok("topics from the Concerning line: severe wins over the others; anything unclear is null", () => {
  const cases = { "Severe potential...Watch unlikely": "severe", "Severe potential...Watch likely": "severe", "Tornado Watch 706...": "severe", "Severe Thunderstorm Watch 712...": "severe",
    "Heavy snow": "winter", "Freezing rain": "winter", "Snow squalls": "winter", "Blizzard conditions": "winter", "Lake-effect snow": "winter", "Heavy snow...Freezing rain": "winter",
    "Heavy rain": "rain", "Excessive rainfall": "rain", "Flash flood potential": "rain", "Severe potential...Heavy snow": "severe", "Fire weather": null, "": null };
  for (const [c, want] of Object.entries(cases)) assert.strictEqual(F.mdTopic(c), want, c);
});
ok("MD 2465 (heavy snow): winter, on the Winter layer, never severe; outline, number, times and bulletin kept", () => {
  const p = F.parseMD(FX("LIVE-2026-11-25T2229Z-spc-md2465.html"), 2465);
  assert.strictEqual(p.topic, "winter"); assert.strictEqual(p.family, "winter"); assert.strictEqual(p.severe, false); assert.strictEqual(p.topicUnknown, false);
  assert.strictEqual(p.number, 2465); assert.strictEqual(p.validStart, "2026-11-25T21:30:00.000Z"); assert.strictEqual(p.expires, "2026-11-26T03:00:00.000Z");
  assert.ok(T.contains(p.geometry, [-90.1928, 38.6226])); assert.strictEqual(p.source.url, "https://www.spc.noaa.gov/products/md/2026/md2465.html"); assert.ok(/Heavy snow/.test(p.bulletin));
});
ok("MD 2474 (severe potential): severe, on the Severe Storms layer", () => {
  const p = F.parseMD(FX("spc-md2474.html"), 2474);
  assert.strictEqual(p.topic, "severe"); assert.strictEqual(p.family, "severe"); assert.strictEqual(p.severe, true); assert.strictEqual(p.expires, "2026-11-29T22:45:00.000Z");
});
ok("the map service alone (bulletin unreadable): topic unavailable, its own family, not severe; outline, number, end time and link kept", () => {
  const f = JSON.parse(FX("LIVE-2026-11-29T2101Z-md-service.json")).features[0], p = F.mdFromService(f, Date.parse("2026-11-29T21:01:00Z"));
  assert.strictEqual(p.topicUnknown, true); assert.strictEqual(p.topic, null); assert.strictEqual(p.family, "md"); assert.strictEqual(p.severe, false);
  assert.strictEqual(p.number, 2474); assert.strictEqual(p.expires, "2026-11-29T22:45:00.000Z"); assert.ok(p.geometry && T.contains(p.geometry, [-86.5886, 34.7262]));
  assert.strictEqual(p.source.url, "https://www.spc.noaa.gov/products/md/md2474.html"); assert.ok(/^Topic unavailable/.test(p.hazard));
});
ok("a bulletin whose Concerning line is unclear keeps the topic unavailable and stays out of Severe", () => {
  const p = F.parseMD(FX("spc-md2474.html").replace("Concerning...Severe potential...Watch unlikely", "Concerning...Fire weather"), 2474);
  assert.strictEqual(p.topic, null); assert.strictEqual(p.topicUnknown, true); assert.strictEqual(p.family, "md"); assert.strictEqual(p.severe, false); assert.ok(/^Topic unavailable/.test(p.hazard));
});
ok("MD 1803 (heavy rainfall, Sep 8, 2010; SPC's archived all-capitals bulletin): heavy rain, on the Flooding layer, never severe; times, area, summary, outline and its own year's link", () => {
  const p = F.parseMD(fs.readFileSync(path.join(__dirname, "fixtures", "threats", "md", "ARCHIVE-2010-09-08-spc-md1803.html"), "latin1"), 1803);
  assert.strictEqual(p.topic, "rain"); assert.strictEqual(p.family, "flood"); assert.strictEqual(F.MD_FAMILY[p.topic], "flood"); assert.strictEqual(p.topicUnknown, false); assert.strictEqual(p.severe, false);
  assert.strictEqual(p.number, 1803); assert.strictEqual(p.hazard, "Concerning heavy rainfall"); assert.strictEqual(p.area, "SE OK...NE TX");
  assert.strictEqual(p.validStart, "2010-09-08T21:34:00.000Z"); assert.strictEqual(p.expires, "2010-09-08T23:00:00.000Z");
  assert.ok(/^HEAVY RAIN WILL BE POSSIBLE/.test(p.headline)); assert.strictEqual(p.source.url, "https://www.spc.noaa.gov/products/md/2010/md1803.html");
  const iem = JSON.parse(FX("ARCHIVE-2010-09-08-iem-mcd1803.geojson")).features[0]; assert.strictEqual(iem.properties.CONCERN, "HEAVY RAINFALL");
  assert.deepStrictEqual(p.geometry.coordinates, iem.geometry.coordinates); // the bulletin's LAT...LON is IEM's archived outline
  assert.ok(T.contains(p.geometry, [-96.8103, 32.7905])); assert.ok(!T.contains(p.geometry, [-93.7926, 32.4757])); // Dallas inside, Shreveport outside
});
console.log("# pass " + n); console.log("# fail 0");
