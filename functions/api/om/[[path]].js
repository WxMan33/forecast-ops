/* Forecast Ops Open-Meteo relay: a Cloudflare Pages Function (branch preview only; nothing on the live site uses it).

   Why: the free Open-Meteo API is non-commercial only (https://open-meteo.com/en/terms). A paid plan gives a commercial
   licence and an API key for the customer endpoint (https://open-meteo.com/en/pricing). The key must never reach the
   page, so the page asks this relay and the relay adds the key on the server:
     GET /api/om/forecast?<params>        -> customer-api.open-meteo.com/v1/forecast
     GET /api/om/ensemble?<params>        -> customer-ensemble-api.open-meteo.com/v1/ensemble   (Professional plan)
     GET /api/om/geocoding?<params>       -> customer-geocoding-api.open-meteo.com/v1/search
     GET /api/om/meta/<model id>          -> customer-api.open-meteo.com/data/<model id>/static/meta.json
   The ensemble, geocoding and meta addresses follow the customer-api pattern; confirm them with the key before any live use.

   Rules:
   - The key comes only from the environment secret OPEN_METEO_API_KEY. Without it the relay answers 503 and NEVER falls back
     to the free API, so nothing commercial can quietly run on free terms.
   - Only the listed paths and the parameters the site sends are forwarded; a client "apikey" (or anything else) is refused.
   - The key is never echoed: not in an answer, an error or a header. Cache keys are built from the request without it.
   - Open-Meteo's own 400 answers ({"error":true,"reason":…}) pass through unchanged (the page drops an unsupported
     variable and retries on them); 429 passes through with Retry-After; other failures are 502 with a JSON reason.
   - Successful answers are cached briefly (forecast and ensemble 5 min, meta 10 min, geocoding 1 day); failures never.
     Two layers: memory in this isolate (capped at 20 MB, nothing over 4 MB kept), then Cloudflare's Cache API
     (caches.default, shared by the isolates in one data centre), so repeats don't reach the paid quota. A Function's
     response headers alone (s-maxage) don't put it in the edge cache; the Cache API does. Cloudflare applies Cache API
     writes on a custom domain; on a *.pages.dev preview they may have no effect, so there only memory helps.
     Edge entries are keyed by the key-free upstream address and hold no CORS header (added per request).
   - Coordinates may be a comma list (Blend's 3 airport points, the 9-point Broadcast PoP): up to 12 points, the same
     count for latitude and longitude, each in range; they are rounded to 4 decimals (about 11 m) for the cache and upstream.
   - Per-client limit: about 240 requests a minute per IP and isolate (one Event Manager load makes ~46), then 429 with Retry-After. This is best effort only
     (each isolate counts on its own). Before the key is set, the owner's account settings must add the real limits: a
     Cloudflare rate-limiting rule on /api/om/* per IP, and a monthly usage cap on the Open-Meteo plan. */

const HOSTS = {
  forecast: "https://customer-api.open-meteo.com/v1/forecast",
  ensemble: "https://customer-ensemble-api.open-meteo.com/v1/ensemble",
  geocoding: "https://customer-geocoding-api.open-meteo.com/v1/search",
  meta: (id) => "https://customer-api.open-meteo.com/data/" + id + "/static/meta.json",
};
const WX = ["latitude", "longitude", "models", "timezone", "hourly", "daily", "current", "forecast_days", "past_days", "forecast_hours",
  "temperature_unit", "wind_speed_unit", "precipitation_unit", "cell_selection", "elevation", "timeformat"];
