/* Check for assets/model-pack.js (severe-pack-v1 reader): synthetic packs on the real HRRR Lambert grid (conus-v1 manifest
   parameters), encoded here exactly as the pipeline encodes conus-v1 tiles. Public test points only.
   Run: node tools/model-pack-check.js */
"use strict";
const assert = require("assert"), zlib = require("zlib"), crypto = require("crypto");
const MP = require("../assets/model-pack.js"), MC = require("../assets/maps-core.js");
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; } catch (e) { fail++; console.log(`FAIL ${name}: ${e.message}`); } };
const near = (a, b, tol, m) => assert(Math.abs(a - b) <= tol, `${m}: ${a} vs ${b} (tol ${tol})`);

/* HRRR's native grid, as the conus-v1 manifest records it */
const GRID = { gridType: "lambert", Nx: 1799, Ny: 1059, LaDInDegrees: 38.5, LoVInDegrees: 262.5, Latin1InDegrees: 38.5, Latin2InDegrees: 38.5, DxInMetres: 3000, DyInMetres: 3000,
  radius: 6371229, i0: 0, j0: 0, nx: 1799, ny: 1059, x0: -2697520.1425219304, y0: -1587306.1525566624 };
const EVERY = 4, TILE = 32, NX = Math.ceil(1799 / EVERY), NY = Math.ceil(1059 / EVERY);
const PTS = { CVG: [39.0446, -84.6723], Denver: [39.7392, -104.9903], Phoenix: [33.4484, -112.074], SoldierField: [41.8623, -87.6167], BerthoudPass: [39.7980, -105.7772] };

/* conus-v1 tile encoding: row differences mod 2^16 as signed, zigzag, [low bytes][high bytes] */
function encode(vals, ny, nx) {
  const n = ny * nx, out = Buffer.alloc(2 * n);
  for (let j = 0; j < ny; j++) { let prev = 0; for (let i = 0; i < nx; i++) {
    const v = vals[j * nx + i] & 0xffff; let d = (v - prev) & 0xffff; if (d >= 0x8000) d -= 0x10000; prev = v;
    const z = ((d << 1) ^ (d >> 15)) & 0xffff; out[j * nx + i] = z & 0xff; out[n + j * nx + i] = z >>> 8;
  } }
  return out;
}
/* A manifest plus a tile whose stored value encodes (field, hour, cell), so any mix-up shows */
function makePack({ hours = [0, 1, 2, 3], cycle = "2026-12-29T12:00:00Z", missing = {}, winds = [["u10", "v10"]], gridRel = true, fill } = {}) {
  const order = ["cape", "cin", "u10", "v10", "hlcy1"];
  const fields = { cape: { scale: 1, units: "J/kg" }, cin: { scale: 1, units: "J/kg" }, u10: { scale: 0.1, units: "m/s" }, v10: { scale: 0.1, units: "m/s" }, hlcy1: { scale: 1, units: "m2/s2" } };
  const man = { schema: 1, product: "severe-pack-v1", model: "HRRR", cycle, hours, grid: GRID, every: EVERY, nx: NX, ny: NY, tile: TILE, tilesX: Math.ceil(NX / TILE), tilesY: Math.ceil(NY / TILE),
    order, fields, winds, windsGridRelative: gridRel, missing, tiles: {}, attribution: "NOAA/NCEP HRRR (synthetic test pack)" };
  const tileFor = (loc) => Buffer.concat(order.flatMap((f, fi) => hours.map((fh, h) => {
    const a = new Int16Array(loc.nx * loc.ny);
    for (let j = 0; j < loc.ny; j++) for (let i = 0; i < loc.nx; i++) a[j * loc.nx + i] = fill ? fill(f, h, i, j) : 1000 * fi + 100 * h + ((i + 3 * j) % 97);
    return encode(a, loc.ny, loc.nx);
  })));
  return { man, tileFor };
}

