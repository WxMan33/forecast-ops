// Live check on the commercial profile (I-5; ws0's decision on heads-up#84, ws11's ruling: no Open-Meteo request from
// our CI). It uses the exact loaders and math the commercial pages use, on today's real data:
//   - the NWS point forecast, fetched live (api.weather.gov), as before;
//   - our own NOAA/ECMWF point files, feeds/points/<model>-sites.json and feeds/rrfs-cvg.json, read from this checkout
//     (the collector bot commits them to main every few hours, so the run sees the current files without fetching them).
// The three cases that have recorded Open-Meteo responses run offline in tests/live-fixtures.test.js. What the commercial
// data can't show yet is printed as PORT PENDING with the reason and saved in the summary, never skipped silently.
// Run with: node tests/live.test.js   (Node 18+, needs internet for NWS). GitHub Actions runs it daily.
// Writes a capture of key numbers to tests/out/live-summary.json for inspection.
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
/* no Open-Meteo, whatever any loader tries: a request is refused before it leaves, recorded, and fails the run */
const omAsked = [];
{ const real = globalThis.fetch;
  globalThis.fetch = async (url, opt) => { const u = String(url && url.url || url);
    let host = ""; try { host = new URL(u).hostname; } catch (e) { /* none */ }
    if (/(^|\.)open-meteo\.com\.?$/i.test(host)) { omAsked.push(u); throw new Error("live.test.js: Open-Meteo is not asked from our CI"); }
    return real(url, opt); }; }
const C = require("../assets/ops-core.js");
const D = require("../assets/ops-data.js");
const P = require("../assets/ops-point.js");
const PS = require("../assets/point-sources.js");
const NBM = require("../assets/nbm-thunder.js");
const WC = require("../assets/winter-commercial.js");
const WCD = require("../assets/winter-commercial-daily.js");
const { consistentNWS, mismatchMessage } = require("./nws-versions.js");

/* each place at a site our point files cover (within 3 km), so the commercial blend has sources there */
const PLACES = [
  { name: "CVG airport, Cincinnati/N. Kentucky", lat: 39.04456, lon: -84.67229, tz: "America/New_York", rrfs: true },
  { name: "Denver, CO (high terrain)", lat: 39.7392, lon: -104.9903, tz: "America/Denver", rrfs: false },
];
/* LIVE_NOW (ISO time, tests only): the clock the freshness rules use. tests/live-commercial.test.js pins it to the checked-out
   files' own time, so that offline run depends on the commit alone, never on the day it runs. The daily run uses the real clock */
const NOW = process.env.LIVE_NOW ? Date.parse(process.env.LIVE_NOW) : null;
if (process.env.LIVE_NOW && !Number.isFinite(NOW)) { console.error(`LIVE_NOW is not a time: ${process.env.LIVE_NOW}`); process.exit(2); }
let fails = 0, checks = 0;
const ok = (cond, msg) => { checks++; if (!cond) { fails++; console.log("  FAIL " + msg); } };
const { fullDays } = require("./fixtures/full-days.js");
const finite = (a) => a.filter((x) => x != null && isFinite(x));
/* range checks require real values: an empty or all-null series fails instead of passing vacuously */
const between = (a, lo, hi) => finite(a).length > 0 && finite(a).every((x) => x >= lo && x <= hi);
const range = (a) => { const v = finite(a); return v.length ? `${Math.min(...v).toFixed(2)}..${Math.max(...v).toFixed(2)} (${v.length} values)` : "no values"; };
const hourly = (d) => d.ms && d.ms.length > 0 && d.ms.every((m, i) => i === 0 || m - d.ms[i - 1] === 3600e3);
/* Fields each deterministic point source is expected to deliver on the blend axis, with documented exceptions */
const EXPECT = ["temperature_2m", "dew_point_2m", "precipitation", "wind_speed_10m", "wind_gusts_10m", "cloud_cover"];
const EXCEPT = {
  /* ECMWF AIFS open data has no wind gusts: the blend averages gusts from the models that have them */
  ecmwf_aifs025_single: ["wind_gusts_10m"],
  /* the native CVG RRFS feed supplies temperature, precipitation and snow only */
  ncep_rrfs_conus: ["dew_point_2m", "wind_speed_10m", "wind_gusts_10m", "cloud_cover"],
};
/* What the commercial data can't check yet: printed and saved every run, so none of it is dropped silently.
   Each one is a backlog row ("port pending", heads-up#84) until our point files carry the fields. */
