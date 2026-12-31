// The three live checks that have recorded responses, run offline on them (I-5; ws0's decision on heads-up#84: no
// Open-Meteo request from our CI, ws11). Each recorded Open-Meteo response goes through the site's own loader
// (D.buildModels, the same code loadModels runs on a live answer), and tests/live.test.js's assertions for that case are
// kept as they were:
//   - blend, GFS at Cincinnati            tests/fixtures/om-cincinnati-gfs-blend.json
//   - winter profiles, GFS at Cincinnati  tests/fixtures/om-cincinnati-gfs-winter.json
//   - DST: fixed-offset labels            tests/fixtures/om-dst-newyork.json (across the Nov 1 change)
// Nothing here asks any provider anything; the fetch guard fails the run if anything tries.
// Run: node tests/live-fixtures.test.js
const fs = require("fs"), path = require("path");
globalThis.fetch = async (url) => { throw new Error(`live-fixtures: no network in this test (asked for ${url})`); };
const C = require("../assets/ops-core.js"), D = require("../assets/ops-data.js");
const F = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", n), "utf8"));
let fails = 0, checks = 0;
const ok = (cond, msg) => { checks++; if (!cond) { fails++; console.log("  FAIL " + msg); } else console.log("  ok   " + msg); };
const finite = (a) => a.filter((x) => x != null && isFinite(x));
const between = (a, lo, hi) => finite(a).length > 0 && finite(a).every((x) => x >= lo && x <= hi);
const hourly = (d) => d.ms && d.ms.length > 0 && d.ms.every((m, i) => i === 0 || m - d.ms[i - 1] === 3600e3);
/* a spec cut down to one model, so the loader builds exactly what the recording holds */
const only = (spec, id) => ({ ...spec, models: spec.models.filter((m) => m.id === id) });
const built = (spec, id, json) => D.buildModels(only(spec, id), { [id]: { status: "fulfilled", value: json } });

/* ---------- blend: GFS at Cincinnati (live.test.js "blend" block, the checks this recording has fields for) ---------- */
{
  const json = F("om-cincinnati-gfs-blend.json"), id = "gfs_seamless", B = built(C.config.blend, id, json);
  console.log(`\n== blend ${id}, recorded ${json.hourly.time[0]}..${json.hourly.time[json.hourly.time.length - 1]} (${json.timezone})`);
  ok(!B.empty && B.models[id], "blend: the recorded GFS response loads");
  ok(hourly(B), "blend: hourly time axis with no gaps");
  ok(B.times.every((t, i) => t === C.time.toLocal(B.ms[i], B.tz)), "blend: shown labels are true local time from real instants");
  ok(between(B.models[id].h.temperature_2m, -60, 125), `blend ${id}: temperatures in °F range`);
  ok(between(B.models[id].h.wind_gusts_10m || [], 0, 200), `blend ${id}: gusts in mph range`);
  /* usable fields: the ones this recording was made with (it has no dew point, wind or cloud cover; those are live-only) */
  ["temperature_2m", "precipitation", "wind_gusts_10m"].forEach((v) => {
    const n = finite(B.models[id].h[v] || []).length;
    ok(n >= 24, `blend ${id}: ${v} has usable values (${n} of ${B.times.length} hours)`);
  });
  const rows = C.blend.dailyRows(B, { [id]: 1 });
  ok(rows.length >= 3, "blend: at least 3 daily rows");
  ok(rows.every((r) => r.hi == null || r.lo == null || r.hi >= r.lo), "blend: daily high >= low");
  const md = B.models[id]; let compared = 0;
  C.time.dayGroups(B.times).filter((d) => d.idx.length === 24 && C.stats.complete(md.h.temperature_2m, d.idx)).forEach((d) => {
    const j = B.dtimes.indexOf(d.k), own = j >= 0 && md.d.temperature_2m_max ? md.d.temperature_2m_max[j] : null;
    const hmax = Math.max(...d.idx.map((i) => md.h.temperature_2m[i]));
    if (own != null) { compared++; ok(own >= hmax - 1.5 && own <= hmax + 4, `blend ${id} ${d.k}: daily max matches hourly max (daily ${own}, hourly ${hmax}, ${B.tz})`); }
  });
  ok(compared >= 2, `blend ${id}: the daily-max check ran on full days (${compared})`);
}

/* ---------- winter profiles: GFS at Cincinnati (live.test.js "winter profiles on real data", low terrain: 8+ points) ---------- */
{
  const json = F("om-cincinnati-gfs-winter.json"), id = "gfs_seamless", WD = built(C.config.winterDet, id, json);
  console.log(`\n== winter profiles ${id}, recorded ${json.hourly.time[0]}.. (elevation ${json.elevation} m)`);
  ok(!WD.empty && WD.models[id], "winter: the recorded GFS response loads");
  const md = WD.models[id], rows = C.winter.series(md.h, WD.times.length, md.elev), want = md.elev > 1000 ? 4 : 8;
  const npts = WD.times.map((_, i) => C.winter.profile(md.h, i, md.elev).length);
  ok(Math.min(...npts) >= want, `winter ${id}: profile has ${want}+ points every hour (min ${Math.min(...npts)})`);
  ok(rows.every((r) => r.twF == null || (r.tdF - 0.6 <= r.twF && r.twF <= r.t2F + 0.6)) && rows.some((r) => r.twF != null), `winter ${id}: wet-bulb present and between dew point and temperature`);
  ok(rows.every((r) => !r.bour || ["snow", "rain", "mix", "freezing", "sleet"].includes(r.bour.type) || (r.bour.type === null && Array.isArray(r.bour.unavailable) && r.bour.unavailable.length)), `winter ${id}: profile type from the known set, or explicitly unavailable with a coverage reason`);
}

/* ---------- DST (live.test.js's DST check, on the recorded response across America/New_York's Nov 1 change) ---------- */
{
  const j = F("om-dst-newyork.json"), tz = j.timezone, t = j.hourly.time;
  const day = (ms) => C.time.toLocal(ms, tz).slice(0, 10), first = Date.parse(t[0] + "Z") - j.utc_offset_seconds * 1000;
  ok(C.time.offsetMin(first, tz) !== C.time.offsetMin(first + t.length * 3600e3, tz), `DST: the recording spans a time change in ${tz} (${day(first)}..)`);
  const inst = C.time.instants(t, tz, j.utc_offset_seconds);
  const steps = inst.ms.every((m, i) => i === 0 || m - inst.ms[i - 1] === 3600e3);
  console.log(`\nDST check ${tz} ${t[0]}..${t[t.length - 1]}: ${t.length} labels, offset ${j.utc_offset_seconds}s, duplicates ${t.length - new Set(t).size}, labels match true local time: ${inst.consistent}`);
  ok(t.length === new Set(t).size && steps && t.length % 24 === 0, "DST: labels are a single fixed offset (no repeated or skipped hours), as the event code assumes");
  ok(!inst.consistent, "DST: across a time change the labels differ from true local time, and instants() detects it");
}

console.log(`\n${checks - fails}/${checks} recorded live checks passed`);
process.exit(fails ? 1 : 0);