t("manifest validation refuses other products and broken layouts", () => {
  const { man } = makePack();
  MP.checkManifest(man);
  assert.throws(() => MP.checkManifest({ ...man, product: "conus-v1" }), /unsupported/);
  assert.throws(() => MP.checkManifest({ ...man, tilesX: 99 }), /tile counts/);
  assert.throws(() => MP.checkManifest({ ...man, order: ["cape", "nope"] }), /incomplete/);
  assert.throws(() => MP.checkManifest({ ...man, winds: [["u10", "gone"]] }), /wind pair/);
  assert.throws(() => MP.checkManifest({ ...man, tiles: undefined }), /tile checksums/);
});

t("every public test point lands on the coarse cell nearest it, within half a coarse diagonal", () => {
  const { man } = makePack(), P = MC.projector(GRID);
  Object.entries(PTS).forEach(([name, [la, lo]]) => {
    const L = MP.locate(man, la, lo);
    assert(!L.why, `${name} covered`);
    const [fi, fj] = P.toCell(la, lo);
    assert(Math.abs(fi / EVERY - L.ci) <= 0.5 && Math.abs(fj / EVERY - L.cj) <= 0.5, `${name}: nearest coarse cell`);
    assert(L.km <= (EVERY * 3 * Math.SQRT2) / 2 + 0.05, `${name}: cell ${L.km.toFixed(2)} km away`);
    assert.strictEqual(L.tx * TILE + L.i, L.ci); assert.strictEqual(L.ty * TILE + L.j, L.cj);
    assert(L.i < L.nx && L.j < L.ny, `${name}: inside its tile`);
  });
});

t("places off the HRRR grid are not covered (no value invented)", () => {
  const { man } = makePack();
  [[51.5, -0.12], [21.3, -157.86], [61.2, -149.9], [19.4, -99.1]].forEach(([la, lo]) => assert.strictEqual(MP.locate(man, la, lo).why, "not-covered", `${la},${lo}`));
});

t("edge tiles are cut to the grid", () => {
  const { man } = makePack(), L = MP.locate(man, 47.0, -68.5); // Maine, the grid's eastern tiles
  assert(!L.why); assert.strictEqual(L.nx, Math.min(TILE, NX - L.tx * TILE)); assert.strictEqual(L.ny, Math.min(TILE, NY - L.ty * TILE));
});

t("decoding returns each field, hour and cell exactly, with scale applied", () => {
  const { man, tileFor } = makePack(), L = MP.locate(man, ...PTS.CVG), raw = tileFor(L), at = MP.decodeTile(man, raw, L);
  man.order.forEach((f, fi) => man.hours.forEach((_, h) => [[0, 0], [L.i, L.j], [L.nx - 1, L.ny - 1]].forEach(([i, j]) => {
    near(at(f, h, i, j), (1000 * fi + 100 * h + ((i + 3 * j) % 97)) * man.fields[f].scale, 1e-9, `${f} h${h} (${i},${j})`);
  })));
  assert.strictEqual(at("nope", 0, 0, 0), null); assert.strictEqual(at("cape", 9, 0, 0), null); assert.strictEqual(at("cape", 0, L.nx, 0), null);
});

t("the missing sentinel and negative values survive the difference coding", () => {
  const { man, tileFor } = makePack({ fill: (f, h, i, j) => (i === 2 && j === 1 ? -32768 : f === "cin" ? -250 - i : 32767 - j) });
  const L = MP.locate(man, ...PTS.Denver), at = MP.decodeTile(man, tileFor(L), L);
  assert.strictEqual(at("cape", 0, 2, 1), null, "missing stays missing");
  assert.strictEqual(at("cin", 1, 5, 0), -255); assert.strictEqual(at("cape", 2, 0, 3), 32764);
});

t("a truncated tile is refused", () => {
  const { man, tileFor } = makePack(), L = MP.locate(man, ...PTS.CVG), raw = tileFor(L);
  assert.throws(() => MP.decodeTile(man, raw.subarray(0, raw.length - 2), L), /layout needs/);
});

