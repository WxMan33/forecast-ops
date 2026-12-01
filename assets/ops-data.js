/* Forecast Ops data loading: one way to request and align Open-Meteo data for every page,
   the overview, the live tests and any future server-side briefing. Browser (window.OpsData)
   or Node 18+ (require). Depends on ops-core.js. */
(function (root) {
  "use strict";
  const Core = root.OpsCore || (typeof require !== "undefined" ? require("./ops-core.js") : null);
  const S = Core.stats;

  /* GET JSON with a short session cache (browser only) and a 20 s timeout. */
  const IN_NODE = typeof window === "undefined";
  const RRFS = new Set(["ncep_rrfs_conus", "ncep_rrfs_conus_ensemble"]);
  // Raw repository endpoint updates when the scheduled data bot commits, without requiring
  // a second Pages deployment (GITHUB_TOKEN pushes do not trigger ordinary Pages builds).
  const RRFS_FEED = "https://raw.githubusercontent.com/WxMan33/forecast-ops/main/feeds/rrfs-cvg.json";

  /* NOAA native-grid fallback is deliberately limited to the CVG pilot. Never move a user's
     location, substitute a coarse grid or silently mix another model into a named RRFS source. */
  function directRrfsResponse(feed, model, params, loc, now = Date.now()) {
    if (!RRFS.has(model) || !feed || feed.schema !== 1 || feed.method !== "rrfs-cvg-native-v1") throw new Error("Unsupported RRFS point feed");
    const p = feed.point || {}, lat = +loc.lat, lon = +loc.lon;
    const km = Math.hypot((lat - p.lat) * 111.2, (lon - p.lon) * 86.4);
    if (!Number.isFinite(km) || km > 3) throw new Error("Native RRFS fallback is only available at CVG");
    const init = Date.parse(feed.cycle), made = Date.parse(feed.generatedAt);
    if (!Number.isFinite(init) || !Number.isFinite(made) || now - init > 16 * 3600e3 || now - made > 8 * 3600e3 || made > now + 5 * 60e3 || init > now) throw new Error("Native RRFS feed is stale or has invalid timestamps");
    const keys = model === "ncep_rrfs_conus" ? ["deterministic"] : ["member01", "member02", "member03", "member04", "member05"];
    const blocks = keys.map(k => feed.members && feed.members[k]);
    if (blocks.some(b => !b || !b.hourly || !Array.isArray(b.hourly.temperature_2m) || !b.hourly.temperature_2m.some(x => x != null && isFinite(x)))) throw new Error("Native RRFS member missing");
    const n = blocks[0].hourly.temperature_2m.length;
    if (n < 2 || blocks.some(b => b.hourly.temperature_2m.length !== n)) throw new Error("Native RRFS member axes differ");
    const tz = params.timezone === "GMT" || params.timezone === "UTC" ? "GMT" : "America/New_York";
    const offset = tz === "GMT" ? 0 : Core.time.offsetMin(now, tz) * 60;
    const times = Array.from({ length: n }, (_, i) => new Date(init + i * 3600e3 + offset * 1000).toISOString().slice(0, 16));
    const h = { time: times }, units = { time: "iso8601" };
    blocks.forEach((b, member) => {
      const g = b.grid || {};
      if (!(g.distance <= 3) || !Number.isFinite(g.lat) || !Number.isFinite(g.lon)) throw new Error("Native RRFS grid provenance missing");
      ["temperature_2m", "precipitation", "snowfall"].forEach(v => {
        const a = b.hourly[v]; if (!Array.isArray(a) || a.length !== n) throw new Error("Native RRFS field axis missing");
        const k = v + (member ? `_member${String(member).padStart(2, "0")}` : "");
        h[k] = a.map(x => x == null || !isFinite(x) ? null : v === "temperature_2m" ? params.temperature_unit === "fahrenheit" ? x * 9 / 5 + 32 : x : params.precipitation_unit === "inch" ? x / (v === "snowfall" ? 2.54 : 25.4) : x);
        units[k] = v === "temperature_2m" ? params.temperature_unit === "fahrenheit" ? "°F" : "°C" : params.precipitation_unit === "inch" ? "inch" : v === "snowfall" ? "cm" : "mm";
      });
      if (model === "ncep_rrfs_conus" && feed.units?.visibility === "m" && Array.isArray(b.hourly.visibility) && b.hourly.visibility.length === n) {
        h.visibility = b.hourly.visibility.map(x => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 200000 ? x : null);
        units.visibility = "m";
      }
    });
    const g = blocks[0].grid;
    return { latitude: g.lat, longitude: g.lon > 180 ? g.lon - 360 : g.lon, timezone: tz, utc_offset_seconds: offset, hourly: h, hourly_units: units,
      __dropped: [], __rrfs: { provider: "NOAA native GRIB2", method: feed.method, cycle: feed.cycle, generatedAt: feed.generatedAt, grid: g, elevationAdjusted: false, feedUrl: RRFS_FEED, snowMethod: feed.snowMethod } };
  }
  async function loadDirectRrfs(model, params, loc) {
    const feed = await getJSON(RRFS_FEED, 2);
    const out = directRrfsResponse(feed, model, params, loc);
    out.__retrievedAt = feed.__retrievedAt; out.__fromCache = feed.__fromCache;
    return out;
  }
  /* Retry-After: delta-seconds or an HTTP date. Anything else, or a negative or absurd value, is ignored (null). */
  function retryAfterSeconds(v, now = Date.now()) {
    if (v == null || v === "") return null;
    const s = String(v).trim();
    const sec = /^\d+$/.test(s) ? +s : (() => { const t = Date.parse(s); return Number.isFinite(t) && /[a-z]/i.test(s) ? Math.round((t - now) / 1000) : NaN; })();
    return Number.isFinite(sec) && sec >= 0 && sec <= 86400 ? sec : null;
  }
  /* why a request failed, as recorded for the user: HTTP status, timeout or network error */
  const failureText = (e) => e && e.httpStatus ? `HTTP ${e.httpStatus}` : e && e.timeout ? "timed out" : (e && e.message) || "unknown error";
  /* ---------- the shared forecast cache (this tab's sessionStorage) ----------
     Key: the exact request URL (location, variables, models, window). Each entry keeps the time it was retrieved and its
     own expiry. A failed answer is never stored. When storage is full, room is made only from these cache entries:
     expired ones first, then the oldest. Identical requests already in flight share one provider request. */
  const CACHE = "ops_c:", inflight = new Map();
  const storeOf = () => { try { return root.sessionStorage || null; } catch (e) { return null; } };
  function cacheRead(store, key, maxMs) {
    let c = null; try { c = JSON.parse(store.getItem(key) || "null"); } catch (e) { c = null; }
    if (!c || !Number.isFinite(c.at)) return null;
    const exp = Number.isFinite(c.exp) ? c.exp : c.at + 15 * 60e3;
    if (Date.now() >= exp && Date.now() - c.at >= maxMs) { try { store.removeItem(key); } catch (e) { /* none */ } return null; }
    return Date.now() - c.at < maxMs ? c : null;
  }
  function cacheEntries(store) {
    const out = []; let n = 0; try { n = store.length; } catch (e) { return out; }
    for (let k = 0; k < n; k++) { const key = store.key(k); if (!key || !key.startsWith(CACHE)) continue; let c = null; try { c = JSON.parse(store.getItem(key)); } catch (e) { /* unreadable */ } out.push({ key, at: c && Number.isFinite(c.at) ? c.at : 0, exp: c && Number.isFinite(c.exp) ? c.exp : (c && c.at ? c.at + 15 * 60e3 : 0) }); }
    return out;
  }
  function cacheWrite(store, key, entry) {
    const text = JSON.stringify(entry);
    for (let attempt = 0; attempt < 6; attempt++) {
      try { store.setItem(key, text); return true; } catch (e) {
        const all = cacheEntries(store).filter((x) => x.key !== key); if (!all.length) return false;
        const expired = all.filter((x) => x.exp <= Date.now());
        const drop = expired.length && attempt === 0 ? expired : all.sort((a, b) => a.at - b.at).slice(0, Math.max(1, Math.ceil(all.length / 4)));
        drop.forEach((x) => { try { store.removeItem(x.key); } catch (e2) { /* none */ } });
      }
    }
    return false;
  }
  const copy = (json) => JSON.parse(JSON.stringify(json));
  /* The provider's Retry-After, honoured for the exact request it answered: after an HTTP 429 or 503 carrying a readable
     Retry-After, the same URL is not sent again in this tab until the wait has passed. Until then the answer is that
     failure itself, kept with its original retrieval time and the seconds still to wait, and marked as not sent. Other
     requests (another model, location or window) are unaffected, and nothing is waited for without the provider's own
     Retry-After (delta-seconds or an HTTP date; a missing or invalid value means no wait). It applies whether or not the
     request uses the forecast cache, so a refresh, a reload of the tab or an automatic retry cannot send it early.
     getJSON only sends GET requests without a body, so the method and the exact URL are the request's whole identity.
     Kept apart from the forecast cache (its own prefix), so it never displaces a forecast. */
  const WAIT = "ops_w:", waitKey = (url) => WAIT + "GET " + url;
  function waitRead(store, url) {
    let w = null; try { w = JSON.parse(store.getItem(waitKey(url)) || "null"); } catch (e) { w = null; }
    if (!w || !Number.isFinite(w.until)) return null;
    if (Date.now() >= w.until) { try { store.removeItem(waitKey(url)); } catch (e) { /* none */ } return null; }
    return w;
  }
  async function getJSON(url, cacheMin = 15, headers) {
    const key = CACHE + url, waits = storeOf(), store = cacheMin ? waits : null;
    if (store) {
      const c = cacheRead(store, key, cacheMin * 60e3);
      if (c) { if (c.json && typeof c.json === "object") { c.json.__retrievedAt = new Date(c.at).toISOString(); c.json.__fromCache = true; } return c.json; }
    }
    if (waits) {
      const w = waitRead(waits, url);
      if (w) return { ...w.json, retryAfter: Math.max(1, Math.ceil((w.until - Date.now()) / 1000)), __retrievedAt: new Date(w.at).toISOString(), __fromCache: false, __notSent: true, __waitUntil: new Date(w.until).toISOString() };
    }
    /* one provider request for identical requests in flight (cacheable requests only); every caller gets its own copy */
    const shareKey = cacheMin ? url + "|" + JSON.stringify(headers || null) : null;
    if (shareKey && inflight.has(shareKey)) { const r = await inflight.get(shareKey); return copy(r); }
    const run = (async () => {
      const ctl = new AbortController();
      const to = setTimeout(() => ctl.abort(), 20000);
      let res;
      try { res = await fetch(url, headers ? { signal: ctl.signal, headers } : { signal: ctl.signal }); }
      catch (e) { const err = new Error(e && e.name === "AbortError" ? "timed out" : `network error: ${(e && e.message) || e}`); err.timeout = !!(e && e.name === "AbortError"); throw err; }
      finally { clearTimeout(to); }
      let json = await res.json().catch(() => ({ error: true, reason: `HTTP ${res.status}` }));
      if (!json || typeof json !== "object") json = { error: !res.ok, reason: `HTTP ${res.status}` };
      if (!res.ok && !json.error) { json.error = true; json.reason = `HTTP ${res.status}`; }
      /* the provider's own status and retry guidance travel with a failure (Retry-After only where the provider exposes it) */
      if (!res.ok) { json.httpStatus = res.status; json.retryAfter = retryAfterSeconds(res.headers && res.headers.get ? res.headers.get("Retry-After") : null); }
      const at = Date.now();
      if (store && !json.error) cacheWrite(store, key, { at, exp: at + cacheMin * 60e3, json });
      if (waits && (res.status === 429 || res.status === 503) && json.retryAfter > 0) { try { waits.setItem(waitKey(url), JSON.stringify({ at, until: at + json.retryAfter * 1000, json: { error: true, reason: json.reason, httpStatus: json.httpStatus, retryAfter: json.retryAfter } })); } catch (e) { /* storage full: the wait is simply not remembered */ } }
      /* when this response was actually retrieved (the original time when served from the browser cache) */
      if (json && typeof json === "object") { json.__retrievedAt = new Date(at).toISOString(); json.__fromCache = false; }
      return json;
    })();
    if (!shareKey) return run;
    inflight.set(shareKey, run);
    try { return copy(await run); } finally { inflight.delete(shareKey); }
  }


  /* ---------- the last good forecast, kept as a backup ----------
     Every model answer that arrives fresh is also kept in this browser (localStorage, so it survives a reload) for the same
     request. If that request later fails (Open-Meteo overloaded, rate limited or unreachable), the kept answer stands in
     for up to BACKUP_MAX_H hours, marked __backup with its original retrieval time: it is never presented as current, and
     the page says which sources are backups and how old they are. Older than that, the source counts as missing and the
     NWS forecast is the fallback. Room is limited (BACKUP_BYTES); the oldest backups go first, and nothing else stored in
     the browser is touched. */
  const BACKUP = "ops_bk:", BACKUP_MAX_H = 12, BACKUP_KEEP_H = 16, BACKUP_BYTES = 3e6;
  const backupStore = () => { try { return root.localStorage || null; } catch (e) { return null; } };
  const backupKeys = (st) => { const out = []; try { for (let i = 0; i < st.length; i++) { const k = st.key(i); if (k && k.startsWith(BACKUP)) out.push(k); } } catch (e) { /* none */ } return out; };
  function backupSave(url, json) {
    const st = backupStore(); if (!st) return;
    const at = Date.parse(json.__retrievedAt) || Date.now(), body = {}; Object.keys(json).forEach((k) => { if (!k.startsWith("__")) body[k] = json[k]; });
    let val; try { val = JSON.stringify({ at, json: body }); } catch (e) { return; }
    if (val.length > BACKUP_BYTES / 2) return;
    const entries = backupKeys(st).filter((k) => k !== BACKUP + url).map((k) => { const v = st.getItem(k) || ""; let a = 0; try { a = JSON.parse(v).at || 0; } catch (e) { a = 0; } return { k, a, n: k.length + v.length }; }).sort((x, y) => x.a - y.a);
    let total = entries.reduce((t, e) => t + e.n, 0) + val.length;
    for (const e of entries) { if (e.a > Date.now() - BACKUP_KEEP_H * 3600e3 && total <= BACKUP_BYTES) continue; try { st.removeItem(e.k); } catch (x) { /* none */ } total -= e.n; }
    for (let i = 0; i < 6; i++) { try { st.setItem(BACKUP + url, val); return; } catch (e) { const old = backupKeys(st).filter((k) => k !== BACKUP + url).map((k) => { let a = 0; try { a = JSON.parse(st.getItem(k)).at || 0; } catch (x) { a = 0; } return { k, a }; }).sort((x, y) => x.a - y.a)[0]; if (!old) return; try { st.removeItem(old.k); } catch (x) { return; } } }
  }
  function backupFor(url, reason, status) {
    const st = backupStore(); if (!st) return null;
    let b = null; try { b = JSON.parse(st.getItem(BACKUP + url) || "null"); } catch (e) { b = null; }
    if (!b || !Number.isFinite(b.at) || !b.json || Date.now() - b.at > BACKUP_MAX_H * 3600e3) return null;
    return { ...b.json, __retrievedAt: new Date(b.at).toISOString(), __fromCache: true, __dropped: [], __backup: { at: b.at, reason: reason || "request failed", status: status || null } };
  }
  /* One model, one request. If Open-Meteo rejects a variable (or a whole pressure level) for
     this model, drop it and retry, so one unsupported field never sinks the whole model. */
  async function fetchModel(base, params, model, hourly, daily, loc, { backup = true } = {}) {
    // The native CVG feed is preferred when current; other locations keep their own API grid.
    if (RRFS.has(model) && Math.hypot((+loc.lat - 39.04456) * 111.2, (+loc.lon + 84.67229) * 86.4) <= 3) {
      try { return await loadDirectRrfs(model, params, loc); } catch (e) { /* try provider below */ }
    }
    let hv = hourly.slice(), dv = (daily || []).slice();
    const dropped = [];
    for (let attempt = 0; attempt < 8; attempt++) {
      const p = new URLSearchParams({ ...params, ...(RRFS.has(model) ? { cell_selection: "nearest", elevation: "nan" } : {}), latitude: loc.lat, longitude: loc.lon, timezone: "auto", models: model });
      /* ensemble fields in one fixed order, so pages that ask for the same fields share one cached response (an ensemble
         call costs Open-Meteo ~9–15 times a plain one; Winter and Model Blend used to fetch each ensemble twice) */
      const ens = /ensemble-api\./.test(base), order = (a) => (ens ? a.slice().sort() : a);
      if (hv.length) p.set("hourly", order(hv).join(","));
      if (dv.length) p.set("daily", order(dv).join(","));
      /* ensembles run every 6 to 12 hours: an hour-old copy is still the newest run, so they are kept for 60 minutes
         (deterministic models stay at 15); the retrieval time shown on the page is unchanged */
      const url = `${base}?${p.toString().replace(/%2C/g, ",")}`;
      let json; try { json = await getJSON(url); } catch (e) { const b = backup && backupFor(url, e.message); if (b) return b; throw e; }
      if (!json.error) {
        if (RRFS.has(model) && !S.hasData(json.hourly && json.hourly.temperature_2m)) {
          try { return await loadDirectRrfs(model, params, loc); } catch (e) { json.__rrfsUnavailable = e.message; }
        }
        if (backup && !json.__fromCache) backupSave(url, json);
        json.__dropped = dropped; return json;
      }
      const why = String(json.reason || "");
      const levels = [...why.matchAll(/(\d{3,4})\s*hPa/gi)].map((m) => `_${m[1]}hPa`);
      const bad = [...hv, ...dv].filter((v) => why.includes(v) || levels.some((l) => v.endsWith(l)));
      if (!bad.length || json.httpStatus >= 429) { const b = backup && backupFor(url, why || `HTTP ${json.httpStatus}`, json.httpStatus); if (b) return b; const err = new Error(why || "Request failed"); err.httpStatus = json.httpStatus || null; err.retryAfter = json.retryAfter ?? null; throw err; }
      dropped.push(...bad);
      hv = hv.filter((v) => !bad.includes(v)); dv = dv.filter((v) => !bad.includes(v));
    }
    throw new Error("Too many unsupported variables");
  }

  /* Pull named arrays out of a response, tolerating model-suffixed keys. */
  function pick(block, names) {
    const out = {};
    if (!block) return out;
    const keys = Object.keys(block);
    for (const n of names) {
      const k = keys.find((k) => k === n) || keys.find((k) => k.startsWith(n + "_") && !/_member\d+/.test(k));
      if (k) out[n] = block[k];
    }
    return out;
  }

  /* Heights always in meters. Open-Meteo returns geopotential height and freezing level in FEET
     whenever imperial units are requested (e.g. precipitation_unit=inch), so normalize here. */
  const LENGTH = /^(geopotential_height_|freezing_level_height)/;
  const unitOf = (j, v) => { const u = j.hourly_units || {}; const k = Object.keys(u).find((k) => k === v || k.startsWith(v + "_")); return k ? String(u[k]).toLowerCase() : ""; };
  function toMeters(v, arr, unit) {
    if (v === "visibility") {
      const factor = { m: 1, meter: 1, meters: 1, ft: .3048, feet: .3048, km: 1000, mi: 1609.344, mile: 1609.344, miles: 1609.344 }[unit];
      return (arr || []).map(x => factor && typeof x === "number" && Number.isFinite(x) && x >= 0 && x * factor <= 200000 ? x * factor : null);
    }
    if (!arr || !LENGTH.test(v)) return arr;
    if (unit === "ft" || unit === "feet") return arr.map((x) => (x == null ? null : x * 0.3048));
    return arr;
  }

  /* Real instants for the provider's labels (labelling detected per response), then true local
     labels in the location's time zone for everything shown. labels = what the provider sent. */
  function withAxis(d) {
    const inst = Core.time.instants(d.times, d.tz, d.offset);
    d.labels = d.times;
    d.ms = inst.ms;
    d.mode = inst.mode;
    d.consistent = inst.consistent;
    d.times = inst.ms.map((m) => Core.time.toLocal(m, d.tz));
    return d;
  }

  /* ---------- NWS point forecasts ---------- */
  const NWS_HEADERS = IN_NODE ? { "User-Agent": "(forecast-ops, github.com/WxMan33/forecast-ops)", Accept: "application/geo+json" } : { Accept: "application/geo+json" };
  /* Point -> office/grid mapping, cached for a week in the browser and refreshed after that. */
  async function nwsPoint(lat, lon) {
    const key = `ops_nwspt:${(+lat).toFixed(4)},${(+lon).toFixed(4)}`;
    let store = null; try { store = root.localStorage || null; } catch (e) { store = null; }
    if (store) { try { const c = JSON.parse(store.getItem(key) || "null"); if (c && Date.now() - c.at < 7 * 86400e3) return c.json; } catch (e) { /* none */ } }
    const j = await getJSON(`https://api.weather.gov/points/${(+lat).toFixed(4)},${(+lon).toFixed(4)}`, 0, NWS_HEADERS);
    if (j && j.properties && j.properties.forecastGridData && store) { try { store.setItem(key, JSON.stringify({ at: Date.now(), json: j })); } catch (e) { /* full */ } }
    return j;
  }
  /* Everything NWS for a point. Never throws: failures come back as {ok:false, reason} so model tools keep working. */
  async function loadNWS({ lat, lon }) {
    try {
      const pt = await nwsPoint(lat, lon), pp = pt && pt.properties;
      if (!pp || !pp.forecastGridData) return { ok: false, reason: pt && pt.status === 404 ? "Outside NWS coverage" : `NWS points lookup failed${pt && pt.detail ? `: ${pt.detail}` : ""}` };
      const [fc, fh, gr] = await Promise.allSettled([getJSON(pp.forecast + "?units=us", 15, NWS_HEADERS), getJSON(pp.forecastHourly + "?units=us", 15, NWS_HEADERS), getJSON(pp.forecastGridData, 15, NWS_HEADERS)]);
      const val = (r) => (r.status === "fulfilled" && r.value && r.value.properties && !r.value.error ? r.value : null);
      const parts = { forecast: val(fc), hourly: val(fh), grid: val(gr) };
      const status = Core.nws.status(parts, Date.now());
      const errors = Object.keys(parts).filter((k) => !parts[k]).map((k) => `${k} request failed`)
        .concat(Object.keys(parts).filter((k) => parts[k] && status.stale[k]).map((k) => `${k} is stale (updated ${status.ageH[k].toFixed(0)} h ago)`));
      /* stale parts are dropped, never shown as current */
      Object.keys(parts).forEach((k) => { if (parts[k] && status.stale[k]) parts[k] = null; });
      const ok = Object.values(parts).some(Boolean);
      return { ok, reason: ok ? "" : errors.join("; ") || "NWS unavailable", office: pp.gridId, gridX: pp.gridX, gridY: pp.gridY, tz: pp.timeZone,
        place: pp.relativeLocation && pp.relativeLocation.properties ? `${pp.relativeLocation.properties.city}, ${pp.relativeLocation.properties.state}` : "",
        parts, status, errors, periods: Core.nws.periods(parts.forecast), hourly: Core.nws.hourly(parts.hourly) };
    } catch (e) { return { ok: false, reason: `NWS unavailable (${e.message || e})` }; }
  }

  /* Deterministic models for a config spec. ids: which models to request (default: all in the spec).
     Returns {times, dtimes, tz, models: {id: {h, d, elev}}, status: {id: "ok"|"failed"|"empty"}, problems[]} */
  /* each requested model's raw outcome ({status:"fulfilled", value} or {status:"rejected", reason}) travels with the
     result (not enumerable, so it is never copied or serialized): a later retry of one model can rebuild from these
     in memory, on the same time axis, without asking the provider or the tab's cache for the others again */
  const keepOutcomes = (out, outcomes) => Object.defineProperty(out, "outcomes", { value: outcomes, enumerable: false });
  async function loadModels(spec, { lat, lon, days, ids, backup = true } = {}) {
    const list = spec.models.filter((m) => !ids || ids.includes(m.id));
    const params = { ...spec.params, forecast_days: days || spec.days };
    const res = await Promise.allSettled(list.map((m) => fetchModel(spec.base, params, m.id, [...spec.hourly, ...((spec.extraHourly || {})[m.id] || [])], spec.daily, { lat, lon }, { backup })));
    return buildModels(spec, Object.fromEntries(list.map((m, i) => [m.id, res[i]])));
  }
  /* outcomes: {modelId: settled result}; models are taken in the spec's order, whatever order the outcomes arrived in */
  /* a backup stands in: the page names it, with the time it was retrieved and its age */
  function backupNote(m, bk) { const ageH = Math.max(0, (Date.now() - bk.at) / 3600e3);
    return `Backup · ${m.name}: ${bk.status ? `Open-Meteo answered HTTP ${bk.status}` : String(bk.reason || "request failed").replace(/^HTTP \d+$/, "Open-Meteo $&")}; using its forecast retrieved ${new Date(bk.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} (${ageH < 1 ? "under 1 h" : `${Math.round(ageH)} h`} old)`; }
  function buildModels(spec, outcomes) {
    const list = spec.models.filter((m) => outcomes[m.id]), res = list.map((m) => outcomes[m.id]);
    const status = {}, problems = [], ok = [], failures = {};
    res.forEach((r, i) => {
      const m = list[i];
      if (r.status !== "fulfilled") { status[m.id] = "failed"; failures[m.id] = { status: r.reason && r.reason.httpStatus || null, retryAfter: r.reason && r.reason.retryAfter != null ? r.reason.retryAfter : null, error: failureText(r.reason) }; problems.push(`${m.name}: request failed (${failureText(r.reason)})`); return; }
      const names = [...spec.hourly, ...((spec.extraHourly || {})[m.id] || [])];
      const h = pick(r.value.hourly, names), d = pick(r.value.daily, spec.daily || []);
      const absentMinimum = (m.minimumFields || []).filter(v => !S.hasData(h[v]));
      if (absentMinimum.length) { status[m.id] = "empty"; problems.push(`${m.name}: unavailable for ${spec.id}, missing ${absentMinimum.join(", ")}`); return; }
      if (!spec.require.some((v) => S.hasData(h[v]))) { status[m.id] = "empty"; problems.push(`${m.name}: no coverage at this point`); return; }
      const missing = spec.require.filter((v) => !S.hasData(h[v]));
      if (missing.length) problems.push(`${m.name}: no ${missing.join(", ")}`);
      status[m.id] = "ok";
      if (r.value.__backup) problems.push(backupNote(m, r.value.__backup));
      ok.push({ m, j: r.value, h, d, names });
    });
    const waits = Object.values(failures).map((f) => f.retryAfter).filter((x) => x != null);
    if (!ok.length) return keepOutcomes({ times: [], dtimes: [], tz: null, models: {}, status, problems, failures, retryAfter: waits.length ? Math.max(...waits) : null, empty: true }, outcomes);
    const master = ok.reduce((a, b) => (b.j.hourly.time.length > a.j.hourly.time.length ? b : a)).j;
    const times = master.hourly.time, dtimes = (master.daily && master.daily.time) || [];
    const models = {};
    ok.forEach(({ m, j, h, d, names }) => {
      const hh = {}, dd = {};
      names.forEach((v) => (hh[v] = S.align(times, j.hourly.time, toMeters(v, h[v], unitOf(j, v)))));
      (spec.daily || []).forEach((v) => (dd[v] = j.daily ? S.align(dtimes, j.daily.time, d[v]) : dtimes.map(() => null)));
      models[m.id] = { h: hh, d: dd, elev: j.elevation ?? null, provenance: j.__rrfs || null, retrievedAt: j.__retrievedAt || null, fromCache: !!j.__fromCache, backupAt: j.__backup ? j.__backup.at : null };
    });
    return keepOutcomes(withAxis({ times, dtimes, tz: master.timezone, offset: master.utc_offset_seconds, models, status, problems, failures }), outcomes);
  }

  /* Ensembles for a config spec. Returns {times, tz, ens: {id: {var: [member arrays]}}, status, problems} */
  async function loadEnsemble(spec, { lat, lon, days, ids, backup = true } = {}) {
    const list = spec.models.filter((m) => !ids || ids.includes(m.id));
    const params = { ...spec.params, forecast_days: days || spec.days };
    const res = await Promise.allSettled(list.map((m) => fetchModel(spec.base, params, m.id, spec.hourly, null, { lat, lon }, { backup })));
    return buildEnsemble(spec, Object.fromEntries(list.map((m, i) => [m.id, res[i]])));
  }
  function buildEnsemble(spec, outcomes) {
    const list = spec.models.filter((m) => outcomes[m.id]), res = list.map((m) => outcomes[m.id]);
    const status = {}, problems = [], ok = [], failures = {};
    // Keep empty member arrays in their slots. Filtering each variable independently can shift
    // member identities and attach one member's snow to another member's temperature.
    const members = (block, v) => Object.keys(block || {}).filter((k) => (k === v || k.startsWith(v + "_")) && Array.isArray(block[k])).sort((a,b) => a.localeCompare(b)).map((k) => block[k]);
    res.forEach((r, i) => {
      const m = list[i];
      if (r.status !== "fulfilled") { status[m.id] = "failed"; failures[m.id] = { status: r.reason && r.reason.httpStatus || null, retryAfter: r.reason && r.reason.retryAfter != null ? r.reason.retryAfter : null, error: failureText(r.reason) }; problems.push(`${m.name}: unavailable (${failureText(r.reason)})`); return; }
      const byVar = {}; spec.hourly.forEach((v) => (byVar[v] = members(r.value.hourly, v)));
      if (!byVar[spec.require[0]].some(S.hasData)) { status[m.id] = "empty"; problems.push(`${m.name}: no members here`); return; }
      status[m.id] = "ok";
      if (r.value.__backup) problems.push(backupNote(m, r.value.__backup));
      ok.push({ m, j: r.value, byVar });
    });
    if (!ok.length) return keepOutcomes({ times: [], tz: null, ens: {}, status, problems, failures, empty: true }, outcomes);
    const master = ok.reduce((a, b) => (b.j.hourly.time.length > a.j.hourly.time.length ? b : a)).j;
    const times = master.hourly.time, ens = {};
    ok.forEach(({ m, j, byVar }) => { ens[m.id] = {}; Object.keys(byVar).forEach((v) => (ens[m.id][v] = byVar[v].map((a) => S.align(times, j.hourly.time, a)))); });
    return keepOutcomes(withAxis({ times, tz: master.timezone, offset: master.utc_offset_seconds, ens, status, problems, failures, sourceProvenance: Object.fromEntries(ok.filter(x => x.j.__rrfs).map(x => [x.m.id, x.j.__rrfs])),
      retrieved: Object.fromEntries(ok.map(x => [x.m.id, { at: x.j.__retrievedAt || null, fromCache: !!x.j.__fromCache }])) }), outcomes);
  }

  /* Open-Meteo's own run metadata for a model (static/meta.json). This is PROVIDER-REPORTED: the latest
     run Open-Meteo says it has, not a statement about which run produced a given forecast response. */
  /* A metadata lookup that failed is not asked again for 10 minutes (this tab, or this process): the page still says the run
     time is unknown, but every page load no longer repeats a dozen failing requests against the provider's budget. */
  const metaFailed = new Map(), META_RETRY_MS = 10 * 60e3;
  const metaFailKey = (metaId) => "ops_meta_fail:" + metaId;
  function metaFailure(metaId) {
    let f = metaFailed.get(metaId);
    if (!f) { try { const c = root.sessionStorage && JSON.parse(root.sessionStorage.getItem(metaFailKey(metaId)) || "null"); if (c) f = c; } catch (e) { /* no storage */ } }
    return f && Date.now() - f.at < META_RETRY_MS ? f : null;
  }
  function noteMetaFailure(metaId, error) {
    const f = { at: Date.now(), error }; metaFailed.set(metaId, f);
    try { if (root.sessionStorage) root.sessionStorage.setItem(metaFailKey(metaId), JSON.stringify(f)); } catch (e) { /* full */ }
  }
  async function loadModelMeta(metaIds) {
    const out = {};
    await Promise.all(Object.entries(metaIds).map(async ([id, metaId]) => {
      const recent = metaFailure(metaId);
      if (recent) { out[id] = { error: `${recent.error} (recently unavailable; not asked again yet)` }; return; }
      try {
        const j = await getJSON(`https://api.open-meteo.com/data/${metaId}/static/meta.json`, 15);
        if (j.error || !Number.isFinite(j.last_run_initialisation_time)) { out[id] = { error: j.reason || "no metadata" }; noteMetaFailure(metaId, out[id].error); return; }
        metaFailed.delete(metaId); try { if (root.sessionStorage) root.sessionStorage.removeItem(metaFailKey(metaId)); } catch (e) { /* none */ } // recovered
        out[id] = { metaId, lastRunInit: new Date(j.last_run_initialisation_time * 1000).toISOString(), lastRunAvailable: Number.isFinite(j.last_run_availability_time) ? new Date(j.last_run_availability_time * 1000).toISOString() : null,
          updateIntervalH: Number.isFinite(j.update_interval_seconds) ? j.update_interval_seconds / 3600 : null, retrievedAt: j.__retrievedAt || null };
      } catch (e) { out[id] = { error: String(e.message || e) }; noteMetaFailure(metaId, out[id].error); }
    }));
    return out;
  }
  const OpsData = { getJSON, retryAfterSeconds, loadModelMeta, fetchModel, pick, loadModels, buildModels, loadEnsemble, buildEnsemble, toMeters, loadNWS, withAxis, directRrfsResponse, loadDirectRrfs };
  if (typeof module !== "undefined" && module.exports) module.exports = OpsData;
  root.OpsData = OpsData;
})(typeof self !== "undefined" ? self : globalThis);

