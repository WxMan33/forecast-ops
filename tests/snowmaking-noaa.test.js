// Snowmaking resort screens on NOAA's point files (assets/snowmaking-noaa.js): HRRR to 48 h, NBM to 168 h, then no forecast.
// Real files from main (cycle 2026-12-28 00Z): the two demo points of the Region's HRRR file, and NBM's CVG entry moved
// onto a demo resort's point to stand in for its site-list entry.
// Run with: node tests/snowmaking-noaa.test.js
const A = require("node:assert/strict"), fs = require("fs"), path = require("path");
const C = require("../assets/snowmaking-core.js"), N = require("../assets/snowmaking-noaa.js");
let n = 0; const test = (s, f) => { f(); console.log("PASS " + s); n++; };
const fx = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/snowmaking", f), "utf8"));
const HRRR = fx("hrrr-demo-2026122800.json"), NBM0 = fx("nbm-cvg-2026122800.json");
const SITE = { lat: 39.14717, lon: -84.88726 }, TZ = "America/New_York", NOW = Date.parse("2026-12-28T03:00:00Z"), H = 3600e3;
const onSite = (f) => { const c = JSON.parse(JSON.stringify(f)); c.points[0].lat = SITE.lat; c.points[0].lon = SITE.lon; return c; };
const NBM = onSite(NBM0);
const runBoard = (b) => N.beyondNights(C.nights(C.classify(b.blend, C.DEMO_PROFILE), C.DEMO_PROFILE, { tz: TZ, now: NOW, count: 7 }), { now: NOW, end: b.end, tz: TZ, localParts: C.localParts });

test("parity S7: a wind gap in the point's own quality refuses the run (the collector records none in unavailableHours); 'na' doesn't", () => {
  const withQ = (q) => { const c = JSON.parse(JSON.stringify(HRRR)); c.points.find((p) => p.id === "demo-a").members.deterministic.quality = q; return c; };
  const bad = N.entry(withQ({ wind_speed_10m: { upstream_unavailable: [5, 6] }, wind_gusts_10m: { error: [6, 7] } }), "hrrr", SITE, NOW);
  A.equal(bad.file, undefined); A.match(bad.why, /part of the HRRR run failed to download \(wind missing at 3 hours\)/);
  A.ok(N.entry(withQ({ wind_speed_10m: { na: [0] }, visibility: { upstream_unavailable: [1, 2] } }), "hrrr", SITE, NOW).file, "by design (na) and fields the page doesn't read don't count");
  A.equal(C.windGaps({ quality: { wind_gusts_10m: { stale: [1], missing: [2] } } }), 2); A.equal(C.windGaps({}), 0); A.equal(C.windGaps(null), 0); });
test("parity S1 (option B): NOAA hours carry the one model's wind direction; Zone B's drift rule stays a check, calm hours clear it", () => {
  const b = N.build({ hrrr: HRRR, nbm: NBM, site: SITE, now: NOW, C }), raw = HRRR.points.find((p) => p.id === "demo-a").members.deterministic.hourly;
  const h3 = b.sources.hrrr.hours[3]; A.equal(h3.dirOneModel, true); A.equal(h3.dirAgree, false);
  A.equal(h3.dirDeg, raw.wind_speed_10m[3] > 0 ? raw.wind_direction_10m[3] : null, "HRRR's own earth-relative direction at that hour");
  const nb = b.sources.nbm.hours; A.ok(nb.some((h) => h.interp) && nb.filter((h) => h.interp).every((h) => h.dirDeg === null), "no direction is interpolated between NBM's steps");
  const t0 = Date.parse("2026-12-29T03:00:00Z"), mk = (o) => Array.from({ length: 6 }, (_, k) => ({ t: t0 + k * H, tempF: 20, rh: 60, pressureHpa: 990, windMph: 5, gustMph: 8, ...o }));
  const plan = (hs) => { const cl = C.classify(hs, C.DEMO_PROFILE); return C.zonePlan(cl, C.DEMO_PROFILE, { net: { start: t0, end: t0 + 6 * H } }, null, { now: t0 }).rows.find((r) => r.zone.id === "b"); };
  const one = plan(mk({ dirDeg: 290, dirCalm: false, dirAgree: false, dirOneModel: true }));
  A.equal(one.state, "unknown"); A.equal(one.reason, "wind direction from one model only; check the SE drift rule", "never 'models disagree' for one model");
  A.equal(plan(mk({ dirDeg: null, dirCalm: true, dirAgree: false, dirOneModel: true })).state, "ready", "calm hours clear the rule, as on the Blend path");
  A.match(plan(mk({ dirDeg: 290, dirAgree: false })).reason, /^models disagree on wind direction/, "the Blend path's wording is unchanged"); });
