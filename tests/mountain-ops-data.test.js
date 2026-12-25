/* Mountain Operations data layer: cutoffs across DST, accumulation completeness, shared grid cells, separate labels for
   snow level and freezing level, ridge vs zone wind, SNOTEL as a trend, and explicit missing or stale sources.
   Fixtures are real archived data (tests/fixtures/mountain, built by tools/mountain/build_fixtures.py). */
const assert = require("assert");
const C = require("../assets/ops-core.js"), M = require("../assets/mountain-ops-data.js");
const storm = require("./fixtures/mountain/storm-2026-12-03.json"), quiet = require("./fixtures/mountain/quiet-2026-12-24.json");
const H = 3600e3, TZ = "America/Denver", iso = (ms) => new Date(ms).toISOString().slice(0, 16) + "Z";

/* ---- local cutoffs ---- */
{ /* 6 AM cutoff: MST is UTC-7, MDT UTC-6; the day DST starts is 23 h, the day it ends is 25 h */
  const sp = M.cutoffPeriods(Date.parse("2027-03-12T12:00Z"), Date.parse("2027-03-16T12:00Z"), { tz: TZ, hour: 6 });
  assert.deepEqual(sp.map((p) => iso(p.endMs)), ["2027-03-12T13:00Z", "2027-03-13T13:00Z", "2027-03-14T12:00Z", "2027-03-15T12:00Z", "2027-03-16T12:00Z"], "6 AM local is 13Z in MST and 12Z in MDT");
  assert.deepEqual(sp.map((p) => p.hours), [24, 24, 23, 24, 24], "the period across spring forward is 23 h");
  assert.ok(sp[0].startMs < Date.parse("2027-03-12T12:00Z") && sp[0].endMs > Date.parse("2027-03-12T12:00Z"), "the period already under way at the start is included");
  const fa = M.cutoffPeriods(Date.parse("2026-10-31T12:00Z"), Date.parse("2026-11-02T14:00Z"), { tz: TZ, hour: 6 });
  assert.deepEqual(fa.map((p) => [iso(p.endMs), p.hours]), [["2026-11-01T13:00Z", 25], ["2026-11-02T13:00Z", 24], ["2026-11-03T13:00Z", 24]], "the period across fall back is 25 h (6 AM MDT Oct 31 to 6 AM MST Nov 1)");
  /* a cutoff inside the skipped hour lands at the first instant after the gap; inside the repeated hour, the first one */
  assert.equal(iso(M.localInstant(2027, 3, 14, 2, 30, TZ)), "2027-03-14T09:00Z", "2:30 AM does not exist on Mar 14: 3:00 AM MDT");
  assert.equal(iso(M.localInstant(2026, 11, 1, 1, 30, TZ)), "2026-11-01T07:30Z", "1:30 AM happens twice on Nov 1: the first (MDT)");
  /* midnight cutoff */
  const mid = M.cutoffPeriods(Date.parse("2026-12-24T12:00Z"), Date.parse("2026-12-26T12:00Z"), { tz: TZ, hour: 0 });
  assert.ok(mid.every((p) => new Date(p.endMs).getUTCHours() === 7 && p.hours === 24), "midnight MST is 07Z");
  assert.deepEqual(mid.map((p) => p.endLocal.d), [25, 26, 27], "periods are labelled by the local date they end");
}

/* ---- accumulation completeness ---- */
{ const t0 = Date.parse("2026-12-03T00:00Z"), ms = [...Array(10)].map((_, i) => t0 + i * H), v = ms.map((_, i) => (i === 0 ? null : 0.5));
  const full = M.sumHourly({ ms, v }, t0, t0 + 9 * H);
  assert.ok(full.complete && full.total === 4.5 && full.hoursExpected === 9, "complete when every hour-ending value is there");
  const early = M.sumHourly({ ms, v }, t0 - 3 * H, t0 + 3 * H);
  assert.ok(!early.complete && /starts after/.test(early.incompleteReason) && early.hoursCovered === 3, "a period starting before the forecast is incomplete and says why");
  const late = M.sumHourly({ ms, v }, t0 + 6 * H, t0 + 12 * H);
  assert.ok(!late.complete && /ends before/.test(late.incompleteReason), "a period running past the forecast is incomplete");
  const gap = v.slice(); gap[4] = null; const g = M.sumHourly({ ms, v: gap }, t0, t0 + 9 * H);
  assert.ok(!g.complete && g.missing.length === 1 && g.missing[0] === ms[4] && /1 hour/.test(g.incompleteReason), "a missing hour is named, never bridged");
}

