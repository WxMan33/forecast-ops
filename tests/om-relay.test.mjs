/* The Open-Meteo relay (functions/api/om) with a mocked upstream and sample answers: the key is added on the server and
   never echoed, no key means 503 and never the free API, only the site's own paths and parameters are forwarded,
   Open-Meteo's 400 reasons pass through (the page retries without the unsupported variable), failures are not cached.
   And the page side (OpsData.omUrl): addresses are unchanged unless the preview asks for the relay.
   Run: node tests/om-relay.test.mjs */
import assert from "node:assert";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const om = await import(pathToFileURL(path.join(ROOT, "functions/api/om/[[path]].js")).href);
let n = 0; const ok = async (name, fn) => { await fn(); n++; console.log("ok -", name); };
const KEY = "sample-key-not-real", SAMPLE = { latitude: 39.1, longitude: -84.5, hourly: { time: ["2026-12-27T00:00"], temperature_2m: [41.2] } };
let clock = Date.parse("2026-12-26T18:00:00Z"), answer = () => new Response(JSON.stringify(SAMPLE), { status: 200 }); const sent = [];
globalThis.fetch = async (url) => { sent.push(String(url)); return answer(String(url)); };
const env = { __harness: true, NOW: () => clock, UPSTREAM: "https://upstream.test", TIMEOUT_MS: 300, OPEN_METEO_API_KEY: KEY };
const Q = "latitude=39.1&longitude=-84.5&hourly=temperature_2m&models=gfs_seamless&timezone=auto&forecast_days=7&temperature_unit=fahrenheit";
const get = (p, e = env, origin = "https://claude-em-january-beta.forecast-ops-beta.pages.dev") => om.handle(new Request("https://x.test" + p, { headers: { Origin: origin } }), e);
const text = async (r) => { const b = await r.text(); return b + JSON.stringify([...r.headers]); };