/* parity S2: GFS and ECMWF IFS compared, never blended. Fixtures: the real files' CVG entry (main 82ceb9a8), trimmed; here
   moved onto the demo resort and shifted 48 h earlier to line up with the HRRR fixture (synthetic placement, real values) */
const shift = (f, h) => { const c = JSON.parse(JSON.stringify(f)), d = (s) => new Date(Date.parse(s) - h * H).toISOString().slice(0, 16) + "Z";
  c.cycle = new Date(Date.parse(c.cycle) - h * H).toISOString(); c.times = c.times.map(d); c.points[0].lat = SITE.lat; c.points[0].lon = SITE.lon;
  Object.values(c.points[0].members.deterministic.intervals || {}).forEach((ws) => ws.forEach((w) => { w.s = d(w.s); w.e = d(w.e); })); return c; };
const GFS = shift(fx("gfs-cvg-2026122918.json"), 48), IFS = shift(fx("ifs-cvg-2026122912.json"), 48);
test("parity S2: GFS and IFS age limits are the site's own (point-sources.js)", () => {
  const P = require("../assets/point-sources.js"), age = (f) => P.SOURCES.find((s) => s.file === f).maxAgeH;
  A.equal(N.MAX_AGE_H.gfs, age("gfs")); A.equal(N.MAX_AGE_H.ifs, age("ifs")); A.equal(N.MAX_AGE_H.hrrr, N.FRESH_H); A.equal(N.MAX_AGE_H.nbm, N.FRESH_H); });
test("parity S2: GFS and IFS are compared, never in the screen's hours; standard-atmosphere pressure; ECMWF flagged", () => {
  const base = N.build({ hrrr: HRRR, nbm: NBM, site: SITE, now: NOW, C }), b = N.build({ hrrr: HRRR, nbm: NBM, gfs: GFS, ifs: IFS, site: SITE, now: NOW, C });
  /* option C: GFS and IFS take part in the direction (below); everything else in the screen's hours is unchanged */
  const noDir = (hs) => hs.map((h) => Object.fromEntries(Object.entries(h).filter(([k]) => !/^dir/.test(k))));
  A.deepEqual(noDir(b.blend), noDir(base.blend), "the screen's hours are unchanged, direction aside");
  A.deepEqual(Object.keys(b.sources), ["hrrr", "nbm", "gfs", "ifs"]); A.ok(b.sources.gfs.compareOnly && b.sources.ifs.compareOnly);
  A.ok(b.sources.gfs.hours.every((h) => h.src === "gfs" && h.pressureHpa === b.pressureHpa && h.pressureSource === "standard"));
  A.ok(b.sources.ifs.hours.some((h) => h.interp) && b.sources.ifs.hours.every((h) => h.src === "ifs"));
  A.equal(b.ecmwf, true); A.equal(base.ecmwf, false); A.equal(b.compare.ifs.license, "CC-BY-4.0"); A.equal(b.compare.ifs.cycle, IFS.cycle);
  A.ok(Math.round((NOW - Date.parse(IFS.cycle)) / H) > N.FRESH_H, "an IFS run older than HRRR's 12 h is still used (24 h)");
  const cw = C.compareWindows(b, C.DEMO_PROFILE, { now: NOW }); A.deepEqual(Object.keys(cw.per), ["hrrr", "nbm", "gfs", "ifs"]); A.equal(cw.per.ifs.name, "ECMWF IFS"); });