/* ---- wind direction convention ---- */
assert.equal(M.dirFrom(0, -5), 0, "a wind blowing toward the south comes from the north (0 deg)");
assert.equal(M.dirFrom(-5, 0), 90, "toward the west: from the east (90 deg)");
assert.equal(M.dirFrom(0, 0), null, "calm has no direction");

/* ---- archived storm (Dec 2-3, 2026): HRRR only, NWS archive unavailable ---- */
{ const o = M.build(storm, { C });
  /* elevation: target vs model, and the shared cell */
  const pt = Object.fromEntries(o.points.map((p) => [p.id, p]));
  assert.deepEqual(o.points.map((p) => p.elevFt), [9094, 11299, 12441], "public elevations: Winter Park 2,772 m, Berthoud Summit SNOTEL 3,444 m, Mines Peak AWOS 3,792 m");
  assert.ok(o.points.every((p) => p.hrrr.modelElevFt != null && p.hrrr.diffFt === p.hrrr.modelElevFt - p.elevFt || Math.abs(p.hrrr.diffFt - (p.hrrr.modelElevFt - p.elevFt)) <= 1), "model minus target elevation is reported per point");
  assert.ok(pt.summit.hrrr.diffFt < -500, "the ridge sits far above the model ground of its cell");
  assert.deepEqual(o.sharedCells.hrrr, [["mid", "summit"]], "HRRR puts mid and summit in one 3 km cell: flagged");
  assert.deepEqual(o.series.mid.hrrr.snowIn, o.series.summit.hrrr.snowIn, "so their forecasts are identical, which is why the flag exists");
  /* NWS: explicit, not guessed */
  assert.ok(o.points.every((p) => p.nws.unavailable) && Object.values(o.status.nws).every((s) => s.state === "unavailable" && /archive/.test(s.reason)), "no NWS archive: unavailable with the reason");
  assert.ok(o.periods.mid.every((q) => q.nwsSnow === null), "no NWS snow totals invented");
  /* new snow by the 6 AM cutoff, model-native with provenance */
  const tc = o.periods.mid.toCutoff;
  assert.equal(iso(tc.endMs), "2026-12-03T13:00Z", "the next 6 AM MST cutoff after the run");
  assert.ok(tc.complete && tc.snowModelIn > 5 && tc.liquidIn > 0.3 && tc.peakRateInPerH > 0.5, "storm snow, liquid and peak rate to the cutoff");
  assert.ok(o.periods.mid.every((q) => !q.complete), "full report periods that run outside the 30 h forecast are marked incomplete");
  assert.ok(o.periods.mid.every((q) => q.impliedRatio == null || (q.impliedRatio > 5 && q.impliedRatio < 30)), "implied ratio is plausible when shown");
  assert.ok(o.periods.base.concat(o.periods.mid).every((q) => q.impliedRatio == null || q.liquidIn >= M.RATIO_MIN_LIQ_IN), "no ratio below 0.10 in of liquid");
  assert.match(o.labels.snowModel, /ASNOW/); assert.match(o.labels.impliedRatio, /not an observed density/);
  assert.ok(o.series.base.totals.stormModelIn < o.series.mid.totals.stormModelIn, "more model snow at the pass than at Winter Park");
  assert.ok(o.series.mid.totals.stormComplete && o.series.mid.hrrr.snowIn[1] != null, "the run total includes the first hour (ASNOW is zero at the run start)");
  /* SNOTEL: a trend, partial when the window is short */
  const tr = o.obs.snotel.periods.map((p) => p.trend);
  assert.ok(tr[0] && tr[0].depthChangeIn >= 4 && !tr[0].partial, "SNOTEL depth rose through the first report period");
  assert.ok(tr[1] && tr[1].partial, "the second period runs past the station data: partial");
  assert.match(tr[0].label, /not a measured new-snow/);
  /* gap-safe: knock out the readings near the period start; the trend must not reach back across the gap */
  { const g = JSON.parse(JSON.stringify(storm)), a = o.obs.snotel.periods[0].startMs;
    g.obs.BTSC2.rows = g.obs.BTSC2.rows.filter((r) => Math.abs(Date.parse(r.t) - a) > 5 * H);
    const t0 = M.build(g, { C }).obs.snotel.periods[0].trend;
    assert.ok(t0 && t0.partial && t0.gapStartH >= 5 && t0.fromMs >= a, "a gap at the start: partial, starts inside the period, gap reported"); }
  /* ws4's case: a reading long before the start with nothing near it must not be used as the base */
  { const g = JSON.parse(JSON.stringify(storm)), a = o.obs.snotel.periods[0].startMs;
    g.obs.BTSC2.rows = g.obs.BTSC2.rows.filter((r) => { const t = Date.parse(r.t); return t < a - 3 * H || t > a + 2 * H; });
    const t1 = M.build(g, { C }).obs.snotel.periods[0].trend;
    assert.ok(t1 && t1.fromMs >= a && t1.partial, "a reading 3 h or more before the start is never the base: the trend starts inside the period, partial"); }
  { const g = JSON.parse(JSON.stringify(storm)), a = o.obs.snotel.periods[0].startMs;
    g.obs.BTSC2.rows = g.obs.BTSC2.rows.filter((r) => Date.parse(r.t) !== a);
    const t2 = M.build(g, { C }).obs.snotel.periods[0].trend;
    assert.ok(t2 && Math.abs(t2.fromMs - a) <= H && !t2.partial, "a reading 1 h from the start is close enough"); }
  /* station vs forecast, for fields that exist */
  const names = o.comparisons.map((c) => c.name);
  assert.ok(names.some((n) => /HRRR 10 m summit cell vs AWOS/.test(n)) && names.some((n) => /700 hPa vs AWOS/.test(n)) && names.some((n) => /SNOTEL/.test(n)), "ridge and mid comparisons present");
  assert.ok(o.comparisons.every((c) => c.n >= 10), "each comparison has paired hours");
  assert.ok(!names.some((n) => /NWS/.test(n)), "no NWS comparison without NWS data");
  assert.equal(o.status.hrrr.missingFields.length, 0, "every requested HRRR field arrived");
  /* the warm start: the freezing level drops from above the pass to below it as the storm arrives */
  const fc = o.freezingCrossings.mid;
  assert.ok(fc.length >= 1 && fc[fc.length - 1].to === "below point", "freezing level falls below the pass");
  assert.ok(o.freezingCrossings.base.length >= 1, "and below Winter Park");
  assert.equal(o.crossings.mid, null, "no NWS snow-level crossings without NWS data");
}

