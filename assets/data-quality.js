/* Data-quality reader (codes v1), shared by Forecast Ops, Live Venue, Predictable, Predictable Connect and Sports
   Intelligence. A dependency-free ES module: heads-up TypeScript can import it (allowJs) or copy it unchanged. It reads
   quality only; it never changes a value, a weight or the blend.

   Codes: "ok" (implicit: a value with no entry is fine, and a 0 with no entry is a real zero), "na" (not applicable, e.g.
   a hour whose amount is carried by a longer reported window), "upstream_unavailable" (the source didn't publish it),
   "missing" (expected, not there), "stale" (too old to use), "error" (could not be read).

   File encoding (producer side, ws2, forecast-ops 24493f5a): value arrays keep null as today. At the top of the file
     qualityVersion: 1
     qualityReasons: { [field]: { [code]: "plain text" } }
   and in EACH MEMBER BLOCK, next to hourly (nulls differ by point and member)
     quality:        { [field]: { [code]: [time indices] } }
   A flat series doc carries quality at its top level.
   Legacy files carry unavailableHours: { [field]: [time indices] } and unavailableWhy: { [field]: ["text", …] }; both
   stay, and the legacy shim below reads them when "quality" is absent.

   A doc is either a point file (feeds/points/*.json: times, points[].members[name].hourly[field], …intervals[field]) or
   a flat series ({ times, hourly: { [field]: [...] } } or { times, [field]: [...] }). For a point file, sel picks the
   series: { point: id, member: name }; by default the first point and its first member. Indices are into doc.times. */

export const CODES = Object.freeze(["ok", "na", "upstream_unavailable", "missing", "stale", "error"]);
export const QUALITY_VERSION = 1;

/* short, plain words for a hover or a legend; a consumer may use its own text for the same keys */
export const LABELS = Object.freeze({
  na: "Not applicable",
  upstream_unavailable: "Not published by the source",
  missing: "Missing",
  stale: "Out of date",
  error: "Could not be read",
  unknown: "No data",
});

/* fields whose hourly value is an amount over the hour ending at its time: at the model's first time (f0) there is no
   hour before it, so a null there is not applicable, not missing */
const ACCUMULATED = new Set(["precipitation", "snowfall", "rain", "showers", "ice_accumulation"]);
const HOUR = 3600e3;
const OK = Object.freeze({ code: "ok", reason: null });

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const own = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);

/* the member series a selection names, or null */
function pick(doc, sel = {}) {
  if (!doc || !Array.isArray(doc.points)) return null;
  const p = sel.point == null ? doc.points[0] : doc.points.find((x) => x && x.id === sel.point);
  if (!p || !p.members) return null;
  const name = sel.member == null ? Object.keys(p.members)[0] : sel.member;
  return name == null || !p.members[name] ? null : { key: `${p.id}|${name}`, block: p.members[name] };
}
const member = (doc, sel) => { const m = pick(doc, sel); return m ? m.block : null; };

/* the value array for a field, or null when the doc has none */
export function series(doc, field, sel = {}) {
  if (!doc) return null;
  if (Array.isArray(doc.points)) { const m = member(doc, sel); const a = m && m.hourly && m.hourly[field]; return Array.isArray(a) ? a : null; }
  const a = (doc.hourly && doc.hourly[field]) || doc[field];
  return Array.isArray(a) ? a : null;
}

function intervals(doc, field, sel) {
  const m = Array.isArray(doc.points) ? member(doc, sel) : doc;
  const a = m && m.intervals && m.intervals[field];
  return Array.isArray(a) ? a : [];
}

const timeAt = (doc, i) => { const t = Array.isArray(doc.times) ? doc.times[i] : null; const ms = typeof t === "number" ? t : Date.parse(t); return Number.isFinite(ms) ? ms : null; };

/* the producer's own words for a field and code, tidied of internal detail ("(file has […])", "(3 steps)") */
const tidy = (s) => String(s).replace(/\s*\(file has [^)]*\)/g, "").replace(/\s*\(\d+ steps?\)/g, "").trim();
function reasonOf(doc, field, code) {
  const r = doc.qualityReasons && doc.qualityReasons[field] && doc.qualityReasons[field][code];
  return typeof r === "string" && tidy(r) ? tidy(r) : null;
}
function legacyWhy(doc, field) {
  const w = doc.unavailableWhy && doc.unavailableWhy[field], list = Array.isArray(w) ? w : typeof w === "string" ? [w] : [];
  const out = [...new Set(list.map(tidy).filter(Boolean))];
  return out.length ? out.join("; ") : null;
}

/* per-field index -> code from an explicit "quality" block (built once per doc, series and field). A point file's block
   is the selected member's; a file that declares qualityVersion is read this way even where a member has no block (no
   entries: a value is ok, a null missing). Without either, null (the legacy shim applies). */