const PORT_PENDING = [
  "severe model guidance (0-6 km shear, SRH, STP, SCP, LCL, 700-500 hPa lapse rate, 500 hPa height and wind): our point files carry surface fields only, no upper air",
  "severe missing-CAPE handling per model (hours without CAPE stay missing in STP/SCP and assess as no data): needs the severe series, which needs upper air",
  "winter ensemble snowfall (GEFS 20+ / ECMWF ENS 40+ members, P(1\"+), complete members over 72 h): the free GEFS and ENS point files carry no snowfall; NBM's own snow odds are checked instead",
  "winter upper-air profiles (points per hour, wet-bulb from the profile, Bourgouin type) on live data: no upper air in our point files; checked offline on the recorded GFS response (tests/live-fixtures.test.js)",
  "thunder per-model blend (C.thunder.hourly: weather code, limited hours): our point files have no weather code; CAPE ranges and NBM thunder chance are checked instead",
  "thunder missing-CAPE handling per model (hours without CAPE left out of the CAPE blend, flagged limited with CAPE missing): needs the per-model thunder blend, which needs weather code; CAPE presence (2+ sources) and ranges are checked per source instead",
  "blend: a model's own daily max against its hourly max: no point file carries a calendar-day max (NBM's max/min cover NWS's 12 h windows); checked offline on the recorded GFS response",
  "DST: fixed-offset labels across a time change: an Open-Meteo labelling behaviour, checked offline on the recorded response (tests/live-fixtures.test.js); our point files are UTC instants",
];
/* Checks of the old Open-Meteo live test that no longer apply, with the reason: printed and saved every run, like port pending */
const RETIRED = [
  "sparse-field check (Open-Meteo's GEM CAPE, null hour by hour, compared against the raw response): GEM came only from Open-Meteo, which the commercial path no longer asks; GEM returns with the direct MSC collector (I-14b), and the missing-CAPE rows in port pending cover the math",
];
/* A provider being down is not a calculation failure: report it separately and skip that block (NWS only, now) */
let skips = 0;
const skipped = []; /* which blocks were skipped: tools/live-skip-streak.js fails a run when the same one skips on 3 scheduled runs in a row */
const providerDown = (what, cond, why) => { if (!cond) return false; skips++; skipped.push(what); console.log(`  SKIP provider unavailable: ${what}${why ? ` (${why})` : ""}`); console.log(`::warning::Provider unavailable during live test: ${what}`); return true; };

/* our point files, from this checkout: one per PS.SOURCES entry, then HRRR and the native RRFS feed */
const readFile = (rel) => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8")); } catch (e) { return { error: true, httpStatus: 404, reason: String(e.message || e) }; } };
const FILES = PS.SOURCES.map((s) => readFile(`feeds/points/${s.file}-sites.json`));
const byFile = Object.fromEntries(PS.SOURCES.map((s, k) => [s.file, FILES[k]]));
const HRRR = readFile("feeds/points/hrrr-sites.json"), RF = readFile("feeds/rrfs-cvg.json");

/* Freshness, by the pages' own limits (PS.SOURCES maxAgeH, HRRR_MAX_AGE_H, the native RRFS feed's 16 h cycle / 8 h written).
   The daily run fails on any feed past its limit: a stuck feed is caught there. The pinned offline run in core CI
   (LIVE_PINNED=1 with LIVE_NOW, tests/live-commercial.test.js) never fails for a stale feed (ws0's I-5 decision, heads-up#84):
   it names each one, then runs it as if it had arrived on time: every time in the file (cycle, written, valid times, windows)
   moved forward together by whole 6 h steps, so cycles stay on synoptic hours and values are untouched. Every assertion
   still runs on the checked-in data */
