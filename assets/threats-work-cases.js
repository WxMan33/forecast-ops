/* Work outlook PROTOTYPE: SAMPLE cases for the contractor pilot demo. Everything here is SYNTHETIC guidance written to
   exercise the rules (assets/threats-work-core.js); it is not a forecast and not a replay of real NWS products.
   Sites are generic public areas in the Cincinnati Tri-State; tags are what a contractor would enter. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ThreatsWorkCases = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const SITES = [
    { id: "mtadams", name: "Mount Adams office", note: "steep access road", lat: 39.1095, lon: -84.4985, group: "Downtown route", tags: ["steep"] },
    { id: "covington", name: "Covington garage", note: "shaded top deck", lat: 39.0837, lon: -84.5086, group: "Downtown route", tags: ["shaded", "exposed"] },
    { id: "ftthomas", name: "Fort Thomas clinic", note: "exposed entry ramp", lat: 39.0750, lon: -84.4480, group: "Downtown route", tags: ["ramp"] },
    { id: "blueash", name: "Blue Ash office park", note: "flat lot", lat: 39.2320, lon: -84.3780, group: "North route", tags: ["flat"] },
    { id: "mason", name: "Mason retail lot", note: "flat lot", lat: 39.3600, lon: -84.3100, group: "North route", tags: ["flat"] }
  ].map((s) => Object.assign({ tagSource: "contractor" }, s));
  const WINTER_CREW = { plowIn: 1, pretreat: true, rainStopIn: 0.25, mowDryHours: 24, sprayMaxRainIn: 0.05 };
  const day = (date, o) => Object.assign({ date, snowIn: [0, 0], rainIn: 0, popPct: 10, minF: 25, maxF: 34, type: "none" }, o);
  const CASES = {
    snow: {
      title: "Light snow: steep site vs flat site", season: "cold", start: "2026-01-12",
      blurb: "The same light snow for every site. The steep and shaded sites are flagged; the flat lots stay below the plow trigger.",
      days: [
        day("2026-01-12", { minF: 22, maxF: 31, popPct: 5 }),
        day("2026-01-13", { snowIn: [0.3, 0.8], popPct: 70, minF: 24, maxF: 30, type: "snow", timing: "after midnight into the morning commute" }),
        day("2026-01-14", { minF: 18, maxF: 27, popPct: 10 }),
        day("2026-01-15", { minF: 20, maxF: 33, popPct: 15 }),
        day("2026-01-16", { snowIn: [1, 3], popPct: 60, minF: 21, maxF: 29, type: "snow", timing: "Friday afternoon and evening (timing could shift)" }),
        day("2026-01-17", { minF: 14, maxF: 24, popPct: 10 }),
        day("2026-01-18", { minF: 16, maxF: 30, popPct: 10 })
      ],
      trend: { text: "A colder pattern may continue. Snow is possible but the timing and amounts are unknown this far out." }
    },
    freeze: {
      title: "Wet to freeze", season: "cold", start: "2026-02-02",
      blurb: "Rain on mild days, then a hard freeze. Wet surfaces can refreeze even with no snow in the forecast.",
      days: [
        day("2026-02-02", { rainIn: 0.4, popPct: 80, minF: 38, maxF: 47, type: "rain", timing: "most of the day" }),
        day("2026-02-03", { rainIn: 0.3, popPct: 70, minF: 34, maxF: 41, type: "rain", timing: "ending by evening, then turning much colder" }),
        day("2026-02-04", { minF: 21, maxF: 29, popPct: 5 }),
        day("2026-02-05", { minF: 19, maxF: 31, popPct: 5 }),
        day("2026-02-06", { minF: 24, maxF: 37, popPct: 10 }),
        day("2026-02-07", { minF: 30, maxF: 42, popPct: 15 }),
        day("2026-02-08", { minF: 31, maxF: 45, popPct: 20 })
      ]
    },
    quiet: {
      title: "Cold and dry", season: "cold", start: "2026-01-26",
      blurb: "Cold but dry all week: nothing for these triggers.",
      days: ["2026-01-26", "2026-01-27", "2026-01-28", "2026-01-29", "2026-01-30", "2026-01-31", "2026-02-01"].map((d, i) => day(d, { minF: 15 + i, maxF: 28 + i, popPct: 5 }))
    },
    rain: {
      title: "Spring workweek with rain gaps", season: "warm", start: "2026-04-13",
      blurb: "Mowing and site work: two rain days, a soft-ground day after each, and the dry windows between them.",
      crew: { plowIn: 1, rainStopIn: 0.25, mowDryHours: 24, sprayMaxRainIn: 0.05 },
      observed: { rain72hIn: null },
      days: [
        day("2026-04-13", { season: "warm", minF: 48, maxF: 66, popPct: 10 }),
        day("2026-04-14", { season: "warm", rainIn: 0.6, popPct: 80, minF: 52, maxF: 63, type: "rain", timing: "morning through mid-afternoon" }),
        day("2026-04-15", { season: "warm", minF: 47, maxF: 64, popPct: 10 }),
        day("2026-04-16", { season: "warm", minF: 50, maxF: 70, popPct: 15, rainIn: 0.02 }),
        day("2026-04-17", { season: "warm", rainIn: 0.3, popPct: 60, minF: 55, maxF: 68, type: "rain", timing: "afternoon storms possible" }),
        day("2026-04-18", { season: "warm", minF: 50, maxF: 66, popPct: 10 }),
        day("2026-04-19", { season: "warm", minF: 49, maxF: 69, popPct: 5 })
      ],
      trend: { text: "Warmer than normal, with a chance of a wetter stretch. Which days is unknown this far out." }
    }
  };
  return { SITES, WINTER_CREW, CASES };
});
