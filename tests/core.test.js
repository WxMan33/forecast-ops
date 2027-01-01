// Run with: node tests/core.test.js   (no dependencies)
const C = require("../assets/ops-core.js");
const assert = require("assert");
let n = 0;
const near = (a, b, tol, msg) => { assert.ok(a != null && Math.abs(a - b) <= tol, `${msg}: got ${a}, expected ${b}`); n++; };
const eq = (a, b, msg) => { assert.deepStrictEqual(a, b, msg); n++; };
const S = C.severe, MS = C.MS;

/* ---------- sounding math against hand-worked cases ---------- */
const straight = [{ h: 0, u: 0, v: 0 }];
for (let h = 1000; h <= 9000; h += 1000) straight.push({ h, u: (Math.min(h, 6000) / 6000) * 40, v: 0 });
const bk = S.bunkers(straight);
near(S.bulk(straight, 6000), 40, 1e-9, "0-6 km bulk shear");
near(bk.rm.u, 20, 1e-6, "Bunkers RM u (mean wind)");
near(bk.rm.v, -7.5 / MS, 1e-6, "Bunkers RM deviates 7.5 m/s right of shear");
near(S.srh(straight, 3000, bk.rm), 20 * (7.5 / MS) * MS * MS, 1, "SRH, straight hodograph offset from storm");
const circ = [];
for (let h = 0; h <= 3000; h += 100) { const a = (h / 3000) * (Math.PI / 2); circ.push({ h, u: -20 * Math.cos(a), v: 20 * Math.sin(a) }); }
near(S.srh(circ, 3000, { u: 0, v: 0 }), 2 * ((Math.PI * 400) / 4) * MS * MS, 2, "SRH, veering quarter circle");
near(S.stp(1500, 500, 150, 20 / MS), 1, 1e-9, "STP unity case");
near(S.scp(1000, 50, 20 / MS), 1, 1e-9, "SCP unity case");
near(S.fromDir({ u: 0, v: -10 }), 0, 1e-9, "wind from north");

/* ---------- the PoP's source is labelled (ws13's gate, option C): NWS gridpoint PoP is a 6/12-h period chance ---------- */
{ const ms = [Date.UTC(2026, 0, 4, 15)], B = { ms, times: ["2026-01-04T15:00"], models: { nws_grid: { kind: "nws", h: { precipitation_probability: [70], temperature_2m: [5] } }, ncep_nbm_conus: { kind: "point", h: { precipitation_probability: [40], temperature_2m: [6] } } } };
  const r1 = C.blend.windowRow(B, { nws_grid: 1 }, [0], [0]), r2 = C.blend.windowRow(B, { nws_grid: 1, ncep_nbm_conus: 1 }, [0], [0]), r3 = C.blend.windowRow(B, { ncep_nbm_conus: 1 }, [0], [0]);
  eq([r1.pop, r1.popSrc, C.blend.popSource(r1.popSrc)], [70, ["nws_grid"], { key: "nws", text: "NWS period chance" }], "PoP from the NWS grid only: labelled an NWS period chance, value unchanged");
  eq([r2.pop, C.blend.popSource(r2.popSrc).key], [55, "mixed"], "NBM and NWS together: labelled as both, the same blended value as before");
  eq([r3.pop, C.blend.popSource(r3.popSrc)], [40, null], "NBM PoP alone: no source label");
  eq(C.blend.popSource(["nws"]).key, "nws", "the personal profile's NWS id is named the same way"); }

/* ---------- signal and data completeness are separate ---------- */
eq(S.assess({ cape: 50, bs6: null, srh1: null, srh3: null, lcl: 900 }), { tier: "normal", limited: true, missing: ["0–6 km shear", "0–1 km SRH", "0–3 km SRH"] }, "severe: low CAPE with no winds is LOW *and* limited");
eq(S.assess({ cape: 1500, bs6: 45, srh1: null, srh3: null, lcl: 800, scp: null, stp: null }).tier, "prepare", "severe: elevated from CAPE+shear even with SRH missing");
eq(S.assess({ cape: 1500, bs6: 45, srh1: null, srh3: null, lcl: 800 }).limited, true, "severe: ...and flagged limited");
eq(S.assess({ cape: 1500, bs6: 45, srh1: 120, srh3: 200, lcl: 800, scp: 6, stp: 1.2 }), { tier: "action", limited: false, missing: [] }, "severe: complete inputs");
eq(S.assess({ cape: null }).tier, "nodata", "severe: no CAPE is no data");
eq(S.flags({ cape: 2000, lr75: null, bs6: 50 }), [], "severe: hail flag needs a lapse rate");
eq(C.thunder.assess(null, 800, null), { tier: "normal", limited: true, missing: ["thunder codes", "precip chance"] }, "thunder: CAPE-only hour can only show LOW, and is flagged limited");
eq(C.thunder.assess(0.6, 900, 50), { tier: "action", limited: false, missing: [] }, "thunder: majority thunder codes");

/* ---------- winter: only complete members decide odds ---------- */
// 72 h window; the snow is entirely in hours 30-36. Member B is missing exactly those 7 hours.
const snowy = Array.from({ length: 72 }, (_, i) => (i >= 30 && i < 37 ? 0.5 : 0));
const gapInSnow = snowy.map((x, i) => (i >= 30 && i < 37 ? null : x));
let st = C.winter.windowStats([{ w: 1, a: snowy }, { w: 1, a: gapInSnow }], 0, 72);
eq([st.used, st.partial], [1, 1], "winter: 65/72-hour member is partial, not used");
near(st.P[1], 1, 1e-9, "winter: odds come only from the complete member");
eq(st.lower[1], 0, "winter: partial member reports its lower bound (0, the snow is in the gap)");
eq(st.partialAtLeast[1], 0, "winter: that lower bound does not count toward 1\"+");
const lateGap = snowy.map((x, i) => (i >= 60 ? null : x));
st = C.winter.windowStats([{ w: 1, a: lateGap }], 0, 72);
eq([st.used, st.partialAtLeast[2], st.P[1]], [0, 1, null], "winter: a partial member already past 2\" is a lower bound, and no complete member means no odds");
eq(C.winter.tier(st), "nodata", "winter: no complete members is no data");
eq(C.stats.cumulativeStrict([0.1, 0.2, null, 0.3]), [0.1, 0.30000000000000004, null, null], "plume stops at first gap");

/* ---------- blend: a model counts for a day only with every hour of it ---------- */
const times = Array.from({ length: 49 }, (_, i) => `2026-11-0${3 + Math.floor(i / 24)}T${String(i % 24).padStart(2, "0")}:00`); // through 11-05 00:00, the hour ending day 2
const full = (v) => times.map(() => v);
const data = { times, dtimes: [], models: {
  a: { h: { temperature_2m: full(50), precipitation: full(0.1) }, d: {} },
  hrrr: { h: { temperature_2m: times.map((_, i) => (i < 30 ? 60 : null)), precipitation: times.map((_, i) => (i < 30 ? 0.1 : null)) }, d: {} },
} };
const rows = C.blend.dailyRows(data, { a: 1, hrrr: 1 });
near(rows[0].hi, 55, 1e-9, "blend: both models on the complete day");
near(rows[1].hi, 50, 1e-9, "blend: HRRR's partial second day is left out, not averaged in");
near(rows[1].qpf, 2.4, 1e-9, "blend: partial-day precip isn't understated by a short model");
eq([rows[0].contrib, rows[1].contrib], [["a", "hrrr"], ["a"]], "blend: contributors recorded per day");
eq(rows[0].win, "2026-11-03T00:00/2026-11-03T23:00", "blend: row records its valid window");
/* daily totals: the hours ending in (00:00, 24:00]; the boundary hour belongs to the day it ends */
{
  const mk = (n, q) => { const t = Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 11, 22, i)).toISOString().slice(0, 16)); return { times: t, ms: t.map((x) => Date.parse(x + "Z")), dtimes: [], models: { g: { h: { temperature_2m: t.map(() => 50), precipitation: t.map(q) }, d: {} } } }; };
  const rain = (_, i) => (i === 24 ? 0.3 : i === 0 ? 0.2 : 0.01); // 0.30" in the hour ending 12-23 00:00 (12-22's last hour); 0.20" in the hour ending 12-22 00:00 (12-21's)
  const D = mk(49, rain), R = C.blend.dailyRows(D, { g: 1 });
  near(R[0].qpf, 0.3 + 23 * 0.01, 1e-9, "daily qpf: hours ending 01:00..24:00 (the midnight hour counts for the day it ends)");
  near(R[0].qpf + R[1].qpf, D.models.g.h.precipitation.slice(1, 49).reduce((a, b) => a + b, 0), 1e-9, "daily qpf: each hour counted once across the day boundary");
  eq(C.blend.dayAcc(D, { k: "2026-12-22", idx: Array.from({ length: 24 }, (_, i) => i) }), Array.from({ length: 24 }, (_, i) => i + 1), "dayAcc: labels 01:00 through the next midnight");
  eq(R[0].hi, 50, "daily qpf change leaves highs on the day's own hours");
  const R48 = C.blend.dailyRows(mk(48, rain), { g: 1 });
  eq([R48[1].qpf, R48[1].hi], [null, 50], "daily qpf: a day without its midnight hour is unavailable, not a shorter sum");
  eq([R48[1].accGap, R48[0].accGap, R[1].accGap], [{ ends: "2026-12-23T23:00" }, null, null], "the last day says why its total is missing (the forecast ends 11 PM); whole days carry no gap");
  /* an axis that starts at the current hour (10 AM): today's total is missing because it starts after midnight, not because
     the forecast ends (ws11's report: "forecast ends 11 PM" on today) */
  { const D10 = mk(49, rain), cut = (a) => a.slice(10); const Dc = { ...D10, times: cut(D10.times), ms: cut(D10.ms), models: { g: { h: { temperature_2m: cut(D10.models.g.h.temperature_2m), precipitation: cut(D10.models.g.h.precipitation) }, d: {} } } };
    const Rc = C.blend.dailyRows(Dc, { g: 1 });
    eq([Rc[0].qpf, Rc[0].accGap], [null, { starts: "2026-12-22T10:00" }], "today from 10 AM: no total, and the gap says where the day starts, not that the forecast ends");
    eq([Rc.length, Rc[1].accGap], [2, null], "the whole day after it has no gap");
    const D11 = mk(48, rain), Dd2 = { ...D11, times: cut(D11.times), ms: cut(D11.ms), models: { g: { h: { temperature_2m: cut(D11.models.g.h.temperature_2m), precipitation: cut(D11.models.g.h.precipitation) }, d: {} } } };
    eq(C.blend.dailyRows(Dd2, { g: 1 })[1].accGap, { ends: "2026-12-23T23:00" }, "a day the forecast stops inside still says where it ends"); }
  /* local-day boundaries across DST (true instants, local labels as ops-data withAxis makes them): the fall-back day adds
     25 hours, the spring-forward day 23; a source whose horizon ends inside a day is left out of that day's total
     (never a shorter sum), and a day no source covers to midnight has no total and says where the forecast ends */
  for (const [name, start, hrs] of [["fall-back 2026-11-01", Date.UTC(2026, 10, 1, 4), 25], ["spring-forward 2027-03-14", Date.UTC(2027, 2, 14, 5), 23]]) {
    const ms = Array.from({ length: 64 }, (_, i) => start + i * 3600e3), t = ms.map((m) => C.time.toLocal(m, "America/New_York")), q = ms.map(() => 0.01);
    const Dd = { times: t, ms, dtimes: [], models: { g: { h: { temperature_2m: q.map(() => 50), precipitation: q }, d: {} }, s: { h: { temperature_2m: q.map(() => 50), precipitation: q.map((x, i) => (i < 20 ? x : null)) }, d: {} } } };
    const Rd = C.blend.dailyRows(Dd, { g: 1, s: 1 });
    near(Rd[0].qpf, hrs * 0.01, 1e-9, `daily qpf, ${name}: the local day adds its ${hrs} hours ending 01:00 through the next local midnight`);
    eq(Rd[0].parts.qpf.map((p) => p.id), ["g"], `daily qpf, ${name}: the source whose forecast ends inside the day is left out of that day's total`);
    eq([Rd[Rd.length - 1].qpf, !!Rd[Rd.length - 1].accGap], [null, true], `daily qpf, ${name}: the last, partial day has no total and says why`);
  }
  const neg = C.blend.dailyRows(mk(49, (_, i) => (i % 2 ? -0.004 : 0)), { g: 1 });
  eq(neg[0].qpf, 0, "daily qpf: negative model amounts (AIFS) count as 0; the total is never below 0");
  const own = mk(49, rain); own.dtimes = ["2026-12-22", "2026-12-23"]; own.labels = own.times; own.models.g.d = { precipitation_sum: [9, 9], temperature_2m_max: [61, 62] };
  const Ro = C.blend.dailyRows(own, { g: 1 });
  eq([Ro[0].qpf.toFixed(2), Ro[0].hi], ["0.53", 61], "daily qpf: provider daily sums (labels 00:00-23:00) are not used; provider highs still are");
}

