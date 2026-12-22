// Work outlook prototype (assets/threats-work-core.js) against the SAMPLE cases in assets/threats-work-cases.js.
// Run: node tests/threats-work.test.js
const test = require("node:test");
const assert = require("node:assert");
const W = require("../assets/threats-work-core.js");
const C = require("../assets/threats-work-cases.js");

const run = (key, over = {}) => {
  const c = C.CASES[key];
  return W.outlook({ sites: C.SITES, crew: c.crew || C.WINTER_CREW, days: c.days, trend: c.trend, observed: c.observed, start: c.start, ...over });
};
const byId = (day) => Object.fromEntries(day.sites.map((s) => [s.site.id, s]));
const SENSITIVE = ["steep", "ramp", "shaded", "exposed"];
const FLAT = C.SITES.filter((s) => !s.tags.some((t) => SENSITIVE.includes(t))).map((s) => s.id);
const TAGGED = C.SITES.filter((s) => s.tags.some((t) => SENSITIVE.includes(t))).map((s) => s.id);

test("sample sites include both hill-type and flat sites", () => {
  assert.ok(TAGGED.length >= 2 && FLAT.length >= 2, `tagged ${TAGGED} flat ${FLAT}`);
});

test("light snow: the steep/exposed sites need a crew, the flat ones are a watch", () => {
  const o = run("snow"), tue = o.days[1], s = byId(tue);
  assert.strictEqual(tue.status, "staff");
  for (const id of TAGGED) { assert.strictEqual(s[id].status, "staff", id); assert.match(s[id].reason, /below your plow trigger, but this site has/); }
  for (const id of FLAT) { assert.strictEqual(s[id].status, "watch", id); assert.match(s[id].reason, /stays below your 1 in plow trigger on a flat lot/); }
  assert.match(tue.summary, new RegExp(`sensitive sites only \\(${TAGGED.length} of ${C.SITES.length}\\)`));
});

test("snow at or above the plow trigger needs a crew at every site", () => {
  const fri = run("snow").days[4];
  assert.strictEqual(fri.status, "staff");
  assert.ok(fri.sites.every((x) => x.status === "staff"));
});

test("the same light snow with no tagged sites never asks for a crew", () => {
  const plain = C.SITES.map((s) => ({ ...s, tags: ["flat"] }));
  const c = C.CASES.snow, o = W.outlook({ sites: plain, crew: C.WINTER_CREW, days: c.days, start: c.start });
  assert.strictEqual(o.days[1].status, "watch");
});

test("wet then a night below freezing is flagged as a possible refreeze", () => {
  const tue = run("freeze").days[1], s = byId(tue);
  assert.strictEqual(tue.status, "staff");
  for (const id of TAGGED) assert.strictEqual(s[id].status, "staff", id);
  for (const id of FLAT) assert.strictEqual(s[id].status, "watch", id);
  for (const x of tue.sites) assert.match(x.reason, /refreeze/), assert.match(x.reason, /air temperature/);
});

test("rain week: work windows on Today, Thu and Sun; rain and soft ground in between", () => {
  const o = run("rain");
  assert.deepStrictEqual(o.windows.map((w) => w.name || w), ["Today", "Thu", "Sun"]);
  assert.deepStrictEqual(o.days.map((d) => d.status), ["work", "watch", "watch", "work", "watch", "watch", "work"]);
  assert.match(o.days[2].summary, /ground may be soft/);
});

test("a missing rain observation is said out loud, not assumed dry", () => {
  const today = run("rain").days[0];
  assert.ok(today.sites.some((x) => /check the ground/i.test(x.reason)), JSON.stringify(today.sites.map((x) => x.reason)));
});

test("quiet case: nothing to plan, no work-stopping days", () => {
  const o = run("quiet");
  assert.ok(o.days.every((d) => d.status === "quiet"));
  assert.strictEqual(o.top.length, 0);
});

test("days 8-10 stay a broad, low-confidence trend, never day-by-day", () => {
  for (const k of ["snow", "rain"]) {
    const o = run(k);
    assert.strictEqual(o.trend.confidence, "low", k);
    assert.strictEqual(o.days.length, 7, k);
  }
  assert.strictEqual(run("quiet").trend, null);
});

test("confidence drops with lead time", () => {
  const d = run("snow").days;
  assert.strictEqual(d[1].confidence, "higher");
  assert.notStrictEqual(d[4].confidence, "higher");
});

test("plain wording: no jargon and correct articles", () => {
  const all = Object.keys(C.CASES).flatMap((k) => run(k).days.flatMap((d) => [d.summary, ...d.sites.map((x) => x.reason)]));
  for (const t of all) {
    assert.doesNotMatch(t, /\b(QPF|PoP|GLM|SLR|WSSI|ensemble)\b/, t);
    assert.doesNotMatch(t, /\ba [aeiou]/i, t);
    assert.doesNotMatch(t, /(^|[^\d])\.\d/, t);
  }
});

test("every result carries its notes (pavement not measured, flags come from the site list)", () => {
  const n = run("snow").notes.join(" ");
  assert.match(n, /pavement/i);
  assert.match(n, /site list/i);
});

test("first call: the day that needs attention, the site that comes first, and why", () => {
  const snow = run("snow").firstCall;
  assert.strictEqual(snow.day.date, "2026-01-13"); assert.strictEqual(snow.status, "staff");
  assert.ok(snow.site && snow.site.tags.some((t) => SENSITIVE.includes(t)), "a sensitive site, not a flat lot");
  assert.match(snow.why, /below your plow trigger.*steep approach/);
  const frz = run("freeze").firstCall;
  assert.match(frz.why, /refreeze Tuesday night into Wednesday morning/);
  // a day that is the same at every site names no single site
  const rain = run("rain").firstCall;
  assert.strictEqual(rain.day.date, "2026-04-14"); assert.strictEqual(rain.site, null); assert.strictEqual(rain.allSites, true);
  assert.strictEqual(run("quiet").firstCall, null);
});

test("rain gaps: dry days next to rain, and a morning before afternoon rain (timing could shift); none in winter", () => {
  const g = run("rain").gaps.map((x) => x.text);
  assert.deepStrictEqual(g, ["Today dry, before tomorrow's rain", "Thu dry, before Fri's rain", "Fri morning, before rain timed for the afternoon (timing could shift)"]);
  assert.ok(!g.some((t) => /Wed/.test(t)), "Wednesday's soft ground is not a gap");
  for (const k of ["snow", "freeze", "quiet"]) assert.deepStrictEqual(run(k).gaps, []);
});