const PARAMS = { forecast: new Set(WX), ensemble: new Set(WX), geocoding: new Set(["name", "count", "language", "format", "countryCode"]) };
const TTL_S = { forecast: 300, ensemble: 300, meta: 600, geocoding: 86400 };
const ORIGINS = [/^https:\/\/wxman33\.github\.io$/, /^https:\/\/([a-z0-9-]+\.)?forecast-ops-beta\.pages\.dev$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];
const EXPOSE = "X-Upstream-Fetched-At, X-Upstream-Status, X-Forecast-Ops-Cache, Retry-After";
const memory = new Map(), CACHE_MAX_BYTES = 20e6, ENTRY_MAX_BYTES = 4e6, MAX_POINTS = 12;
let cacheBytes = 0;
const RATE = { perMin: 240 }, buckets = new Map();
/* one coordinate list: numbers in range, at most MAX_POINTS, rounded to 4 decimals; null when invalid */
function coords(v, lim) {
  const parts = String(v == null ? "" : v).split(",");
  if (!parts.length || parts.length > MAX_POINTS) return null;
  const out = [];
  for (const x of parts) { if (!/^-?\d{1,3}(\.\d+)?$/.test(x)) return null; const n = Number(x); if (Math.abs(n) > lim) return null; out.push(String(Math.round(n * 1e4) / 1e4)); }
  return out;
}
function remember(target, body, at) {
  const size = body.length * 2; if (size > ENTRY_MAX_BYTES) return;
  const old = memory.get(target); if (old) { cacheBytes -= old.size; memory.delete(target); }
  memory.set(target, { body, at, size }); cacheBytes += size;
  while (cacheBytes > CACHE_MAX_BYTES && memory.size) { const [k, v] = memory.entries().next().value; memory.delete(k); cacheBytes -= v.size; }
}
/* true when this client may make one more request now (a token bucket per IP, refilled per minute) */
function allow(ip, now) {
  const b = buckets.get(ip) || { tokens: RATE.perMin, at: now };
  b.tokens = Math.min(RATE.perMin, b.tokens + ((now - b.at) / 60000) * RATE.perMin); b.at = now;
  if (b.tokens < 1) { buckets.set(ip, b); return false; }
  b.tokens -= 1; buckets.set(ip, b);
  if (buckets.size > 10000) buckets.delete(buckets.keys().next().value);
  return true;
}