/* ---------- change tracking compares like with like ---------- */
const spec = [{ k: "qpf", label: "precip", min: 0.1 }, { k: "t", label: "signal", tier: true }];
const prev = { cfg: "a:1", rows: { d1: { label: "TUE", win: "T00/T23", contrib: ["a", "b"], qpf: 0.5, t: "normal" }, d0: { label: "MON", win: "M14/M23", contrib: ["a"], qpf: 0.4 } } };
let cur = { cfg: "a:1", rows: { d1: { label: "TUE", win: "T00/T23", contrib: ["a", "b"], qpf: 0.8, t: "prepare" }, d0: { label: "MON", win: "M18/M23", contrib: ["a"], qpf: 0.1 } } };
let d = C.changes.diff(prev, cur, spec);
eq(d.items.map((x) => `${x.label} ${x.field}`), ["TUE precip", "TUE signal"], "changes: same window compared");
eq(d.skipped, ["MON"], "changes: shrinking 'rest of today' window is skipped, not reported as a drop");
eq(d.cfgChanged, false, "changes: same settings");
cur = { cfg: "a:2", rows: { d1: { label: "TUE", win: "T00/T23", contrib: ["a"], qpf: 0.5, t: "normal" } } };
d = C.changes.diff(prev, cur, spec);
eq([d.cfgChanged, d.contribChanged[0].removed], [true, ["b"]], "changes: settings and contributor changes are reported");
eq(d.items, [], "changes: no false change when values match");
cur = { cfg: "a:2", rows: { d1: { label: "TUE", win: "T00/T23", contrib: ["a", "b"], qpf: 0.9, t: "action" } } };
d = C.changes.diff(prev, cur, spec);
eq([d.items.length, d.affected.map((x) => x.field)], [0, ["precip", "signal"]], "changes: with changed settings, differences are 'affected', never forecast changes");
cur = { cfg: "a:1", rows: { d1: { label: "TUE", win: "T00/T23", contrib: ["a"], qpf: 0.9, t: "normal" } } };
d = C.changes.diff(prev, cur, spec);
eq([d.items.length, d.affected.length], [0, 1], "changes: a dropped contributor also marks that row affected");

/* ---------- shared config ---------- */
eq(Object.keys(C.config.defaultWeights(C.config.blend)).includes("jma_seamless"), false, "config: off-by-default models excluded");
eq(C.config.fingerprint({ b: 1, a: 2 }), "a:2,b:1", "config: fingerprint is order-independent");

/* ---------- units: heights in feet are converted to meters ---------- */
const D = require("../assets/ops-data.js");
eq(D.toMeters("geopotential_height_700hPa", [9796.588, null], "ft").map((x) => (x == null ? null : Math.round(x))), [2986, null], "data: geopotential height ft -> m");
eq(D.toMeters("geopotential_height_700hPa", [2986], "m"), [2986], "data: meters untouched");
eq(D.toMeters("temperature_700hPa", [7], "ft"), [7], "data: only length fields are converted");

/* ---------- time zones: Open-Meteo's fixed-offset labels -> real instants ---------- */
const T = C.time, NY = "America/New_York";
const om = ["2026-10-31T23:00", "2026-11-01T00:00", "2026-11-01T01:00", "2026-11-01T02:00"]; // labelled at a fixed -05:00
const inst = T.instants(om, NY, -18000);
eq(inst.ms.map((m) => new Date(m).toISOString().slice(11, 16)), ["04:00", "05:00", "06:00", "07:00"], "time: instants = label - fixed offset");
eq([inst.consistent, T.toLocal(inst.ms[0], NY)], [false, "2026-11-01T00:00"], "time: before the change the labels are an hour off true local time, and that is flagged");
eq(T.toUtc("2026-11-01T01:30", NY), Date.UTC(2026, 10, 1, 5, 30), "time: repeated fall-back time resolves to its first occurrence");
eq(T.toLocal(T.toUtc("2027-03-14T02:30", NY), NY), "2027-03-14T03:30", "time: skipped spring-forward time moves to the first real time");

/* ---------- events ---------- */
const EV = C.event;
const ev = { id: "ev_x", name: "Night match", loc: { name: "TQL", lat: 39.1, lon: -84.5 }, tz: NY,
  times: { setup: "2026-10-31T21:00", gates: "2026-10-31T23:00", start: "2026-11-01T00:30", end: "2026-11-01T02:30", teardown: "2026-11-01T04:00" } };
eq(EV.validate(ev), [], "event: valid record");
const W2 = EV.windows(ev);
eq(W2.map((w) => w.key), ["setup", "gates", "event", "teardown", "all"], "event: phases in order plus whole event");
eq(W2.find((w) => w.key === "event").hours, 3, "event: 00:30-02:30 across the fall-back hour is 3 real hours");
eq(W2.find((w) => w.key === "gates").startLocal, "2026-10-31T23:00", "event: windows keep true local times");
eq(EV.validate({ ...ev, times: { ...ev.times, end: "2026-11-01T00:00" } }).length > 0, true, "event: end before start is rejected");
eq(EV.validate({ ...ev, times: { start: "2026-11-01T00:30", end: "2026-11-01T02:30" } }), [], "event: setup, gates and teardown are optional");
eq(EV.windows({ ...ev, times: { start: "2026-11-01T00:30", end: "2026-11-01T02:30" } }).map((w) => w.key), ["event", "all"], "event: optional phases are omitted");
// an hourly axis in fixed-offset labels covering the night
const axis = Array.from({ length: 12 }, (_, i) => { const m = Date.UTC(2026, 10, 1, 0) + i * 3600e3 - 0; const d2 = new Date(m); return `2026-${String(d2.getUTCMonth() + 1).padStart(2, "0")}-${String(d2.getUTCDate()).padStart(2, "0")}T${String(d2.getUTCHours()).padStart(2, "0")}:00`; }); // labels at -05:00: 2026-11-01T00..11 -> 05Z..16Z
const ax = T.instants(axis, NY, -18000);
const gw = W2.find((w) => w.key === "event"); // 04:30Z-07:30Z
const L = EV.locate(gw, ax);
eq(L.idx.map((i) => axis[i]), ["2026-11-01T00:00", "2026-11-01T01:00", "2026-11-01T02:00"], "event: instantaneous hours inside the window (05Z,06Z,07Z)");
eq(L.acc.map((i) => axis[i]), ["2026-11-01T00:00", "2026-11-01T01:00", "2026-11-01T02:00", "2026-11-01T03:00"], "event: accumulation hours covering the window's edges");
eq(EV.coverage(gw, ax, Date.UTC(2026, 10, 1, 0)).status, "full", "event: covered window");
eq(EV.coverage(W2.find((w) => w.key === "setup"), ax, Date.UTC(2026, 10, 1, 0)).status, "partial", "event: setup starts before the data does");
eq(EV.coverage(gw, ax, Date.UTC(2026, 10, 2, 0)).status, "past", "event: finished window");

