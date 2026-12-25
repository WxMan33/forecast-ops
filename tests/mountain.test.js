/* Mountain Operations core: report cutoffs in Mountain Time (DST, midnight), sums and incomplete intervals, storm, observed
   entries, station trends, grooming, lift checks, patrol inputs, and wording limits. node tests/mountain.test.js */
const A = require("assert"), M = require("../assets/mountain-core.js"), K = require("../assets/mountain-cases.js");
let n = 0; const test = (name, fn) => { fn(); n++; console.log("PASS " + name); };
const TZ = "America/Denver", H = 3600e3, iso = (t) => new Date(t).toISOString().slice(0, 16);

test("cutoff: next 5 AM in Mountain Time, report period 24 h", () => {
  const c = M.cutoffs(Date.UTC(2026, 11, 26, 21), "05:00", TZ);
  A.equal(iso(c.next), "2026-12-27T12:00"); A.equal(iso(c.prev), "2026-12-26T12:00"); A.equal(c.periodH, 24); A.equal(c.dst, false);
  A.equal(iso(M.cutoffs(Date.UTC(2026, 11, 27, 12), "05:00", TZ).next), "2026-12-28T12:00", "at the cutoff itself, the next one is tomorrow"); });
test("cutoff: spring change gives a 23 h period, fall change 25 h; midnight cutoff works", () => {
  const s = M.cutoffs(Date.UTC(2027, 2, 13, 20), "05:00", TZ); A.equal(iso(s.next), "2027-03-14T11:00"); A.equal(s.periodH, 23); A.ok(s.dst);
  const f = M.cutoffs(Date.UTC(2026, 10, 1, 3), "05:00", TZ); A.equal(iso(f.next), "2026-11-01T12:00"); A.equal(f.periodH, 25);
  A.equal(M.cutoffs(Date.UTC(2027, 2, 13, 20), "02:30", TZ).periodH, 23.5, "a cutoff in the spring gap gives a 23.5 h period");
  const m = M.cutoffs(Date.UTC(2026, 11, 26, 21), "00:00", TZ); A.equal(iso(m.next), "2026-12-27T07:00"); A.equal(m.periodH, 24); });
test("zoned: a skipped spring time moves to the end of the gap; a repeated fall time takes its first occurrence", () => {
  const g = M.zoned(2027, 3, 14, 2, 30, TZ); A.ok(g.gap); A.equal(iso(g.t), "2027-03-14T09:00");
  A.equal(iso(M.zoned(2026, 11, 1, 1, 30, TZ).t), "2026-11-01T07:30"); A.equal(M.cutoffs(Date.UTC(2027, 2, 13, 20), "02:30", TZ).gap, true); });
test("sums: missing hours mark the interval incomplete instead of counting as zero", () => {
  const hs = [0, 1, 3].map((k) => ({ t: k * H, snowIn: 1 })), s = M.sumOver(hs, 0, 4 * H, "snowIn");
  A.equal(s.sum, 3); A.equal(s.expected, 4); A.equal(s.missing, 1); A.equal(s.complete, false);
  const nul = M.sumOver([{ t: 0, snowIn: null }], 0, H, "snowIn"); A.equal(nul.n, 0); A.equal(nul.missing, 1); });
test("storm sample: amounts by band, shared grid, ratio from model snowfall, storm span and peak rate", () => {
  const d = K.load("storm"), r = M.report(d.area, d.now);
  const by = Object.fromEntries(r.bands.map((b) => [b.id, b]));
  A.equal(by.summit.byCutoff.sum, 16.6); A.equal(by.base.byCutoff.sum, 11.4); A.deepEqual(r.range, { min: 11.4, max: 16.6 }); A.deepEqual(r.shared, [["base", "mid"]]);
  A.equal(by.summit.ratio.value, 15); A.match(by.summit.ratio.prov, /model-native snowfall/);
  const fixed = { ...d.area, bands: d.area.bands.map((b) => ({ ...b, prov: { snowIn: { source: "Open-Meteo snowfall (fixed 7:1)" } } })) };
  A.equal(M.report(fixed, d.now).bands[2].ratio.value, null, "no ratio from a fixed snowfall conversion"); A.equal(by.summit.peak.rate, 1.9);
  A.equal(iso(by.summit.storm.start), "2026-12-26T22:00"); A.equal(by.summit.storm.snow, 17.9);
  const q = M.report(K.load("quiet").area, K.load("quiet").now); A.ok(q.bands.every((b) => b.ratio === null && b.storm === null && b.peak === null)); });
