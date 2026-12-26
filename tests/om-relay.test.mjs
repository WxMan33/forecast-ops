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
await ok("multi-point requests (Blend airport visibility: 3 points; Broadcast PoP: 9) route; counts must match, at most 12, each in range", async () => {
  om.__test.reset();
  const t = (lat, lon) => (om.route(new URL(`https://x.test/api/om/ensemble?latitude=${lat}&longitude=${lon}&hourly=precipitation`)) || {}).target;
  assert.ok(t("39.10583,39.36121,39.531", "-84.66222,-84.52417,-84.22").includes("latitude=39.1058%2C39.3612%2C39.531"));
  const nine = Array.from({ length: 9 }, (_, i) => 39 + i / 10), nineLon = nine.map(() => -84.5);
  assert.ok(t(nine.join(","), nineLon.join(",")));
  assert.strictEqual(t("39.1,39.2", "-84.5"), undefined, "counts differ");
  assert.strictEqual(t(Array(13).fill(39).join(","), Array(13).fill(-84).join(",")), undefined, "more than 12 points");
  assert.strictEqual(t("91", "0"), undefined, "latitude out of range"); assert.strictEqual(t("0", "181"), undefined, "longitude out of range");
  assert.strictEqual(t("39.1,", "-84.5,-84.6"), undefined, "empty item");
});
await ok("coordinates are rounded to 4 decimals instead of refused, so a GPS fix works and shares the cache", async () => {
  const a = om.route(new URL("https://x.test/api/om/forecast?latitude=39.1058345678&longitude=-84.5123456&hourly=x")).target;
  const b = om.route(new URL("https://x.test/api/om/forecast?latitude=39.1058&longitude=-84.5123&hourly=x")).target;
  assert.ok(a && a === b, a);
});
await ok("a 400 reason that ever contained the key is scrubbed", async () => {
  om.__test.reset();
  answer = () => new Response(JSON.stringify({ error: true, reason: "bad request for apikey=" + KEY }), { status: 400 });
  const r = await get("/api/om/forecast?" + Q.replace("39.1", "39.4")), b = await r.json();
  assert.strictEqual(r.status, 400); assert.ok(!JSON.stringify(b).includes(KEY) && /\[key\]/.test(b.reason), b.reason);
  answer = () => new Response(JSON.stringify(SAMPLE), { status: 200 });
});
await ok("the memory cache is capped by size: 20 MB in total, nothing over 4 MB kept", async () => {
  om.__test.reset();
  const big = JSON.stringify({ ...SAMPLE, pad: "x".repeat(1.4e6) }); // about 2.8 MB counted (2 bytes per character)
  answer = () => new Response(big, { status: 200 });
  for (let i = 0; i < 12; i++) assert.strictEqual((await get("/api/om/forecast?" + Q.replace("39.1", "40." + (10 + i)))).status, 200);
  assert.ok(om.__test.cacheBytes() <= 20e6 && om.__test.size() <= 7, om.__test.cacheBytes() + " bytes, " + om.__test.size() + " entries");
  const huge = JSON.stringify({ ...SAMPLE, pad: "x".repeat(2.5e6) }); answer = () => new Response(huge, { status: 200 });
  const p = "/api/om/forecast?" + Q.replace("39.1", "41.5"); await get(p);
  assert.strictEqual((await get(p)).headers.get("X-Forecast-Ops-Cache"), "MISS", "a body over 4 MB is not kept");
  answer = () => new Response(JSON.stringify(SAMPLE), { status: 200 }); om.__test.reset();
});
await ok("per-client limit: past 240 a minute from one address, 429 with Retry-After and nothing sent; another address and a minute later are fine", async () => {
  om.__test.reset();
  const ip = (a) => om.handle(new Request("https://x.test/api/om/meta/dwd_icon", { headers: { "CF-Connecting-IP": a } }), env);
  for (let i = 0; i < om.__test.RATE.perMin; i++) assert.strictEqual((await ip("203.0.113.9")).status, 200);
  const before = sent.length, r = await ip("203.0.113.9");
  assert.strictEqual(r.status, 429); assert.strictEqual(r.headers.get("Retry-After"), "60"); assert.strictEqual(sent.length, before);
  assert.strictEqual((await ip("198.51.100.7")).status, 200);
  clock += 60e3; assert.strictEqual((await ip("203.0.113.9")).status, 200);
  om.__test.reset();
});
await ok("edge cache (Cloudflare Cache API): a repeat from another isolate is served without the upstream; keyed without the key, no CORS stored, TTL kept", async () => {
  om.__test.reset();
  const store = new Map(), puts = [], waits = [];
  const CACHE = { async match(req) { const e = store.get(req.url); return e ? new Response(e.body, { headers: e.headers }) : undefined; },
    async put(req, res) { puts.push({ url: req.url, headers: Object.fromEntries(res.headers) }); store.set(req.url, { body: await res.text(), headers: Object.fromEntries(res.headers) }); } };
  const e2 = { ...env, CACHE }, q = "/api/om/forecast?" + Q.replace("39.1", "43.1"), before = sent.length;
  const first = await om.handle(new Request("https://x.test" + q, { headers: { Origin: "https://wxman33.github.io" } }), e2, { waitUntil: (pr) => waits.push(pr) });
  await Promise.all(waits);
  assert.strictEqual(first.headers.get("X-Forecast-Ops-Cache"), "MISS"); assert.strictEqual(sent.length, before + 1); assert.strictEqual(puts.length, 1);
  assert.ok(!puts[0].url.includes(KEY) && !puts[0].url.includes("apikey"), "edge key carries no key: " + puts[0].url);
  assert.strictEqual(puts[0].headers["cache-control"], "public, max-age=300"); assert.ok(!("access-control-allow-origin" in puts[0].headers), "no CORS header stored");
  assert.ok(!JSON.stringify(puts[0]).includes(KEY));
  om.__test.reset(); // a different isolate: empty memory, same data centre
  const again = await get(q, e2);
  assert.strictEqual(again.headers.get("X-Forecast-Ops-Cache"), "EDGE"); assert.strictEqual(sent.length, before + 1, "no second upstream request");
  assert.strictEqual(again.headers.get("Access-Control-Allow-Origin"), "https://claude-em-january-beta.forecast-ops-beta.pages.dev", "CORS added for this caller");
  assert.deepStrictEqual(JSON.parse(await again.text()), SAMPLE);
  om.__test.reset(); clock += 301e3; // past the forecast TTL: the edge copy is stale, so the upstream is asked
  assert.strictEqual((await get(q, e2)).headers.get("X-Forecast-Ops-Cache"), "MISS"); assert.strictEqual(sent.length, before + 2);
  const failing = answer; answer = () => new Response("oops", { status: 500 }); const n0 = puts.length;
  assert.strictEqual((await get(q.replace("43.1", "44.1"), e2)).status, 502); assert.strictEqual(puts.length, n0, "failures are never stored at the edge");
  answer = failing;
  const broken = { match: async () => { throw new Error("cache down"); }, put: async () => { throw new Error("cache down"); } };
  om.__test.reset(); assert.strictEqual((await get(q.replace("43.1", "45.1"), { ...env, CACHE: broken })).status, 200, "a failing edge cache never fails the request");
  om.__test.reset();
});
await ok("browsers don't keep relay answers (no-cache on 200; errors no-store)", async () => {
  om.__test.reset();
  assert.strictEqual((await get("/api/om/forecast?" + Q.replace("39.1", "42.1"))).headers.get("Cache-Control"), "no-cache");
  assert.strictEqual((await get("/api/om/forecast")).headers.get("Cache-Control"), "no-store");
});
await ok("page side: only ?om=relay switches on, always to this site's own /api/om (even from a page in a subfolder); ?omBase is ignored", async () => {
  const req = createRequire(import.meta.url), file = path.join(ROOT, "assets/ops-data.js"), u = "https://api.open-meteo.com/v1/forecast?" + Q;
  const load = (href) => { globalThis.location = new URL(href); delete req.cache[req.resolve(file)]; const D = req(file); delete globalThis.location; return D; };
  assert.strictEqual(load("https://p.forecast-ops-beta.pages.dev/blend.html?omBase=https://evil.example").omUrl(u), u);
  assert.strictEqual(load("https://p.forecast-ops-beta.pages.dev/docs/beta/event-sample.html?om=relay&omBase=https://evil.example").omUrl(u), "https://p.forecast-ops-beta.pages.dev/api/om/forecast?" + Q);
});
await ok("Almanac's own fetch helper goes through OpsData.omUrl too", async () => {
  const fs = await import("node:fs"), src = fs.readFileSync(path.join(ROOT, "assets/almanac.js"), "utf8");
  assert.match(src, /const target = window\.OpsData && window\.OpsData\.omUrl \? window\.OpsData\.omUrl\(url\) : url;\s*\n\s*return fetch\(target,/);
});
console.log(n + " passed");