/* ---------- time: classify, folds, provider-mode detection ---------- */
eq(T.classify("2026-11-01T01:30", NY).kind, "ambiguous", "time: fall-back 1:30 is ambiguous");
eq(T.classify("2027-03-14T02:30", NY).kind, "nonexistent", "time: spring-forward 2:30 doesn't exist");
eq(T.toUtc("2026-11-01T01:30", NY, 1) - T.toUtc("2026-11-01T01:30", NY, 0), 3600e3, "time: fold 1 is the second 1:30");
const localLabels = ["2026-11-01T00:00", "2026-11-01T01:00", "2026-11-01T01:00", "2026-11-01T02:00"]; // a provider using true local time
const lm = T.instants(localLabels, NY, -18000);
eq([lm.mode, lm.consistent, lm.ms.map((m, i) => (i ? (m - lm.ms[i - 1]) / 3600e3 : 0))], ["local", true, [0, 1, 1, 1]], "time: true-local labels with a repeated hour are detected and stay consecutive");
eq(T.instants(om, NY, -18000).mode, "fixed", "time: evenly stepped labels with an offset are fixed-offset");
eq(EV.validate({ ...ev, times: { start: "2026-11-01T01:30", end: "2026-11-01T03:00" } }).some((x) => /twice/.test(x)), true, "event: ambiguous time needs a choice");
eq(EV.validate({ ...ev, fold: { start: 1 }, times: { start: "2026-11-01T01:30", end: "2026-11-01T03:00" } }), [], "event: ambiguous time with an explicit choice is valid");
eq([1, 0].map((f) => EV.windows({ ...ev, fold: { start: f }, times: { start: "2026-11-01T01:30", end: "2026-11-01T03:00" } }).find((w) => w.key === "event").hours), [1.5, 2.5], "event: from the second 1:30 (EST) is 1.5 h; from the first (EDT) is 2.5 h");
eq(EV.validate({ ...ev, times: { start: "2027-03-14T02:15", end: "2027-03-14T05:00" } }).some((x) => /doesn't exist/.test(x)), true, "event: nonexistent time rejected");

/* ---------- NWS parsing (synthetic) ---------- */
const N = C.nws;
eq([N.durationMs("PT6H"), N.durationMs("P1DT4H"), N.durationMs("PT30M")], [6 * 3600e3, 28 * 3600e3, 30 * 60e3], "nws: ISO durations");
near(N.convert("wmoUnit:degC", 0), 32, 1e-9, "nws: degC -> F");
near(N.convert("wmoUnit:km_h-1", 100), 62.1371, 1e-6, "nws: km/h -> mph");
near(N.convert("wmoUnit:mm", 25.4), 1, 1e-9, "nws: mm -> in");
eq(N.convert("wmoUnit:degC", null), null, "nws: null stays null, never 0");
const H0 = Date.UTC(2026, 10, 3, 0);
const qpf = { uom: "wmoUnit:mm", values: [0, 1, 2].map((k) => ({ validTime: new Date(H0 + k * 6 * 3600e3).toISOString().replace(".000Z", "+00:00") + "/PT6H", value: 25.4 * (k + 1) })) };
const ivs = N.intervals(qpf);
let tot = N.totalOver(ivs, H0, H0 + 12 * 3600e3);
eq([tot.exact, tot.lower, tot.upper], [true, 3, 3], "nws: window aligned to intervals sums exactly");
tot = N.totalOver(ivs, H0 + 3 * 3600e3, H0 + 9 * 3600e3);
eq([tot.exact, tot.lower, tot.upper], [false, 0, 3], "nws: window straddling intervals gives a range, no allocation");
eq(N.totalOver(ivs, H0 + 12 * 3600e3, H0 + 24 * 3600e3).covers, false, "nws: window past the data is not covered (not zero)");
const temp = { uom: "wmoUnit:degC", values: [{ validTime: new Date(H0).toISOString().replace(".000Z", "+00:00") + "/PT3H", value: 10 }] };
eq(N.stateAt(temp, [H0, H0 + 2 * 3600e3, H0 + 3 * 3600e3]), [50, 50, null], "nws: state field holds through its interval only");
eq([N.ptype([{ weather: "snow" }]), N.ptype([{ weather: "sleet" }, { weather: "freezing_rain" }]), N.ptype([{ weather: "rain" }, { weather: "snow" }]), N.ptype([])], ["snow", "freezing", "mix", null], "nws: weather wording -> type");

/* ---------- winter diagnostics (synthetic profiles) ---------- */
const Wn = C.winter;
/* Offline cross-check against a separately written JavaScript port of UPP CALWXT_BOURG
   (tests/reference/upp-bourgouin.js, including its own points-to-layers conversion). This is not the
   original Fortran; that comparison runs in CI (tests/upp/). */
const UPP = require("./reference/upp-bourgouin.js");
const pStd = (z) => 1013.25 * Math.pow(1 - z / 44330.8, 5.255);
const mk = (Tf, top = 5600, dz = 50) => { const pts = []; for (let z = 0; z <= top; z += dz) pts.push({ z: z || 2, p: z >= top ? 500 : pStd(z), t: Tf(z) }); return pts; };
/* piecewise-linear soundings: [[height m, °C], ...], continued at 6.5 °C/km above the last point */
const pw = (P) => (z) => { if (z >= P[P.length - 1][0]) return P[P.length - 1][1] - 6.5 * (z - P[P.length - 1][0]) / 1000; for (let k = 1; k < P.length; k++) if (z <= P[k][0]) { const [z0, t0] = P[k - 1], [z1, t1] = P[k]; return t0 + ((t1 - t0) * (z - z0)) / (z1 - z0); } return P[0][1]; };
const lapse = (sfc) => (z) => sfc - 6.5 * z / 1000;
const CASES = {
  "all cold": [lapse(-4), "snow"],
  "classic warm nose over a shallow cold layer": [pw([[0, -2], [400, -3], [1200, 4], [2000, 0], [2400, -3]]), "freezing"],
  "weak warm nose over a deep cold layer": [pw([[0, -10], [1200, -6], [1700, 1.2], [2100, -1], [2500, -4]]), "sleet"],
  "two warm layers aloft (both counted)": [pw([[0, -3], [500, -2], [800, 2], [1100, -1], [1500, 2.5], [2000, -1], [2400, -4]]), null],
  "shallow surface warm layer": [pw([[0, 1], [150, 0], [400, -2], [1000, -5]]), "snow"],
  "deep surface warm layer": [lapse(6), "rain"],
  "surface warm + warm nose aloft": [pw([[0, 1.5], [250, -1], [700, -2], [1300, 3], [2000, 0], [2400, -3]]), null],
};
Object.entries(CASES).forEach(([name, [Tf, want]]) => {
  const pts = mk(Tf), mine = Wn.bourgouin(pts), ref = UPP.classify(pts);
  if (want) eq(mine.type, want, `bourgouin: ${name} -> ${want}`);
  eq(mine.type, ref.type, `bourgouin matches UPP reference: ${name} (${ref.type})`);
  near(mine.PA, ref.areape, Math.max(0.5, 0.03 * ref.areape), `bourgouin PA matches UPP: ${name}`);
  near(mine.NA, ref.areane, Math.max(0.5, 0.03 * ref.areane), `bourgouin NA matches UPP: ${name}`);
  near(mine.sfcWarm, ref.surfw, Math.max(0.5, 0.03 * ref.surfw), `bourgouin surface warm matches UPP: ${name}`);
});
/* randomized: 300 profiles with 0-2 warm noses; types must agree away from threshold edges */
let seed2 = 11; const rnd2 = () => ((seed2 = (seed2 * 16807) % 2147483647) / 2147483647);
let agree = 0, compared = 0;
for (let k = 0; k < 300; k++) {
  const sfc = -10 + rnd2() * 16, noses = Math.floor(rnd2() * 3), spec = [];
  for (let m = 0; m < noses; m++) { const z0 = 200 + rnd2() * 2500; spec.push([z0, z0 + 300 + rnd2() * 1200, -2 + rnd2() * 8]); }
  const Tf = (z) => spec.reduce((t, [a, b, pk]) => (z > a && z < b ? Math.max(t, pk - (Math.abs(z - (a + b) / 2) / ((b - a) / 2)) * (pk - t)) : t), lapse(sfc)(z));
  const pts = mk(Tf), mine = Wn.bourgouin(pts), ref = UPP.classify(pts);
  /* Edge zones. Known, explained difference: for a warm layer only tens of metres thick that barely
     exceeds 0 °C, UPP counts whole layers above freezing (≈2.5 J/kg here) while this code integrates only
     the above-freezing part (<2 J/kg), so they can fall either side of the 2 J/kg melting threshold. */
  const edge = Math.abs(ref.areape - 2) < 1.2 || [5.6, 13.2].some((x) => Math.abs(ref.surfw - x) < 0.15 * x) || [66 + 0.66 * ref.areape, 46 + 0.66 * ref.areape].some((x) => Math.abs(ref.areane - x) < 0.05 * x);
  if (edge) continue;
  compared++; if (mine.type === ref.type) agree++;
}
eq(agree, compared, `bourgouin: random profiles agree with UPP away from thresholds (${agree}/${compared})`);
/* representation sensitivity: same sparse levels, two layer representations */
const sens = [{ z: 2, p: 1000, t: -2 }, { z: 650, p: 925, t: -3 }, { z: 1400, p: 850, t: 0.6 }, { z: 2950, p: 700, t: -6 }, { z: 4150, p: 600, t: -14 }, { z: 5500, p: 500, t: -24 }];
const rs = Wn.bourgouin(sens);
eq([typeof rs.alt.PA, rs.repSensitive === (rs.alt.type !== rs.type || (rs.alt.detail || null) !== (rs.detail || null))], ["number", true], "representation: alternate step-layer diagnosis is always computed and compared");
const stepL = Wn.pointsToStepLayers(sens);
eq([stepL[0].zb, stepL[0].zt, stepL[stepL.length - 1].zt], [2, 326, 5500], "representation: step layers run between level midpoints, surface to top");
let sensCount = 0, tot2 = 0;
for (let a = -1; a <= 3; a += 0.1) { const p2 = sens.map((q, k) => (k === 2 ? { ...q, t: a } : q)); const r2 = Wn.bourgouin(p2); tot2++; if (r2.repSensitive) sensCount++; }
eq(sensCount > 0 && sensCount < tot2, true, `representation: a coarse warm nose sweep is sensitive in some cases (${sensCount}/${tot2}), not all`);
/* completeness: truncated, gappy or shallow profiles are unavailable, not guessed */
eq(Wn.bourgouin(mk(CASES["classic warm nose over a shallow cold layer"][0], 2500)).type, null, "bourgouin: data stopping at 2500 m fail the precip-type checks");
eq(Wn.bourgouin(mk(CASES["classic warm nose over a shallow cold layer"][0], 3400)).type, "freezing", "bourgouin: data through 3400 m (not 500 hPa) pass the precip-type checks");
eq(Wn.bourgouin(mk((z) => 3, 5600)).unavailable.some((x) => /above freezing/.test(x)), true, "bourgouin: warm at the top of the data fails the checks (layer may continue)");
const gappy = [{ z: 2, p: 1000, t: -2 }, { z: 2200, p: 780, t: 3 }, { z: 5600, p: 500, t: -25 }];
eq([Wn.coverage(gappy, "ptype").pass, Wn.coverage(gappy, "kuchera").pass], [false, false], "coverage: first level 2200 m up fails both policies");
eq(Wn.coverage(mk(lapse(-2), 5600, 1400)).coarse, true, "coverage: 1400 m spacing low down is flagged coarse");
const cross = [{ z: 2, p: 1000, t: -2 }, { z: 500, p: 950, t: -3 }, { z: 1500, p: 850, t: -5 }, { z: 2500, p: 750, t: -8 }, { z: 3500, p: 660, t: -12 }, { z: 5500, p: 500, t: -24 }];
const cv = Wn.coverage(cross, "ptype");
eq([cv.lowGap, cv.lowGapSpan, cv.coarse], [1000, [500, 1500], false], "coverage: reports the actual largest gap and where it is");
const cross2 = cross.map((q) => ({ ...q })); cross2.splice(3, 1); // 1500 -> 3500 m: crosses the 3 km layer top
eq([Wn.coverage(cross2, "ptype").lowGap, Wn.coverage(cross2, "ptype").coarse], [2000, true], "coverage: a gap crossing the top of the layer (1500->3500 m) is counted");
const noTop = cross.slice(0, 5);
eq([Wn.coverage(noTop, "ptype").pass, Wn.coverage(noTop, "kuchera").pass], [true, false], "coverage: precip type and Kuchera have separate requirements (500 hPa only needed for Kuchera)");
/* model-independent: the same rule applies to every model's level spacing */
const ecLike = [{ z: 2, p: 1000, t: -2 }, { z: 650, p: 925, t: -3 }, { z: 1400, p: 850, t: 2 }, { z: 2950, p: 700, t: -6 }, { z: 4150, p: 600, t: -14 }, { z: 5500, p: 500, t: -24 }];
const gfsLike = [{ z: 2, p: 1000, t: -2 }, { z: 200, p: 975, t: -2 }, { z: 420, p: 950, t: -3 }, { z: 650, p: 925, t: -3 }, { z: 880, p: 900, t: 0 }, { z: 1400, p: 850, t: 2 }, { z: 1900, p: 800, t: 0 }, { z: 2950, p: 700, t: -6 }, { z: 4150, p: 600, t: -14 }, { z: 5500, p: 500, t: -24 }];
eq([Math.round(Wn.coverage(ecLike).lowGap), Math.round(Wn.coverage(gfsLike).lowGap)], [1550, 1200], "coverage: actual gaps reported for ECMWF-like (850->700) and GFS-like (700->600 overlaps 3 km) levels");
near(Wn.kuchera(-5), 12 + (271.16 - 268.15), 1e-9, "kuchera: cold profile ratio");
near(Wn.kuchera(1), 12 + 2 * (271.16 - 274.15), 1e-9, "kuchera: warm profile ratio");
const prof = (sfc, levels) => [{ z: 2, p: 1000, t: sfc }, ...levels.map(([p, z, t]) => ({ p, z, t }))];
const st0 = Wn.structure(prof(-3, [[925, 700, -1], [850, 1400, 5], [800, 1900, 4], [700, 3000, -5]]));
eq([Math.round(st0.warmBase), Math.round(st0.warmTop), st0.maxAloftT], [817, 2389, 5], "winter: warm layer base/top (linear 0 °C crossings) and peak");
eq([Wn.codeType(66), Wn.codeType(73), Wn.codeType(61), Wn.codeType(3), Wn.codeType(null)], ["freezing", "snow", "rain", "none", null], "winter: WMO codes -> types");
const sr = Wn.series({ precipitation: [2, 2], snowfall: [1, 1], rain: [1, null], showers: [0, 0], temperature_2m: [0, 0] }, 2, 0);
eq([sr[0].split, sr[1].split], ["mix", null], "winter: missing rain stays unknown, never zero");
eq(Wn.series({ precipitation: [2], snowfall: [1], rain: [1], temperature_2m: [0] }, 1, 0)[0].split, null, "winter: model without a showers field gives no rain/snow split");
eq(Wn.transitions([null, "rain", "rain", "none", "freezing", "snow"], 0, 6).map((x) => `${x.from}>${x.to}@${x.i}`), ["rain>freezing@4", "freezing>snow@5"], "winter: transitions skip dry hours");
eq(Wn.scenarioTotals([{ swe: 0.1, snowIn: 0.7, kuchera: 15, t2F: 30 }, { swe: null, snowIn: null }], 0, 2), null, "winter: incomplete window gives no scenario totals");
const sc = Wn.scenarioTotals([{ swe: 0.1, snowIn: 0.7, kuchera: 15, t2F: 34 }, { swe: 0.2, snowIn: 1.4, kuchera: 12, t2F: 30 }], 0, 2);
eq([+sc.reported.toFixed(2), +sc.ten.toFixed(2), +sc.kuchera.toFixed(2), sc.warmHours], [2.1, 3, 3.9, 1], "winter: 7:1 as reported, 10:1 and Kuchera kept separate");

/* ---------- blend presets, weights and timing scenarios ---------- */
const BL = C.blend, spec2 = C.config.blend;
eq(Object.keys(BL.presetWeights("equal", spec2, {})).includes("ncep_nbm_conus"), false, "presets: raw consensus excludes NBM");
eq(BL.presetWeights("nbm", spec2, { a: 1 }), { ncep_nbm_conus: 1 }, "presets: NBM only");
eq(BL.presetWeights("custom", spec2, { a: 2 }), { a: 2 }, "presets: custom keeps the user's weights");
eq(BL.weightFor({ gfs_hrrr: 1 }, BL.HYPOTHESES[0].rules, "gfs_hrrr", "precipitation", 10), 1.5, "weights: lead-time rule applies");
eq(BL.weightFor({ gfs_hrrr: 1 }, null, "gfs_hrrr", "precipitation", 10), 1, "weights: no rules, base weight");
near(C.stats.blendSeries([{ w: (i) => (i ? 0 : 1), data: [1, 1] }, { w: 1, data: [3, 3] }], 2).mean[1], 3, 1e-9, "weights: per-index weight functions");
const pz = (on, off) => Array.from({ length: 24 }, (_, i) => (i >= on && i <= off ? 0.05 : 0));
const scenData = { times: Array(24).fill(""), ms: Array.from({ length: 24 }, (_, i) => i * 3600e3), models: { a: { h: { precipitation: pz(2, 5) } }, b: { h: { precipitation: pz(3, 6) } }, c: { h: { precipitation: pz(12, 15) } }, d: { h: { precipitation: pz(30, 31) } } } };
const ps2 = BL.precipScenarios(scenData, { a: 1, b: 1, c: 1, d: 1 }, 0, 24);
eq(ps2.scenarios.map((x) => x.ids.join("+")), ["a+b", "c"], "scenarios: early and late timings stay separate");
eq(ps2.dry, ["d"], "scenarios: models with no precip in the window are listed as dry");
eq(C.verify.record({ kind: "daily", source: "nws", values: { hi: 60 } }).schema, 1, "verify: record schema");

/* ---------- ensembles and NWS inside the blend ---------- */
{
  const T = Array.from({ length: 25 }, (_, i) => new Date(Date.UTC(2026, 10, 3, i)).toISOString().slice(0, 16)); // through 11-04 00:00, the hour ending the day
  const ms = T.map((_, i) => Date.UTC(2026, 10, 3, i));
  const peak = (h) => T.map((_, i) => (i === h ? 50 : 40));
  /* two members peak at different hours: the member-first high is 50; the max of the hourly mean is only 45 */
  const ens = { kind: "ens", n: 2, members: [{ h: { temperature_2m: peak(3), precipitation: T.map(() => 0) } }, { h: { temperature_2m: peak(15), precipitation: T.map((_, i) => (i === 5 ? 0.02 : 0)) } }] };
  ens.h = { temperature_2m: T.map((_, i) => (ens.members[0].h.temperature_2m[i] + ens.members[1].h.temperature_2m[i]) / 2) };
  const D = { times: T, ms, dtimes: [], models: { e: ens } };
  const r1 = C.blend.dailyRows(D, { e: 1 })[0];
  near(r1.hi, 50, 1e-9, "ensemble: each member's own daily high first (not the max of the hourly mean)");
  near(Math.max(...ens.h.temperature_2m), 45, 1e-9, "ensemble: ...the hourly mean would have flattened it to 45");
  near(r1.chance.v, 50, 1e-9, "ensemble: chance of 0.01 in. = weighted share of members");
  /* 50 members at weight 1 vs one model at weight 1: equal influence, member count doesn't decide */
  const many = { kind: "ens", n: 50, members: Array.from({ length: 50 }, () => ({ h: { temperature_2m: T.map(() => 30) } })) };
  many.h = { temperature_2m: T.map(() => 30) };
  const D2 = { times: T, ms, dtimes: [], models: { e: many, m: { h: { temperature_2m: T.map(() => 50) }, d: {} } } };
  const r2 = C.blend.dailyRows(D2, { e: 1, m: 1 })[0];
  near(r2.hi, 40, 1e-9, "ensemble: system weight shared by its members (50 members ≠ 50 votes)");
  near(r2.hi, 40, 1e-9, "ensemble: blend high");
  eq(r2.parts.hi.map((p) => [p.id, p.n, p.share]), [["e", 50, 0.5], ["m", 1, 0.5]], "ensemble: driver parts report members and weight share");
  near(r2.hiR[0], 30, 1e-9, "ensemble: 10th percentile reaches the ensemble side");
  near(r2.hiR[1], 50, 1e-9, "ensemble: 90th percentile reaches the model side");
  /* a member missing an hour drops out; the system keeps its full weight over the members that cover the day */
  const gap = { kind: "ens", n: 2, members: [{ h: { temperature_2m: T.map(() => 30) } }, { h: { temperature_2m: T.map((_, i) => (i === 7 ? null : 99)) } }], h: { temperature_2m: T.map(() => 30) } };
  const r3 = C.blend.dailyRows({ times: T, ms, dtimes: [], models: { g: gap, m: { h: { temperature_2m: T.map(() => 50) }, d: {} } } }, { g: 1, m: 1 })[0];
  near(r3.hi, 40, 1e-9, "ensemble: incomplete members drop out without shrinking the system's weight");
  /* preferred preset: exact ten-source default, with no hidden variable factors */
  const P = C.blend.PREFERRED;
  eq([C.blend.w(P.weights, P.rules, "ecmwf_ens", "temperature_2m"), C.blend.w(P.weights, P.rules, "ecmwf_ens", "precipitation"), C.blend.w(P.weights, P.rules, "nws", "temperature_2m")], [4, 4, 3], "preferred: exact ENS and NWS weights, no temperature multiplier");
  eq(C.blend.w(P.weights, P.rules, "nws", "precipitation_probability"), 0, "NWS hourly PoP is never mixed with model probabilities");
  /* NWS accumulations from its own intervals: exact when aligned, prorated (and flagged) when not */
  const iv = [{ s: Date.UTC(2026, 10, 2, 18), e: Date.UTC(2026, 10, 3, 0), v: 0.6 }, { s: Date.UTC(2026, 10, 3, 0), e: Date.UTC(2026, 10, 3, 6), v: 0.3 }, { s: Date.UTC(2026, 10, 3, 6), e: Date.UTC(2026, 10, 3, 12), v: 0.6 },
    { s: Date.UTC(2026, 10, 3, 12), e: Date.UTC(2026, 10, 3, 18), v: 0 }, { s: Date.UTC(2026, 10, 3, 18), e: Date.UTC(2026, 10, 4, 0), v: 0.12 }, { s: Date.UTC(2026, 10, 4, 0), e: Date.UTC(2026, 10, 4, 6), v: 0.6 }];
  const nwsSrc = { kind: "nws", h: { temperature_2m: T.map(() => 45) }, iv: { precipitation: iv, snowfall: [] } };
  const T1 = Array.from({ length: 24 }, (_, i) => `2026-11-03T${String(i).padStart(2, "0")}:00`);
  const msA = T1.map((_, i) => Date.UTC(2026, 10, 3, i + 1)); // accumulation hours ending 01Z..00Z next day: aligned
  const exact = C.blend.sourceValue(nwsSrc, "precipitation", "sum", T1.map((_, i) => i), { ms: msA });
  near(exact.v, 1.02, 1e-9, "NWS precip: exact when the intervals line up with the window"); eq(!!exact.prorated, false, "NWS precip: aligned is not flagged");
  const msB = T1.map((_, i) => Date.UTC(2026, 10, 3, i + 5)); // window 04Z..04Z: straddles
  const pr = C.blend.sourceValue(nwsSrc, "precipitation", "sum", T1.map((_, i) => i), { ms: msB });
  near(pr.v, 0.3 / 3 + 0.6 + 0 + 0.12 + 0.6 * 4 / 6, 1e-9, "NWS precip: prorated by overlap when intervals straddle the edges");
  eq(pr.prorated, true, "NWS precip: prorated result is flagged");
  eq(C.blend.sourceValue(nwsSrc, "precipitation", "sum", [0, 1], { ms: [Date.UTC(2026, 10, 5, 0), Date.UTC(2026, 10, 5, 1)] }), null, "NWS precip: uncovered window is null, never 0");
  /* addSources puts ensembles and NWS on the model axis */
  const base = { times: T, ms, models: {} };
  C.blend.addSources(base, { ms: ms.slice(2), ens: { ecmwf_ifs025: { temperature_2m: [ms.slice(2).map(() => 41), ms.slice(2).map(() => 43)] } } }, { temperature_2m: T.map(() => 44), qpf: iv, snow: [] });
  eq([base.models.ecmwf_ens.n, base.models.ecmwf_ens.h.temperature_2m[0], base.models.ecmwf_ens.h.temperature_2m[2], !!base.models.nws], [2, null, 42, true], "addSources: ensembles aligned by instant, member mean per hour, NWS added");
  /* prorated NWS bounds carried to the blend; ensemble-only spread kept apart; effective shares */
  const Dp = { times: T1, ms: msB, dtimes: [], models: { nws: nwsSrc, m: { h: { precipitation: T1.map(() => 0.05) }, d: {} } } };
  const rp = C.blend.windowRow(Dp, { nws: 1, m: 1 }, T1.map((_, i) => i));
  near(rp.qpfBounds[0], (pr.range[0] + 1.2) / 2, 1e-9, "NWS bounds: blend at NWS lower bound");
  near(rp.qpfBounds[1], (pr.range[1] + 1.2) / 2, 1e-9, "NWS bounds: blend at NWS upper bound");
  eq(rp.ensR.qpf, null, "ensemble-only spread is null without ensembles");
  near(r2.ensR.hi[0], 30, 1e-9, "ensemble-only spread uses members only");
  near(r2.ensR.hi[1], 30, 1e-9, "ensemble-only spread ignores the deterministic model");
  const shp = C.blend.shares(P.weights, P.rules, "temperature_2m");
  eq([shp[0].id, Math.round(shp[0].share * 100), shp[1].id, Math.round(shp[1].share * 100)], ["ecmwf_ens", 24, "nws", 18], "preferred: effective shares match the ten-source default");
}

/* RRFS replacement sources: optional until the provider returns usable data. */
{
  for (const key of ["blend", "thunder", "severe", "winterDet"]) {
    eq(C.config[key].models.some(m => m.id === "ncep_nam_conus"), false, `${key}: retired NAM is not an active source`);
  }
  const e = C.config.blendEns.models.find(m => m.source === "rrfs_ens");
  eq([e.id, e.minMembers, e.optional], ["ncep_rrfs_conus_ensemble", 5, true], "RRFS ensemble is the five-member product, not full REFS");
  eq(C.config.blend.extra.find(m => m.id === "rrfs_ens").w, 1.25, "RRFS ensemble has the explicitly selected default weight");
}

/* winter.stickRead: an interpreted read from the guidance on the page; synthetic cases */
{
  const SR = C.winter.stickRead, H0 = Date.UTC(2026, 11, 10, 0);
  const hrs = (n, f) => Array.from({ length: n }, (_, i) => ({ ms: H0 + i * 3600e3, inWin: i >= 6, ...f(i) }));
  const det = (type, t2F, twF, soilC, snowIn) => ({ type, t2F, twF, soilC, snowIn });
  const stOf = (p50, p90, pAny, p10 = 0) => ({ used: 50, total: 52, p10, p50, p90, P: { 0.1: pAny, 1: p50 >= 1 ? 0.6 : 0.1 } });
  /* dry: nothing falls, members agree */
  let r = SR(hrs(30, () => ({ snow50: 0, t50: 25, det: [det("none", 25, 22, -2, 0)] })), stOf(0, 0, 0.02));
  eq([r.status, r.grass.level, r.paved.level, r.ranges.length], ["dry", "none", "none", 0], "stick: dry case is dry, no surfaces, no window");
  /* marginal: 33-34F light snow on mild ground -> grass possible at most, pavement unlikely */
  r = SR(hrs(30, (i) => ({ snow50: i >= 10 && i < 18 ? 0.08 : 0, t50: 34, det: [det(i >= 10 && i < 18 ? "snow" : "none", 34, 32, 3, 0.08)] })), stOf(0.6, 1.4, 0.8));
  eq([r.status, r.grass.level, r.paved.level], ["snow", "possible", "unlikely"], "stick: marginal light snow near 34F may stick on grass, not pavement");
  eq(r.ranges.length > 0 && r.callouts.some((c) => c.kind === "warmground"), true, "stick: marginal case gives a window and flags mild ground");
  /* transition: rain then colder accumulating snow with a heavy burst after a long sub-freezing stretch */
  r = SR(hrs(36, (i) => { const T = i < 14 ? 36 - i * 0.2 : 31 - (i - 14) * 0.3; const snow = i >= 16 && i < 30, rain = i >= 8 && i < 16;
    return { snow50: snow ? (i === 22 ? 1.2 : 0.35) : 0, t50: T, det: [det(rain ? "rain" : snow ? "snow" : "none", T, T - 1.5, -0.5, snow ? 0.35 : 0), det(rain ? "rain" : snow ? "snow" : "none", T, T - 1, -0.3, snow ? 0.3 : 0)] }; }), stOf(4.5, 7.5, 0.97, 2.5));
  eq([r.status, r.grass.level, r.paved.level], ["snow", "favored", "favored"], "stick: colder accumulating snow is favored on grass and pavement");
  const kinds = r.callouts.map((c) => c.kind);
  eq(["transition", "cooling", "burst"].every((k) => kinds.includes(k)), true, "stick: transition case calls out rain-to-snow, drop below freezing and the heavy burst");
  eq(r.amount.conf, "moderate", "stick: transition case amount confidence reflects the spread");
  /* missing: no ensembles and no deterministic models -> no data */
  r = SR(hrs(30, () => ({ snow50: null, t50: null, det: [] })), null);
  eq([r.status, r.amount, r.missing.includes("ensemble snowfall")], ["nodata", null, true], "stick: missing guidance is reported, not guessed");
  /* ensembles down but some temperatures remain, no deterministic models: can't call it dry */
  r = SR(hrs(30, () => ({ snow50: null, t50: 30, det: [] })), null);
  eq(r.status, "nodata", "stick: temperatures alone never produce a dry or no-snow verdict");
  /* conflicting: ensemble snow while models split rain/snow -> conflict named */
  r = SR(hrs(30, (i) => ({ snow50: i >= 8 && i < 20 ? 0.2 : 0, t50: 33, det: i >= 8 && i < 20 ? [det("snow", 33, 31, 0, 0.2), det("rain", 34, 33, 1, 0), det("snow", 33, 31, 0, 0.2), det("rain", 35, 33, 1, 0)] : [] })), stOf(1.5, 3, 0.7));
  eq(typeof r.conflict === "string" && /split/.test(r.conflict), true, "stick: models split on type is named as conflicting guidance");
  eq(r.missing.includes("modeled ground temperature"), false, "stick: ground temperature counted when any model has it");
}
/* winter.readHours: the shared builder of stickRead's hours (Winter page and Event Manager) */
{
  const RH = C.winter.readHours, H0 = Date.UTC(2026, 11, 10, 0), ms = Array.from({ length: 10 }, (_, i) => H0 + i * 3600e3);
  const snow = [{ w: 1, a: [0, 0, 0, 0.1, 0.2, 0.3, 0.4, 0, 0, 0] }, { w: 1, a: [0, 0, 0, 0.3, 0.4, 0.5, 0.6, 0, 0, 0] }, { w: 2, a: [0, 0, 0, 0.2, 0.3, 0.4, 0.5, 0, 0, 0] }];
  const temp = [{ w: 1, a: ms.map(() => 30) }, { w: 1, a: ms.map(() => 34) }];
  const det = { ms: ms.slice(2), rows: { m1: ms.slice(2).map((_, k) => ({ wet: k >= 1, codeType: "snow", split: null, t2F: 31, twF: 30, soilC: -1, snowIn: 0.2 })) } };
  const h = RH({ ms, snow, temp, det, ids: ["m1", "missing"], s: 4, e: 7, lead: 2 });
  eq([h.length, h[0].ms, h[0].inWin, h[2].inWin], [5, ms[2], false, true], "readHours: the window plus its lead hours, lead hours marked outside the window");
  eq(h[2].snow50, C.stats.weightedQuantile([0.2, 0.4, 0.3], [1, 1, 2], 0.5), "readHours: hourly snow median is the weighted median of the members");
  eq(h[0].det.length, 1, "readHours: deterministic rows aligned by time; models without rows are skipped");
  eq([h[0].det[0].type, h[1].det[0].type], ["none", "snow"], "readHours: a dry model hour reads as none, a wet one as its type");
  eq(RH({ ms, snow: [], temp: [], det: null, s: 4, e: 7 }).every((x) => x.snow50 === null && x.t50 === null && !x.det.length), true, "readHours: missing guidance stays missing, never zero");
}
/* option B: HRRR counted once (heads-up#76 8070348525). Per-hour identity, partial matches kept, fallback kept. */
{
  const N = 50, ms = Array.from({ length: N }, (_, i) => Date.UTC(2026, 11, 25, 12) + i * 3600e3);
  const F = ["temperature_2m", "dew_point_2m", "wind_speed_10m", "wind_direction_10m", "wind_gusts_10m", "precipitation"];
  const hr = {}, sm = {}, x = { temperature_2m: ms.map(() => 30) };
  F.forEach((v, k) => { hr[v] = ms.map((_, i) => (i < 45 ? 20 + k + i / 10 : null)); sm[v] = ms.map((_, i) => (i < 42 ? hr[v][i] : 60 + k + i / 10)); });
  for (let i = 42; i < 45; i++) { sm.temperature_2m[i] = hr.temperature_2m[i]; sm.dew_point_2m[i] = hr.dew_point_2m[i]; } /* 42-44 h: only 2 of 6 fields match */
  [2, 3].forEach((k) => (hr[F[k]][10] = null)); hr.precipitation[10] = null; /* hour 10: HRRR has 3 shared fields, below minFields */
  sm.wind_gusts_10m[20] = hr.wind_gusts_10m[20] + 0.1; /* hour 20: one field differs */
  sm.snowfall = ms.map(() => 0.1); /* a field HRRR does not have stays */
  const mk = () => ({ times: ms.map((t) => new Date(t).toISOString()), ms, models: { gfs_hrrr: { h: JSON.parse(JSON.stringify(hr)), d: {} }, gfs_seamless: { h: JSON.parse(JSON.stringify(sm)), d: {} }, x: { h: JSON.parse(JSON.stringify(x)), d: {} } } });
  const D = C.blend.addSources(mk(), null, null), S2 = D.models.gfs_seamless;
  const dup = Array.from({ length: 42 }, (_, i) => i).filter((i) => i !== 10 && i !== 20);
  eq(S2.sameAs.hours, dup, "count once: duplicate hours found per hour, not by a fixed lead (hours 10 and 20 kept)");
  eq(D.countedOnce.gfs_seamless, { of: "gfs_hrrr", policy: C.blend.SOURCE_POLICY.id, hours: 40, firstMs: ms[0], lastMs: ms[41] }, "count once: recorded with the policy id");
  eq(dup.every((i) => F.every((v) => S2.h[v][i] === null)), true, "count once: every shared field left out at a duplicate hour");
  eq(S2.h.snowfall.every((v) => v === 0.1), true, "count once: a field only GFS has stays");
  eq([42, 43, 44].map((i) => S2.h.temperature_2m[i]), [42, 43, 44].map((i) => sm.temperature_2m[i]), "count once: 42-44 h partial match (2 of 6 fields) keeps GFS, including its matching fields");
  eq(S2.h.wind_gusts_10m[20], sm.wind_gusts_10m[20], "count once: one differing field keeps the whole hour"); eq(S2.h.temperature_2m[10], sm.temperature_2m[10], "count once: too few shared fields keeps the hour");
  eq(S2.h.temperature_2m.slice(45), sm.temperature_2m.slice(45), "count once: after HRRR ends, GFS is the fallback");
  eq(S2.sameAs.raw.temperature_2m, sm.temperature_2m, "count once: raw values kept for display");
  const ws = { gfs_hrrr: 1.5, gfs_seamless: 0.75, x: 1 }, bl = (d) => C.stats.blendSeries(Object.keys(ws).map((id) => ({ w: ws[id], data: d.models[id].h.temperature_2m })), N).mean;
  const m1 = bl(D), m0 = bl(mk());
  near(m1[5], (1.5 * hr.temperature_2m[5] + 30) / 2.5, 1e-9, "count once: at a duplicate hour HRRR counts 1.5, the others scale up (renormalized)");
  near(m0[5], (2.25 * hr.temperature_2m[5] + 30) / 3.25, 1e-9, "before: HRRR effectively counted 2.25");
  near(m1[43], m0[43], 1e-12, "count once: no change where GFS differs");
  const again = JSON.stringify(D.models.gfs_seamless.h); C.blend.addSources(D, null, null); eq(JSON.stringify(D.models.gfs_seamless.h), again, "count once: idempotent");
  const off = C.blend.addSources(mk(), null, null, { countOnce: false }); eq([off.models.gfs_seamless.h.temperature_2m, off.countedOnce], [sm.temperature_2m, undefined], "count once: the verification scorer opts out");
  eq(C.blend.PREFERRED.appliedId, C.blend.PREFERRED.id + "+" + C.blend.SOURCE_POLICY.id, "count once: applied recipe version names the weights and the source policy");
  const noH = mk(); delete noH.models.gfs_hrrr; C.blend.addSources(noH, null, null); eq([noH.models.gfs_seamless.h.temperature_2m, noH.countedOnce], [sm.temperature_2m, {}], "count once: no HRRR loaded, GFS kept in full");
  /* owner decision (a): native GFS is its own model, so it keeps its weight beside HRRR even where its values equal HRRR's */
  const nat = mk(); nat.models.gfs_native = nat.models.gfs_seamless; delete nat.models.gfs_seamless;
  nat.models.gfs_native.h = JSON.parse(JSON.stringify(hr)); C.blend.addSources(nat, null, null);
  eq([nat.models.gfs_native.h.temperature_2m, nat.models.gfs_native.sameAs, nat.countedOnce], [hr.temperature_2m, undefined, {}], "option (a): native GFS is never counted once, even at hours equal to HRRR");
  eq(C.blend.DUPLICATES.map((d) => d.id), ["gfs_seamless"], "option (a): count-once covers the aliased source only (Open-Meteo's GFS seamless)");
}
/* Event Manager's winter box leaves out UKMO (CC BY-SA); the Winter page keeps it */
{
  const em = C.config.emWinterDet.models.map((m) => m.id), page = C.config.winterDet.models.map((m) => m.id);
  eq(em.includes("ukmo_seamless"), false, "EM winter box: no UKMO");
  eq(em, page.filter((id) => id !== "ukmo_seamless"), "EM winter box: every other deterministic model kept, same order");
  eq(page.includes("ukmo_seamless"), true, "Winter page: UKMO unchanged");
  eq(C.config.emWinterDet.hourly, C.config.winterDet.hourly, "EM winter box: same variables");
  const src = require("fs").readFileSync(require("path").join(__dirname, "..", "assets", "beta-event.js"), "utf8");
  assert.ok(/DS = C\.config\.emWinterDet/.test(src) && !/C\.config\.winterDet/.test(src), "Event Manager reads the UKMO-free set"); n++;
}
/* JMA (rights unconfirmed) is not a Blend source, so no preset or saved recipe can bring it in */
{
  eq(C.config.blend.models.some((m) => m.id === "jma_seamless"), false, "JMA: not in the Blend source list");
  eq("jma_seamless" in C.blend.presetWeights("equal", C.config.blend, {}), false, "JMA: not in the Equal raw consensus preset");
  eq(Object.keys(C.blend.presetWeights("equal", C.config.blend, {})).sort(), C.config.blend.models.map((m) => m.id).filter((id) => id !== "ncep_nbm_conus").sort(), "Equal preset: every other raw model, NBM excluded");
}
/* place search over the Census places list (public domain), replacing Open-Meteo geocoding */
{
  const P = C.places, ST = { Ohio: "OH", Kentucky: "KY", Missouri: "MO", Louisiana: "LA", Indiana: "IN", "District of Columbia": "DC" };
  const L = [["Florence", "AL", 34.83, -87.66, 42437], ["Florence", "KY", 38.99, -84.65, 32917], ["Cincinnati", "OH", 39.14, -84.51, 311097], ["Cinco Bayou", "FL", 30.42, -86.61, 469],
    ["Cincinnati", "AR", 36.05, -94.53, 0], ["St. Louis", "MO", 38.64, -90.24, 281754], ["St. Louis Park", "MN", 44.95, -93.35, 49697], ["East St. Louis", "IL", 38.62, -90.13, 17144],
    ["Metairie", "LA", 30.0, -90.18, 0], ["Washington", "DC", 38.9, -77.02, 678972], ["Cañon City", "CO", 38.44, -105.24, 17210], ["Kansas City", "MO", 39.13, -94.55, 510704]];
  const names = (q, o) => P.match(L, q, { states: ST, ...o }).map((r) => `${r.name}, ${r.st}`);
  eq(names("Cincinnati"), ["Cincinnati, OH", "Cincinnati, AR"], "places: exact name first, a CDP (no estimate) after");
  eq(names("cinc"), ["Cincinnati, OH", "Cinco Bayou, FL", "Cincinnati, AR"], "places: prefix match, bigger place first, CDP last");
  eq(names("Florence, KY"), ["Florence, KY"], "places: 'City, ST' narrows to the state");
  eq(names("florence kentucky"), ["Florence, KY"], "places: a full state name narrows too");
  eq(names("Saint Louis", { count: 2 }), ["St. Louis, MO", "St. Louis Park, MN"], "places: Saint = St., periods ignored");
  eq(names("louis"), ["St. Louis, MO", "St. Louis Park, MN", "East St. Louis, IL"], "places: a word inside the name matches, bigger places first");
  eq(names("canon city"), ["Cañon City, CO"], "places: accents ignored");
  eq(names("Kansas City"), ["Kansas City, MO"], "places: 'City' is part of the name");
  eq(names("Metairie"), ["Metairie, LA"], "places: unincorporated places (CDPs) are found");
  eq(names("x"), [], "places: one letter returns nothing");
  eq(names("Kansas City MO"), ["Kansas City, MO"], "places: a multi-word city plus a state, no comma (ws2's review)");
  eq(names("florence kentucky"), ["Florence, KY"], "places: a full state name without a comma");
  const L2 = [["O'Fallon", "MO", 38.78, -90.7, 94216], ["Charleston", "WV", 38.35, -81.63, 46838], ["Charleston", "SC", 32.82, -79.96, 155369], ["Virginia Beach", "VA", 36.78, -76.02, 455618], ["Salt Lake City", "UT", 40.78, -111.93, 209593]];
  const n2 = (q) => P.match(L2, q, { states: { "West Virginia": "WV", "South Carolina": "SC", Virginia: "VA", Missouri: "MO", Utah: "UT" } }).map((r) => `${r.name}, ${r.st}`);
  eq(n2("Charleston West Virginia"), ["Charleston, WV"], "places: a two-word state name, longest first (not Virginia)");
  eq(n2("Salt Lake City UT"), ["Salt Lake City, UT"], "places: three-word city plus a state code");
  eq(n2("Virginia Beach"), ["Virginia Beach, VA"], "places: a state name at the start is part of the city");
  eq([n2("O Fallon"), n2("ofallon"), n2("O'Fallon")], [["O'Fallon, MO"], ["O'Fallon, MO"], ["O'Fallon, MO"]], "places: spaces and apostrophes don't matter (O'Fallon)");
  eq(P.match(L, "Washington, DC")[0], undefined, "places: without the states map, ', DC' is part of the query");
  eq(P.match(L, "Washington, DC", { states: ST })[0], { name: "Washington", st: "DC", lat: 38.9, lon: -77.02, pop: 678972 }, "places: result shape");
  /* the Census Bureau is credited wherever place-search results show (location card and the betas' city picker) */
  const src = (f) => require("fs").readFileSync(require("path").join(__dirname, "..", "assets", f), "utf8");
  assert.ok(/Places: U\.S\. Census Bureau/.test(src("ops.js")) && /show\(r, "Places: U\.S\. Census Bureau"\)/.test(src("beta-ui.js")), "places: Census credit on search results"); n++;
  assert.ok(!/geocoding-api\.open-meteo\.com/.test(src("ops.js") + src("beta-ui.js")), "places: no Open-Meteo geocoding left"); n++;
  /* the shipped list: well formed, and the big "City" names kept whole (a build once stripped "City": "Kansas, MO") */
  const real = JSON.parse(require("fs").readFileSync(require("path").join(__dirname, "..", "data", "census", "us-places.json"), "utf8"));
  assert.ok(real.length > 30000 && real.every((r) => r.length === 5 && typeof r[0] === "string" && /^[A-Z]{2}$/.test(r[1]) && isFinite(r[2]) && isFinite(r[3]) && Number.isInteger(r[4])), "places data: [name, ST, lat, lon, pop] rows"); n++;
  for (const q of ["Kansas City MO", "Fort Wayne IN", "Salt Lake City UT", "Las Vegas NV", "Saint Paul MN", "Mt Pleasant SC"])
    assert.ok(P.match(real, q, { states: { Indiana: "IN", Missouri: "MO", Utah: "UT", Nevada: "NV", Minnesota: "MN", "South Carolina": "SC" }, count: 1 }).length === 1, "places data: finds " + q), n++;
  for (const [nm, st] of [["Kansas City", "MO"], ["Oklahoma City", "OK"], ["Salt Lake City", "UT"], ["Jersey City", "NJ"], ["Carson City", "NV"], ["Nashville", "TN"], ["Louisville", "KY"], ["Honolulu", "HI"], ["Boise", "ID"], ["Cincinnati", "OH"]])
    eq(P.match(real, `${nm}, ${st}`, { states: { x: st }, count: 1 }).map((r) => r.name + ", " + r.st)[0], `${nm}, ${st}`, `places data: ${nm}, ${st} is findable`);
  /* a search opens the forecast on land: San Francisco's Census internal point was ~31 km offshore near the Farallones,
     Corpus Christi's ~22 km east of downtown at the bay's far edge (tools/build-us-places.py POINT_FIX) */
  const km = (a, b) => Math.hypot((a[1] - b[1]) * 111.2 * Math.cos(a[0] * Math.PI / 180), (a[0] - b[0]) * 111.2);
  for (const [nm, st, at] of [["San Francisco", "CA", [37.7793, -122.4193]], ["Corpus Christi", "TX", [27.8006, -97.3964]]]) {
    const r = real.find((x) => x[0] === nm && x[1] === st);
    assert.ok(r && km([r[2], r[3]], at) < 8, `places data: ${nm}, ${st} opens near downtown, not over water (${r && r[2]}, ${r && r[3]})`); n++;
  }
}
/* ---------- spread marked "models only" when weighted ensembles are missing ----------
   Synthetic values in the pattern of the Dec 24 CVG replay: with the ensembles gone the precipitation spread narrowed
   from 0.11–1.19 in. to 0.32–0.41 in. and nothing on the page said so. */
{
  const T = Array.from({ length: 25 }, (_, i) => new Date(Date.UTC(2026, 11, 24, i)).toISOString().slice(0, 16)), ms = T.map((_, i) => Date.UTC(2026, 11, 24, i));
  const det = (t, p) => ({ h: { temperature_2m: T.map(() => t), precipitation: T.map((_, i) => (i ? p / 24 : 0)) }, d: {} });
  const mem = (t, p) => ({ h: { temperature_2m: T.map(() => t), precipitation: T.map((_, i) => (i ? p / 24 : 0)) } });
  const ens = { kind: "ens", n: 4, members: [mem(55, 0.05), mem(57, 0.2), mem(59, 0.9), mem(61, 1.3)] };
  ens.h = { temperature_2m: T.map(() => 58) };
  const ws = { a: 1, b: 1, ecmwf_ens: 4 };
  const full = C.blend.dailyRows({ times: T, ms, dtimes: [], models: { a: det(58, 0.32), b: det(60, 0.42), ecmwf_ens: ens } }, ws)[0];
  eq(full.modelsOnly, { hi: false, lo: false, qpf: false }, "models only: ensembles present, spread is not marked");
  const lost = C.blend.dailyRows({ times: T, ms, dtimes: [], models: { a: det(58, 0.32), b: det(60, 0.42) } }, ws)[0];
  eq(lost.modelsOnly, { hi: true, lo: true, qpf: true }, "models only: recipe weights ECMWF ENS but it did not load, every spread is marked");
  eq(lost.ensR, { hi: null, lo: null, qpf: null }, "models only: no ensembles-only range to show");
  assert.ok(lost.qpfR[1] - lost.qpfR[0] < (full.qpfR[1] - full.qpfR[0]) / 2, "models only: the models-only spread is the narrower one the marker warns about"); n++;
  const pageWs = C.blend.dailyRows({ times: T, ms, dtimes: [], models: { a: det(58, 0.32), b: det(60, 0.42) } }, { a: 1, b: 1 }, { recipe: ws })[0];
  eq(pageWs.modelsOnly, { hi: true, lo: true, qpf: true }, "models only: the page drops unloaded sources from ws, opts.recipe still names the missing ensemble");
  const noEnsRecipe = C.blend.dailyRows({ times: T, ms, dtimes: [], models: { a: det(58, 0.32), b: det(60, 0.42) } }, { a: 1, b: 1 })[0];
  eq(noEnsRecipe.modelsOnly, { hi: false, lo: false, qpf: false }, "models only: a recipe with no ensemble weight is not flagged");
  const partial = C.blend.dailyRows({ times: T, ms, dtimes: [], models: { a: det(58, 0.32), b: det(60, 0.42), ecmwf_ens: { kind: "ens", n: 1, members: [{ h: { temperature_2m: T.map(() => 58) } }], h: { temperature_2m: T.map(() => 58) } } } }, ws)[0];
  eq(partial.modelsOnly, { hi: false, lo: false, qpf: true }, "models only: judged per field (ensemble temperature but no ensemble precipitation)");
  eq([full.modelsOnlyWhy, lost.modelsOnlyWhy, pageWs.modelsOnlyWhy, noEnsRecipe.modelsOnlyWhy], [null, "down", "down", null], "models only: \"down\" when no weighted ensemble loaded, nothing when not models only");
  /* an RRFS-only recipe past RRFS's forecast length: the ensemble loaded but has no value for the day, so "range", not "down" */
  const short = (v) => T.map(() => v); // values for Dec 24 only; the Dec 26 hours added below are null
  const rr = { kind: "ens", n: 2, members: [{ h: { temperature_2m: short(56), precipitation: short(0.01) } }, { h: { temperature_2m: short(60), precipitation: short(0.03) } }], h: { temperature_2m: short(58) } };
  const T2 = T.map((t) => t.replace("2026-12-24", "2026-12-26")), ms2 = ms.map((m) => m + 2 * 864e5);
  const lateData = { times: T.concat(T2.slice(1)), ms: ms.concat(ms2.slice(1)), dtimes: [], models: {
    a: { h: { temperature_2m: T.concat(T2.slice(1)).map(() => 58), precipitation: T.concat(T2.slice(1)).map((_, i) => (i ? 0.01 : 0)) }, d: {} },
    b: { h: { temperature_2m: T.concat(T2.slice(1)).map(() => 61), precipitation: T.concat(T2.slice(1)).map((_, i) => (i ? 0.02 : 0)) }, d: {} },
    rrfs_ens: { ...rr, members: rr.members.map((m) => ({ h: { temperature_2m: m.h.temperature_2m.concat(T2.slice(1).map(() => null)), precipitation: m.h.precipitation.concat(T2.slice(1).map(() => null)) } })), h: { temperature_2m: rr.h.temperature_2m.concat(T2.slice(1).map(() => null)) } } } };
  const late = C.blend.dailyRows(lateData, { a: 1, b: 1, rrfs_ens: 1 });
  const lastDay = late[late.length - 1];
  eq([late[0].modelsOnlyWhy, lastDay.modelsOnly.hi, lastDay.modelsOnlyWhy], [null, true, "range"], "models only: past a loaded ensemble's range the reason is \"range\", not ensembles down");
  /* ws4's mixed case: the recipe also weights ECMWF ENS, which did not load, so past RRFS's range the reason is "down" */
  const mixed = C.blend.dailyRows(lateData, { a: 1, b: 1, rrfs_ens: 1 }, { recipe: { a: 1, b: 1, rrfs_ens: 1, ecmwf_ens: 4 } });
  eq(mixed[mixed.length - 1].modelsOnlyWhy, "down", "models only: one wanted ensemble down and another past its range reads \"down\"");
}
/* run-time metadata is asked only for sources whose provider publishes it: no RRFS ensemble meta.json exists (404) */
eq("rrfs_ens" in C.config.metaIds, false, "meta ids: RRFS ensemble not asked for a run time it has no file for");
eq(Object.values(C.config.metaIds).includes("ncep_rrfs_conus_ensemble"), false, "meta ids: no request to the missing RRFS ensemble metadata");
eq([C.config.metaIds.meteofrance_seamless, C.config.metaIds.jma_seamless], ["meteofrance_arpege_world025", undefined], "meta ids: Météo-France reports its global run time; JMA is leaving Blend, so it has no meta id");
/* status chip time names its zone: the page's stated zone, not a bare browser clock (heads-up#76 8098509375) */
{
  const at = Date.UTC(2026, 11, 26, 21, 48);
  eq(C.time.clockStamp(at, "America/New_York"), "4:48PM EST", "chip time: page zone with abbreviation");
  eq(C.time.clockStamp(at, "America/Denver"), "2:48PM MST", "chip time: follows the forecast point's zone, not the browser's");
  eq(C.time.clockStamp(Date.UTC(2026, 6, 4, 21, 48), "America/New_York"), "5:48PM EDT", "chip time: daylight time named EDT");
  assert.ok(/^\d{1,2}:\d{2}(AM|PM) \S+$/.test(C.time.clockStamp(at)), "chip time: no page zone still carries a zone name"); n++;
  eq(C.time.clockStamp(at, "Not/AZone").split(" ").length, 2, "chip time: a bad zone falls back to the browser clock, still labelled");
}
/* a model's snowfall past its hourly range (NBM: 6-hour windows past f048): its hours plus whole windows count only when they
   fill the window exactly; a window that only partly overlaps gives null, never a prorated total */
{
  const t0 = Date.UTC(2026, 10, 13, 0), ms = Array.from({ length: 12 }, (_, k) => t0 + (k + 1) * 3600e3);
  const md = { kind: "model", h: { snowfall: ms.map((m, k) => (k < 2 ? 0.5 : null)) },
    iv: { snowfall: [{ s: t0 + 2 * 3600e3, e: t0 + 8 * 3600e3, v: 3 }, { s: t0 + 8 * 3600e3, e: t0 + 14 * 3600e3, v: 6 }] } };
  const at = (a, b) => C.blend.sourceValue(md, "snowfall", "sum", Array.from({ length: b - a + 1 }, (_, k) => a + k), { ms });
  near(at(0, 7) && at(0, 7).v, 4, 1e-9, "model snowfall: two hours (0.5 each) plus one whole 6-hour window (3)");
  eq(at(0, 7).windows, true, "model snowfall: a total built with windows says so");
  eq(at(2, 7) && at(2, 7).v, 3, "model snowfall: one window that fills the event exactly");
  eq(at(0, 4), null, "model snowfall: a window only partly inside the event gives no total");
  eq(at(3, 8), null, "model snowfall: an event straddling two windows gives no total");
  eq(C.blend.sourceValue(md, "snowfall", "sum", [0, 1], { ms }).v, 1, "model snowfall: inside the hourly range, the hours alone (unchanged)");
  /* precipitation windows now count, by the NWS totalOver rule (#84, ws0): see the block below */
  eq(C.blend.sourceValue({ ...md, iv: { precipitation: md.iv.snowfall } , h: { precipitation: md.h.snowfall } }, "precipitation", "sum", [2, 3, 4, 5, 6, 7], { ms }), { v: 3, windows: true }, "model precipitation: one window that fills the period exactly");
  eq(at(0, 4), null, "model snowfall stays exact-only: a straddling window still gives null, not a range");
}
/* precipitation from 3- or 6-hourly windows (#84, ws0: "use the NWS rule exactly (C.nws.totalOver). A window inside a day
   counts fully; a window straddling midnight contributes a range (0 to full), shown as a range, not prorated"), and the
   blend's own number from sources with a total only (option b) */
{
  const H = 3600e3, t0 = Date.UTC(2026, 11, 30, 0), ms = Array.from({ length: 30 }, (_, k) => t0 + (k + 1) * H);
  const w3 = (vals) => vals.map((v, k) => ({ s: t0 + k * 3 * H, e: t0 + (k + 1) * 3 * H, v }));   // 00Z-aligned 3-hourly windows
  const nul = ms.map(() => null), det = { kind: "point", h: { precipitation: nul }, iv: { precipitation: w3([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) } };
  const sv = (md, a, b) => C.blend.sourceValue(md, "precipitation", "sum", Array.from({ length: b - a + 1 }, (_, k) => a + k), { ms });
  eq(sv(det, 0, 5), { v: 3, windows: true }, "windows inside the period count fully (00-03Z 1 + 03-06Z 2)");
  eq(sv(det, 0, 23), { v: 36, windows: true }, "a day of whole windows is exact");
  eq(sv(det, 5, 28), { v: null, ranged: true, range: [3 + 4 + 5 + 6 + 7 + 8 + 9, 2 + 3 + 4 + 5 + 6 + 7 + 8 + 9 + 10], windows: true },
    "a 05Z-05Z day: the windows straddling each edge count from none to all of them (lower 42, upper 54), never prorated");
  eq(sv(det, 1, 1), { v: null, ranged: true, range: [0, 1], windows: true }, "one hour inside a window: 0 to the window");
  eq(sv({ kind: "point", h: { precipitation: nul }, iv: { precipitation: w3([1, null, 3]) } }, 0, 8), null, "a missing window: not covered");
  eq(sv({ kind: "point", h: { precipitation: nul }, iv: { precipitation: w3([1, 2]) } }, 0, 8), null, "windows that stop early: not covered");
  const hourly = { kind: "point", h: { precipitation: ms.map(() => 0.5) }, iv: { precipitation: w3([9, 9, 9]) } };
  eq(sv(hourly, 0, 5), { v: 3 }, "hourly values that fill the period are used alone (windows untouched)");
  eq(sv({ kind: "point", h: { precipitation: nul } }, 0, 5), null, "no windows: no total, as before");
  /* ensembles: each member by the same rule, then the mean */
  const mb = (vals) => ({ h: { precipitation: nul }, iv: { precipitation: w3(vals) } }), ens = { kind: "ens", members: [mb([1, 1, 1, 1, 1, 1, 1, 1, 1, 1]), mb([3, 3, 3, 3, 3, 3, 3, 3, 3, 3])] };
  eq(sv(ens, 0, 23), { v: 16, members: [8, 24], windows: true }, "ensemble, whole windows: each member's total, then the mean");
  eq(sv(ens, 5, 28), { v: null, ranged: true, range: [14, 18], n: 2, windows: true }, "ensemble, straddling windows: the mean of the members' lower and upper ends");
  eq(sv({ kind: "ens", members: [mb([1, 1]), { h: { precipitation: ms.map(() => 0.25) } }] }, 0, 5), { v: 1.75, members: [2, 1.5], windows: true }, "ensemble: a member with hours and one with windows");
  /* ensemble chance of 0.01+ from members' windows (commercial GEFS and ENS are 3- or 6-hourly): each member decides
     from its own total, or from a window range that decides; an undecided member means no chance (ws13's Blend report) */
  const ch = (models, a, b) => C.blend.ensChance({ ms, models }, Object.keys(models), () => 1, Array.from({ length: b - a + 1 }, (_, k) => a + k), 0.01);
  const wet = mb([0, 0, 0.2, 0, 0, 0, 0, 0, 0, 0]), dry = mb([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), edge = mb([0, 0.3, 0, 0, 0, 0, 0, 0, 0, 0]);
  eq(ch({ e: { kind: "ens", members: [wet, dry, wet, dry] } }, 0, 23), { v: 50, members: 4, total: 4, systems: ["e"] }, "ens chance from windows: 2 of 4 members wet");
  eq(ch({ e: { kind: "ens", members: [wet, dry] }, g: { kind: "ens", members: [wet, wet, wet, dry] } }, 0, 23), { v: 62.5, members: 6, total: 6, systems: ["e", "g"] }, "two systems, each its own share, equal weights");
  eq(ch({ e: { kind: "ens", members: [wet, dry] } }, 5, 28), { v: 50, members: 2, total: 2, systems: ["e"] }, "a 05Z day: the wet window is inside, the dry member's range is all below 0.01");
  eq(ch({ e: { kind: "ens", members: [edge, dry] } }, 5, 28), { v: null, open: true }, "a member whose only rain is in a window straddling the edge: undecided, no chance");
  eq(ch({ e: { kind: "ens", members: [{ h: { precipitation: ms.map(() => 0.005) } }, { h: { precipitation: ms.map(() => 0) } }] } }, 0, 5), { v: 50, members: 2, total: 2, systems: ["e"] }, "hourly members unchanged");
  /* the day row: an undecided chance is flagged (chanceOpen), and a gust that stops being hourly inside the day is flagged
     (gustEnds) rather than a bare dash */
  { const g = ms.map((t, k) => (k < 10 ? 20 : k % 3 === 0 ? 25 : null)), data = { ms, times: ms.map((t) => new Date(t).toISOString().slice(0, 16)), models: { e: { kind: "ens", members: [edge, dry] }, gfs: { kind: "point", h: { wind_gusts_10m: g, temperature_2m: ms.map(() => 5) } } } };
    const row = (a, b) => C.blend.aggregate(data, { e: 1, gfs: 1 }, Array.from({ length: b - a + 1 }, (_, k) => a + k));
    const r1 = row(5, 28), r0 = row(0, 8);
    eq([r1.chance, r1.chanceOpen], [null, true], "row: an undecided chance is null and flagged open");
    /* P12.2: as a Model Blend day-table day (daySpan) it is the span of windows ending in it, 03Z-03Z, where the edge member's
       03Z-06Z window counts wholly; any other window (an event phase) keeps the open chance above */
    { const d1 = C.blend.aggregate(data, { e: 1, gfs: 1 }, Array.from({ length: 24 }, (_, k) => 5 + k), null, { daySpan: true });
      eq([d1.chance && d1.chance.v, d1.chance && d1.chance.span, d1.chanceOpen], [50, { s: t0 + 3 * H, e: t0 + 27 * H }, false], "row (day table): a 05Z day over 3 h windows: the span 03Z-03Z, decided"); }
    eq([r1.gust, r1.gustEnds], [null, true], "row: gusts that turn 3-hourly inside the day: no peak, flagged gustEnds");
    eq([r0.gust, r0.gustEnds], [20, false], "row: hourly gusts through the window: the peak, no flag");
    /* ws9: only gusts that sit on 3- or 6-hourly steps say "hourly data ends here"; a hole in hourly gusts (a 4-hour gap) does not */
    const holey = { ...data, models: { gfs: { kind: "point", h: { wind_gusts_10m: ms.map((t, k) => (k >= 3 && k <= 6 ? null : 20)), temperature_2m: ms.map(() => 5) } } } };
    const rh = C.blend.aggregate(holey, { gfs: 1 }, Array.from({ length: 10 }, (_, k) => k));
    eq([rh.gust, rh.gustEnds], [null, false], "row: a hole in hourly gusts: no peak, and no 'hourly data ends here' flag"); }
  /* P12.2 (ws4/ws8): when the members' windows don't meet local midnight, the day's chance is over the span of windows ending that
     day, from the edges both systems share (as Broadcast PoP): an Eastern day (05Z to 05Z) with 6 h ENS and 3 h GEFS windows is
     00Z to 00Z (7 PM to 7 PM EST). Every window wholly in one day; a member missing a window leaves both counts; under half: none */
  { const T0 = Date.UTC(2026, 11, 30, 0), M = Array.from({ length: 54 }, (_, k) => T0 + (k + 1) * H);
    const win = (n, step, wetAt, gap) => ({ h: { precipitation: M.map(() => null) }, iv: { precipitation: Array.from({ length: Math.floor(54 / step) }, (_, k) => ({ s: T0 + k * step * H, e: T0 + (k + 1) * step * H,
      v: gap != null && k * step === gap ? null : wetAt.includes(k * step) ? 0.05 : 0 })) } });
    /* ENS (6 h): wet 18Z-00Z (this day), wet 00Z-06Z next (the next day: it ends there), dry, dry. GEFS (3 h): wet 21Z-00Z, dry, wet 03Z-06Z, dry */
    const E = [win(0, 6, [18]), win(0, 6, [24]), win(0, 6, []), win(0, 6, [])], G = [win(0, 3, [21]), win(0, 3, []), win(0, 3, [3]), win(0, 3, [])];
    const D = (e, g) => ({ ms: M, times: M.map((t) => new Date(t).toISOString().slice(0, 16)), models: { e: { kind: "ens", members: e }, g: { kind: "ens", members: g } } });
    const day = (a, b) => Array.from({ length: b - a + 1 }, (_, k) => a + k), one = () => 1;
    eq(C.blend.ensSpan(D(E, G), ["e", "g"], one, day(5, 28)), { use: day(0, 23), s: T0, e: T0 + 24 * H, ids: ["e", "g"] }, "span: an Eastern day (05Z-05Z) is 00Z-00Z, the last shared edge at or before each midnight");
    eq(C.blend.ensSpan(D(E, []), ["e"], one, day(28, 52)).s, T0 + 24 * H, "span: the next day starts where this one ends (spans tile the days)");
    /* a short-range ensemble (hourly, ending 15Z on this day) sets no edges for the span and is not counted */
    const short = { h: { precipitation: M.map((t, k) => (k < 15 ? 0.05 : null)) } };
    eq(C.blend.ensSpan({ ...D(E, G), models: { ...D(E, G).models, r: { kind: "ens", members: [short, short] } } }, ["e", "g", "r"], one, day(5, 28)), { use: day(0, 23), s: T0, e: T0 + 24 * H, ids: ["e", "g"] }, "span: a short-range ensemble ending inside the day takes no part");
    /* an hourly ensemble alone, ending 5 h before the day's end (7 PM EST): its data ends, it doesn't merely miss midnight, so no
       span: never "12 AM to 7 PM" shown as the day (the record-watch replay at CVG caught this) */
    { const late = { h: { precipitation: M.map((t, k) => (k < 24 ? 0.05 : null)) } };
      eq(C.blend.ensSpan({ ms: M, models: { r: { kind: "ens", members: [late, late] } } }, ["r"], one, day(5, 28)), null, "span: an hourly ensemble ending at 7 PM local: no span (data ends inside the day)"); }
    eq(C.blend.ensSpan(D(E.map(() => win(0, 6, [])).map((m) => ({ ...m, iv: { precipitation: m.iv.precipitation.filter((x) => x.e <= T0 + 18 * H) } })), []), ["e"], one, day(5, 28)), null, "span: windows ending 6 h or more before the day's end: no span (data ends)");
    const row = (d, a, b) => C.blend.aggregate(d, { e: 1, g: 1 }, day(a, b), null, { daySpan: true });
    eq(C.blend.aggregate(D(E, G), { e: 1, g: 1 }, day(5, 28)).chance, null, "row: the same hours without daySpan (an event window): no span, the straddling members leave it open");
    const r1 = row(D(E, G), 5, 28), r2 = row(D(E, G), 28, 52);
    eq([r1.chance.v, r1.chance.members, r1.chance.total, r1.chance.span], [37.5, 8, 8, { s: T0, e: T0 + 24 * H }], "row: hand count 1 of 4 ENS + 2 of 4 GEFS, equal weights: 37.5%, over 00Z-00Z");
    eq(r1.chance.systems, ["e", "g"], "row: the systems counted are named (both)");
    { const gOnly = row(D(E.map((m) => ({ ...m, iv: { precipitation: m.iv.precipitation.filter((x) => x.e <= T0 + 12 * H) } })), G), 5, 28);
      eq([gOnly.chance.v, gOnly.chance.members, gOnly.chance.total, gOnly.chance.systems], [50, 4, 4, ["g"]], "row: ENS ending before the day takes no part: GEFS only, named so (2 of 4)"); }
    /* ws8: a deliberately partial day 1 (the page's hours start at 8 AM EST, 13Z) still shows, from the first shared edge at or after
       that start: 18Z to 00Z, "1 PM to 7 PM EST", never dropped by the both-midnights rule (hand count: 1 of 4 ENS, 1 of 4 GEFS) */
    { const M2 = Array.from({ length: 40 }, (_, k) => T0 + (14 + k) * H), D2 = { ms: M2, times: M2.map((t) => new Date(t).toISOString().slice(0, 16)), models: D(E, G).models };
      const p1 = C.blend.aggregate(D2, { e: 1, g: 1 }, day(0, 15), null, { daySpan: true });
      eq([p1.chance && p1.chance.v, p1.chance && p1.chance.span, p1.chance && p1.chance.members], [25, { s: T0 + 18 * H, e: T0 + 24 * H }, 8], "row: a partial day 1 (hours from 8 AM EST): the span from the first shared edge after, 1 PM to 7 PM EST"); }
    eq(r2.chance.v, 12.5, "row: the next day: the ENS window 00Z-06Z counts there, wholly (no member split: 1 of 4 ENS, 0 of 4 GEFS)");
    const miss = row(D([win(0, 6, [18], 12), ...E.slice(1)], G), 5, 28);
    eq([miss.chance.v, miss.chance.members, miss.chance.total], [25, 7, 8], "row: an ENS member missing a window in the span leaves both counts (0 of 3 ENS, 2 of 4 GEFS)");
    const few = row(D(E.map((m) => win(0, 6, [], 6)), G.map((m, k) => (k ? win(0, 3, [], 9) : m))), 5, 28);
    eq([few.chance, few.chanceFew && few.chanceFew.members], [null, 1], "row: 1 of 8 members left: no chance (under half), the count kept for the page");
    const hourly = { ms: M, times: M.map((t) => new Date(t).toISOString().slice(0, 16)), models: { e: { kind: "ens", members: [{ h: { precipitation: M.map(() => 0.01) } }, { h: { precipitation: M.map(() => 0) } }] } } };
    eq([row(hourly, 5, 28).chance.v, row(hourly, 5, 28).chance.span], [50, null], "row: hourly members: the calendar day itself, no span"); }
  /* P12.1: hourly chances that END inside the day: the highest before the end, with where they end (popPart); a hole is not an
     end, and a day with under 1 h covered (one hour-ending value) has none */
  { const pp = (f) => ({ ms, times: ms.map((t) => new Date(t).toISOString().slice(0, 16)), models: { nbm: { kind: "point", h: { precipitation_probability: ms.map((t, k) => f(k)), temperature_2m: ms.map(() => 5) } } } });
    const row = (d, a, b) => C.blend.aggregate(d, { nbm: 1 }, Array.from({ length: b - a + 1 }, (_, k) => a + k));
    const ends = row(pp((k) => (k <= 7 ? (k === 5 ? 60 : 30) : null)), 0, 23);
    eq([ends.pop, ends.popPart], [null, { v: 60, end: ms[7] }], "row: hourly chances end at hour 7: the highest before the end, and the end");
    eq(row(pp((k) => (k <= 23 ? 30 : null)), 0, 23).popPart, null, "row: chances cover the whole day: the day's max, no popPart");
    eq(row(pp((k) => (k >= 3 && k <= 6 ? null : 30)), 0, 23).popPart, null, "row: a hole in the hourly chances is not an end: no popPart");
    eq(row(pp((k) => (k === 0 ? 30 : null)), 0, 23).popPart, null, "row: one hour-ending value (under 1 h inside the day): no popPart");
    eq(row(pp((k) => (k <= 1 ? 30 : null)), 0, 23).popPart, { v: 30, end: ms[1] }, "row: two values (1 h inside the day): popPart"); }
  /* the blend: the number from sources with a total; a ranged source widens the bounds only (shares unchanged), no proration */
  const c = C.blend.combine([{ id: "a", r: { v: 10 } }, { id: "b", r: { v: null, ranged: true, range: [6, 18] } }], (id) => ({ a: 1, b: 3 }[id]));
  eq(c.v, 10, "blend number: the source with a total only");
  eq(c.winRange, [(10 + 3 * 6) / 4, (10 + 3 * 18) / 4], "window range: every source at its low and high end, at its weight");
  eq(c.bounds, null, "the number's own bounds (NWS proration) are not widened by a ranged source (ws2)");
  eq(c.ranged, true, "the blend says a source was ranged");
  eq(c.parts.map((p) => [p.id, p.share, !!p.ranged]), [["a", 1, false], ["b", 0, true]], "a ranged source has no share of the number");
  const only = C.blend.combine([{ id: "b", r: { v: null, ranged: true, range: [6, 18] } }], () => 2);
  eq([only.v, only.bounds, only.winRange], [null, null, [6, 18]], "only ranged sources: no number, the window range");
  eq(C.blend.combine([{ id: "a", r: { v: 10 } }], () => 1).bounds, null, "no ranged or prorated source: no bounds, as before");
  /* through aggregate: a day with an hourly model and a 3-hourly model */
  const times = ms.map((m) => new Date(m).toISOString().slice(0, 16)), use = Array.from({ length: 24 }, (_, k) => k + 5);
  const data = { ms, times, models: { gfs_seamless: { kind: "point", h: { precipitation: ms.map(() => 0.1), temperature_2m: ms.map(() => 5) } }, ecmwf_ifs025: { kind: "point", h: { precipitation: nul, temperature_2m: ms.map(() => 7) }, iv: { precipitation: w3([0, 0, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.6]) } } } };
  const ag = C.blend.aggregate(data, { gfs_seamless: 1, ecmwf_ifs025: 1 }, use, use);
  near(ag.qpf, 2.4, 1e-9, "aggregate: the number is the hourly model's 24 h total (2.4), the 3-hourly model is not prorated into it");
  eq(ag.qpfRanged, true, "aggregate: says the precipitation had a ranged source");
  near(ag.qpfWin[0], (2.4 + 0.3 * 7) / 2, 1e-9, "aggregate: window range low end with IFS's windows inside the day only"); near(ag.qpfWin[1], (2.4 + 0 + 0.3 * 7 + 0.6) / 2, 1e-9, "aggregate: high end with both edge windows");
  eq(ag.qpfBounds, null, "aggregate: no NWS proration, so no bounds on the number");
  eq(ag.prorated, false, "aggregate: nothing prorated");
  near(ag.hi, 6, 1e-9, "aggregate: temperature unaffected");
  /* ws2's case and a sweep: the number always lies inside its own bounds, whatever ranged sources add */
  const ws2c = C.blend.combine([{ id: "a", r: { v: 1 } }, { id: "b", r: { v: null, ranged: true, range: [0, 0.2] } }], (id) => ({ a: 1, b: 3 }[id]));
  eq([ws2c.v, ws2c.bounds], [1, null], "ws2's case: 1.00 x1 + ranged [0, 0.20] x3 gives 1.00, with no bounds that exclude it");
  near(ws2c.winRange[1], 0.4, 1e-9, "ws2's case: the window range is labelled separately (0.25-0.40)");
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 300; k++) {
    const list = Array.from({ length: 1 + Math.floor(rnd() * 5) }, (_, j) => { const t = rnd(); const lo = rnd() * 2, hi = lo + rnd() * 2;
      return { id: "s" + j, r: t < 0.3 ? { v: null, ranged: true, range: [lo, hi] } : t < 0.5 ? { v: lo + rnd() * (hi - lo), prorated: true, range: [lo, hi] } : { v: lo } }; });
    const cc = C.blend.combine(list, () => 0.25 + rnd() * 3);
    if (cc.v != null && cc.bounds) assert.ok(cc.bounds[0] - 1e-9 <= cc.v && cc.v <= cc.bounds[1] + 1e-9, "the number lies inside its own bounds " + JSON.stringify(cc));
  }
  n++;
}
/* ---------- live check's full days at a fixed clock (tests/fixtures/full-days.js; 2027-01-03, ws0, ws2) ----------
   A 72 h axis at CVG starting 04Z, 05Z and 06Z on Jan 1 (11 PM, midnight and 1 AM Eastern), with GEFS-like 3 h and ENS-like
   6 h member windows on UTC edges. Every day the rule keeps has a member chance or the open mark; every day it drops is one
   whose totals are unavailable (accGap, shown as "n/a" with the reason), never a real day with a bare null. At 05Z the last
   day runs 00:00-23:00 and still lacks the next midnight: a rule that counts the day's own labels would keep it and fail */
{ const { fullDays } = require("./fixtures/full-days.js"), H = 3600e3, tz = "America/New_York";
  const build = (z) => { const t0 = Date.parse(`2027-01-01T${z}:00:00Z`), ms = Array.from({ length: 72 }, (_, i) => t0 + i * H), times = ms.map((m) => C.time.toLocal(m, tz));
    const wins = (step, wet) => { const o = []; for (let s = Date.parse("2026-12-31T18:00Z"); s < t0 + 96 * H; s += step * H) o.push({ s, e: s + step * H, v: wet(s) }); return o; };
    const mem = (step, wet) => ({ h: { precipitation: ms.map(() => null), temperature_2m: ms.map(() => 40) }, iv: { precipitation: wins(step, wet) } });
    /* six GEFS members wet across Jan 2's local midnight (03-06Z: the day's share unknown, so open) and inside Jan 3 (15-18Z) */
    const wet = (k) => (s) => (k < 6 && (s === Date.parse("2027-01-02T03:00Z") || s === Date.parse("2027-01-03T15:00Z")) ? 2 : 0);
    return { times, ms, tz, models: { gefs: { kind: "ens", n: 30, members: Array.from({ length: 30 }, (_, k) => mem(3, wet(k))) }, ecmwf_ens: { kind: "ens", n: 50, members: Array.from({ length: 50 }, () => mem(6, () => 0)) } } }; };
  for (const z of ["04", "05", "06"]) {
    const d = build(z), rows = C.blend.dailyRows(d, { gefs: 1, ecmwf_ens: 1 }), kept = fullDays(rows), dropped = rows.filter((r) => !kept.includes(r));
    assert.ok(kept.length >= 2, `full days ${z}Z: at least two whole days kept on a 72 h axis`); n++;
    assert.ok(rows.every((r, i) => !r.accGap || i === 0 || i === rows.length - 1), `full days ${z}Z: only the first or last day lacks its accumulation hours`); n++;
    assert.ok(kept.every((r) => (r.chance && r.chance.members >= 20 && r.chance.v >= 0 && r.chance.v <= 100) || r.chanceOpen === true), `full days ${z}Z: every kept day has a member chance or the open mark (${kept.map((r) => r.k + " " + (r.chance ? r.chance.v : r.chanceOpen)).join(", ")})`); n++;
    assert.ok(dropped.every((r) => r.accGap && r.chance == null && !r.chanceOpen), `full days ${z}Z: every dropped day is an accGap row with no chance`); n++;
  }
  /* the clock trap itself: at 05Z the last day has all 24 of its own labels, 00:00 to 23:00, and is still not a full day */
  const d5 = build("05"), r5 = C.blend.dailyRows(d5, { gefs: 1, ecmwf_ens: 1 }), last = r5[r5.length - 1], g = C.time.dayGroups(d5.times).find((x) => x.k === last.k);
  eq([last.k, g.idx.length, C.time.hourOf(d5.times[g.idx[0]]), C.time.hourOf(d5.times[g.idx[g.idx.length - 1]]), !!last.accGap, last.chance], ["2027-01-03", 24, 0, 23, true, null], "full days 05Z: Jan 3 runs 00:00-23:00 but lacks the next midnight, so accGap and no chance");
  assert.ok(!fullDays(r5).includes(last), "full days 05Z: the rule drops Jan 3"); n++;
  /* a product regression that marks a middle day accGap would be skipped by the selection alone: the edge rule catches it */
  { const bad = r5.map((r, i) => (i === 1 ? { ...r, accGap: { ends: "x" }, chance: null, chanceOpen: false } : r));
    assert.ok(!bad.every((r, i) => !r.accGap || i === 0 || i === bad.length - 1), "full days: a middle-day accGap fails the edge rule"); n++;
    assert.ok(fullDays(bad).length < 2, "full days: and leaves fewer than two whole days"); n++; }
  /* and the open path is exercised: Jan 1 and Jan 2 share the wet window across Jan 2's midnight */
  eq(r5.filter((r) => r.chanceOpen).map((r) => r.k), ["2027-01-01", "2027-01-02"], "full days 05Z: a wet window across midnight leaves both days open, with the reason");
}
console.log(`ok - ${n} checks passed`);