test("missing sample: model gaps are counted and shown as incomplete", () => {
  const d = K.load("missing"), r = M.report(d.area, d.now), base = r.bands.find((b) => b.id === "base");
  A.equal(base.byCutoff.missing, 2); A.equal(base.byCutoff.complete, false); });
test("observed: only timestamped entries with an author count; new snow, depth and SWE stay separate", () => {
  const ok = M.cleanObs([{ band: "summit", kind: "stake", t: 1, newIn: "2", depthIn: 46, by: "A" }, { band: "summit", t: 1, newIn: 3 }, { band: "summit", by: "B", newIn: 3 }, { band: "moon", t: 1, by: "C", newIn: 1 }]);
  A.equal(ok.length, 1); A.equal(ok[0].newIn, 2); A.equal(ok[0].depthIn, 46); A.equal(ok[0].sweIn, null);
  const d = K.load("storm"), cut = M.cutoffs(d.now, "05:00", TZ);
  A.equal(M.observedFor(d.obs, "summit", cut, d.now).newIn, 2); A.equal(M.observedFor(d.obs, "base", cut, d.now), null);
  A.equal(M.observedFor([{ band: "base", t: d.now + H, newIn: 1, by: "x" }], "base", cut, d.now), null, "a future time is ignored"); });
test("station trend: change over 24 h, stale after its limit, missing when absent", () => {
  const d = K.load("storm"), sn = d.stations.find((s) => s.kind === "snotel"), t = M.stationTrend(sn, "depthIn", d.now);
  A.equal(t.state, "ok"); A.equal(t.last, 48); A.equal(t.change24, 0);
  const sparse = { obs: [{ t: 0, field: "depthIn", value: 30 }, { t: 72 * H, field: "depthIn", value: 48 }] };
  A.equal(M.stationTrend(sparse, "depthIn", 72 * H).change24, null, "readings 72 h apart give no 24 h change");
  A.equal(M.stationTrend({ obs: [{ t: 0, field: "depthIn", value: 30 }, { t: 24.5 * H, field: "depthIn", value: 33 }] }, "depthIn", 25 * H).change24, 3);
  const m = K.load("missing"); A.equal(M.stationTrend(m.stations.find((s) => s.kind === "snotel"), "depthIn", m.now).state, "stale");
  A.equal(M.stationTrend(m.stations.find((s) => s.kind === "anemometer"), "gustMph", m.now).state, "missing"); });
test("grooming: tonight's window in Mountain Time, the clean stretch, why it shortened, and the alternate night", () => {
  const d = K.load("storm"), g = M.groom(d.area, d.now), base = g.find((x) => x.id === "base"), top = g.find((x) => x.id === "summit");
  A.equal(iso(base.window.start), "2026-12-27T04:00"); A.equal(base.hours, 8); A.equal(base.clean.hours, 3); A.deepEqual(base.reasons, ["snow"]); A.equal(base.readyBeforeOpen, true);
  A.equal(top.clean, null); A.deepEqual(top.reasons.sort(), ["gust", "snow"]); A.ok(base.alternate.full);
  A.ok(base.checks.some((c) => c.key === "snow"));
  const off = M.groom(d.area, d.now, { groomGustMph: null, groomSnowRate: null }).find((x) => x.id === "summit"); A.ok(off.full, "no operator limits, nothing breaks the window");
  const dst = K.load("dst"); A.equal(M.groom(dst.area, dst.now)[0].hours, 7, "the spring change shortens the night window to 7 h");
  const q = K.load("quiet"); A.ok(M.groom(q.area, q.now).find((x) => x.id === "base").checks.some((c) => c.key === "refreeze")); });
test("lifts: a scheduled check only against the operator's own level; icing unavailable without a weather code", () => {
  const d = K.load("storm"), plain = M.lifts(d.area, d.now, null, d.stations);
  A.ok(plain.every((l) => l.check === null && l.checkLevel === null)); A.equal(plain[1].maxGust.v, 58); A.equal(plain[1].icing.state, "unavailable"); A.equal(plain[1].vis.state, "unavailable");
  const ops = { lifts: [{ ...M.DEMO_OPS.lifts[0] }, { ...M.DEMO_OPS.lifts[1], checkGustMph: 50 }] }, set = M.lifts(d.area, d.now, ops, d.stations);
  A.equal(set[1].check.v, 58); A.equal(set[1].checkLevel, 50); A.equal(set[0].check, null);
  const coded = { ...d.area, bands: d.area.bands.map((b) => ({ ...b, hours: b.hours.map((h, i) => ({ ...h, code: i === 30 ? 66 : 3 })) })) };
  A.equal(M.lifts(coded, d.now, null, [])[1].icing.state, "flag");
  A.equal(M.lifts(K.load("missing").area, d.now, null, K.load("missing").stations)[1].anemometer.state, "missing"); });