const PINNED = process.env.LIVE_PINNED === "1";
if (PINNED && NOW == null) { console.error("LIVE_PINNED=1 needs LIVE_NOW"); process.exit(2); }
const CLOCK = NOW != null ? NOW : Date.now(), H = 3600e3;
const FEEDS = [...PS.SOURCES.map((s, k) => ({ name: `${s.file}-sites`, f: FILES[k], cycleH: s.maxAgeH })), { name: "hrrr-sites", f: HRRR, cycleH: PS.HRRR_MAX_AGE_H }, { name: "rrfs-cvg", f: RF, cycleH: 16, writtenH: 8 }];
const staleWhy = ({ f, cycleH, writtenH }) => {
  const c = Date.parse(f && f.cycle), g = Date.parse(f && f.generatedAt);
  if (!Number.isFinite(c)) return "no cycle (file missing or unreadable)";
  if (CLOCK - c > cycleH * H) return `cycle ${f.cycle} is ${((CLOCK - c) / H).toFixed(1)} h old (limit ${cycleH} h)`;
  if (writtenH && (!Number.isFinite(g) || CLOCK - g > writtenH * H)) return `written ${f.generatedAt} is ${((CLOCK - g) / H).toFixed(1)} h old (limit ${writtenH} h)`;
  return null;
};
const ISO_T = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?Z$/;
const shiftTimes = (o, d) => { if (Array.isArray(o)) o.forEach((v, i) => { if (typeof v === "string" && ISO_T.test(v)) o[i] = new Date(Date.parse(v) + d).toISOString(); else shiftTimes(v, d); });
  else if (o && typeof o === "object") Object.keys(o).forEach((k) => { const v = o[k]; if (typeof v === "string" && ISO_T.test(v)) o[k] = new Date(Date.parse(v) + d).toISOString(); else shiftTimes(v, d); }); };
const stale = FEEDS.map((x) => ({ ...x, why: staleWhy(x) })).filter((x) => x.why);

