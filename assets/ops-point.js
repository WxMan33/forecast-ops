/* Shared point payload "fo-point/1": one forecast source at one point, in canonical SI units, so every product reads
   native agency data the same way and the engine never sees provider JSON. Adapters turn a source into a payload
   (NWS forecast grid here; the native NOAA model points plug in the same way); toModel puts a payload on a page's
   hourly axis in the units that page's spec asks for, in the shape the blend already reads ({h, iv, provenance}).

   Payload:
     { schema: "fo-point/1",
       point: { lat, lon, elev_m? },
       source: { id, provider, product, url?, license },     license: "public-domain" | "CC-BY-4.0" | ... (never "non-commercial")
       run: ISO,            model initialisation; for the NWS grid its updateTime
       generatedAt: ISO,    when the payload was built
       step: 3600, times: [ISO UTC, hourly, no gaps],
       fields: { <name>: { units, values: [...] }               hourly values (null = missing hour), or
                 <name>: { units, intervals: [{ s, e, v }] } }   accumulations given over their own intervals (ISO s/e)
       members?: { <name>: [[...], ...] },                      ensembles only: hourly, same units as fields
       notes?: [string] }
   Rules: names are the engine's names; a field the source lacks is absent, never zero-filled; accumulations are totals
   over the hour ending at the valid time (or over their stated interval); probabilities are for that hour. */