t("wind rotation matches the projection's own north (independent of the formula)", () => {
  const { man } = makePack(), P = MC.projector(GRID);
  Object.entries(PTS).concat([["Maine", [47.0, -68.5]], ["Seattle", [47.45, -122.31]]]).forEach(([name, [la, lo]]) => {
    const a = P.toCell(la, lo), b = P.toCell(la + 0.01, lo), gx = b[0] - a[0], gy = b[1] - a[1], m = Math.hypot(gx, gy);
    const [ue, ve] = MP.rotate(man, lo, gx / m, gy / m); // a unit northward wind, in grid components
    near(ue, 0, 2e-3, `${name}: east component of north`); near(ve, 1, 2e-6, `${name}: north component of north`);
  });
  const [u0, v0] = MP.rotate(man, GRID.LoVInDegrees - 360, 3, 4); near(u0, 3, 1e-12, "no rotation on LoV"); near(v0, 4, 1e-12, "no rotation on LoV");
  const [u1, v1] = MP.rotate(man, -70, 3, 4); near(Math.hypot(u1, v1), 5, 1e-12, "speed is preserved");
  assert.deepStrictEqual(MP.rotate(man, -70, null, 4), [null, null], "a missing component never makes a wind");
  assert.deepStrictEqual(MP.rotate({ ...man, windsGridRelative: false }, -70, 3, 4), [3, 4], "earth-relative packs pass through");
});

t("series: venue values per hour, listed missing hours null, winds earth-relative, times from the cycle", () => {
  const { man, tileFor } = makePack({ missing: { cape: [2] } }), L = MP.locate(man, ...PTS.SoldierField), s = MP.series(man, tileFor(L), L);
  assert.deepStrictEqual(s.times, [0, 1, 2, 3].map((h) => Date.parse("2026-12-29T12:00:00Z") + h * 3600e3));
  const base = (fi, h) => 1000 * fi + 100 * h + ((L.i + 3 * L.j) % 97);
  assert.deepStrictEqual(s.values.cape, [base(0, 0), base(0, 1), null, base(0, 3)]);
  const [ue, ve] = MP.rotate(man, L.lon, base(2, 1) * 0.1, base(3, 1) * 0.1);
  near(s.values.u10[1], ue, 1e-9, "u rotated"); near(s.values.v10[1], ve, 1e-9, "v rotated");
  near(s.values.hlcy1[3], base(4, 3), 1e-9, "non-wind field untouched");
  assert(s.cell.km < 9 && Math.abs(s.cell.lat - PTS.SoldierField[0]) < 0.1);
});

t("pickRuns: newest complete run, extended by a longer run no older than 12 h", () => {
  const run = (id, cycle, n, status = "complete") => ({ id, cycle, status, hours: Array.from({ length: n + 1 }, (_, k) => k), path: `r/${id}` });
  const idx = (runs) => ({ schema: 1, product: "severe-pack-v1", runs });
  let p = MP.pickRuns(idx([run("16", "2026-12-29T16:00:00Z", 18), run("17", "2026-12-29T17:00:00Z", 18, "partial"), run("12", "2026-12-29T12:00:00Z", 48), run("06", "2026-12-29T06:00:00Z", 48)]));
  assert.strictEqual(p.primary.id, "16"); assert.strictEqual(p.extend.id, "12");
  p = MP.pickRuns(idx([run("16", "2026-12-29T16:00:00Z", 18), run("03", "2026-12-29T03:00:00Z", 48)]));
  assert.strictEqual(p.extend, null, "a 13 h old long run is not spliced on");
  p = MP.pickRuns(idx([run("18", "2026-12-29T18:00:00Z", 48), run("17", "2026-12-29T17:00:00Z", 18)]));
  assert.strictEqual(p.primary.id, "18"); assert.strictEqual(p.extend, null, "nothing reaches further than a fresh long run");
  assert.strictEqual(MP.pickRuns(idx([run("17", "2026-12-29T17:00:00Z", 18, "partial")])).why, "unavailable");
  assert.strictEqual(MP.pickRuns({ product: "conus-v1", runs: [] }).why, "unavailable");
});

