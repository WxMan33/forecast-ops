/* Winter on the commercial profile: day-by-day temperatures and the temperature chart from our GEFS and ECMWF ENS point
   files (assets/winter-commercial-daily.js). Today's Winter weights, shared by each system's members; missing values left
   out, never filled; a file away from the location or too old is named, not used; no snowfall from these files.
   Run: node tests/winter-commercial-daily.test.js */
const A = require("node:assert/strict"), fs = require("fs"), path = require("path");
const WD = require("../assets/winter-commercial-daily.js"), C = require("../assets/ops-core.js"), PS = require("../assets/point-sources.js");
let n = 0; const t = (name, f) => { f(); n++; };
const H = 3600e3, C0 = Date.parse("2026-12-30T00:00:00Z"), NOW = C0 + 6 * H, iso = (m) => new Date(m).toISOString().slice(0, 16) + "Z";
const CVG = { lat: 39.04456, lon: -84.67229 }, TZ = "America/New_York";
const W = Object.fromEntries(C.config.winter.models.map((m) => [m.id, m.w]));
/* a SYNTHETIC ensemble file (not a forecast): n members, 3-hourly for 72 h; f(member, ms) gives °C (null = no value) */
function file(model, nm, f, { cycle = C0, units = "°C", at = CVG, hours = null } = {}) {
  const times = (hours || Array.from({ length: 25 }, (_, i) => i * 3)).map((h) => iso(cycle + h * H));
  const members = Object.fromEntries(Array.from({ length: nm }, (_, k) => [k === 0 ? "control" : `member${String(k).padStart(2, "0")}`,
    { hourly: { temperature_2m: times.map((x) => f(k, Date.parse(x))), precipitation: times.map(() => 0) } }]));
  return { schema: 2, model, cycle: iso(cycle).replace("Z", ":00Z"), generatedAt: iso(cycle + 5 * H).replace("Z", ":00Z"), times, units: { temperature_2m: units, precipitation: "mm" },
    points: [{ id: "cvg", name: "CVG", ...at, members }] };
}

