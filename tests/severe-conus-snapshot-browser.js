// Run with: node tests/severe-conus-snapshot-browser.js   (Playwright + Chromium; offline: every request is routed)
// Browser integration check for the snapshot prototype's controller (tools/severe/conus-snapshot.js), driven by a
// fake clock (page.clock) and held network responses. The harness page is generated here; no site page is loaded.
// Optional: PW_CHROMIUM=/path/to/chrome.
const fs = require("fs"), path = require("path"), assert = require("assert");
const {chromium} = require("playwright");
const {generation, enc} = require("./severe-conus-snapshot-fixtures.js");
const MOD = fs.readFileSync(path.join(__dirname, "../tools/severe/conus-snapshot.js"), "utf8");
const API = "https://api.github.com/repos/WxMan33/forecast-ops/commits/claude%2Fsevere-conus-preview";
const RAW = "https://raw.githubusercontent.com/WxMan33/forecast-ops/";
let n = 0;
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; console.log("ok -", m); };
const H = s => Date.parse(s), S = 1e3, M = 60e3;

const HARNESS = `<!doctype html><meta charset=utf-8><body><div id=label></div><div id=contours></div><script>${MOD}</script><script>
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
const env = {now: () => Date.now(), sha256: async b => hex(await crypto.subtle.digest("SHA-256", b)),
  get: async (url, headers) => { if (url.startsWith("https://api.github.com/")) window.refAt.push(Date.now());
    const r = await fetch(url, {headers, signal: AbortSignal.timeout(120000)});
    return {status: r.status, bytes: new Uint8Array(await r.arrayBuffer()),
      headers: {"retry-after": r.headers.get("retry-after"), "x-ratelimit-reset": r.headers.get("x-ratelimit-reset")}}; }};
window.renders = []; window.refAt = [];
const ctl = window.ctl = SevereConusSnapshot.controller({owner: "WxMan33", repo: "forecast-ops", branch: "claude/severe-conus-preview"}, env, {
  render(p, shown) {
    document.body.dataset.state = p.state; document.getElementById("label").textContent = p.label;
    const c = document.getElementById("contours");
    if (p.draw && shown.snapshot && shown.snapshot.contours) { c.dataset.case = shown.snapshot.current.id; c.dataset.ref = shown.snapshot.ref; }
    else { delete c.dataset.case; delete c.dataset.ref; }
    window.renders.push({t: Date.now(), state: p.state, case: c.dataset.case || null});
  }});
let vis = "visible";
Object.defineProperty(document, "visibilityState", {get: () => vis}); Object.defineProperty(document, "hidden", {get: () => vis === "hidden"});
window.setVisible = v => { vis = v ? "visible" : "hidden"; document.dispatchEvent(new Event("visibilitychange")); };
document.addEventListener("visibilitychange", () => ctl.visibility(document.hidden));
</script>`;