test("parity S2: the run board's 'models differ' now has independent models for nights 4-7", () => {
  const warm = JSON.parse(JSON.stringify(IFS)); warm.points[0].members.deterministic.hourly.temperature_2m = warm.points[0].members.deterministic.hourly.temperature_2m.map((v) => (v == null ? v : v + 6));
  const nightsWith = (ifs) => { const b = N.build({ hrrr: HRRR, nbm: NBM, gfs: GFS, ifs, site: SITE, now: NOW, C }), models = Object.fromEntries(Object.entries(b.sources).map(([k, s]) => [k, s.hours]));
    return C.nights(C.classify(b.blend, C.DEMO_PROFILE), C.DEMO_PROFILE, { tz: TZ, now: NOW, count: 7, models }).filter((n) => n.outlook); };
  const same = nightsWith(IFS), apart = nightsWith(warm);
  A.ok(apart.length && apart.every((n) => n.models && n.models.gfs != null && n.models.ifs != null), "GFS and IFS reach nights 4-7");
  A.ok(apart.every((n) => n.disagree === true && n.spreadF >= 3), "IFS 6 °C warmer: every outlook night reads models differ");
  A.ok(same.some((n) => n.models && Object.keys(n.models).length >= 2), "the real runs are compared too"); });
test("parity S2: a GFS or IFS file that can't be used is named, not compared", () => {
  const old = N.build({ hrrr: HRRR, nbm: NBM, gfs: GFS, ifs: { ...IFS, cycle: new Date(NOW - 25 * H).toISOString() }, site: SITE, now: NOW, C });
  A.equal(old.sources.ifs, undefined); A.match(old.compare.ifs.why, /IFS run 25 h old/); A.equal(old.ecmwf, false);
  const off = N.build({ hrrr: HRRR, nbm: NBM, gfs: fx("gfs-cvg-2026122918.json"), ifs: null, site: SITE, now: NOW, C });
  A.equal(off.sources.gfs, undefined); A.match(off.compare.ifs.why, /didn't load/);
  A.match(N.build({ hrrr: HRRR, nbm: NBM, gfs: { error: true, reason: "HTTP 404" }, site: SITE, now: NOW, C }).compare.gfs.why, /the GFS file didn't load \(HTTP 404\)/);
  const nc = N.build({ hrrr: HRRR, nbm: NBM, gfs: GFS, ifs: { ...IFS, license: "CC-BY-NC-4.0" }, site: SITE, now: NOW, C, commercial: true });
  A.equal(nc.sources.ifs, undefined); A.match(nc.compare.ifs.why, /isn't cleared for commercial use/); });

/* parity option C: wind direction agreed across the screen's model (HRRR, then NBM), GFS and IFS, at Blend's DIR_AGREE */
const hr = (t, src, deg, extra = {}) => ({ t, src, dirDeg: deg, dirCalm: false, dirVariable: false, dirAgree: false, dirOneModel: true, interp: false, windMph: 8, ...extra });
const srcs = (t, d) => ({ hrrr: { hours: [hr(t, "hrrr", d.hrrr)] }, gfs: { hours: d.gfs === undefined ? [] : [hr(t, "gfs", d.gfs, d.gfsX)] }, ifs: { hours: d.ifs === undefined ? [] : [hr(t, "ifs", d.ifs, d.ifsX)] } });
test("option C: equal-weight mean of HRRR, GFS and IFS; Blend's DIR_AGREE, unchanged", () => {
  A.deepEqual(N.DIR_AGREE, require("../assets/blend-path.js").DIR_AGREE); A.deepEqual(N.DIR_AGREE, { spreadDeg: 45, minAgreement: 0.8 });
  const one = (d) => N.agreeDirs([hr(NOW, "hrrr", d.hrrr)], srcs(NOW, d))[0];
  const a = one({ hrrr: 100, gfs: 130, ifs: 160 }); // mean 130, widest gap 30
  A.equal(a.dirDeg, 130); A.equal(a.dirAgree, true); A.equal(a.dirOneModel, false); A.equal(a.dirSpreadDeg, 30); A.equal(a.dirOwnDeg, 100); A.deepEqual(a.dirModels, { hrrr: 100, gfs: 130, ifs: 160 });
  const w = one({ hrrr: 350, gfs: 10 }); A.equal(w.dirDeg, 0); A.equal(w.dirAgree, true, "across north: 350 and 10 average to 0, not 180");
  const d = one({ hrrr: 90, gfs: 180 }); A.equal(d.dirAgree, false, "90 apart: spread 45 but agreement 0.71 < 0.8"); A.equal(d.dirOneModel, false);
  const s = one({ hrrr: 100, gfs: 150, ifs: 150 }); A.equal(s.dirSpreadDeg, 34); A.equal(s.dirAgree, true);
  const f = one({ hrrr: 60, gfs: 160, ifs: 160 }); A.equal(f.dirAgree, false, "HRRR 67 deg from the mean");
  const solo = one({ hrrr: 100 }); A.equal(solo.dirOneModel, true); A.equal(solo.dirAgree, false); A.equal(solo.dirDeg, 100);
  const lerp = one({ hrrr: 100, gfs: 130, ifs: 160, ifsX: { interp: true } }); A.deepEqual(Object.keys(lerp.dirModels), ["hrrr", "gfs"], "a drawn-between IFS hour never counts");
  const calm = N.agreeDirs([hr(NOW, "hrrr", null, { dirCalm: true, windMph: 0 })], srcs(NOW, { hrrr: null, gfs: 130, ifs: 160 }))[0];
  A.equal(calm.dirCalm, true); A.equal(calm.dirDeg, null, "calm only from the screen's own model: GFS and IFS don't add a direction"); });
test("option C: NBM is the screen's model in its own hours; HRRR's file never adds to an NBM hour", () => {
  const t = NOW + 60 * H, b = N.agreeDirs([hr(t, "nbm", 200)], { hrrr: { hours: [hr(t, "hrrr", 20)] }, nbm: { hours: [hr(t, "nbm", 200)] }, gfs: { hours: [hr(t, "gfs", 210)] }, ifs: { hours: [] } })[0];
  A.deepEqual(b.dirModels, { nbm: 200, gfs: 210 }); A.equal(b.dirAgree, true); A.equal(b.dirDeg, 205);
  /* an NBM between-step hour (no direction of its own) where only GFS has one: GFS's, one model, never agreement (ws4) */
  const g = N.agreeDirs([hr(t, "nbm", null, { interp: true })], { nbm: { hours: [] }, gfs: { hours: [hr(t, "gfs", 140)] }, ifs: { hours: [] } })[0];
  A.equal(g.dirDeg, 140); A.equal(g.dirOneModel, true); A.equal(g.dirAgree, false); A.deepEqual(g.dirModels, { gfs: 140 }); A.equal(g.dirOwnDeg, null);
  const t0 = Date.parse("2026-12-29T03:00:00Z"), hs = Array.from({ length: 6 }, (_, k) => ({ ...g, t: t0 + k * H, tempF: 20, rh: 60, pressureHpa: 990, windMph: 5, gustMph: 8 }));
  const zb = C.zonePlan(C.classify(hs, C.DEMO_PROFILE), C.DEMO_PROFILE, { net: { start: t0, end: t0 + 6 * H } }, null, { now: t0 }).rows.find((r) => r.zone.id === "b");
  A.equal(zb.state, "unknown"); A.match(zb.reason, /^wind direction from one model only/, "the zone says one model, as Details does"); });
test("option C: where HRRR alone would trip Zone B's SE rule, the agreed mean does not (the behaviour change)", () => {
  /* Zone B: no wind from SE (112.5-157.5 deg). HRRR 125 (SE) on its own: one model, so the zone is unknown, as before.
     With GFS 95 and IFS 100 the mean is 107 (ESE): the three agree within 45 deg, so the SE rule reads 107 and clears. */
  const t0 = Date.parse("2026-12-29T03:00:00Z"), hours = Array.from({ length: 6 }, (_, k) => t0 + k * H);
  const mk = (deg, src = "hrrr") => hours.map((t) => ({ ...hr(t, src, deg), tempF: 20, rh: 60, pressureHpa: 990, windMph: 5, gustMph: 8 }));
  const sources = { hrrr: { hours: mk(125) }, gfs: { hours: mk(95, "gfs") }, ifs: { hours: mk(100, "ifs") } };
  const alone = mk(125), agreed = N.agreeDirs(mk(125), sources);
  A.ok(agreed.every((h) => h.dirDeg === 107 && h.dirAgree && h.dirOwnDeg === 125), "mean 107, agreed, HRRR's own 125 kept");
  const zone = (hs) => C.zonePlan(C.classify(hs, C.DEMO_PROFILE), C.DEMO_PROFILE, { net: { start: t0, end: t0 + 6 * H } }, null, { now: t0 }).rows.find((r) => r.zone.id === "b");
  const z0 = zone(alone), z1 = zone(agreed);
  A.equal(z0.state, "unknown"); A.match(z0.reason, /wind direction from one model only/);
  A.equal(z1.state, "ready", `with agreement the SE rule reads 107 (ESE) and clears (${z1.state}: ${z1.reason})`);
  /* the same mean the other way: HRRR 100 (ESE) alone, GFS and IFS 130 and 140 (SE) put the mean at 123 (SE): blocked */
  const back = N.agreeDirs(mk(100), { hrrr: { hours: mk(100) }, gfs: { hours: mk(130, "gfs") }, ifs: { hours: mk(140, "ifs") } });
  A.equal(back[0].dirDeg, 123); A.equal(zone(back).state, "out", `HRRR alone (ESE) is outvoted by the agreed mean (SE): ${zone(back).reason}`);
  /* and where the models disagree, it stays unknown, now worded as a disagreement */
  const split = N.agreeDirs(mk(125), { ...sources, gfs: { hours: mk(30, "gfs") }, ifs: { hours: mk(220, "ifs") } });
  const z2 = zone(split); A.equal(z2.state, "unknown"); A.match(z2.reason, /models disagree on wind direction/); });
test("HRRR hours: 48 hour-starting hours at the resort, its own surface pressure and precipitation type, in page units", () => {
  const b = N.build({ hrrr: HRRR, nbm: null, site: SITE, now: NOW, C }), hs = b.sources.hrrr.hours, raw = HRRR.points.find((p) => p.id === "demo-a").members.deterministic.hourly;
  A.equal(hs.length, 48, "49 times; the last has no next hour, so no amount, and is dropped");
  A.ok(hs.every((h) => h.src === "hrrr" && h.pressureSource === "model" && h.wbPressureBandF === null && "ptype" in h));
  A.equal(hs[0].t, Date.parse(HRRR.times[0])); A.equal(hs[0].pressureHpa, raw.surface_pressure[0]);
  A.ok(Math.abs(hs[0].tempF - (raw.temperature_2m[0] * 9 / 5 + 32)) < 1e-9, "°C → °F");
  A.ok(Math.abs(hs[0].windMph - raw.wind_speed_10m[0] * 1.150779) < 1e-9, "kn → mph");
  A.ok(Math.abs(hs[0].precipIn - raw.precipitation[1] / 25.4) < 1e-12, "the hour starting at t takes the amount for the hour ending at t + 1");
  A.equal(hs[0].ptype, HRRR.points.find((p) => p.id === "demo-a").members.deterministic.hourly.ptype[1] || null, "the type moves back with the amount (the Region's convention)");
  const want = C.wetBulbF(hs[3].tempF, hs[3].rh, hs[3].pressureHpa); A.equal(hs[3].wbF, want); });
test("no NBM entry for the resort (today's site list): HRRR only, the reason says so, nights past 48 h have no forecast", () => {
  const b = N.build({ hrrr: HRRR, nbm: NBM0, site: SITE, now: NOW, C });
  A.equal(b.sources.nbm, undefined); A.ok(b.nbmMissingPoint); A.match(b.nbmWhy, /isn't in the NBM file yet/);
  A.equal(b.end, Date.parse("2026-12-30T00:00:00Z"));
  const nb = runBoard(b); A.equal(nb.length, 7);
  A.deepEqual(nb.map((x) => x.status === "beyond"), [false, false, true, true, true, true, true], "the night HRRR reaches for 1 hour is no forecast, not 'Too warm'");
  A.ok(nb[2].cut); A.deepEqual(nb.map((x) => x.n), [1, 2, 3, 4, 5, 6, 7]); });
test("with NBM at the resort: HRRR to 48 h, then NBM to 168 h filled hour by hour, standard-atmosphere pressure, labelled band", () => {
  const b = N.build({ hrrr: HRRR, nbm: NBM, site: SITE, now: NOW, C });
  A.equal(b.end, Date.parse(NBM.times[87]), "NBM reaches f168 (the last time), in 3 h steps after f048");
  const nbh = b.sources.nbm.hours; A.ok(nbh.every((h, i) => !i || h.t - nbh[i - 1].t === H), "hourly, with no gaps");
  const late3 = nbh.filter((h) => h.stepH === 3); A.equal(late3.filter((h) => h.interp).length, late3.length * 2 / 3, "two of every three 3 h-step hours are drawn between steps");
  const r = NBM.points[0].members.deterministic.hourly, j = NBM.times.indexOf("2026-12-31T00:00Z"), at = (ms) => nbh.find((h) => h.t === ms);
  A.ok(Math.abs(at(Date.parse(NBM.times[j])).tempF - (r.temperature_2m[j] * 9 / 5 + 32)) < 1e-9, "a step time keeps its own value");
  A.ok(Math.abs(at(Date.parse(NBM.times[j]) + H).tempF - ((r.temperature_2m[j] * 2 / 3 + r.temperature_2m[j + 1] / 3) * 9 / 5 + 32)) < 1e-9, "a third of the way to the next step");
  const hEnd = b.hrrrEnd; A.ok(b.blend.filter((h) => h.t < hEnd).every((h) => h.src === "hrrr")); A.ok(b.blend.filter((h) => h.t >= hEnd).every((h) => h.src === "nbm"));
  A.equal(b.elevSource, "hrrr"); A.ok(Math.abs(N.pStd(b.elevM) - b.pressureHpa) < 1e-9);
  const med = b.sources.hrrr.hours.map((h) => h.pressureHpa).sort((x, y) => x - y), m = (med[23] + med[24]) / 2; A.ok(Math.abs(b.pressureHpa - m) < 1e-6, "HRRR's median pressure, carried forward");
  const nh = b.sources.nbm.hours; A.ok(nh.every((h) => h.pressureSource === "standard" && h.pressureHpa === b.pressureHpa));
  A.ok(nh.every((h) => h.wbF == null || (h.wbPressureBandF > 0 && h.wbPressureBandF < 0.5)), "a 30 hPa band on every NBM hour");
  const own = N.build({ hrrr: HRRR, nbm: NBM, site: { ...SITE, elevM: 300 }, now: NOW, C }); A.equal(own.elevSource, "site"); A.ok(Math.abs(own.pressureHpa - N.pStd(300)) < 1e-9, "a site elevation is used when given");
  const nb = runBoard(b); A.equal(nb.filter((x) => x.status === "beyond").length, 0, "from 10 PM, NBM's 168 h (to 7 PM Jan 3) covers all seven nights");
  const late = N.beyondNights(C.nights(C.classify(b.blend, C.DEMO_PROFILE), C.DEMO_PROFILE, { tz: TZ, now: NOW + 24 * H, count: 7 }), { now: NOW + 24 * H, end: b.end, tz: TZ, localParts: C.localParts });
  A.equal(late[6].status, "beyond", "a day later the seventh night is past the guidance"); A.equal(late.length, 7); });
test("NBM's 3 h and 6 h precipitation windows: an hour in a dry window is dry; in a wet one, type unresolved; never split", () => {
  const b = N.build({ hrrr: HRRR, nbm: NBM, site: SITE, now: NOW, C }), nh = b.sources.nbm.hours;
  const filled = nh.filter((h) => h.fromWindow); A.ok(filled.length >= 20); A.ok(filled.every((h) => (h.precipIn === 0 && h.snowIn === 0) || (h.precipIn == null && h.ptype === null)));
  const wet = onSite(NBM0); const iv = wet.points[0].members.deterministic.intervals.precipitation; const k = iv.length - 2; iv[k] = { ...iv[k], v: 4.2 };
  const wb = N.build({ hrrr: HRRR, nbm: wet, site: SITE, now: NOW, C }).sources.nbm.hours, s = Date.parse(iv[k].s), e = Date.parse(iv[k].e);
  const inWin = wb.filter((h) => h.fromWindow && h.t >= s && h.t + H <= e); A.ok(inWin.length >= 1);
  A.ok(inWin.every((h) => h.precipIn == null && h.ptype === null), "no amount is split out of the window");
  A.ok(inWin.every((h) => C.precipKind(h) === "unresolved"), "an unknown amount is never dry");
  const known = nh.find((h) => !h.fromWindow && h.precipIn > 0.004 && !(h.snowIn > 0.004)); if (known) A.equal(C.classifyHour(known, C.DEMO_PROFILE).precip, "unresolved", "NBM has no type: rain-or-snow unknown"); });
test("files refused with a reason: stale, wrong model, partial run, wrong units, unlicensed on the commercial profile", () => {
  A.throws(() => N.build({ hrrr: HRRR, nbm: NBM, site: SITE, now: NOW + 13 * H, C }), /HRRR run 16 h old/);
  A.throws(() => N.build({ hrrr: { ...HRRR, model: "gfs" }, nbm: NBM, site: SITE, now: NOW, C }), /not HRRR/);
  A.throws(() => N.build({ hrrr: { ...HRRR, stats: { errorCount: 2 } }, nbm: NBM, site: SITE, now: NOW, C }), /2 file errors/);
  A.throws(() => N.build({ hrrr: { ...HRRR, units: { ...HRRR.units, temperature_2m: "K" } }, nbm: NBM, site: SITE, now: NOW, C }), /unexpected units for temperature_2m/);
  A.throws(() => N.build({ hrrr: { ...HRRR, license: null }, nbm: NBM, site: SITE, now: NOW, C, commercial: true }), /states no licence/);
  A.throws(() => N.build({ hrrr: HRRR, nbm: NBM, site: { lat: 41, lon: -85 }, now: NOW, C }), /isn't in the HRRR file yet/);
  A.match(N.build({ hrrr: HRRR, nbm: { ...NBM, unavailableHours: { dew_point_2m: [70] } }, site: SITE, now: NOW, C }).nbmWhy, /1 field with missing hours/);
  A.equal(N.build({ hrrr: HRRR, nbm: { ...NBM, unavailableHours: { precipitation: [50], snowfall: [50] } }, site: SITE, now: NOW, C }).nbmWhy, null, "NBM's by-design window gaps are fine"); });
console.log(`${n} passed`);