test("patrol: 12/24/48/72 h rows per band, ridge gust and shift, NWS snow level apart from freezing level, rain on snow", () => {
  const d = K.load("storm"), p = M.patrol(d.area, d.now, null, d.stations);
  A.deepEqual(p.periods.map((x) => x.h), [12, 24, 48, 72]); A.equal(p.periods[0].rows.find((r) => r.id === "summit").snow.sum, 13.3);
  A.equal(p.ridge.maxGust.v, 58); A.deepEqual(p.ridge.shifts.map((s) => s.from + ">" + s.to), ["SW>NW"]);
  A.deepEqual(p.snowLevel, { min: 8500, max: 10300, belowGround: false }); A.equal(p.freezingLevel, null);
  A.equal(p.ros.find((r) => r.id === "base").state, "unknownCover"); A.equal(p.ros.find((r) => r.id === "summit").state, "none");
  const cov = { ...d.area, bands: d.area.bands.map((b) => ({ ...b, hours: b.hours.map((h) => ({ ...h, snowDepthIn: 30 })) })) };
  A.equal(M.patrol(cov, d.now, null, []).ros.find((r) => r.id === "base").state, "potential"); });
test("differences and crew checks name the band and the reason", () => {
  const d = K.load("storm"), rep = M.report(d.area, d.now), pat = M.patrol(d.area, d.now, null, d.stations), dif = M.differences(d.area, d.now, rep, pat);
  A.deepEqual(dif.map((x) => x.key), ["snow", "phase", "wind", "level"]);
  const gr = M.groom(d.area, d.now), lf = M.lifts(d.area, d.now, null, d.stations), obs = { summit: M.observedFor(d.obs, "summit", rep.cut, d.now) };
  const ch = M.crewChecks(gr, lf, rep, obs); A.ok(ch.some((c) => /Summit: no clean stretch/.test(c.text)));
  A.ok(!ch.some((c) => /Summit: no stake/.test(c.text)), "the summit has a stake entry");
  A.ok(ch.some((c) => /^Lower and Mid: no stake or crew reading entered yet$/.test(c.text)), "the shared-grid bands' identical checks read once");
  A.ok(!ch.some((c) => /^Lower: /.test(c.text)) && ch.some((c) => /^Lower and Mid: clean stretch 3 of 8 h/.test(c.text))); });
test("settings: clamped, times validated, lift levels optional", () => {
  const o = M.cleanOps({ cutoff: "25:00", workStart: "9:30", settleH: 99, groomGustMph: "", lifts: [{ name: "X", from: "base", to: "moon", checkGustMph: "500" }] });
  A.equal(o.cutoff, "05:00"); A.equal(o.workStart, "09:30"); A.equal(o.settleH, 12); A.equal(o.groomGustMph, 40); A.equal(o.lifts[0].to, "mid"); A.equal(o.lifts[0].checkGustMph, 120);
  A.equal(M.cleanOps({ groomGustMph: null }).groomGustMph, null); });
test("wording: nothing the core says declares safety, a rating, a closure, or a lift state", () => {
  const all = Object.keys(K.CASES).map((id) => { const d = K.load(id), rep = M.report(d.area, d.now), pat = M.patrol(d.area, d.now, null, d.stations), gr = M.groom(d.area, d.now),
    lf = M.lifts(d.area, d.now, { lifts: M.DEMO_OPS.lifts.map((l) => ({ ...l, checkGustMph: 30 })) }, d.stations);
    return JSON.stringify([M.differences(d.area, d.now, rep, pat), M.crewChecks(gr, lf, rep, {}), gr, lf]); }).join(" ");
  A.ok(!/\b(safe|unsafe|danger|hazard rating|operating|cleared|closed?|closure|reopen|open the lift|route|mitigat)/i.test(all)); });
