/* tests/nws-versions.js: the live test compares the NWS gridpoint and hourly temperatures only when both come from the
   same NWS update, fetches both once more when they don't, and otherwise fails naming both update times. Offline:
   synthetic answers only. */
const fs = require("fs"), path = require("path");
const { versions, consistentNWS, mismatchMessage } = require("./nws-versions.js");
let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log("FAIL " + m); } };
const A = "2026-12-30T09:04:12+00:00", B = "2026-12-30T16:21:44+00:00";
const nw = (g, h, extra = {}) => ({ ok: true, parts: { grid: g === undefined ? null : { properties: g === null ? {} : { updateTime: g } }, hourly: h === undefined ? null : { properties: h === null ? {} : { updateTime: h } }, forecast: {} }, ...extra });
ok(versions(nw(B, B)).match, "same update: match");
ok(versions(nw("2026-12-30T16:21:44Z", B)).match, "the same instant written two ways: match");
ok(!versions(nw(A, B)).match, "different updates (the 2026-12-30 failure: 09:04 gridpoint, 16:21 hourly): no match");
ok(!versions(nw(null, B)).match && !versions(nw(B, null)).match, "an updateTime missing on either side: no match (never compared blind)");
ok(!versions(nw("not a time", "not a time")).match, "unparseable update times: no match");
ok(!versions(null).match && !versions({}).match, "no answer: no match");
const stub = (answers) => { let n = 0, slept = []; return { load: async () => answers[Math.min(n++, answers.length - 1)], calls: () => n, sleep: async (ms) => { slept.push(ms); }, slept }; };
(async () => {
  let s = stub([nw(B, B)]), r = await consistentNWS(s.load, { sleep: s.sleep });
  ok(r.v.match && !r.refetched && s.calls() === 1 && !s.slept.length, "matching first answer: used as is, no second fetch, no wait");
  s = stub([nw(A, B), nw(B, B, { tag: 2 })]); r = await consistentNWS(s.load, { sleep: s.sleep, wait: 5000 });
  ok(r.v.match && r.refetched && r.NW.tag === 2 && s.calls() === 2 && s.slept[0] === 5000 && r.first.grid === A, "mixed first answer: waits, fetches once more, uses the consistent second answer and keeps what the first said");
  s = stub([nw(A, B), nw(A, B)]); r = await consistentNWS(s.load, { sleep: s.sleep });
  ok(!r.v.match && r.refetched && s.calls() === 2, "still mixed after the second fetch: no match (the live test fails)");
  s = stub([nw(A, B), nw(A, B), nw(B, B)]); r = await consistentNWS(s.load, { sleep: s.sleep });
  ok(!r.v.match && s.calls() === 2, "only one extra fetch, never a loop until it passes");
  s = stub([nw(A, B), { ok: false, reason: "HTTP 503" }]); r = await consistentNWS(s.load, { sleep: s.sleep });
  ok(!r.v.match && r.NW.ok && r.v.grid === A, "the second fetch fails: the first (mixed) answer is kept, still no match");
  s = stub([{ ok: false, reason: "HTTP 503" }]); r = await consistentNWS(s.load, { sleep: s.sleep });
  ok(!r.refetched && s.calls() === 1 && r.NW.ok === false, "NWS down: no second fetch here (the provider-unavailable skip handles it)");
  s = stub([nw(undefined, B)]); r = await consistentNWS(s.load, { sleep: s.sleep });
  ok(!r.refetched, "gridpoint missing (failed or stale): no second fetch; the grid-present check reports it");
  const msg = mismatchMessage(versions(nw(A, B)));
  ok(msg.includes(A) && msg.includes(B) && /different NWS updates/.test(msg) && /not compared/.test(msg), `the failure names both update times (${msg})`);
  ok(/no updateTime/.test(mismatchMessage(versions(nw(null, B)))), "a missing update time is named as such");
  /* wiring in the live test: the comparison runs only on a matching pair, the tolerance is still 1 °F, a mismatch fails */
  const LT = fs.readFileSync(path.join(__dirname, "live.test.js"), "utf8");
  ok(/const NV = await consistentNWS\(\(\) => D\.loadNWS\(where\)\), NW = NV\.NW;/.test(LT), "live test loads NWS through consistentNWS");
  ok(/if \(!NV\.v\.match\) ok\(false, mismatchMessage\(NV\.v\)\);\n\s+else \{\n\s+const gT = C\.nws\.stateAt\(NW\.parts\.grid\.properties\.temperature/.test(LT), "a mismatch FAILS the live test (not a skip), and only a matching pair is compared");
  ok(/ok\(d\.length > 48 && Math\.max\(\.\.\.d\) <= 1, `nws: grid temperature matches the official hourly forecast/.test(LT), "the comparison itself is unchanged: more than 48 hours, at most 1 °F");
  ok(!/providerDown\([^)]*different NWS updates/.test(LT), "different updates are never treated as a provider outage");
  console.log(fails ? `${fails}/${checks} nws-versions checks failed` : `ok - ${checks} nws-versions checks passed`);
  process.exit(fails ? 1 : 0);
})();