t("merge: primary hours first, then only the extending run's later hours, each tagged with its cycle", () => {
  const A = { times: [0, 1, 2].map((h) => h * 3600e3), cycles: ["A", "A", "A"], values: { cape: [1, 2, 3], cin: [0, 0, 0] } };
  const B = { cycle: "B", times: [0, 1, 2, 3, 4].map((h) => h * 3600e3), cycles: ["B", "B", "B", "B", "B"], values: { cape: [9, 9, 9, 40, 50] } };
  const m = MP.merge(A, B);
  assert.deepStrictEqual(m.values.cape, [1, 2, 3, 40, 50]); assert.deepStrictEqual(m.values.cin, [0, 0, 0, null, null], "a field the extension lacks stays null");
  assert.deepStrictEqual(m.cycles, ["A", "A", "A", "B", "B"]); assert.strictEqual(m.extendedBy, "B");
  assert.strictEqual(MP.merge(A, null), A);
});

t("status: a run over the age limit is stale", () => {
  const { man } = makePack(), c = Date.parse(man.cycle);
  assert.strictEqual(MP.status(man, c + 11.9 * 3600e3, 12).stale, false); assert.strictEqual(MP.status(man, c + 12.1 * 3600e3, 12).stale, true);
  assert.strictEqual(MP.status({ ...man, cycle: "garbage" }, c, 12).stale, true, "an unreadable cycle is never fresh");
});