test("ws2's data layer: real archived runs through the adapter (precip type, levels below ground, silent AWOS, run end)", () => {
  const C = require("../assets/ops-core.js"), D = require("../assets/mountain-ops-data.js"), fs = require("fs"), path = require("path");
  for (const f of ["storm-2026-12-03", "quiet-2026-12-24", "quiet-2026-12-24-06z"]) A.ok(fs.readFileSync(path.join(__dirname, "..", "assets", "mountain-data", f + ".json")).equals(fs.readFileSync(path.join(__dirname, "fixtures", "mountain", f + ".json"))), `served copy of ${f} matches ws2's fixture`);
  const get = (f) => { const j = require(`./fixtures/mountain/${f}.json`), v = D.toBands(D.build(j, { C }), j);
    return v; };
  A.ok(get("storm-2026-12-03").area.bands.every((b) => b.prov.snowIn.native === true), "ws2 marks HRRR ASNOW as model-native");
  const s = get("storm-2026-12-03"), rs = M.report(s.area, s.now);
  A.deepEqual(rs.bands.map((b) => b.byCutoff.sum), [4.6, 9.4, 9.4]); A.ok(rs.bands.every((b) => b.byCutoff.complete));
  A.deepEqual(rs.shared, [["mid", "summit"]], "real HRRR puts Mid and Summit in one cell");
  A.equal(rs.bands[2].ratio.value, 16, "ratio from HRRR ASNOW");
  const p48 = M.patrol(s.area, s.now, null, s.stations).periods[2].rows[0].snow;
  A.ok(!p48.complete && p48.beyond === p48.missing && p48.end === s.area.bands[0].hours.at(-1).t + H, "48 h past a 30 h run: the hours are beyond the run, not gaps");
  const q = get("quiet-2026-12-24"), pq = M.patrol(q.area, q.now, null, q.stations);
  A.deepEqual(pq.snowLevel, { min: null, max: null, belowGround: true }, "NWS snow level at or below the ground everywhere");
  A.ok(!M.differences(q.area, q.now, M.report(q.area, q.now), pq).some((d) => d.key === "level"), "no '0-0 ft' snow level difference");
  const awos = q.stations.find((x) => x.kind === "anemometer"); A.equal(awos.obs.length, 0);
  A.equal(awos.lastReportT, Date.parse("2026-12-23T09:15Z"), "ws2 gives the station's last report");
  A.equal(M.stationTrend(awos, "gustMph", q.now, 2).state, "stale", "a silent station with a known last report is stale");
  const wet = { t: 0, precipIn: 0.05, tempF: 30, ptype: "rain" }, dry = { t: 0, precipIn: 0.05, tempF: 36, ptype: "snow" };
  const bands = (h) => ({ bands: [{ id: "base", name: "Base", elevFt: 9000, hours: [h] }, { id: "summit", name: "Summit", elevFt: 12000, hours: [h] }] });
  A.equal(M.lifts(bands({ ...wet, t: q.now, gustMph: 10, ptype: "freezing" }), q.now)[0].icing.state, "flag", "HRRR freezing-rain type flags icing");
  A.equal(M.lifts(bands({ ...dry, t: q.now, gustMph: 10 }), q.now)[0].icing.state, "none");
  const g = (h) => M.groom({ bands: [{ id: "base", name: "Base", hours: Array.from({ length: 30 }, (_, k) => ({ ...h, t: q.now + k * H, windMph: 5, gustMph: 10, snowIn: 0 })) }] }, q.now)[0];
  A.ok(g(wet).checks.some((c) => c.key === "rain"), "model rain type at 30 °F is rain");
  A.ok(g({ ...dry, ptype: "none" }).checks.some((c) => c.key === "rain"), "type \"none\" with precipitation at 36 °F falls back to temperature: wet");
  A.ok(!g({ ...wet, tempF: 25, ptype: "none" }).checks.some((c) => c.key === "rain"), "type \"none\" at 25 °F: not wet"); A.ok(!g(dry).checks.some((c) => c.key === "rain"), "model snow type at 36 °F is not rain"); });