(function (root) {
  "use strict";
  const SCHEMA = "fo-point/1", H = 3600e3;
  /* the canonical unit of every field the payload may carry */
  const FIELDS = {
    temperature_2m: "degC", dew_point_2m: "degC", apparent_temperature: "degC",
    precipitation_probability: "%", thunder_probability: "%", cloud_cover: "%",
    precipitation: "mm", ice_accumulation: "mm", snowfall: "cm",
    wind_speed_10m: "m/s", wind_gusts_10m: "m/s", wind_direction_10m: "deg",
    visibility: "m", cape: "J/kg", convective_inhibition: "J/kg", lifted_index: "K", ptype: "category",
  };
  const ACCUM = new Set(["precipitation", "snowfall", "ice_accumulation"]);
  const PTYPES = new Set(["rain", "snow", "sleet", "freezing_rain", "mix"]);
  /* licences a commercial page may show; anything else is refused by validate(…, {commercial: true}) */
  const COMMERCIAL_OK = new Set(["public-domain", "CC-BY-4.0"]);
  const fin = (x) => typeof x === "number" && Number.isFinite(x);

  /* problems with a payload, [] when valid */
  function validate(p, { commercial = false } = {}) {
    const out = [];
    if (!p || typeof p !== "object") return ["not an object"];
    if (p.schema !== SCHEMA) out.push(`schema is ${JSON.stringify(p.schema)}, expected ${SCHEMA}`);
    if (!p.point || !fin(p.point.lat) || !fin(p.point.lon)) out.push("point.lat/lon missing");
    if (!p.source || !p.source.id || !p.source.provider || !p.source.license) out.push("source.id/provider/license missing");
    else if (commercial && !COMMERCIAL_OK.has(p.source.license)) out.push(`source licence ${p.source.license} is not cleared for commercial use`);
    if (isNaN(Date.parse(p.run))) out.push("run is not a time");
    if (p.step !== 3600) out.push("step must be 3600");
    const t = Array.isArray(p.times) ? p.times.map(Date.parse) : null;
    if (!t || !t.length || t.some(isNaN)) out.push("times missing or not times");
    else if (t.some((m, i) => i && m - t[i - 1] !== H)) out.push("times must be hourly with no gaps");
    Object.entries(p.fields || {}).forEach(([k, f]) => {
      if (!(k in FIELDS)) { out.push(`unknown field ${k}`); return; }
      if (!f || f.units !== FIELDS[k]) out.push(`${k}: units ${f && f.units}, expected ${FIELDS[k]}`);
      if (f && f.values) {
        if (t && f.values.length !== t.length) out.push(`${k}: ${f.values.length} values for ${t.length} times`);
        if (k === "ptype" ? f.values.some((v) => v != null && !PTYPES.has(v)) : f.values.some((v) => v != null && !fin(v))) out.push(`${k}: a value is not a number or null`);
      } else if (f && f.intervals) {
        if (!ACCUM.has(k)) out.push(`${k}: only accumulations may use intervals`);
        if (f.intervals.some((x) => isNaN(Date.parse(x.s)) || isNaN(Date.parse(x.e)) || Date.parse(x.e) <= Date.parse(x.s) || (x.v != null && !fin(x.v)))) out.push(`${k}: a bad interval`);
      } else if (f) out.push(`${k}: neither values nor intervals`);
    });
    Object.entries(p.members || {}).forEach(([k, ms]) => {
      if (!(k in FIELDS) || k === "ptype") out.push(`members: unknown field ${k}`);
      else if (!Array.isArray(ms) || ms.some((m) => !Array.isArray(m) || (t && m.length !== t.length))) out.push(`members.${k}: each member needs one value per time`);
    });
    return out;
  }

  /* ---- canonical SI -> the units a spec asks for (its Open-Meteo-style params, the engine's established contract) ---- */
  function converter(field, params = {}) {
    const imperial = params.precipitation_unit === "inch";
    switch (FIELDS[field]) {
      case "degC": return params.temperature_unit === "fahrenheit" ? (v) => v * 9 / 5 + 32 : (v) => v;
      case "m/s": return { mph: (v) => v * 2.236936, kn: (v) => v * 1.943844, kmh: (v) => v * 3.6, ms: (v) => v }[params.wind_speed_unit || "kmh"];
      case "mm": return imperial ? (v) => v / 25.4 : (v) => v;
      case "cm": return imperial ? (v) => v / 2.54 : (v) => v;
      default: return (v) => v; // %, deg, m (the engine keeps visibility in metres), J/kg, K, category
    }
  }
  /* a payload on an hourly axis of instants (ms), in the spec's units: { h, iv, members?, provenance, ... } */
  function toModel(p, ms, params = {}) {
    const at = new Map(p.times.map((t, i) => [Date.parse(t), i])), h = {}, iv = {};
    Object.entries(p.fields || {}).forEach(([k, f]) => {
      const c = converter(k, params);
      if (f.values) h[k] = ms.map((m) => { const i = at.get(m), v = i == null ? null : f.values[i]; return v == null ? null : k === "ptype" ? v : c(v); });
      else if (f.intervals) iv[k] = f.intervals.map((x) => ({ s: Date.parse(x.s), e: Date.parse(x.e), v: x.v == null ? null : c(x.v) }));
    });
    const out = { kind: p.members ? "ens" : "point", h, iv, provenance: { cycle: p.run, provider: p.source.product || p.source.provider, license: p.source.license, source: p.source.id },
      retrievedAt: p.retrievedAt || p.generatedAt || null, fromCache: !!p.fromCache, schema: SCHEMA };
    if (p.members) out.members = Object.entries(p.members).reduce((acc, [k, mm]) => { const c = converter(k, params); mm.forEach((a, j) => { (acc[j] = acc[j] || { h: {} }).h[k] = ms.map((m) => { const i = at.get(m), v = i == null ? null : a[i]; return v == null ? null : c(v); }); }); return acc; }, []);
    return out;
  }

  /* ---- adapter: NWS forecast grid (api.weather.gov /gridpoints/…; public domain) ---- */
  const NWS_UNIT = { "degC": (v) => v, "degF": (v) => (v - 32) * 5 / 9, "km_h-1": (v) => v / 3.6, "m_s-1": (v) => v, "percent": (v) => v, "degree_(angle)": (v) => v, "mm": (v) => v, "m": (v) => v, "km": (v) => v * 1000 };
  const NWS_FIELDS = { temperature_2m: "temperature", dew_point_2m: "dewpoint", apparent_temperature: "apparentTemperature", precipitation_probability: "probabilityOfPrecipitation",
    thunder_probability: "probabilityOfThunder", cloud_cover: "skyCover", wind_speed_10m: "windSpeed", wind_gusts_10m: "windGust", wind_direction_10m: "windDirection", visibility: "visibility" };
  const NWS_ACCUM = { precipitation: ["quantitativePrecipitation", 1], snowfall: ["snowfallAmount", 0.1], ice_accumulation: ["iceAccumulation", 1] }; // snow mm -> cm
  const durMs = (d) => { const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(d || ""); return m ? ((+m[1] || 0) * 24 + (+m[2] || 0)) * H + (+m[3] || 0) * 60e3 : null; };
  const span = (vt) => { const [a, d] = String(vt).split("/"), s = Date.parse(a), n = durMs(d); return isNaN(s) || n == null ? null : { s, e: s + n }; };
  /* a grid property's converter to SI; a percentage the grid sends with no unit (probabilityOfThunder) is taken as % */
  const siOf = (prop, k) => { const u = String((prop && prop.uom) || "").replace(/^(wmoUnit|unit):/, ""); return NWS_UNIT[u] || (!u && FIELDS[k] === "%" ? (v) => v : null); };
  /* NWS weather wording -> ptype (sleet and freezing rain are NWS-only; models don't report them) */
  function nwsPtype(conds) {
    if (!conds || !conds.length) return null;
    const t = new Set(conds.filter((c) => c && c.weather).map((c) => c.weather)), has = (...k) => k.some((x) => t.has(x));
    const kinds = [has("freezing_rain", "freezing_drizzle") && "freezing_rain", has("sleet") && "sleet", has("snow", "snow_showers", "blowing_snow", "snow_grains") && "snow", has("rain", "rain_showers", "drizzle", "thunderstorms") && "rain"].filter(Boolean);
    return kinds.length > 1 ? "mix" : kinds[0] || null;
  }
  /* grid: the /gridpoints JSON; hours: how many hours from `from` (default: the grid's valid start, on the hour) */
  function fromNwsGrid(grid, { lat, lon, url = null, from = null, hours = null, now = Date.now() } = {}) {
    const g = grid && grid.properties; if (!g) return null;
    const vt = span(g.validTimes), start = Math.ceil((from != null ? from : vt ? vt.s : now) / H) * H, end = vt ? vt.e : start + 7 * 24 * H;
    const n = Math.max(0, Math.min(hours != null ? hours : Infinity, Math.floor((end - start) / H)));
    const ms = Array.from({ length: n }, (_, i) => start + i * H), fields = {};
    Object.entries(NWS_FIELDS).forEach(([k, src]) => {
      const prop = g[src], c = siOf(prop, k); if (!prop || !c || !(prop.values || []).length) return;
      const iv = prop.values.map((x) => { const r = span(x.validTime); return r && { ...r, v: x.value == null || !fin(x.value) ? null : c(x.value) }; }).filter(Boolean);
      fields[k] = { units: FIELDS[k], values: ms.map((m) => { const x = iv.find((y) => m >= y.s && m < y.e); return x ? x.v : null; }) };
    });
    Object.entries(NWS_ACCUM).forEach(([k, [src, k2]]) => {
      const prop = g[src], c = siOf(prop, k); if (!prop || !c || !(prop.values || []).length) return;
      fields[k] = { units: FIELDS[k], intervals: prop.values.map((x) => { const r = span(x.validTime); return r && { s: new Date(r.s).toISOString(), e: new Date(r.e).toISOString(), v: x.value == null || !fin(x.value) ? null : c(x.value) * k2 }; }).filter(Boolean) };
    });
    if (g.weather && g.weather.values) {
      const iv = g.weather.values.map((x) => { const r = span(x.validTime); return r && { ...r, v: nwsPtype(x.value) }; }).filter(Boolean);
      fields.ptype = { units: "category", values: ms.map((m) => { const x = iv.find((y) => m >= y.s && m < y.e); return x ? x.v : null; }) };
    }
    const elev = g.elevation && fin(g.elevation.value) ? g.elevation.value : undefined;
    return { schema: SCHEMA, point: { lat, lon, ...(elev != null ? { elev_m: elev } : {}) },
      source: { id: "nws_grid", provider: "NOAA/NWS", product: "NWS forecast grid", url, license: "public-domain" },
      run: g.updateTime || null, generatedAt: new Date(now).toISOString(), retrievedAt: grid.__retrievedAt || null, fromCache: !!grid.__fromCache,
      step: 3600, times: ms.map((m) => new Date(m).toISOString()), fields,
      notes: ["state fields sampled at each hour from the grid's own intervals; rain, snow and ice kept on the grid's 6-h intervals"] };
  }

  /* ---- adapter: Open-Meteo (DORMANT) ----
     The personal profile only. Open-Meteo's free API is non-commercial, so its licence is "non-commercial" and
     validate(…, {commercial: true}) refuses its payloads: a commercial page can't show one even if it gets one. */
  const OM_UNIT = { "°C": (v) => v, "°F": (v) => (v - 32) * 5 / 9, "km/h": (v) => v / 3.6, "m/s": (v) => v, "mp/h": (v) => v / 2.236936, "mph": (v) => v / 2.236936, "kn": (v) => v / 1.943844,
    "mm": (v) => v, "inch": (v) => v * 25.4, "cm": (v) => v, "%": (v) => v, "°": (v) => v, "m": (v) => v, "ft": (v) => v * 0.3048, "J/kg": (v) => v, "K": (v) => v, "": (v) => v };
  function fromOpenMeteo(j, { model, lat, lon, now = Date.now() } = {}) {
    if (!j || !j.hourly || !Array.isArray(j.hourly.time)) return null;
    const u = j.hourly_units || {}, times = j.hourly.time.map((t) => new Date(typeof t === "number" ? t * 1000 : Date.parse(/Z|[+-]\d\d:?\d\d$/.test(t) ? t : t + "Z") - (j.utc_offset_seconds || 0) * 1000).toISOString()), fields = {};
    Object.keys(FIELDS).forEach((k) => {
      const a = j.hourly[k]; if (!Array.isArray(a) || k === "ptype") return;
      const unit = u[k] === "inch" && k === "snowfall" ? "inch" : u[k], c = OM_UNIT[unit == null ? "" : unit]; if (!c) return;
      const toCm = k === "snowfall" ? (unit === "inch" ? (v) => v * 2.54 : (v) => v) : null;
      fields[k] = { units: FIELDS[k], values: a.map((v) => (v == null || !fin(v) ? null : toCm ? toCm(v) : c(v))) };
    });
    return { schema: SCHEMA, point: { lat: lat != null ? lat : j.latitude, lon: lon != null ? lon : j.longitude, ...(fin(j.elevation) ? { elev_m: j.elevation } : {}) },
      source: { id: model || "open-meteo", provider: "Open-Meteo", product: `Open-Meteo ${model || ""}`.trim(), license: "non-commercial" },
      run: j.__run || new Date(now).toISOString(), generatedAt: new Date(now).toISOString(), step: 3600, times, fields };
  }

  const OpsPoint = { SCHEMA, FIELDS, ACCUM, COMMERCIAL_OK, validate, converter, toModel, fromNwsGrid, fromOpenMeteo, nwsPtype };
  if (typeof module !== "undefined" && module.exports) module.exports = OpsPoint;
  root.OpsPoint = OpsPoint;
})(typeof self !== "undefined" ? self : globalThis);