/* the upstream address WITHOUT the key, or null for anything not forwarded */
export function route(url) {
  const p = url.pathname.replace(/^\/api\/om/, ""), keys = [...url.searchParams.keys()];
  let m = /^\/meta\/([a-z0-9_]{2,60})$/.exec(p);
  if (m) return keys.length ? null : { kind: "meta", target: HOSTS.meta(m[1]) };
  m = /^\/(forecast|ensemble|geocoding)$/.exec(p);
  if (!m || !keys.length || new Set(keys).size !== keys.length || keys.some((k) => !PARAMS[m[1]].has(k))) return null;
  const params = new URLSearchParams(url.searchParams);
  if (m[1] !== "geocoding") {
    const lat = coords(params.get("latitude"), 90), lon = coords(params.get("longitude"), 180);
    if (!lat || !lon || lat.length !== lon.length) return null;
    params.set("latitude", lat.join(",")); params.set("longitude", lon.join(","));
  }
  const q = new URLSearchParams([...params].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return { kind: m[1], target: HOSTS[m[1]] + "?" + q.toString() };
}
function cors(request) { const o = request.headers.get("Origin"); return o && ORIGINS.some((r) => r.test(o)) ? { "Access-Control-Allow-Origin": o, Vary: "Origin" } : { Vary: "Origin" }; }
const json = (status, obj, head) => new Response(JSON.stringify(obj), { status, headers: { ...head, "Content-Type": "application/json" } });
const withKey = (target, key) => target + (target.includes("?") ? "&" : "?") + "apikey=" + encodeURIComponent(key);

/* the edge cache: caches.default where the runtime has it (the harness may pass its own) */
const edgeOf = (t) => t.CACHE || (typeof caches !== "undefined" && caches.default) || null;
const edgeKey = (url, target) => new Request(url.origin + "/api/om/__edge?u=" + encodeURIComponent(target));

export async function handle(request, env = {}, ctx = null) {
  // test hooks (upstream hosts, clock, timeout) are honoured only from the local harness, which passes a boolean Pages cannot set
  const t = env.__harness === true ? env : {};
  const url = new URL(request.url), head = { ...cors(request), "Access-Control-Expose-Headers": EXPOSE, "Cache-Control": "no-store" };
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...head, "Access-Control-Allow-Methods": "GET", "Access-Control-Max-Age": "86400" } });
  if (request.method !== "GET") return json(405, { error: "GET only" }, head);
  const r = route(url);
  if (!r) return json(404, { error: "not a Forecast Ops Open-Meteo request" }, head);
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (!allow(ip, t.NOW ? t.NOW() : Date.now())) return json(429, { error: true, reason: "Too many requests from this address" }, { ...head, "Retry-After": "60" });
  const key = env.OPEN_METEO_API_KEY;
  if (!key) return json(503, { error: "commercial Open-Meteo key not configured; the free API is never used here" }, head);
  const target = t.UPSTREAM ? r.target.replace(/^https:\/\/[^/]+/, t.UPSTREAM) : r.target, now = t.NOW ? t.NOW() : Date.now(), ttl = TTL_S[r.kind] * 1000;
  const hit = memory.get(target);
  if (hit && now - hit.at < ttl) return send(hit.body, hit.at, "HIT", head);
  const edge = edgeOf(t), ek = edge ? edgeKey(url, r.target) : null;
  if (edge) {
    try {
      const e = await edge.match(ek);
      if (e && e.ok) { const b = await e.text(), at = Date.parse(e.headers.get("X-Upstream-Fetched-At")) || now; if (now - at < ttl) { remember(target, b, at); return send(b, at, "EDGE", head); } }
    } catch (err) { /* the edge cache is an optimisation only */ }
  }
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), t.TIMEOUT_MS || 20000);
  let res, body;
  try { res = await fetch(withKey(target, key), { headers: { Accept: "application/json" }, signal: ctl.signal }); body = await res.text(); }
  catch (e) { return json(502, { error: ctl.signal.aborted ? "Open-Meteo did not answer in time" : "Open-Meteo request failed" }, head); }
  finally { clearTimeout(timer); }
  const up = { ...head, "X-Upstream-Status": String(res.status) };
  let parsed = null; try { parsed = JSON.parse(body); } catch (e) { /* checked below */ }
  if (res.status === 400 && parsed && parsed.error) return json(400, { error: true, reason: String(parsed.reason || "").split(key).join("[key]") }, up);
  if (res.status === 429) return json(429, { error: true, reason: "Open-Meteo is limiting requests" }, { ...up, "Retry-After": res.headers.get("Retry-After") || "60" });
  if (!res.ok) return json(502, { error: "Open-Meteo answered HTTP " + res.status }, up);
  if (!parsed || typeof parsed !== "object" || parsed.error) return json(502, { error: "Open-Meteo answer was not usable JSON" }, up);
  const at = t.NOW ? t.NOW() : Date.now();
  remember(target, body, at);
  if (edge) {
    const put = edge.put(ek, new Response(body, { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${TTL_S[r.kind]}`, "X-Upstream-Fetched-At": new Date(at).toISOString() } })).catch(() => {});
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(put); else await put;
  }
  return send(body, at, "MISS", up);
}
/* the page keeps its own short cache; the browser is told not to keep a copy (the relay's caches handle repeats) */
function send(body, at, cache, head) {
  return new Response(body, { status: 200, headers: { ...head, "Cache-Control": "no-cache", "Content-Type": "application/json", "X-Upstream-Fetched-At": new Date(at).toISOString(), "X-Forecast-Ops-Cache": cache } });
}
export const __test = { reset() { memory.clear(); cacheBytes = 0; buckets.clear(); }, cacheBytes: () => cacheBytes, size: () => memory.size, RATE };
export async function onRequest(context) { return handle(context.request, context.env || {}, context); }