const CACHE = new WeakMap();
function explicit(doc, field, sel) {
  const m = Array.isArray(doc.points) ? pick(doc, sel) : null;
  const block = m ? (m.block.quality && typeof m.block.quality === "object" ? m.block.quality : doc.quality) : doc.quality;
  if (!(block && typeof block === "object") && !(doc.qualityVersion >= 1)) return null;
  let byKey = CACHE.get(doc); if (!byKey) { byKey = new Map(); CACHE.set(doc, byKey); }
  const key = `${m ? m.key : ""}|${field}`;
  if (byKey.has(key)) return byKey.get(key);
  const at = new Map(), q = block && typeof block === "object" ? block[field] : null;
  if (q && typeof q === "object") Object.entries(q).forEach(([code, idx]) => { (Array.isArray(idx) ? idx : []).forEach((i) => { if (Number.isInteger(i) && !at.has(i)) at.set(i, code); }); });
  byKey.set(key, at);
  return at;
}

/* { code, reason } for one value. With quality (a member's block, a flat doc's, or qualityVersion declared): its entry,
   else ok for a value and missing for a null.
   Without one (legacy shim): unavailableHours -> upstream_unavailable (reason from unavailableWhy); a null amount at f0
   -> na; a null hour inside a reported longer window -> na ("represented by interval"); any other null -> missing. */
export function qualityAt(doc, field, i, sel = {}) {
  if (!doc) return { code: "error", reason: "no data file" };
  const a = series(doc, field, sel), v = a ? a[i] : undefined;
  const ex = explicit(doc, field, sel);
  if (ex) {
    const code = ex.get(i);
    if (code && code !== "ok") return { code, reason: reasonOf(doc, field, code) };
    return isNum(v) || (v != null && typeof v !== "number") ? OK : { code: "missing", reason: reasonOf(doc, field, "missing") };
  }
  const legacy = doc.unavailableHours && doc.unavailableHours[field];
  if (Array.isArray(legacy) && legacy.includes(i)) return { code: "upstream_unavailable", reason: legacyWhy(doc, field) };
  if (isNum(v) || (v != null && typeof v !== "number")) return OK;
  const t = timeAt(doc, i), run = Date.parse(doc.cycle || doc.run);
  if (ACCUMULATED.has(field) && t != null && Number.isFinite(run) && t === run) return { code: "na", reason: "first forecast time: no hour before it" };
  if (t != null && intervals(doc, field, sel).some((w) => w && isNum(w.v) && Date.parse(w.s) <= t - HOUR && t <= Date.parse(w.e))) return { code: "na", reason: "represented by interval" };
  return { code: "missing", reason: null };
}

/* counts per field and code over every series in the doc ({ precipitation: { ok: 80, na: 4, missing: 2 }, … }) */
export function summarize(doc) {
  const out = {};
  if (!doc) return out;
  const n = Array.isArray(doc.times) ? doc.times.length : 0;
  const add = (field, sel) => { const c = out[field] || (out[field] = {}); for (let i = 0; i < n; i++) { const { code } = qualityAt(doc, field, i, sel); c[code] = (c[code] || 0) + 1; } };
  if (Array.isArray(doc.points)) {
    doc.points.forEach((p) => Object.entries((p && p.members) || {}).forEach(([name, m]) => Object.keys((m && m.hourly) || {}).forEach((f) => add(f, { point: p.id, member: name }))));
  } else {
    Object.keys(doc.hourly || {}).forEach((f) => add(f, {}));
  }
  return out;
}

/* what to show for one value. ok and finite -> { ok: true, value }. Anything else -> { ok: false, text: "—", code,
   labelKey, label, reason }: a null or unknown is never shown as 0. value is the number to show (already converted);
   it defaults to the raw value in the doc. */
export function displayValue(doc, field, i, value, sel = {}) {
  const q = qualityAt(doc, field, i, sel), v = value === undefined ? (series(doc, field, sel) || [])[i] : value;
  if (q.code === "ok" && isNum(v)) return { ok: true, value: v, code: "ok" };
  const code = q.code === "ok" ? "missing" : q.code, key = CODES.includes(code) ? code : "unknown";
  return { ok: false, text: "—", code, labelKey: `dq.${key}`, label: LABELS[key], reason: q.reason };
}

/* the same quality on another time axis (e.g. a page's hourly axis, ms): one entry per axis time, null where the value
   is ok or the doc has no such time. Fields default to every hourly field of the selected series. */
export function onAxis(doc, axisMs, sel = {}, fields = null) {
  const out = {};
  if (!doc || !Array.isArray(axisMs)) return out;
  const at = new Map((doc.times || []).map((t, i) => [typeof t === "number" ? t : Date.parse(t), i]));
  const m = Array.isArray(doc.points) ? member(doc, sel) : doc;
  const list = fields || Object.keys((m && m.hourly) || {});
  list.forEach((f) => { out[f] = axisMs.map((ms) => { const i = at.get(ms); if (i == null) return null; const q = qualityAt(doc, f, i, sel); return q.code === "ok" ? null : q; }); });
  return out;
}

/* one line for a hover: "Not published by the source (no VIS surface record at this hour)" */
export function describe(q) {
  if (!q || q.code === "ok") return "";
  const label = LABELS[CODES.includes(q.code) ? q.code : "unknown"];
  return q.reason ? `${label} (${q.reason})` : label;
}

const DataQuality = { CODES, QUALITY_VERSION, LABELS, series, qualityAt, summarize, displayValue, onAxis, describe };
export default DataQuality;
/* classic page scripts read it from the global once this module has run (before DOMContentLoaded) */
if (typeof globalThis === "object" && globalThis) globalThis.DataQuality = DataQuality;