/* ---- quiet case (Dec 24, 2026): live NWS snapshot plus HRRR ---- */
{ const o = M.build(quiet, { C });
  assert.ok(o.points.every((p) => p.nws.grid && p.nws.modelElevFt != null), "NWS grid cell and its elevation per point");
  assert.deepEqual(o.sharedCells.nws, [], "NWS (2.5 km) gives mid and summit separate cells");
  assert.deepEqual(o.sharedCells.hrrr, [["mid", "summit"]]);
  /* snow level and freezing level stay separate */
  const n = o.series.mid.nws, h = o.series.mid.hrrr;
  assert.ok(n.snowLevelFt.some((x) => x != null), "NWS snow level read from the grid");
  assert.ok(h.freezingLevelFt.every((x, i) => x != null || h.freezingBelowGround[i] || i === 0 && x == null), "HRRR freezing level read separately: a height, or flagged below the ground");
  assert.notEqual(o.labels.snowLevel, o.labels.freezingLevel); assert.match(o.labels.freezingLevel, /Not the snow level/);
  assert.ok(Object.values(o.crossings).every((c) => Array.isArray(c)), "snow level vs each point is computed");
  /* ridge vs zone wind, with the not-a-tower wording */
  assert.ok(h.wind700Mph.some((x) => x != null) && n.windMph.some((x) => x != null), "zone and 700 hPa winds present");
  assert.match(o.labels.ridgeWind700, /Not a ridge or lift-tower reading/); assert.match(o.labels.ridgeObs, /not a lift anemometer/);
  assert.match(o.labels.transportWind, /Technical detail only/);
  /* NWS snow totals use NWS's own intervals; split intervals say so */
  const tc = o.periods.mid.toCutoff;
  assert.ok(tc.nwsSnow && "prorated" in tc.nwsSnow, "NWS snow to the cutoff, with its prorated flag");
  /* the real summit sensor went silent on Dec 23: shown as stale with its last report, and no ridge comparison */
  assert.equal(o.status.ridgeObs.state, "stale"); assert.ok(o.status.ridgeObs.lastAgeH > 24 && /^2026-12-23/.test(o.status.ridgeObs.lastReport) && /no reports in this window/.test(o.status.ridgeObs.reason), "silent AWOS: last report and age");
  assert.ok(!o.comparisons.some((c) => /AWOS/.test(c.name)), "no ridge comparison while the sensor is silent");
  assert.ok(!o.comparisons.some((c) => !c.n), "no comparison is shown without paired hours");
  assert.ok(o.comparisons.concat(o.comparisonsUnavailable).some((c) => /SNOTEL/.test(c.name)), "the mid comparison is either shown or listed as unavailable");
  /* placeholders for reports not yet received are not reports */
  const lastRow = quiet.obs.BTSC2.rows[quiet.obs.BTSC2.rows.length - 1];
  if (lastRow.depthIn == null && lastRow.tempF == null) assert.ok(o.obs.snotel.rows.every((r) => r.depthIn != null || r.tempF != null || r.sweIn != null), "empty SNOTEL rows are dropped");
  /* freezing level below the model ground: no level, flagged (whole column below freezing) */
  const fb = o.series.base.hrrr.freezingBelowGround;
  assert.ok(fb.some(Boolean), "the cold quiet case has hours with no freezing level above the ground");
  assert.ok(o.series.base.hrrr.freezingLevelFt.every((x, i) => (fb[i] ? x === null : true)), "and those hours carry no number");
  /* staleness: move the clock */
  const later = M.build(quiet, { C, asOfMs: Date.parse(quiet.asOf) + 13 * H });
  assert.ok(Object.values(later.status.nws).every((s) => s.state === "stale"), "NWS older than 12 h is stale");
  assert.equal(later.status.snotel.state, "stale", "SNOTEL older than 3 h is stale");
  /* missing summit sensor */
  const noRidge = JSON.parse(JSON.stringify(quiet)); delete noRidge.obs["0CO"];
  const nr = M.build(noRidge, { C });
  assert.equal(nr.status.ridgeObs.state, "unavailable"); assert.equal(nr.obs.ridge, null);
  assert.ok(!nr.comparisons.some((c) => /AWOS/.test(c.name)), "no ridge comparison without the sensor");
  /* a missing NWS field is named */
  const part = JSON.parse(JSON.stringify(quiet)); delete part.nws.base.properties.snowLevel;
  const pr = M.build(part, { C });
  assert.ok(pr.status.nws.base.state === "partial" && pr.status.nws.base.missingFields.includes("snowLevel"), "a field missing from the NWS response is reported");
}