test("observation path: hour by hour up to the replay time; nothing later; public sensor vs lift instrument; stale and missing", () => {
  const t0 = Date.UTC(2026, 11, 3, 6), ob = (field, pts) => pts.map(([h, v]) => ({ t: t0 + h * H, field, value: v }));
  const snotel = { id: "s", kind: "snotel", name: "Test SNOTEL", elevFt: 11300, obs: [...ob("depthIn", [[0, 6], [1, 7], [2, 9], [3, 10], [9, 14]]), ...ob("tempF", [[0, 22], [3, 20]])] };
  const awos = { id: "a", kind: "anemometer", public: true, name: "Test AWOS", elevFt: 12400, obs: [...ob("windMph", [[0.25, 20], [0.9, 24]]), ...ob("gustMph", [[0.25, 30], [0.6, 38], [0.9, 33]]), ...ob("dirDeg", [[0.9, 270]])] };
  const p = M.obsPath([snotel, awos], [{ id: "o1", band: "mid", kind: "stake", t: t0 + 2.5 * H, newIn: 3, by: "Sam" }, { id: "o2", band: "mid", kind: "stake", t: t0 + 8 * H, newIn: 4, by: "Sam" }], t0 + 3 * H, { hours: 4, staleH: 2 });
  A.deepEqual(p.rows.map((r) => iso(r.t)), ["2026-12-03T09:00", "2026-12-03T08:00", "2026-12-03T07:00", "2026-12-03T06:00"], "newest first, 4 h");
  A.equal(p.rows[0].partial, true); A.deepEqual(p.rows[0].snow, { depthIn: 10, tempF: 20, wbF: null });
  A.deepEqual(p.rows[3].ridge, { windMph: 24, gustMph: 38, dir: "W", tempF: null, wbF: null }, "last wind in the hour, highest gust in the hour");
  A.equal(p.rows[1].ridge, null, "no ridge report that hour"); A.equal(p.rows[1].entries[0].newIn, 3); A.ok(p.rows.every((r) => r.entries.every((e) => e.id !== "o2")), "an entry after the replay time isn't shown");
  A.ok(!JSON.stringify(p.rows).includes("14"), "a reading after the replay time isn't used");
  const src = Object.fromEntries(p.sources.map((s) => [s.id, s]));
  A.equal(src.snow.kind, "public"); A.equal(src.snow.state, "ok"); A.equal(src.ridge.state, "stale", "last ridge report 2.1 h before, over the 2 h limit: stale"); A.equal(src.ridge.what, "Nearby ridge wind sensor, not a lift instrument");
  A.equal(src.lift.kind, "resort"); A.equal(src.lift.state, "none", "no lift instrument connected"); A.equal(src.entries.state, "ok"); A.equal(p.wetBulb, "none");
  A.equal(M.obsPath([snotel], [], t0 - H).sources.find((s) => s.id === "snow").state, "missing", "before any reading: missing");
  A.equal(M.obsPath([], [], t0).rows.every((r) => !r.snow && !r.ridge), true); });
test("observation path: wet bulb only where the station reports humidity; a lift instrument is kept apart from the public sensor", () => {
  const t0 = Date.UTC(2026, 11, 3, 6), wbF = (tf, rh) => tf - (100 - rh) / 10;
  const s = { kind: "snotel", name: "S", elevFt: 6000, obs: [{ t: t0, field: "tempF", value: 30 }, { t: t0, field: "rhPct", value: 80 }] };
  const lift = { kind: "anemometer", public: false, name: "Summit lift anemometer", obs: [{ t: t0 + 600e3, field: "windMph", value: 18 }, { t: t0 + 1200e3, field: "gustMph", value: 29 }] };
  const p = M.obsPath([s, lift], [], t0 + H, { hours: 2, wbF });
  A.equal(p.wetBulb, "observed"); A.equal(p.rows[1].snow.wbF, 28); A.deepEqual(p.rows[1].lift, { windMph: 18, gustMph: 29 });
  A.equal(p.sources.find((x) => x.id === "lift").name, "Summit lift anemometer"); A.equal(p.sources.find((x) => x.id === "ridge").state, "none"); });

test("observation path wet bulb with the real wetBulbF: station pressure, else standard atmosphere at its elevation, never 0", () => {
  const SM = require("../assets/snowmaking-core.js"), t0 = Date.UTC(2026, 11, 3, 6);
  const at = (extra, elevFt) => M.obsPath([{ kind: "snotel", name: "S", elevFt, obs: [{ t: t0, field: "tempF", value: 30 }, { t: t0, field: "rhPct", value: 80 }, ...extra] }], [], t0 + H, { hours: 2, wbF: SM.wetBulbF });
  const own = at([{ t: t0, field: "pressureHpa", value: 750 }], 8000), std = at([], 8000), none = at([], null);
  A.equal(own.rows[1].snow.wbF, Math.round(SM.wetBulbF(30, 80, 750) * 10) / 10); A.equal(own.wbPressure, "station");
  A.ok(std.rows[1].snow.wbF > 26 && std.rows[1].snow.wbF < 30, `standard-atmosphere wet bulb ${std.rows[1].snow.wbF}`); A.equal(std.wbPressure, "standard");
  A.equal(none.rows[1].snow.wbF, null, "no pressure and no elevation: blank, not 0"); A.equal(none.wetBulb, "none"); });
console.log(`ok - ${n} mountain checks`);