await ok("forecast: forwarded to the customer endpoint with the key added on the server; the answer and headers never carry the key", async () => {
  const r = await get("/api/om/forecast?" + Q); assert.strictEqual(r.status, 200);
  const last = sent.at(-1); assert.ok(last.startsWith("https://upstream.test/v1/forecast?") && last.endsWith("&apikey=" + KEY), last);
  assert.ok(!(await text(r)).includes(KEY)); assert.strictEqual(r.headers.get("Access-Control-Allow-Origin"), "https://claude-em-january-beta.forecast-ops-beta.pages.dev");
  assert.strictEqual(om.route(new URL("https://x.test/api/om/forecast?" + Q)).target.split("?")[0], "https://customer-api.open-meteo.com/v1/forecast");
});
await ok("ensemble, geocoding and model metadata map to their customer addresses; meta takes no parameters", async () => {
  const t = (p) => (om.route(new URL("https://x.test" + p)) || {}).target;
  assert.ok(t("/api/om/ensemble?" + Q).startsWith("https://customer-ensemble-api.open-meteo.com/v1/ensemble?"));
  assert.ok(t("/api/om/geocoding?name=Columbus&count=10&language=en&format=json").startsWith("https://customer-geocoding-api.open-meteo.com/v1/search?"));
  assert.strictEqual(t("/api/om/meta/ncep_hrrr_conus"), "https://customer-api.open-meteo.com/data/ncep_hrrr_conus/static/meta.json");
  assert.strictEqual(t("/api/om/meta/ncep_hrrr_conus?x=1"), undefined);
});
await ok("no key configured: 503, and nothing is sent anywhere (never the free API)", async () => {
  const before = sent.length, { OPEN_METEO_API_KEY, ...noKey } = env;
  const r = await get("/api/om/forecast?" + Q, noKey); assert.strictEqual(r.status, 503); assert.match((await r.json()).error, /never used/);
  assert.strictEqual(sent.length, before);
});
await ok("refused (404, nothing sent): a client apikey, unknown parameters or paths, repeated parameters, bad coordinates, the bare endpoint", async () => {
  const before = sent.length;
  for (const p of ["/api/om/forecast?" + Q + "&apikey=stolen", "/api/om/forecast?" + Q + "&foo=1", "/api/om/archive?" + Q, "/api/om/forecast?" + Q + "&latitude=1",
    "/api/om/forecast?latitude=abc&longitude=-84.5&hourly=temperature_2m", "/api/om/forecast", "/api/om/meta/../../v1/forecast", "/api/om/geocoding?name=x&latitude=1"])
    assert.strictEqual((await get(p)).status, 404, p);
  assert.strictEqual(sent.length, before);
  assert.strictEqual((await om.handle(new Request("https://x.test/api/om/forecast?" + Q, { method: "POST" }), env)).status, 405);
});
await ok("cache: a repeat within 5 minutes is a HIT with the original fetch time; after 5 minutes it is fetched again", async () => {
  const p = "/api/om/forecast?" + Q.replace("39.1", "39.2"), before = sent.length;
  const a = await get(p); const b = await get(p);
  assert.strictEqual(a.headers.get("X-Forecast-Ops-Cache"), "MISS"); assert.strictEqual(b.headers.get("X-Forecast-Ops-Cache"), "HIT");
  assert.strictEqual(b.headers.get("X-Upstream-Fetched-At"), a.headers.get("X-Upstream-Fetched-At")); assert.strictEqual(sent.length, before + 1);
  clock += 301e3; assert.strictEqual((await get(p)).headers.get("X-Forecast-Ops-Cache"), "MISS"); assert.strictEqual(sent.length, before + 2);
});
await ok("parameter order does not split the cache (the target is built from sorted parameters)", async () => {
  const a = om.route(new URL("https://x.test/api/om/forecast?latitude=1&longitude=2&hourly=x")).target, b = om.route(new URL("https://x.test/api/om/forecast?hourly=x&longitude=2&latitude=1")).target;
  assert.strictEqual(a, b);
});
await ok("Open-Meteo 400 reasons pass through unchanged; 429 keeps Retry-After; 5xx, timeouts and non-JSON are 502 and never cached", async () => {
  const p = "/api/om/forecast?" + Q.replace("39.1", "39.3");
  answer = () => new Response(JSON.stringify({ error: true, reason: "Cannot initialize WeatherVariable from invalid String value cape_500hPa" }), { status: 400 });
  let r = await get(p); assert.strictEqual(r.status, 400); assert.match((await r.json()).reason, /cape_500hPa/);
  answer = () => new Response("{}", { status: 429, headers: { "Retry-After": "42" } }); r = await get(p); assert.strictEqual(r.status, 429); assert.strictEqual(r.headers.get("Retry-After"), "42");
  answer = () => new Response("down", { status: 503 }); r = await get(p); assert.strictEqual(r.status, 502); assert.ok(!(await text(r)).includes(KEY));
  answer = () => new Response("<html>", { status: 200 }); assert.strictEqual((await get(p)).status, 502);
  answer = () => new Promise((_, rej) => setTimeout(() => rej(new Error("x")), 1000)); r = await get(p); assert.strictEqual(r.status, 502); assert.match((await r.json()).error, /in time|failed/);
  answer = () => new Response(JSON.stringify(SAMPLE), { status: 200 }); r = await get(p); assert.strictEqual(r.status, 200); assert.strictEqual(r.headers.get("X-Forecast-Ops-Cache"), "MISS");
});
await ok("CORS: only the site's origins get Access-Control-Allow-Origin", async () => {
  assert.strictEqual((await get("/api/om/meta/dwd_icon", env, "https://evil.example")).headers.get("Access-Control-Allow-Origin"), null);
  assert.strictEqual((await get("/api/om/meta/dwd_icon", env, "https://wxman33.github.io")).headers.get("Access-Control-Allow-Origin"), "https://wxman33.github.io");
});
await ok("page side: OpsData.omUrl leaves every address unchanged by default (no relay outside a preview that asks for it)", async () => {
  const D = createRequire(import.meta.url)(path.join(ROOT, "assets/ops-data.js"));
  for (const u of ["https://api.open-meteo.com/v1/forecast?" + Q, "https://ensemble-api.open-meteo.com/v1/ensemble?" + Q, "https://geocoding-api.open-meteo.com/v1/search?name=x", "https://api.open-meteo.com/data/dwd_icon/static/meta.json"])
    assert.strictEqual(D.omUrl(u), u);
});
console.log(n + " passed");