/* the diagnostic summary is written however the run ends, so a crash or failure still leaves what was checked */
const out = { at: new Date().toISOString(), ...(NOW != null ? { clock: new Date(NOW).toISOString() } : {}), profile: "commercial", files: Object.fromEntries([...PS.SOURCES.map((s, k) => [s.file, FILES[k].cycle || null]), ["hrrr", HRRR.cycle || null], ["rrfs-cvg", RF.cycle || null]]), portPending: PORT_PENDING, retired: RETIRED, places: [] };
function writeSummary(status, error) {
  try {
    fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
    fs.writeFileSync(path.join(__dirname, "out", "live-summary.json"), JSON.stringify({ ...out, status, checks, fails, skips, skipped, openMeteoRequests: omAsked.length, ...(error ? { error } : {}) }, null, 2));
  } catch (e) { console.error(`could not write the live summary: ${e.message}`); }
}
(async () => {
  console.log(`point files: ${Object.entries(out.files).map(([k, v]) => `${k} ${v || "missing"}`).join(" · ")}`);
  out.stale = stale.map((x) => ({ feed: x.name, why: x.why })); out.pinned = PINNED;
  if (!PINNED) FEEDS.forEach((x) => { const w = staleWhy(x); ok(!w, `feed ${x.name} is within its limit${w ? ` (STALE FEED: ${w})` : ""}`); if (w) console.log(`::error title=stale feed::${x.name}: ${w}`); });
  else stale.forEach((x) => {
    const c = Date.parse(x.f.cycle); if (!Number.isFinite(c)) { console.log(`STALE FEED (pinned run): ${x.name}: ${x.why}; can't be run as current`); return; }
    const g = Date.parse(x.f.generatedAt), d = Math.floor((CLOCK - Math.max(c, Number.isFinite(g) ? g : c)) / (6 * H)) * 6 * H;
    shiftTimes(x.f, d);
    console.log(`STALE FEED (pinned run, reported, not a failure; the daily live run fails on it): ${x.name}: ${x.why}; run as if on time (every time in it +${d / H} h)`);
  });
  for (const PL of PLACES) {
    console.log(`\n== ${PL.name}`);
    const where = { lat: PL.lat, lon: PL.lon }, now = NOW != null ? NOW : Date.now();
    const rec = { place: PL.name };

    /* ---------- NWS point forecast through the site's loader (live) ---------- */
    /* the gridpoint and the hourly forecast must come from the same NWS update to be compared (tests/nws-versions.js) */
    const NV = await consistentNWS(() => D.loadNWS(where)), NW = NV.NW;
    if (NV.refetched) console.log(`  nws: first answer mixed updates (gridpoint ${NV.first.grid}, hourly ${NV.first.hourly}); fetched again: ${NV.v.match ? "now both " + NV.v.grid : "still mixed"}`);
    const nwsUp = !providerDown(`NWS at ${PL.name}`, !NW.ok, NW.reason);

    /* ---------- blend, commercial: the Model Blend's own runCommercial steps (assets/blend.js) ---------- */
    const R = PS.reach(FILES, where, now), until = R.length ? Math.max(...R.map((r) => r.end)) + 1 : null;
    /* with NWS down, the axis runs over our files in the place's own IANA zone, as the pages pass O.location.tz */
    const B = D.nwsAxis(NW, 3, now, until, PL.tz);
    ok(!B.empty, `blend: a time axis (NWS grid, or our files in the NWS zone) (${(B.problems || []).join("; ") || "ok"})`);
    if (B.empty) { out.places.push(rec); continue; }
    const nwOk = nwsUp && !B.partial;
    C.blend.addSources(B, { empty: true }, nwOk ? C.nws.onAxis(NW, B.ms) : null);
    const got = PS.assemble(B, { files: FILES, RF: PL.rrfs ? RF : null, where, params: C.config.blend.params, P, now });
    const det = got.used.filter((u) => B.models[u.id] && B.models[u.id].kind !== "ens").map((u) => u.id), ens = got.used.filter((u) => B.models[u.id] && B.models[u.id].kind === "ens").map((u) => u.id);
    console.log(`  blend: ${got.used.map((u) => `${u.id}${u.members ? `(${u.members})` : ""} ${String(u.cycle || "").slice(5, 13)}`).join(", ")} · not used: ${got.missing.map((m) => `${m.name}: ${m.why}`).join(" | ") || "none"}`);
    ok(det.length >= 4, `blend: at least 4 deterministic point sources used (${det.join(", ")})`);
    ["ncep_nbm_conus", "gfs_seamless", "ecmwf_ifs025"].forEach((id) => ok(det.includes(id), `blend: ${id} is used (fresh file with a site here)`));
    ok(hourly(B), "blend: hourly time axis with no gaps");
    ok(B.times.every((t, i) => t === C.time.toLocal(B.ms[i], B.tz)), "blend: shown labels are true local time from real instants");
    det.forEach((id) => ok(between(B.models[id].h.temperature_2m, -60, 125), `blend ${id}: temperatures in °F range (${range(B.models[id].h.temperature_2m)})`));
    det.filter((id) => !(EXCEPT[id] || []).includes("wind_gusts_10m")).forEach((id) => ok(between(B.models[id].h.wind_gusts_10m || [], 0, 200), `blend ${id}: gusts in mph range`));
    /* usable values: every one of the file's own steps inside the axis reaches it (one may sit on an axis end); precipitation covers the hours the file's steps span, less at most one 6 h window at an end. A 3- or 6-hourly source fills only its own
       hours (interpolation is limited to the fields and gaps ops-point.js allows), and its precipitation stays a window total
       (md.iv), never spread over hours; so precipitation counts hourly values or windows, whichever the source has */
    const fileOf = Object.fromEntries([...PS.SOURCES.map((s, k) => [s.id, FILES[k]]), ["ncep_rrfs_conus", RF], ["rrfs_ens", RF]]);
    /* the file's own valid times (the native RRFS feed keeps them per member: there, the payload's own times) */
    const onAxis = (id) => (((fileOf[id] || {}).times) || B.models[id].payload.times || []).map(Date.parse).filter((m) => m >= B.ms[0] && m <= B.ms[B.ms.length - 1]);
    const inAxis = (id) => onAxis(id).length;
    /* hours of precipitation on the axis: hourly values, plus each window's hours inside the axis (NBM's later 6 h windows
       span two 3-hourly file steps, so windows are measured in hours, not counted against steps) */
    const precipHours = (md) => finite(md.h.precipitation || []).length + ivIn(md).reduce((t, x) => t + (Math.min(x.e, B.ms[B.ms.length - 1]) - Math.max(x.s, B.ms[0])) / H, 0);
    const ivIn = (md) => ((md.iv || {}).precipitation || []).filter((x) => x.e > B.ms[0] && x.s < B.ms[B.ms.length - 1]);
    det.forEach((id) => { const md = B.models[id], steps = inAxis(id), t = onAxis(id), spanH = t.length ? (t[t.length - 1] - t[0]) / H : 0;
      ok(steps >= 8, `blend ${id}: the file has steps inside the axis (${steps})`);
      EXPECT.filter((v) => !(EXCEPT[id] || []).includes(v)).forEach((v) => {
        const n = finite(md.h[v] || []).length, ph = v === "precipitation" ? precipHours(md) : 0;
        ok(n >= steps - 1 || (v === "precipitation" && ph >= spanH - 6), `blend ${id}: ${v} has usable values (${n} of ${B.times.length} hours${v === "precipitation" ? `, ${ph.toFixed(0)} h covered of the files' ${spanH} h` : ""}; ${steps} file steps on the axis)`);
      });
      const pv = [...finite(md.h.precipitation || []), ...ivIn(md).map((x) => x.v).filter((x) => typeof x === "number")];
      ok(pv.length > 0 && pv.every((x) => x >= 0 && x < 10), `blend ${id}: precipitation in inches range, hourly or per window (${pv.length} values)`); });
    const rows = C.blend.dailyRows(B, C.config.defaultWeights(C.config.blend));
    ok(rows.length >= 3, "blend: at least 3 daily rows");
    ok(rows.every((r) => r.hi == null || r.lo == null || r.hi >= r.lo), "blend: daily high >= low");
    ok(rows.some((r) => r.hi != null && r.lo != null), "blend: daily highs and lows computed");
    /* ensembles inside the blend: members load, align to the axis and give member-first highs */
    ok(ens.includes("gefs") && ens.includes("ecmwf_ens"), `blend: GEFS and ECMWF ENS point files used (${ens.join(", ") || "none"})`);
    if (ens.includes("gefs")) ok(B.models.gefs.n >= 20, `blend gefs: ensemble members load (${B.models.gefs.n})`);
    if (ens.includes("ecmwf_ens")) ok(B.models.ecmwf_ens.n >= 40, `blend ecmwf_ens: ensemble members load (${B.models.ecmwf_ens.n})`);
    if (PL.rrfs) { if (ens.includes("rrfs_ens")) ok(B.models.rrfs_ens.n >= 3, `blend rrfs_ens: members load (${B.models.rrfs_ens.n})`); else console.warn(`OPTIONAL SOURCE UNAVAILABLE: RRFS ensemble (${(got.missing.find((m) => m.id === "rrfs_ens") || {}).why || "not used"}; not counted as a successful live check)`); }
    const er = C.blend.dailyRows(B, { ecmwf_ens: 1, gefs: 1 });
    /* member chance of precip: computed only where the members' 3/6-hourly windows fit the local day; otherwise blank and
       marked chanceOpen (the page says why: a window crosses midnight, as at every Eastern venue in winter). Never a bare null
       on a full day: one whose accumulation hours are all on the axis (tests/fixtures/full-days.js: no accGap, so labels 01:00
       through the next midnight). Counting the day's own labels failed once an hour: at a 04Z start the last day has 23 hours,
       and at 05Z it runs 00:00-23:00 without the next midnight; both rows are "n/a" with the reason on the page, not a gap in
       the data (2027-01-03; ws0, ws2). tests/core.test.js holds the 04Z, 05Z and 06Z starts at a fixed clock */
    const fullRows = fullDays(er), full = new Set(fullRows.map((r) => r.k));
    /* the selection trusts accGap, so hold accGap to where it can be true (ws13): only the axis's first or last day can lack
       its accumulation hours, and a 72 h axis always holds at least two whole days. A middle day marked accGap fails here
       instead of being skipped */
    const gapAt = er.map((r, i) => (r.accGap ? i : -1)).filter((i) => i >= 0);
    ok(gapAt.every((i) => i === 0 || i === er.length - 1), `blend ensembles: only the first or last day lacks its accumulation hours (${er.map((r) => `${r.k}${r.accGap ? " accGap" : ""}`).join(", ")})`);
    ok(fullRows.length >= 2, `blend ensembles: at least two whole days on the 72 h axis (${[...full].join(", ")})`);
    ok(er.some((r) => r.hi != null), "blend ensembles: member-first daily highs computed");
    ok(fullRows.every((r) => (r.chance != null && r.chance.members >= 20 && r.chance.v >= 0 && r.chance.v <= 100) || r.chanceOpen === true),
      `blend ensembles: each full day has a member chance of precip, or is marked blank with the reason (${fullRows.map((r) => `${r.k} ${r.chance ? r.chance.v + " of " + r.chance.members : r.chanceOpen ? "blank: window crosses midnight" : "null"}`).join("; ")})`);
    /* blank is allowed only where it can be true: ensChance leaves a day open only when a member's window carries precipitation
       across one of the day's midnights (its share of the day unknown). A dry crossing, or none, must give a number */
    const dayEdges = Object.fromEntries(C.time.dayGroups(B.times).map((d) => [d.k, [B.ms[d.idx[0]], B.ms[d.idx[d.idx.length - 1]] + H]]));
    const wetCrossing = (k) => ["gefs", "ecmwf_ens"].some((id) => B.models[id] && (B.models[id].members || []).some((mb) => ((mb.iv || {}).precipitation || [])
      .some((x) => (x.v == null || x.v > 0) && dayEdges[k].some((e) => [e - H, e, e + H].some((t) => x.s < t && t < x.e)))));
    const unjustified = fullRows.filter((r) => r.chance == null && r.chanceOpen === true && !wetCrossing(r.k));
    ok(unjustified.length === 0, `blend ensembles: a day is blank only where a member's precipitation window crosses its midnight (${unjustified.map((r) => r.k).join(", ") || "all justified"})`);
    rec.chance = fullRows.map((r) => ({ k: r.k, v: r.chance ? r.chance.v : null, open: !!r.chanceOpen }));
    ok(er.every((r) => r.hi == null || r.hiR[0] <= r.hiR[1]), "blend ensembles: 10th percentile high <= 90th");
    rec.blend = { used: got.used.map((u) => ({ id: u.id, cycle: u.cycle, members: u.members })), missing: got.missing, partial: B.partial || null, rows: rows.map((r) => ({ k: r.k, hi: r.hi, lo: r.lo, qpf: r.qpf, contrib: r.contrib })) };

    /* ---------- thunder, commercial: NBM thunder chance (Storm timing's own reader) and our files' CAPE ---------- */
    const NB = NBM.read(byFile.nbm, where, { now });
    ok(NB.state === "ok", `thunder: NBM thunder chance read at this site (${NB.state}${NB.why ? `: ${NB.why}` : ""})`);
    if (NB.state === "ok") {
      const next = NBM.between(NB, now, now + 72 * 3600e3);
      ok(next.length >= 24, `thunder: NBM rows cover the next 72 h (${next.length})`);
      ok(NB.rows.every((x) => x.v >= 0 && x.v <= 100 && x.e > x.s), "thunder: NBM chances are percents over positive spans");
      ok(NB.rows.every((x, i) => i === 0 || x.s >= NB.rows[i - 1].s), "thunder: NBM rows in time order");
      ok(next.every((x) => NBM.tierOf(x.v) && C.TIERS[NBM.tierOf(x.v)]), "thunder: each chance has a shared tier");
      const pk = NBM.peak(NB, now, now + 24 * 3600e3);
      rec.thunder = { site: NB.site.id, cycle: NB.cycle, peak24: pk ? pk.v : null };
      /* Severe's NBM line is the same reader and peak (assets/severe.js nbmLine) */
      ok(pk == null || (next.includes(pk) && NBM.between(NB, now, now + 24 * 3600e3).every((x) => x.v <= pk.v)), `severe: NBM next-24 h peak is the highest row in the window (${pk ? pk.v + "%" : "none"})`);
    }
    const withCape = det.filter((id) => finite(B.models[id].h.cape || []).length);
    ok(withCape.length >= 2, `thunder: CAPE from at least 2 point sources (${withCape.join(", ")})`);
    withCape.forEach((id) => ok(between(B.models[id].h.cape, -50, 8000), `thunder ${id}: CAPE in J/kg range (${range(B.models[id].h.cape)})`));
    if (nwOk) {
      const g = NW.parts.grid && NW.parts.grid.properties, ivs = g && g.probabilityOfThunder ? C.nws.intervals({ ...g.probabilityOfThunder, uom: "percent" }) : [];
      ok(ivs.every((x) => x.v == null || (x.v >= 0 && x.v <= 100)) && ivs.every((x) => x.e > x.s), `thunder: NWS thunder chance intervals are percents over positive spans (${ivs.length})`);
    }

    /* ---------- winter, commercial: amounts and type (assets/winter-commercial.js), day-by-day temps (winter-commercial-daily.js) ---------- */
    const W = WC.build({ nw: nwsUp ? NW : null, files: [byFile.nbm, HRRR], where, now, hours: 72, P, N: C.nws });
    console.log(`  winter: used ${Object.keys(W.used).join(", ") || "none"} · not used: ${[...W.missing, ...W.notHere].map((m) => `${m.name}: ${m.why}`).join(" | ") || "none"}`);
    ok(W.used.nbm && W.used.hrrr, `winter: NBM and HRRR point files used (${Object.keys(W.used).join(", ") || "none"})`);
    /* blocks follow the 00/06/12/18 UTC windows, so the first and last are partial: contiguous, none longer than its step, 72 h in all */
    const tiles = (bs, step, hours) => bs.length > 0 && bs.every((b, i) => b.e > b.s && b.e - b.s <= step * 3600e3 && (i === 0 || b.s === bs[i - 1].e)) && bs[bs.length - 1].e - bs[0].s === hours * 3600e3;
    ok(tiles(W.amounts, 6, 72), `winter: contiguous amount blocks over 72 h, 6 h windows (${W.amounts.map((b) => (b.e - b.s) / 3600e3).join(",")})`);
    const tot = (x) => (x && x.covers ? [x.lower, x.upper].filter((v) => v != null) : []);
    ok(W.amounts.every((b) => ["nbm", "hrrr", "nwsSnow", "nwsIce"].every((k) => tot(b[k]).every((v) => v >= 0 && v < 60))), "winter: snow and ice amounts are non-negative inches");
    ok(W.amounts.some((b) => b.nbm && b.nbm.covers), "winter: NBM snowfall covers at least one block");
    const TYPES = new Set(["rain", "snow", "sleet", "freezing_rain", "freezing", "mix"]);
    ok(tiles(W.ptype, 3, 48) && W.ptype.every((b) => (b.hrrr || []).every((t) => TYPES.has(t)) && (b.nws || []).every((t) => TYPES.has(t)) && (b.nbm || []).every(([t, v]) => TYPES.has(t) && v >= 10 && v <= 100)), "winter: 48 h of 3 h type blocks, every type from the known set, NBM chances 10-100%");
    ok(!W.odds || W.odds.rows.every((w) => w.e > w.s && W.odds.keys.every((k) => w[k] == null || typeof w[k] !== "number" || (w[k] >= 0 && w[k] <= 100))), "winter: NBM snow odds are percents per window");
    const WD = WCD.read({ files: WCD.SOURCES.map((s) => byFile[s.file]), where, weights: Object.fromEntries(C.config.winter.models.map((m) => [m.id, m.w])), now });
    ok(WD.used.gefs && WD.used.gefs.members >= 20 && WD.used.ens && WD.used.ens.members >= 40, `winter daily: GEFS 20+ and ECMWF ENS 40+ members (${JSON.stringify(Object.fromEntries(Object.entries(WD.used).map(([k, v]) => [k, v.members])))})`);
    const ser = WCD.series(WD, now, now + 72 * 3600e3);
    ok(ser.length >= 12 && ser.every((r) => r.p50 == null || (r.p10 <= r.p50 && r.p50 <= r.p90)), `winter daily: member temperature percentiles in order (${ser.length} steps)`);
    ok(between(ser.map((r) => r.p50), -60, 125), "winter daily: member median temperatures in °F range");
    rec.winter = { used: Object.keys(W.used), notUsed: [...W.missing, ...W.notHere], members: Object.fromEntries(Object.entries(WD.used).map(([k, v]) => [k, v.members])) };

    /* ---------- NWS checks (live), on the commercial axis ---------- */
    if (nwsUp) {
      const Pd = NW.periods, A = C.nws.onAxis(NW, B.ms);
      console.log(`  nws: ${NW.office} ${NW.gridX},${NW.gridY} · ${Pd.length} periods · ${NW.hourly.length} hourly · grid ${NW.status.ageH.grid == null ? "—" : NW.status.ageH.grid.toFixed(1) + " h old"} · errors: ${NW.errors.join("; ") || "none"}`);
      ok(Pd.length >= 12 && Pd.every((p, i) => i === 0 || p.isDaytime !== Pd[i - 1].isDaytime), "nws: day/night periods alternate");
      ok(Pd.every((p, i) => i === 0 || p.s === Pd[i - 1].e), "nws: periods are contiguous");
      ok(Pd.every((p) => p.temp > -60 && p.temp < 130) && Pd.every((p) => p.pop == null || (p.pop >= 0 && p.pop <= 100)), "nws: period temps in °F, PoP a percent or null");
      if (A) {
        if (!NV.v.match) ok(false, mismatchMessage(NV.v));
        else {
          const gT = C.nws.stateAt(NW.parts.grid.properties.temperature, NW.hourly.map((h) => h.s));
          const d = NW.hourly.map((h, i) => (h.temp != null && gT[i] != null ? Math.abs(h.temp - gT[i]) : null)).filter((x) => x != null);
          ok(d.length > 48 && Math.max(...d) <= 1, `nws: grid temperature matches the official hourly forecast (max diff ${d.length ? Math.max(...d).toFixed(2) : "—"} °F; both from the ${NV.v.grid} update)`);
        }
        ok(finite(A.temperature_2m).length >= 48, `nws: grid covers at least 48 h of the axis (${finite(A.temperature_2m).length} h)`);
        ok(A.qpf.length > 0 && A.qpf.every((x) => x.e > x.s && (x.v == null || (x.v >= 0 && x.v < 10))), "nws: QPF intervals in inches, positive durations");
        const all = C.nws.totalOver(A.qpf, A.qpf[0].s, A.qpf[A.qpf.length - 1].e);
        ok(!all.covers || Math.abs(all.lower - A.qpf.reduce((t, x) => t + (x.v || 0), 0)) < 1e-9, "nws: interval totals are not duplicated");
        ok(finite(A.wind_gusts_10m).every((x) => x < 150), "nws: gusts converted to mph");
      } else ok(false, "nws: grid data present when the point forecast loads");
      rec.nws = { office: NW.office, periods: Pd.length, errors: NW.errors, updates: NV.v, refetched: NV.refetched };
    }
    out.places.push(rec);
  }

  console.log("");
  PORT_PENDING.forEach((p) => console.log(`PORT PENDING: ${p}`));
  RETIRED.forEach((p) => console.log(`RETIRED: ${p}`));
  ok(omAsked.length === 0, `no Open-Meteo request was made (${omAsked.length}${omAsked.length ? ": " + omAsked.slice(0, 2).join(" ") : ""})`);
  writeSummary(fails ? "failed" : "passed");
  console.log(`\n${checks - fails}/${checks} live checks passed (commercial profile)${skips ? ` · ${skips} block(s) skipped because a provider was unavailable` : ""} · ${PORT_PENDING.length} port pending (listed above)`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); writeSummary("crashed", String((e && e.stack) || e).slice(0, 2000)); process.exit(1); });