(async () => {
  const exe = process.env.PW_CHROMIUM || ["/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell"].find(fs.existsSync);
  const browser = await chromium.launch(exe ? {executablePath: exe} : {});
  const page = await browser.newPage();
  const G = {}; for (const d of ["04", "05", "06"]) G[d] = generation(d);
  G.bad = generation("07", {dropContours: true});
  const net = {head: G["04"], commits: Object.fromEntries(Object.values(G).map(g => [g.sha, g])), api: 0, raw: 0,
               holds: [], refBody: null, refStatus: 0, refHeaders: {}, rawDown: false};
  const hold = match => { let open; const p = new Promise(r => { open = r; }); net.holds.push({match, p}); return open; };
  page.on("pageerror", e => { throw e; });
  await page.route("https://fixture.test/**", r => r.fulfill({contentType: "text/html", body: HARNESS}));
  await page.route("https://api.github.com/**", async r => {
    net.api++; const head = net.head;
    for (const h of net.holds.filter(h => h.match === "ref")) await h.p;
    const cors = {"access-control-allow-origin": "*", "access-control-expose-headers": "Retry-After, X-RateLimit-Reset"};
    if (net.refStatus) return r.fulfill({status: net.refStatus, headers: {...cors, ...net.refHeaders}, body: "{}"});
    r.fulfill({status: 200, headers: cors, body: net.refBody ?? head.sha});
  });
  await page.route(RAW + "**", async r => {
    net.raw++; const rest = r.request().url().slice(RAW.length), i = rest.indexOf("/"), c = rest.slice(0, i), p = rest.slice(i + 1);
    for (const h of net.holds.filter(h => h.match === c)) await h.p;
    const cors = {"access-control-allow-origin": "*"};
    if (net.rawDown) return r.fulfill({status: 503, headers: cors, body: ""});
    const b = net.commits[c] && net.commits[c].files[p];
    r.fulfill(b ? {status: 200, headers: cors, body: Buffer.from(b)} : {status: 404, headers: cors, body: ""});
  });
  const st = () => page.evaluate(() => { const s = ctl.state(); return {state: document.body.dataset.state,
    case: document.getElementById("contours").dataset.case || null, ref: document.getElementById("contours").dataset.ref || null,
    inFlight: s.inFlight, fails: s.fails, polling: s.polling, last: s.log[s.log.length - 1], log: s.log}; });
  const until = async (f, what) => { for (let i = 0; i < 400; i++) { const s = await st(); if (f(s)) return s; await new Promise(r => setTimeout(r, 10)); }
    throw new Error("timed out waiting for " + what + ": " + JSON.stringify(await st())); };
  const call = (expr) => page.evaluate(`void (${expr})`);   // start without awaiting the page promise
  const idle = s => s.inFlight === 0;
  const refs = () => page.evaluate(() => window.refAt.slice()), clearRefs = () => page.evaluate(() => { window.refAt.length = 0; });
  // Advance the fake clock in small steps, letting each (real-time) routed fetch settle before the next step, so a
  // request in flight is never aborted by its 120 s timeout just because the fake clock jumped.
  const advance = async (ms, step = 5 * S) => { for (let t = 0; t < ms; t += step) {
    await page.clock.runFor(Math.min(step, ms - t)); await until(idle, "settle step"); } };

  await page.clock.install({time: H("2026-12-04T15:30:00Z")});
  await page.goto("https://fixture.test/");
  await call("ctl.start()");
  let s = await until(s => idle(s) && s.last, "first load");
  eq([s.state, s.case, s.ref, s.last.requests], ["current", "current-2026-12-04", G["04"].sha, 6], "first load: current Dec 4, 6 requests");

  // 1. Overlap: a slow OLDER attempt must never replace a newer installed snapshot.
  await page.clock.setSystemTime(H("2026-12-05T15:30:00Z"));
  net.head = G["05"]; const openOld = hold(G["05"].sha);
  await call("ctl.run('slow-older')"); await until(s => s.inFlight === 1, "older in flight");
  net.head = G["06"]; await call("ctl.run('newer')");
  s = await until(s => s.inFlight === 1 && s.last && s.last.why === "newer", "newer applied");
  eq([s.case, s.ref, s.last.result], ["current-2026-12-06", G["06"].sha, "replaced"], "overlap: newer attempt installs Dec 6 while older is pending");
  openOld(); net.holds = [];
  s = await until(s => idle(s) && s.log.some(l => l.why === "slow-older"), "older settles");
  eq([s.log.find(l => l.why === "slow-older").result, s.case, s.ref], ["superseded", "current-2026-12-06", G["06"].sha], "overlap: slow older result discarded");
  // Reverse order: older finishes first then newer: newest-started wins either way. And a lagging ref (Dec 5) is refused.
  net.head = G["05"]; await call("ctl.run('lagging-ref')");
  s = await until(s => idle(s) && s.last.why === "lagging-ref", "lagging");
  eq([s.last.result, s.case], ["older", "current-2026-12-06"], "overlap: ref lagging to an older publish never regresses the snapshot");
  // Older-started FAILURE finishing late cannot reinstate the snapshot it started from.
  net.head = G.bad; const openBad = hold(G.bad.sha);
  await call("ctl.run('slow-fail')"); await until(s => s.inFlight === 1, "fail in flight");
  net.head = G["06"]; await call("ctl.run('fast-ok')"); await until(s => s.last.why === "fast-ok", "fast ok");
  openBad(); net.holds = [];
  s = await until(s => idle(s) && s.log.some(l => l.why === "slow-fail"), "slow fail settles");
  eq([s.log.find(l => l.why === "slow-fail").result, s.state, s.case], ["superseded", "current", "current-2026-12-06"], "overlap: late failure ignored, no retained label");

  // 2. Same SHA after a failed attempt is fetched again (never short-circuited as 'unchanged').
  const g6b = generation("06", {builtAt: "2026-12-06T16:00:00+00:00"}); net.commits[g6b.sha] = g6b; net.head = g6b;
  net.rawDown = true; await call("ctl.run('try1')");
  s = await until(s => idle(s) && s.last.why === "try1", "try1");
  eq([s.last.result, s.last.code, s.state, s.case], ["retained", "fetch_failed", "retained", "current-2026-12-06"], "failed attempt: prior shown, labelled retained");
  net.rawDown = false; await call("ctl.run('try2')");
  s = await until(s => idle(s) && s.last.why === "try2", "try2");
  eq([s.last.result, s.last.requests, s.ref, s.state], ["replaced", 6, g6b.sha, "current"], "same SHA retried in full after a failure, then installed");
  await call("ctl.run('try3')"); s = await until(s => idle(s) && s.last.why === "try3", "try3");
  eq([s.last.result, s.last.requests], ["unchanged", 1], "installed SHA short-circuits with 1 request");

  // 3. Backoff: consecutive failures at 60, 120, 300, 600, 600 s; success returns to 300 s; one timer only.
  net.head = G.bad; await clearRefs(); await call("ctl.run('bad0')"); await until(s => idle(s) && s.last.why === "bad0", "bad0");
  const t0 = await page.evaluate(() => Date.now());
  await advance(60 * S + 120 * S + 300 * S + 600 * S + 600 * S);
  await until(s => idle(s) && s.log.filter(l => l.why === "poll" && l.code === "missing").length >= 5, "5 backoff polls");
  eq((await refs()).slice(1).map(t => Math.round((t - t0) / S)), [60, 180, 480, 1080, 1680], "failure backoff ladder 60/120/300/600/600 s");
  net.head = g6b; await advance(600 * S); await until(s => idle(s) && s.last.result === "unchanged", "recovered");
  await clearRefs(); const t1 = await page.evaluate(() => Date.now());
  await advance(900 * S);
  eq((await refs()).map(t => Math.round((t - t1) / S)), [300, 600, 900], "after recovery: one ref request per 300 s");

  // 4. Rate limiting: 403 with X-RateLimit-Reset 900 s ahead -> nothing before the reset, resume does not bypass it.
  net.refStatus = 403; let now = await page.evaluate(() => Date.now());
  net.refHeaders = {"x-ratelimit-reset": String(Math.floor(now / S) + 600 + 300)};
  await advance(300 * S); s = await st();
  eq([s.last.code, s.state, s.case], ["ref_rate_limited", "retained", "current-2026-12-06"], "rate limited: prior snapshot labelled retained");
  net.api = 0; await advance(590 * S);
  await page.evaluate(() => { setVisible(false); setVisible(true); });
  await advance(5 * S);
  eq(net.api, 0, "no ref request before the reset time, even on tab resume");
  net.refStatus = 0; net.refHeaders = {}; await advance(10 * S);
  s = await st();
  eq([net.api, s.state], [1, "current"], "one request at the reset, then current again");
  // 429 with Retry-After 7200 s: the 3600 s client cap limits only the TIMER. It wakes at +3600 s and re-arms with
  // no request; resume inside the window makes no request; the next request is at +7200 s.
  net.refStatus = 429; net.refHeaders = {"retry-after": "7200"}; await clearRefs();
  await advance(300 * S);
  const t2 = (await refs())[0];
  await advance(3600 * S, 30 * S);
  s = await st();
  eq([(await refs()).length, s.log.filter(l => l.why === "wake" && l.result === "early").length], [1, 1], "+3600 s: timer woke early and re-armed, no request");
  await page.evaluate(() => { setVisible(false); setVisible(true); }); await advance(5 * S);
  s = await st(); eq([(await refs()).length, s.polling, s.inFlight], [1, true, 0], "resume inside the server window: re-armed, no request");
  await call("ctl.run('manual')"); await advance(5 * S);
  eq([(await refs()).length, (await st()).log.slice(-1)[0].result], [1, "deferred"], "explicit run inside the server window: deferred, no request");
  net.refStatus = 0; net.refHeaders = {};
  await advance(3600 * S, 30 * S);
  eq((await refs()).map(t => Math.round((t - t2) / S)), [0, 7200], "Retry-After 7200 s honoured in full: next request at +7200 s");
  // Both headers: the later deadline wins (Retry-After 120 s vs X-RateLimit-Reset later).
  let tn = await page.evaluate(() => Date.now()), reset = Math.floor(tn / S) + 300 + 900;
  net.refStatus = 403; net.refHeaders = {"retry-after": "120", "x-ratelimit-reset": String(reset)}; await clearRefs();
  await advance(300 * S, 30 * S); net.refStatus = 0; net.refHeaders = {};
  await advance(1200 * S, 30 * S);
  let rr = await refs();
  eq([rr.length >= 2, Math.round(rr[1] / S)], [true, reset], "Retry-After 120 + later X-RateLimit-Reset: next request exactly at the reset");
  // HTTP-date Retry-After.
  tn = await page.evaluate(() => Date.now()); const until1 = (Math.floor(tn / S) + 300 + 1500) * S;
  net.refStatus = 429; net.refHeaders = {"retry-after": new Date(until1).toUTCString()}; await clearRefs();
  await advance(300 * S, 30 * S); net.refStatus = 0; net.refHeaders = {};
  await advance(1800 * S, 30 * S);
  rr = await refs();
  eq([rr.length >= 2, Math.round(rr[1] / S) * S], [true, until1], "HTTP-date Retry-After: next request exactly at that time");
  await until(s => idle(s) && s.last.result === "unchanged", "recovered after HTTP-date");

  // 5. Malformed ref bodies are rejected with no raw request.
  for (const [name, body] of [["html", "<!doctype html><title>Error</title>"], ["json", JSON.stringify({sha: G["05"].sha})],
       ["short", G["05"].sha.slice(0, 39)], ["upper", G["05"].sha.toUpperCase()], ["trailing", G["05"].sha + " x"], ["empty", ""],
       ["long", G["05"].sha + "\n".repeat(30)]]) {
    net.refBody = body; net.raw = 0; await call(`ctl.run('bad-ref-${name}')`);
    s = await until(s => idle(s) && s.last.why === `bad-ref-${name}`, name);
    eq([s.last.code, net.raw, s.case], ["ref_invalid", 0, g6b.id], `malformed ref (${name}) rejected, nothing fetched`);
  }
  net.refBody = null; await call("ctl.run('ok')"); await until(s => idle(s) && s.last.why === "ok", "ok");

  // 5b. An older or ambiguous ref comes back: decided by validated generation metadata, never by ref order.
  const gen = (o, d = "06") => { const g = generation(d, o); net.commits[g.sha] = g; return g; };
  const variants = [
    ["built_at missing", gen({builtAt: undefined, v: 1}), "retained", "invalid"],
    ["built_at invalid (no time/offset)", gen({builtAt: "2026-12-06", v: 2}), "retained", "invalid"],
    ["built_at older", gen({builtAt: "2026-12-06T15:59:59+00:00"}), "older", null],
    ["built_at equal, different index", gen({builtAt: "2026-12-06T16:00:00+00:00", noCurrent: true}), "conflict", null],
  ];
  for (const [name, g, result, code] of variants) {
    net.head = g; await call(`ctl.run('gen-${name}')`);
    s = await until(s => idle(s) && s.last.why === `gen-${name}`, name);
    eq([s.last.result, s.last.code || null, s.ref, s.case], [result, code, g6b.sha, g6b.id], `${name}: installed Dec 6 snapshot kept`);
    eq(s.state, code ? "retained" : "current", `${name}: label ${code ? "retained (failed validation)" : "current (valid but not newer)"}`);
    await call(`ctl.run('gen2-${name}')`); s = await until(s => idle(s) && s.last.why === `gen2-${name}`, name + " again");
    eq([s.last.result, s.last.requests], code ? ["retained", 2] : ["skipped", 1],
       `${name}: next poll ${code ? "re-validates (failed SHAs are not remembered)" : "skips the remembered ref with 1 request"}`);
  }
  const same = {...g6b, sha: "a1".repeat(20)}; net.commits[same.sha] = same; net.head = same;
  await call("ctl.run('gen-same')"); s = await until(s => idle(s) && s.last.why === "gen-same", "same");
  eq([s.last.result, s.ref, s.state], ["same", same.sha, "current"], "equal built_at + identical index on a new ref: adopted, still current");
  await call("ctl.run('gen-same2')"); s = await until(s => idle(s) && s.last.why === "gen-same2", "same2");
  eq([s.last.result, s.last.requests], ["unchanged", 1], "then unchanged with 1 request");

  // 6. Expiry boundary with a request in flight: at valid_end contours and current status clear with nothing completing.
  const end = H("2026-12-08T12:00:00Z");      // Dec 6 run: valid 12-07 12Z -> 12-08 12Z
  await page.evaluate(() => setVisible(false)); await page.clock.setSystemTime(end - 30 * S); await page.evaluate(() => setVisible(true));
  const openRef = hold("ref"); await until(s => s.inFlight === 1, "ref in flight");
  s = await st(); eq([s.state, s.case], ["stale", g6b.id], "30 s before valid_end: run drawn, labelled stale");
  await page.clock.runFor(31 * S);
  s = await st(); eq([s.state, s.case, s.inFlight], ["expired", null, 1], "valid_end passes with the ref request still in flight: EXPIRED, contours cleared");
  openRef(); net.holds = []; s = await until(s => idle(s), "settle");
  eq([s.state, s.case], ["expired", null], "late 'unchanged' result keeps it expired");
  // Idle expiry: install Dec 6 again from a fresh page time, hide nothing, let the edge timer alone cross valid_end.
  // 7. Tab resume after sleep: hidden tab, clock jumps past valid_end with no timers firing; on resume the page shows
  //    EXPIRED before any request completes, and hidden tabs make no requests.
  await page.reload(); await page.clock.setSystemTime(H("2026-12-07T15:30:00Z"));
  await call("ctl.start()"); await until(s => idle(s) && s.last, "reload");
  await page.evaluate(() => setVisible(false)); net.api = 0;
  await advance(1800 * S, 30 * S); eq(net.api, 0, "hidden tab: no ref requests in 30 min");
  await page.clock.setSystemTime(end + 3600 * S);                       // laptop sleep: no timers fire
  s = await st(); eq(s.case, g6b.id, "while asleep nothing repainted (the expected browser behaviour)");
  const openRef2 = hold("ref"); await page.evaluate(() => setVisible(true));
  s = await st(); eq([s.state, s.case, s.inFlight], ["expired", null, 1], "resume: EXPIRED painted before the refresh completes");
  openRef2(); net.holds = []; await until(s => idle(s), "resume settle");
  // Idle expiry with no request at all: fresh load, polling stopped by hiding, edge timer alone flips at valid_end.
  await page.reload(); await page.clock.setSystemTime(end - 10 * M);
  await call("ctl.start()"); await until(s => idle(s) && s.last, "reload2");
  s = await st(); eq(s.state, "stale", "10 min before valid_end the run is drawn, labelled stale");
  await page.evaluate(() => setVisible(false)); net.api = 0; await advance(10 * M, 10 * S);
  s = await st(); eq([s.state, s.case, net.api, s.inFlight], ["expired", null, 0, 0], "idle: edge timer alone clears the run at valid_end");
  const r = await page.evaluate(() => renders.filter(x => x.state === "expired")[0]);
  eq(r.t, end, "expiry painted exactly at valid_end");

  await browser.close();
  console.log(`ok - ${n} browser checks`);
})().catch(e => { console.error(e); process.exit(1); });