/* load(): the whole path with a local fake server; nothing leaves this process */
async function loadChecks() {
  const now = Date.parse("2026-12-29T19:30:00Z");
  const short = makePack({ cycle: "2026-12-29T18:00:00Z", hours: [0, 1, 2] }), long = makePack({ cycle: "2026-12-29T12:00:00Z", hours: [0, 3, 6, 9, 12] });
  const files = {}, seen = [];
  const put = (path, pk) => { files[`${path}/manifest.json`] = JSON.stringify(pk.man); for (let ty = 0; ty < pk.man.tilesY; ty++) for (let tx = 0; tx < pk.man.tilesX; tx++) {
    const L = { tx, ty, nx: Math.min(TILE, NX - tx * TILE), ny: Math.min(TILE, NY - ty * TILE) }, z = zlib.gzipSync(pk.tileFor(L)), name = MP.tileName(tx, ty);
    files[`${path}/${name}`] = z; pk.man.tiles[name] = [z.length, crypto.createHash("sha256").update(z).digest("hex")]; }
    files[`${path}/manifest.json`] = JSON.stringify(pk.man); };
  put("hrrr/18", short); put("hrrr/12", long);
  const index = { schema: 1, product: "severe-pack-v1", model: "HRRR", runs: [{ id: "18", cycle: short.man.cycle, status: "complete", hours: short.man.hours, path: "hrrr/18" }, { id: "12", cycle: long.man.cycle, status: "complete", hours: long.man.hours, path: "hrrr/12" }] };
  files["index.json"] = JSON.stringify(index);
  const fetch = async (u) => { const k = u.replace("https://packs.test/severe/", ""); seen.push(k); const b = files[k];
    return b == null ? { ok: false, status: 404 } : { ok: true, status: 200, json: async () => JSON.parse(b), arrayBuffer: async () => { const x = Buffer.from(b); return x.buffer.slice(x.byteOffset, x.byteOffset + x.length); } }; };
  const gunzip = async (b) => zlib.gunzipSync(b);
  const opts = { fetch, gunzip, now };

  let r = await MP.load("https://packs.test/severe/", ...PTS.CVG, opts);
  t("load: CVG gets the 18Z hours then the 12Z run's later hours, one tile per run", () => {
    assert(r.ok, JSON.stringify(r));
    assert.deepStrictEqual(r.series.cycles, ["2026-12-29T18:00:00Z", "2026-12-29T18:00:00Z", "2026-12-29T18:00:00Z", "2026-12-29T12:00:00Z", "2026-12-29T12:00:00Z"]);
    assert.deepStrictEqual(r.series.times.map((x) => new Date(x).toISOString().slice(11, 13)), ["18", "19", "20", "21", "00"]);
    assert.strictEqual(seen.filter((k) => k.endsWith(".bin.gz")).length, 2);
    assert(/NOAA/.test(r.attribution));
  });
  seen.length = 0;
  r = await MP.load("https://packs.test/severe", 51.5, -0.12, opts);
  t("load: London is not covered, and no tile is fetched", () => { assert.deepStrictEqual([r.ok, r.why], [false, "not-covered"]); assert(!seen.some((k) => k.endsWith(".bin.gz"))); });
  r = await MP.load("https://packs.test/severe", ...PTS.Phoenix, { ...opts, now: Date.parse("2026-12-30T07:00:00Z") });
  t("load: a run 13 h old is stale and shows nothing", () => assert.deepStrictEqual([r.ok, r.why], [false, "stale"]));
  const cvg = MP.locate(short.man, ...PTS.CVG), cvgKey = `hrrr/18/${MP.tileName(cvg.tx, cvg.ty)}`, good = files[cvgKey];
  const bad = Buffer.from(good); bad[bad.length - 9] ^= 0x40; files[cvgKey] = bad;   // same size, one byte changed
  r = await MP.load("https://packs.test/severe", ...PTS.CVG, opts);
  t("load: a tile that fails its manifest SHA-256 is an error, never decoded or shown", () => { assert.deepStrictEqual([r.ok, r.why], [false, "error"]); assert(/checksum/.test(r.detail), r.detail); });
  files[cvgKey] = good.subarray(0, good.length - 1);
  r = await MP.load("https://packs.test/severe", ...PTS.CVG, opts);
  t("load: a short tile fails the size check", () => assert(!r.ok && /checksum/.test(r.detail)));
  files[cvgKey] = good;
  delete files["hrrr/12/manifest.json"];
  r = await MP.load("https://packs.test/severe", ...PTS.Phoenix, opts);
  t("load: a broken extension run is dropped, the fresh run still shows", () => { assert(r.ok); assert.strictEqual(r.series.times.length, 3); assert.strictEqual(r.series.extendedBy, undefined); });
  delete files["hrrr/18/" + MP.tileName(MP.locate(short.man, ...PTS.Phoenix).tx, MP.locate(short.man, ...PTS.Phoenix).ty)];
  r = await MP.load("https://packs.test/severe", ...PTS.Phoenix, opts);
  t("load: a missing tile is an error with its reason, never a blank series", () => { assert.deepStrictEqual([r.ok, r.why], [false, "error"]); assert(/HTTP 404/.test(r.detail)); });
  files["data/conus/severe-hrrr/index.json"] = files["index.json"]; seen.length = 0;
  r = await MP.load("https://packs.test/severe", ...PTS.CVG, { ...opts, index: "data/conus/severe-hrrr/index.json" });
  t("load: the index is read from the pipeline's key when given; run paths stay relative to the root", () => {
    assert(r.ok, JSON.stringify(r)); assert.strictEqual(seen[0], "data/conus/severe-hrrr/index.json"); assert(seen.includes("hrrr/18/manifest.json"));
  });
  delete files["index.json"];
  r = await MP.load("https://packs.test/severe", ...PTS.CVG, opts);
  t("load: no index is an error, not an all-clear", () => assert.deepStrictEqual([r.ok, r.why], [false, "error"]));
}

loadChecks().then(() => {
  console.log(`model-pack-check: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
});