t("weights: today's Winter weights, each system's shared by its members (member count never decides)", () => {
  A.deepEqual(WD.SOURCES.map((s) => s.id), ["gfs025", "ecmwf_ifs025"], "the systems by their config.winter ids");
  const R = WD.read({ files: [file("gefs", 31, () => 0), file("ens", 50, () => 0)], where: CVG, weights: W, now: NOW });
  const sum = (sys) => R.members.filter((m) => m.sys === sys).reduce((s, m) => s + m.w, 0);
  A.ok(Math.abs(sum("gefs") - W.gfs025) < 1e-9 && Math.abs(sum("ens") - W.ecmwf_ifs025) < 1e-9, `GEFS ${sum("gefs")}, ENS ${sum("ens")}`);
  A.deepEqual(Object.keys(R.used), ["gefs", "ens"]); A.equal(R.used.gefs.members, 31); A.equal(R.used.ens.members, 50);
  /* GEFS all at 0 °C (32 °F), ENS all at 10 °C (50 °F): ENS carries 1.25 of 2.25, so the median is ENS's 50 °F */
  const R2 = WD.read({ files: [file("gefs", 31, () => 0), file("ens", 50, () => 10)], where: CVG, weights: W, now: NOW });
  A.equal(WD.series(R2, C0, C0 + 3 * H)[0].p50, 50);
  A.equal(WD.series(R2, C0, C0 + 3 * H)[0].p10, 32);
});
t("the ages are the commercial profile's own (assets/point-sources.js)", () => {
  WD.SOURCES.forEach((s) => A.equal(s.maxAgeH, PS.SOURCES.find((p) => p.file === s.file).maxAgeH, s.file));
});
t("the page reads the weights from config.winter, not a copy", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "assets", "winter.js"), "utf8");
  A.match(src, /const WD = window\.WinterCommercialDaily\b/);
  A.match(src, /WD\.read\(\{[^}]*weights: Object\.fromEntries\(C\.config\.winter\.models\.map\(\(m\) => \[m\.id, m\.w\]\)\)/);
});
t("chart: weighted percentiles per step, with how many members had a value", () => {
  /* member k at k/10 °C: a spread of 0 to 3 °C over 31 GEFS members */
  const R = WD.read({ files: [file("gefs", 31, (k) => k / 10), null], where: CVG, weights: W, now: NOW });
  const s = WD.series(R, C0, C0 + 12 * H);
  A.equal(s.length, 4, "3-hourly steps only, nothing filled between");
  A.equal(s[0].used, 31); A.equal(s[0].total, 31);
  A.ok(s[0].p10 < s[0].p50 && s[0].p50 < s[0].p90);
  A.deepEqual(R.missing, [{ name: "ECMWF ENS", why: "point file did not answer" }]);
});
t("missing values: left out of the step and its count, never 0 and never filled", () => {
  /* half the members missing at 06Z */
  const R = WD.read({ files: [file("gefs", 30, (k, m) => (m === C0 + 6 * H && k % 2 ? null : 5)), null], where: CVG, weights: W, now: NOW });
  const s = WD.series(R, C0, C0 + 12 * H), at6 = s.find((x) => x.ms === C0 + 6 * H);
  A.equal(at6.used, 15); A.equal(at6.total, 30); A.equal(at6.p50, 41, "the 15 with a value, at 5 °C = 41 °F");
  /* every member missing at a step: no value at all, not 32 °F */
  const R2 = WD.read({ files: [file("gefs", 10, (k, m) => (m === C0 + 9 * H ? null : 5)), null], where: CVG, weights: W, now: NOW });
  const at9 = WD.series(R2, C0, C0 + 12 * H).find((x) => x.ms === C0 + 9 * H);
  A.equal(at9.p50, null); A.equal(at9.used, 0);
});
t("days: the weighted median of each member's lowest and highest sample in the local day", () => {
  /* a daily cycle: −5 °C at 12Z (7 AM EST), +5 °C at 21Z (4 PM EST), otherwise 0; member k shifted by k/10 */
  const f = (k, m) => { const h = new Date(m).getUTCHours(); return (h === 12 ? -5 : h === 21 ? 5 : 0) + k / 10; };
  const R = WD.read({ files: [file("gefs", 11, f), null], where: CVG, weights: W, now: NOW });
  const d = WD.days(R, C0 + 5 * H, C0 + 53 * H, TZ); // midnight to midnight EST, Dec 30 and Dec 31
  A.deepEqual(d.map((x) => x.k), ["2026-12-30", "2026-12-31"]);
  A.equal(d[0].sys[0].steps, 8); A.equal(d[0].sys[0].stepH, 3);
  A.ok(Math.abs(d[0].lo - (-5 + 0.5) * 9 / 5 - 32) < 1e-9, `median low ${d[0].lo}`);
  A.ok(Math.abs(d[0].hi - ((5 + 0.5) * 9 / 5 + 32)) < 1e-9, `median high ${d[0].hi}`);
  A.equal(d[0].used, 11); A.equal(d[0].gaps, 0);
});
t("days: a member with a gap in the day is left out of that day and counted", () => {
  const R = WD.read({ files: [file("gefs", 10, (k, m) => (k < 3 && m === C0 + 12 * H ? null : 2)), null], where: CVG, weights: W, now: NOW });
  const d = WD.days(R, C0 + 5 * H, C0 + 29 * H, TZ)[0];
  A.equal(d.used, 7); A.equal(d.gaps, 3); A.equal(d.total, 10);
  /* every member with a gap: no low or high at all */
  const R2 = WD.read({ files: [file("gefs", 4, (k, m) => (m === C0 + 12 * H ? null : 2)), null], where: CVG, weights: W, now: NOW });
  const d2 = WD.days(R2, C0 + 5 * H, C0 + 29 * H, TZ)[0];
  A.equal(d2.lo, null); A.equal(d2.hi, null); A.equal(d2.used, 0);
});
t("a part day says which hours it covers", () => {
  const R = WD.read({ files: [file("gefs", 3, () => 1), null], where: CVG, weights: W, now: NOW });
  const d = WD.days(R, C0 + 14 * H, C0 + 32 * H, TZ);
  /* a window from 14Z: the first 3-hourly step inside it is 15Z, then 18, 21, 00 and 03Z before local midnight (05Z) */
  A.equal(d[0].first, C0 + 15 * H); A.equal(d[0].sys[0].steps, 5); A.equal(d[0].sys[0].stepH, 3);
  A.equal(WD.samples(d[0], (m) => new Date(m).toISOString().slice(11, 13) + "Z"), "15Z–03Z, every 3 h");
});
t("a part day with fewer than 3 samples: no low or high (one sample is not a range)", () => {
  const R = WD.read({ files: [file("gefs", 3, () => 1), null], where: CVG, weights: W, now: NOW });
  /* from 02Z: the 03Z sample alone falls before local midnight (05Z) */
  const d = WD.days(R, C0 + 2 * H, C0 + 20 * H, TZ);
  A.equal(d[0].sys[0].steps, 1); A.equal(d[0].few, true); A.equal(d[0].lo, null); A.equal(d[0].hi, null);
  A.equal(d[1].few, false); A.equal(d[1].sys[0].steps, 5);
  A.equal(WD.MIN_STEPS, 3);
});
t("mixed spacing (ws9): ECMWF ENS 6-hourly after 144 h beside 3-hourly GEFS is not a missing value", () => {
  const g3 = Array.from({ length: 59 }, (_, i) => i * 3), e36 = [...Array.from({ length: 49 }, (_, i) => i * 3), ...Array.from({ length: 5 }, (_, i) => 150 + i * 6)];
  /* GEFS members at 0 °C, ENS members at 10 °C: ENS outweighs GEFS (1.25 against 1), so while ENS is in, the median is 50 °F */
  const R = WD.read({ files: [file("gefs", 31, () => 0, { hours: g3 }), file("ens", 50, () => 10, { hours: e36 })], where: CVG, weights: W, now: NOW });
  const d = WD.days(R, C0 + 5 * H, C0 + 173 * H, TZ); // seven local days, Dec 30 to Jan 5
  d.forEach((x) => { A.equal(x.used, 81, `${x.k}: ${x.used}/81`); A.equal(x.gaps, 0, x.k); A.equal(x.lo, 50, `${x.k} low ${x.lo}`); });
  /* Jan 4: ENS's 3-hourly steps end at 144 h (00Z, 7 PM EST), so its part of the day is said as such */
  A.match(WD.samples(d.find((x) => x.k === "2027-01-04"), () => "T"), /^GEFS all day, every 3 h · ECMWF ENS T–T, every 3 h$/);
  /* a day where the spacing changes within it (an 18Z run: 144 h falls at 18Z, 1 PM EST) says both */
  const R6 = WD.read({ files: [file("gefs", 3, () => 0, { hours: g3, cycle: C0 - 6 * H }), file("ens", 3, () => 10, { hours: e36, cycle: C0 - 6 * H })], where: CVG, weights: W, now: NOW });
  A.match(WD.samples(WD.days(R6, C0 + 5 * H, C0 + 173 * H, TZ).find((x) => x.k === "2027-01-04"), () => "T"), /ECMWF ENS T–T, every 3 h, then 6 h$/);
  const last = d[d.length - 1];
  A.deepEqual(last.sys.map((x) => [x.name, x.steps, x.stepH]), [["GEFS", 8, 3], ["ECMWF ENS", 4, 6]]);
  A.equal(WD.samples(last, () => ""), "GEFS all day, every 3 h · ECMWF ENS all day, every 6 h");
  /* the chart: no alternating member counts; 6-hourly once ENS is */
  const S = WD.series(R, C0 + 120 * H, C0 + 168 * H);
  A.ok(S.every((x) => x.used === 81 && x.p50 === 50), S.map((x) => x.used).join(" "));
  A.deepEqual(S.filter((x) => x.ms > C0 + 144 * H).map((x) => (x.ms - C0) / H), [150, 156, 162]);
  /* a member truly missing one of its own 6-hourly steps is still left out and counted */
  const R2 = WD.read({ files: [file("gefs", 31, () => 0, { hours: g3 }), file("ens", 50, (k, m) => (k === 0 && m === C0 + 162 * H ? null : 10), { hours: e36 })], where: CVG, weights: W, now: NOW });
  const dl = WD.days(R2, C0 + 5 * H, C0 + 173 * H, TZ).find((x) => x.k === "2027-01-05");
  A.equal(dl.used, 80); A.equal(dl.gaps, 1);
});
t("a model with too few samples in a day sits that day out, named, not counted as missing", () => {
  /* GEFS ends at 03Z; ENS carries on: the evening's 3 GEFS samples count, the next day is ENS only */
  const R = WD.read({ files: [file("gefs", 4, () => 0, { hours: [0, 3, 6, 9, 12, 15, 18, 21, 24, 27] }), file("ens", 5, () => 10)], where: CVG, weights: W, now: NOW });
  const d = WD.days(R, C0 + 5 * H, C0 + 53 * H, TZ)[1];
  A.equal(d.total, 5); A.equal(d.used, 5); A.equal(d.gaps, 0); A.deepEqual(d.out, ["GEFS"]);
  A.match(WD.samples(d, () => ""), /GEFS: too few samples, left out$/);
});
t("coverage, age and units: named, never used", () => {
  const far = WD.read({ files: [file("gefs", 3, () => 1, { at: { lat: 39.7392, lon: -104.9903 } }), null], where: CVG, weights: W, now: NOW });
  A.deepEqual(far.notHere, [{ name: "GEFS", why: "no site within 3 km of this location", notHere: undefined }].map(({ notHere, ...x }) => x));
  A.equal(far.members.length, 0);
  const old = WD.read({ files: [file("gefs", 3, () => 1), file("ens", 3, () => 1)], where: CVG, weights: W, now: C0 + 31 * H });
  A.deepEqual(old.missing.map((m) => m.why), ["run older than allowed", "run older than allowed"]);
  const k = WD.read({ files: [file("gefs", 3, () => 274.15, { units: "K" }), null], where: CVG, weights: W, now: NOW });
  A.ok(Math.abs(WD.series(k, C0, C0 + 3 * H)[0].p50 - 33.8) < 1e-9, "kelvin converted");
  const u = WD.read({ files: [file("gefs", 3, () => 1, { units: "furlongs" }), null], where: CVG, weights: W, now: NOW });
  A.match(u.missing[0].why, /unexpected units/);
  A.equal(WD.read({ files: [{ error: true, httpStatus: 404 }, null], where: CVG, weights: W, now: NOW }).missing[0].why, "point file not published yet");
  A.equal(WD.read({ files: [{ ...file("gefs", 3, () => 1), sample: true }, null], where: CVG, weights: W, now: NOW }).missing[0].why, "sample run, not current");
});
t("no snowfall from the ensembles, never from precipitation, and the notes say how the values were sampled", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "assets", "winter-commercial-daily.js"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  A.doesNotMatch(src, /precipitation/i, "the module never reads precipitation");
  const reader = src.slice(src.indexOf("function readSystem"), src.indexOf("function read("));
  A.ok(reader.length > 100); A.doesNotMatch(reader, /snow/i, "the ensemble reader reads temperature only");
  A.match(reader, /hourly\.temperature_2m/);
  A.match(WD.SUB.daily, /its own model.s steps/); A.match(WD.SUB.daily, /every 6 hours after 6 days/); A.match(WD.SUB.daily, /miss the true one/); A.match(WD.SUB.daily, /left out, not filled/);
  A.match(WD.SUB.chart, /left out/);
});
/* ---- NBM snow by day (one model) ---- */
const iv = (h0, h1, v) => ({ s: C0 + h0 * H, e: C0 + h1 * H, v });
t("day bounds: the window's local days, the first and last clipped", () => {
  const b = WD.dayBounds(C0 + 2 * H, C0 + 50 * H, TZ);
  A.deepEqual(b.map((x) => [x.k, (x.s - C0) / H, (x.e - C0) / H]), [["2026-12-29", 2, 5], ["2026-12-30", 5, 29], ["2026-12-31", 29, 50]]);
});
t("NBM snow by day: whole intervals inside the day; midnight splitting a 6 h window gives a range, never a share", () => {
  /* hourly to 48 h, then 6 h windows on 00/06/12/18Z; local midnight (05Z) falls inside the 00-06Z windows */
  const nbm = [...Array.from({ length: 48 }, (_, k) => iv(k, k + 1, k >= 10 && k < 20 ? 0.1 : 0)), iv(48, 54, 1.2), iv(54, 60, 0), iv(60, 66, 0), iv(66, 72, 0), iv(72, 78, 0.6)];
  const d = WD.snowDays({ bounds: WD.dayBounds(C0 + 5 * H, C0 + 77 * H, TZ), nbm, odds: null, totalOver: C.nws.totalOver });
  A.deepEqual(d.map((x) => x.k), ["2026-12-30", "2026-12-31", "2027-01-01"]);
  A.equal(WD.snowCell(d[0]), "1.0", "ten hours of 0.1\" inside Dec 30");
  A.equal(WD.snowCell(d[1]), "0–1.2", "Dec 31 ends at 05Z inside the 00-06Z window of 1.2\": a range, not a share");
  A.equal(WD.snowCell(d[2]), "0–1.8");
  A.equal(d[0].chance, null); A.equal(WD.chanceCell(d[0]), "—");
});
t("NBM snow by day: a missing value or the end of the run leaves the day uncovered (n/a), never 0", () => {
  const nbm = Array.from({ length: 48 }, (_, k) => iv(k, k + 1, 0)).filter((x) => x.s !== C0 + 12 * H); // 12-13Z missing
  const d = WD.snowDays({ bounds: WD.dayBounds(C0 + 5 * H, C0 + 53 * H, TZ), nbm, odds: null, totalOver: C.nws.totalOver });
  A.equal(WD.snowCell(d[0]), "n/a"); A.equal(d[0].total.covers, false);
  A.equal(WD.snowCell(d[1]), "n/a", "the run ends at 48 h, before the day does");
  const no = WD.snowDays({ bounds: WD.dayBounds(C0, C0 + 24 * H, TZ), nbm: null, odds: null, totalOver: C.nws.totalOver });
  A.equal(WD.snowCell(no[0]), "—", "NBM not used here");
  A.equal(WD.snowCell({ total: { covers: true, exact: true, lower: 0.03, upper: 0.03 } }), "T"); A.equal(WD.snowCell({ total: { covers: true, exact: true, lower: 0, upper: 0 } }), "0");
});
t("NBM chance of 1\"+ by day: the highest published 6 h window touching the day; unpublished or past the run never reads 0%", () => {
  const w = (h, v, extra = {}) => ({ s: C0 + h * H, e: C0 + (h + 6) * H, v: v === undefined ? null : { [WD.ODDS_KEY]: v, snowfall_probability_gt_0p1in: 99 }, ...extra });
  const odds = { rows: [w(0, 2), w(6, 45), w(12, 0), w(18, null), w(24, undefined), w(30, 70, { pastRun: true })] };
  const d = WD.snowDays({ bounds: WD.dayBounds(C0 + 5 * H, C0 + 36 * H, TZ), nbm: null, odds, totalOver: C.nws.totalOver });
  A.equal(WD.chanceCell(d[0]), "45% (3 of 5 windows)", "00-06Z, 06-12Z and 12-18Z published (0% is NBM's own zero); 18-24Z and 00-06Z not");
  A.equal(WD.chanceCell(d[1]), "not published", "00-06Z not published, 06-12Z past the run: never 0% and never 70%");
  A.equal(WD.chanceCell({ chance: { windows: 2, published: 2, best: 0 } }), "0%");
  A.equal(WD.ODDS_KEY, "snowfall_probability_gt_1in", "the 1\" chance, never the 0.1\" one");
});
t("snow labels: one model, 6 h window, NBM's own values, never from rain", () => {
  A.match(WD.SUB.snow, /NOAA NBM alone \(one model/); A.match(WD.SUB.snow, /in a 6 h window/); A.match(WD.SUB.snow, /a range/);
  A.match(WD.SUB.snow, /not published/); A.match(WD.SUB.snow, /Never made from rain amounts/); A.doesNotMatch(WD.SUB.snow, /7:1|ratio/);
  const src = fs.readFileSync(path.join(__dirname, "..", "assets", "winter.js"), "utf8");
  A.match(src, /<th>NBM snow, one model \(in\)<\/th><th>NBM chance of 1"\+ in a 6 h window<\/th>/);
  A.match(src, /WD\.snowDays\(\{ bounds: WD\.dayBounds\(s, e, tz\), nbm: r\.used\.nbm \? WCm\.accum\(r\.used\.nbm\.pay, "snowfall"\) : null, odds: r\.odds, totalOver: C\.nws\.totalOver \}\)/);
});
/* NBM's own 12 h low and high (SYNTHETIC windows, not a forecast): the maximum goes to the local day its whole window falls
   on, the minimum to the morning it ends; a window across midnight is never moved to a neighbouring day */
t("NBM 12 h low / high: the high on its own day, the low on the morning it ends, nothing moved across midnight", () => {
  const D = Date.parse("2027-01-02T00:00:00Z"), w = (sH, eH, c) => ({ s: iso(D + sH * H), e: iso(D + eH * H), v: c });
  const hi = [w(12, 24, 5), w(36, 48, 10)], lo = [w(0, 12, -5), w(24, 36, 0)];  // °C: highs 41°/50°F, lows 23°/32°F
  const b = WD.dayBounds(D, D + 72 * H, TZ), r = WD.nbmTemps({ bounds: b, hi, lo, tz: TZ }), at = (k) => r.find((x) => x.k === k);
  A.equal(WD.nbmTempCell(at("2027-01-02")), "23° / 41°");   // low 7 PM Jan 1 – 7 AM Jan 2, high 7 AM – 7 PM Jan 2 EST
  A.equal(WD.nbmTempCell(at("2027-01-03")), "32° / 50°");
  A.equal(WD.nbmTempCell(at("2027-01-01")), "— / —");       // the window that ends on Jan 2 is never shown on Jan 1
  A.equal(WD.nbmTempCell(at("2027-01-04")), "— / —");       // past NBM's windows: nothing, never a guess
  A.equal(WD.nbmTempCell(undefined), "—");
  /* in Tokyo (UTC+9) the 12-00Z "maximum" runs 9 PM to 9 AM: it falls on no single day, so no day shows it */
  const tk = WD.nbmTemps({ bounds: WD.dayBounds(D, D + 72 * H, "Asia/Tokyo"), hi, lo: [], tz: "Asia/Tokyo" });
  A.ok(tk.every((x) => !x.hi), "a maximum window across local midnight is shown on no day");
  /* a null value is not a temperature */
  A.equal(WD.nbmTempCell(WD.nbmTemps({ bounds: b, hi: [w(12, 24, null)], lo: [], tz: TZ })[0]), "— / —");
  A.equal(WD.nbmTempSub(TZ), "NBM overnight low (7 PM–7 AM) and daytime high (7 AM–7 PM). Model guidance, not the official forecast."); // Brad's exact wording
  A.equal(WD.nbmTempSub("America/Denver"), "NBM overnight low (5 PM–5 AM) and daytime high (5 AM–5 PM). Model guidance, not the official forecast.");
  /* the page wires NBM's own fields, never the ensembles, into the column */
  const src = fs.readFileSync(path.join(__dirname, "..", "assets", "winter.js"), "utf8");
  A.match(src, /hi: \(r\.used\.nbm\.pay\.fields\.temperature_2m_max \|\| \{\}\)\.intervals, lo: \(r\.used\.nbm\.pay\.fields\.temperature_2m_min \|\| \{\}\)\.intervals/);
});
console.log(`${n} passed`);