/* ---- adapter to the view's band shape (hour-starting) ---- */
{ const o = M.build(storm, { C }), b = M.toBands(o, storm);
  assert.deepEqual(b.area.bands.map((x) => x.id), ["base", "mid", "summit"]); assert.equal(b.area.tz, "America/Denver");
  assert.ok(b.area.bands.every((x) => x.verified && x.elevFt && x.modelElevFt && x.gridId && x.elevSource), "verified points with model elevation and grid id");
  assert.deepEqual(b.area.bands.find((x) => x.id === "mid").sharedWith, ["summit"], "shared cell carried to the view");
  const mid = b.area.bands[1], s = o.series.mid.hrrr;
  /* hour-starting: the record at t carries the hour-ending value valid at t+1h */
  mid.hours.forEach((h, i) => { assert.equal(h.t, o.ms[i]); if (s.snowIn[i + 1] != null) assert.ok(Math.abs(h.snowIn - s.snowIn[i + 1]) < 0.006, `snow shifted to hour-starting at ${i}`); });
  assert.ok(Math.abs(mid.hours.reduce((a, h) => a + (h.snowIn || 0), 0) - o.series.mid.totals.stormModelIn) < 0.1, "shifting keeps the storm total");
  assert.ok(mid.hours.every((h) => h.snowLevelFt === undefined), "no NWS snow level invented for the archived storm");
  assert.equal(mid.prov.snowIn.native, true, "ASNOW is model-native snow: the view may show a ratio from it");
  assert.ok(!mid.prov.precipIn.native, "liquid is not marked as native snow");
  assert.ok(mid.hours.every((h) => h.pressureHpa > 600 && h.pressureHpa < 720), "surface pressure for the wet bulb at 11,300 ft");
  assert.ok(b.stations.some((x) => x.kind === "snotel" && x.band === "mid") && b.stations.some((x) => x.id === "awos-0CO" && x.public && /not a lift anemometer/.test(x.note)), "SNOTEL and the public ridge station");
  assert.ok(b.bulletin.issued === null && b.bulletin.unavailable && /regional backcountry/.test(b.bulletin.label), "bulletin linked; its times stated as unavailable, not invented");
  const q = M.toBands(M.build(quiet, { C }), quiet);
  assert.ok(q.area.bands.every((x) => x.hours.some((h) => h.snowLevelFt != null || h.snowLevelBelowGround)), "NWS snow level per band in the live case");
  assert.ok(q.stations.find((x) => x.id === "awos-0CO").stale, "the silent ridge station is stale");
  assert.equal(q.stations.find((x) => x.id === "awos-0CO").lastReportT, Date.parse("2026-12-23T09:15Z"), "the station carries its last report time (ms)");
  assert.ok(q.stations.find((x) => x.id === "snotel-335").lastReportT <= q.now, "SNOTEL last report at or before now"); }

/* ---- wording guard: weather inputs only ---- */
{ const text = JSON.stringify([M.LABELS, M.UNAVAILABLE, M.LINKS]).toLowerCase();
  assert.ok(!/\b(safe|unsafe|cleared|danger rating|open the lift|close the)\b/.test(text.replace(/not a lift anemometer|not a ridge or lift-tower reading/g, "")), "no safety, clearance or closure claims");
  assert.match(M.LABELS.patrol, /Use your patrol assessment/);
  assert.ok(M.UNAVAILABLE.some((u) => u.field === "observedNewSnow") && M.UNAVAILABLE.some((u) => u.field === "summitVisibilityForecast") && M.UNAVAILABLE.some((u) => u.field === "snowDensity"), "unsupported fields are listed as unavailable");
  assert.match(M.LINKS.regionalAvalanche.label, /Regional backcountry forecast/);
}
/* ---- the run before: quiet case from the HRRR 06Z Dec 24 run, same points, cells and valid hours as the 12Z case ---- */
{ const q6 = require("./fixtures/mountain/quiet-2026-12-24-06z.json");
  assert.equal(q6.hrrr.init, "2026-12-24T06:00Z"); assert.equal(quiet.hrrr.init, "2026-12-24T12:00Z");
  assert.deepEqual(q6.hrrr.points, quiet.hrrr.points, "same HRRR cells");
  assert.deepEqual(q6.hrrr.hours.map((h) => h.valid), quiet.hrrr.hours.map((h) => h.valid), "same 37 valid hours (06Z f06-f42 vs 12Z f00-f36)");
  assert.ok(q6.hrrr.hours.every((h) => !h.missing.length), "every field present in every hour");
  assert.deepEqual(q6.obs, quiet.obs, "same observations"); assert.deepEqual(q6.window, quiet.window);
  assert.ok(Object.values(q6.nws).every((x) => /No NWS gridpoint archive/.test(x.unavailable)), "NWS for the earlier run was not archived, and says so");
  const o6 = M.build(q6, { C }), b6 = M.toBands(o6, q6).area.bands;
  const shift = [Date.parse("2026-12-24T21:00Z"), Date.parse("2026-12-25T15:00Z")];
  for (const b of b6) { const hs = b.hours.filter((h) => h.t >= shift[0] && h.t < shift[1]);
    assert.equal(hs.length, 18, `${b.id}: all 18 shift-board hours (2 PM to 8 AM MT) covered`);
    assert.ok(hs.every((h) => h.tempF != null && h.tdF != null && h.gustMph != null && h.precipIn != null), `${b.id}: temperature, dew point, gust and precipitation in every shift hour`); }
}
console.log("ok - mountain ops data: DST cutoffs, completeness, shared cells, snow level vs freezing level, ridge vs zone wind, SNOTEL trend, missing/stale sources");
