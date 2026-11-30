/* Test measured reflectivity, precipitation type and tile decoding. Run: node tests/threats-radar.test.js */
"use strict";
const assert = require("assert"), zlib = require("zlib");
const R = require("../assets/threats-radar.js");
let n = 0; const ok = async (name, fn) => { await fn(); n++; console.log("ok -", name); };
const inflate = async (z) => new Uint8Array(zlib.inflateSync(Buffer.from(z)));
/* a small 8-bit indexed PNG with a tRNS chunk, each row using a different filter */
function indexedPng(w, h, rows, filters, trns) {
  const crcTable = []; for (let k = 0; k < 256; k++) { let c = k; for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[k] = c >>> 0; }
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const t = Buffer.from(type), len = Buffer.alloc(4), c = Buffer.alloc(4); len.writeUInt32BE(data.length); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 3;
  const plte = Buffer.alloc(256 * 3);
  const raw = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) { const f = filters[y]; raw[y * (w + 1)] = f;
    for (let x = 0; x < w; x++) { const v = rows[y][x], a = x ? rows[y][x - 1] : 0, b = y ? rows[y - 1][x] : 0, c = x && y ? rows[y - 1][x - 1] : 0;
      let pr = 0; if (f === 1) pr = a; else if (f === 2) pr = b; else if (f === 3) pr = (a + b) >> 1; else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      raw[y * (w + 1) + 1 + x] = (v - pr) & 255; } }
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("PLTE", plte), chunk("tRNS", Buffer.from(trns)), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}
(async () => {
  await ok("reflectivity: 14 intensity bands and no blue or purple bands", () => {
    assert.deepStrictEqual(R.STOPS.map(([dbz]) => dbz), Array.from({ length: 14 }, (_, i) => 5 + i * 5));
    assert.ok(R.STOPS.every(([, [r, g, b]]) => b < Math.max(r, g) && (r < 100 || g < 230))); assert.strictEqual(R.THRESHOLD, 5); assert.strictEqual(R.OPACITY, 0.7);
  });
  await ok("dBZ to colour: below 5 dBZ transparent; each band from its lower bound; 70 and above deep red", () => {
    assert.deepStrictEqual(R.dbzToRgba(4.5), { r: 0, g: 0, b: 0, a: 0 });
    assert.deepStrictEqual(R.dbzToRgba(5), { r: 24, g: 132, b: 51, a: 150 }); assert.deepStrictEqual(R.dbzToRgba(9.5), { r: 24, g: 132, b: 51, a: 150 });
    assert.deepStrictEqual(R.dbzToRgba(37), { r: 244, g: 221, b: 20, a: 255 }); assert.deepStrictEqual(R.dbzToRgba(52), { r: 239, g: 53, b: 25, a: 255 });
    assert.deepStrictEqual(R.dbzToRgba(80), { r: 150, g: 5, b: 15, a: 255 });
  });
  await ok("IEM lcref index lookup (0 = -32 dBZ, 64 = 0 dBZ, 0.5 dBZ steps); the palette honours the source's own transparency", () => {
    assert.strictEqual(R.indexDbz(0), -32); assert.strictEqual(R.indexDbz(64), 0); assert.strictEqual(R.indexDbz(74), 5); assert.strictEqual(R.indexDbz(73), 4.5);
    const alpha = new Uint8Array(256).fill(255); alpha[140] = 0; alpha[150] = 128; const lut = R.palette(alpha, R.THRESHOLD, "current");
    assert.deepStrictEqual([...lut.subarray(73 * 4, 74 * 4)], [0, 0, 0, 0]); assert.deepStrictEqual([...lut.subarray(74 * 4, 75 * 4)], [24, 132, 51, 150]);
    assert.strictEqual(lut[140 * 4 + 3], 0); assert.strictEqual(lut[150 * 4 + 3], Math.round(255 * 128 / 255)); // 43 dBZ at half the source's alpha
  });
  await ok("world file and scan time: the real IEM files (2026-11-26 19:36Z); wrong product or units refused", () => {
    assert.deepStrictEqual(R.parseWorldFile("0.01\n0.00\n0.00\n-0.01\n-129.995\n54.995"), { dx: 0.01, dy: -0.01, firstLon: -129.995, firstLat: 54.995 });
    assert.throws(() => R.parseWorldFile("0.01 0 0 0.01 -129 55"), /georeferencing/);
    assert.strictEqual(R.parseMeta({ meta: { start_valid: "2026-11-26T19:36:00Z", end_valid: "2026-11-26T19:36:00Z", product: "lcref", units: "0.5 dBZ" } }), Date.parse("2026-11-26T19:36:00Z"));
    assert.throws(() => R.parseMeta({ meta: { start_valid: "2026-11-26T19:36:00Z", product: "n0q", units: "0.5 dBZ" } }), /product/);
  });
  await ok("indexed-PNG decoder: every filter type (none, sub, up, average, Paeth) gives back the measured indices and tRNS", async () => {
    const rows = [[0, 74, 100, 140, 255, 3], [10, 74, 101, 160, 254, 9], [200, 1, 2, 3, 4, 5], [74, 74, 75, 76, 140, 141], [130, 131, 129, 120, 90, 60]];
    const trns = [...Array(256)].map((_, i) => (i === 0 ? 0 : 255));
    const g = await R.decodeIndexedPng(indexedPng(6, 5, rows, [0, 1, 2, 3, 4], trns), inflate);
    assert.strictEqual(g.width, 6); assert.strictEqual(g.height, 5); assert.deepStrictEqual([...g.indices], rows.flat()); assert.strictEqual(g.alpha[0], 0); assert.strictEqual(g.alpha[74], 255);
    await assert.rejects(R.decodeIndexedPng(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), inflate), /not a PNG/);
  });
  await ok("tiles: nearest-neighbour from the grid; outside the grid and below 5 dBZ stay transparent", () => {
    const w = 4, h = 4, grid = { width: w, height: h, indices: new Uint8Array([0, 74, 140, 160, 74, 74, 74, 74, 140, 140, 140, 140, 160, 160, 160, 160]), alpha: new Uint8Array(256).fill(255), dx: 45, dy: -22.5, firstLon: -157.5, firstLat: 78.75 };
    const t = R.renderTile(grid, R.palette(grid.alpha), 0, 0, 0, 64); let col = 0; for (let i = 3; i < t.length; i += 4) if (t[i]) col++;
    assert.ok(col > 0 && col < 64 * 64, col); assert.strictEqual(t[(0 * 64 + 0) * 4 + 3], 0); // the top-left corner is outside the grid
  });
  await ok("refresh: a new IEM scan published during the download is fetched straight away, not treated as a failure", async () => {
    const scans = ["2026-11-27T15:24:00Z", "2026-11-27T15:26:00Z", "2026-11-27T15:26:00Z"]; let j = 0; const got = [];
    const meta = (t) => ({ meta: { start_valid: t, end_valid: t, product: "lcref", units: "0.5 dBZ" } });
    const fetch = async (u) => { got.push(u.split(".").pop()); if (/json$/.test(u)) { const t = scans[Math.min(j++, scans.length - 1)]; return { ok: true, json: async () => meta(t) }; } return { ok: true, arrayBuffer: async () => new ArrayBuffer(8), text: async () => "0.01\n0\n0\n-0.01\n-129.995\n54.995" }; };
    const c = R.createClient({ fetch }); let loaded = null;
    globalThis.Worker = class { constructor() {} postMessage(m) { loaded = m; setTimeout(() => this.onmessage({ data: { id: m.id, ok: true, decodeMs: 1, width: 7000, height: 3500 } }), 0); } };
    globalThis.URL.createObjectURL = () => "blob:x"; globalThis.performance = globalThis.performance || { now: () => Date.now() };
    assert.strictEqual(await c.refresh(), true);
    assert.strictEqual(c.state.scan, Date.parse("2026-11-27T15:26:00Z")); assert.strictEqual(c.state.turnovers, 1); assert.strictEqual(c.state.error, null);
    assert.deepStrictEqual(got.filter((x) => x === "png").length, 2); assert.ok(loaded && loaded.type === "load");
    delete globalThis.Worker;
  });
  /* precipitation type: MRMS PrecipFlag, NOAA/NSSL's documented codes */
  const B = require("../tools/precipflag-grib.js");
  await ok("precipitation type: NOAA's documented codes only; rain classes and snow; no sleet, freezing-rain or mix class is invented", () => {
    assert.deepStrictEqual(R.PTYPE.map((c) => [c[0], c[2]]), [[1, "rain"], [10, "rain"], [6, "rain"], [7, "rain"], [91, "rain"], [96, "rain"], [3, "snow"]]);
    assert.strictEqual(R.NO_PRECIP, 0); assert.strictEqual(R.NO_COVERAGE, -3);
    assert.ok(!R.PTYPE.some((c) => /sleet|freezing|ice pellet|mix(ed)? (rain|snow)/i.test(c[1])));
    const cls = R.ptypeClasses({ R: -3, E: 0, D: 0 }); // value = byte - 3
    assert.deepStrictEqual([0, 3, 4, 6, 9, 10, 13, 94, 99].map((b) => cls[b]), [1, 0, 0, 3, 0, 0, 0, 0, 0]); // -3 none-coverage; 0,1 rain-like; 3 snow; 6,7,10,91,96 rain
    for (const b of [5, 7, 8, 11, 50, 200]) assert.strictEqual(cls[b], 2, "byte " + b); // 2, 4, 5, 8, 47, 197: undocumented
  });
  await ok("snow ramp: blue, deeper with intensity, below 5 dBZ transparent; the legend's snow bar uses the rain bar's dBZ bands", () => {
    const alpha = new Uint8Array(256).fill(255), lut = R.snowPalette(alpha, R.THRESHOLD, "current"), at = (dbz) => [...lut.subarray(Math.round((dbz + 32) * 2) * 4, Math.round((dbz + 32) * 2) * 4 + 4)];
    assert.deepStrictEqual(at(4.5), [0, 0, 0, 0]); assert.deepStrictEqual(at(5), [205, 230, 255, 170]); assert.deepStrictEqual(at(27), [45, 105, 225, 245]); assert.deepStrictEqual(at(60), [40, 30, 130, 255]);
    for (let d = 5; d < 40; d += 5) { const a = at(d), c = at(d + 5); assert.ok(c[0] + c[1] + c[2] < a[0] + a[1] + a[2], "darker at " + (d + 5)); assert.ok(a[2] >= a[0] && a[2] >= a[1], "blue at " + d); }
    assert.strictEqual(R.snowLegend().length, R.legend().length); assert.deepStrictEqual(R.snowLegend().map((x) => x.dbz), R.legend().map((x) => x.dbz));
  });
  await ok("PrecipFlag GRIB2: scan time, scaling, grid and PNG read; wrong product, centre, grid template or packing refused", async () => {
    const bytes = new Uint8Array([0, 3, 4, 6, 9, 10, 13, 94]), scan = Date.parse("2026-01-12T18:04:00Z");
    const f = R.parsePrecipFlag(new Uint8Array(B.build({ scan, width: 4, height: 2, bytes })));
    assert.strictEqual(f.scan, scan); assert.deepStrictEqual(f.scaling, { R: -3, E: 0, D: 0 }); assert.deepStrictEqual(f.world, { dx: 0.01, dy: -0.01, firstLon: -129.995, firstLat: 54.995 });
    const g = await R.decodeIndexedPng(f.png, inflate); assert.deepStrictEqual([...g.indices], [...bytes]);
    for (const [bad, re] of [[{ cat: 1 }, /PrecipFlag/], [{ centre: 7 }, /centre/], [{ discipline: 0 }, /MRMS/], [{ template: 40 }, /packing/]]) assert.throws(() => R.parsePrecipFlag(new Uint8Array(B.build({ scan, width: 4, height: 2, bytes, ...bad }))), re);
    assert.throws(() => R.parsePrecipFlag(new Uint8Array(20)), /GRIB2/);
  });
  await ok("precipitation-type tiles: rain pixels identical to Reflectivity's; snow from the blue ramp; below 5 dBZ transparent; no coverage striped; unknown codes a checker", () => {
    const w = 4, h = 4, geo = { dx: 90, dy: -45, firstLon: -180, firstLat: 90 }, alpha = new Uint8Array(256).fill(255);
    const ref = { width: w, height: h, indices: new Uint8Array([140, 140, 140, 140, 100, 120, 160, 70, 140, 140, 140, 140, 140, 140, 140, 140]), alpha, ...geo }; // 38 dBZ, 18/28/48 dBZ, 3 dBZ
    const pf = { width: w, height: h, indices: new Uint8Array([0, 0, 0, 0, 4, 6, 9, 6, 13, 13, 13, 13, 50, 50, 50, 50]) }; // no coverage; rain, snow, rain, snow(<5 dBZ); rain; unknown
    const lut = R.palette(alpha), snow = R.snowPalette(alpha), cls = R.ptypeClasses({ R: -3, E: 0, D: 0 });
    for (const theme of ["dark", "light"]) { const pat = { hatch: R.HATCH[theme] }, t = R.renderPtypeTile(ref, lut, snow, pf, cls, 0, 0, 0, 64, pat), base = R.renderTile(ref, lut, 0, 0, 0, 64), n = {};
      let rainSame = 0, rainDiff = 0;
      for (let py = 0; py < 64; py++) for (let px = 0; px < 64; px++) { const k = (py * 64 + px) * 4, c = t[k + 3] ? t[k] + "," + t[k + 1] + "," + t[k + 2] : "clear"; n[c] = (n[c] || 0) + 1;
        const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (py + 0.5) / 64))) * 180 / Math.PI, row = Math.round((lat - 90) / -45), col = Math.round(((px + 0.5) / 64 * 360 - 180 + 180) / 90);
        if (row >= 0 && row < 4 && col >= 0 && col < 4 && cls[pf.indices[row * 4 + col]] === 0) { if ([0, 1, 2, 3].every((j) => t[k + j] === base[k + j])) rainSame++; else rainDiff++; } }
      assert.ok(rainSame > 100 && rainDiff === 0, theme + " rain identical: " + rainSame + "/" + rainDiff);
      const sn = R.snowPalette(alpha), s28 = (28 + 32) * 2 * 4; assert.ok(n[sn[s28] + "," + sn[s28 + 1] + "," + sn[s28 + 2]] > 0, theme + " snow at 28 dBZ: " + JSON.stringify(n));
      assert.ok((n[R.HATCH[theme].slice(0, 3).join()] || 0) > 0, theme + " stripes"); assert.ok(n[R.UNKNOWN[0].slice(0, 3).join()] > 0 && n[R.UNKNOWN[1].slice(0, 3).join()] > 0, theme + " checker"); }
  });
  await ok("precipitation-type client: pairs IEM's reflectivity scan with the PrecipFlag file of the same minute; a missing one is 'unaligned', never a mismatched pair", async () => {
    const t1 = "2026-11-27T19:30:00Z", meta = { meta: { start_valid: t1, end_valid: t1, product: "lcref", units: "0.5 dBZ" } }, asked = [];
    let pfStatus = 404; const fetch = async (u) => { asked.push(u); if (/lcref\.json$/.test(u)) return { ok: true, json: async () => meta };
      if (/precipflag\/at\//.test(u)) return { ok: pfStatus === 200, status: pfStatus, arrayBuffer: async () => new ArrayBuffer(8) };
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(8), text: async () => "0.01\n0\n0\n-0.01\n-129.995\n54.995" }; };
    let sentScan = Date.parse(t1);
    globalThis.Worker = class { postMessage(m) { setTimeout(() => this.onmessage({ data: { id: m.id, ok: true, pfScan: sentScan, decodeMs: 1, width: 7000, height: 3500, codes: { "0": 5, "3": 2 } } }), 0); } };
    globalThis.URL.createObjectURL = () => "blob:x";
    const c = R.createPtypeClient({ base: "https://x.test/api/mrms", fetch });
    await assert.rejects(c.refresh(), (e) => e.unaligned === true && /no precipitation-type scan for the radar scan of 19:30/.test(e.message));
    assert.ok(asked.some((u) => /\/precipflag\/at\/20261127-1930$/.test(u))); assert.strictEqual(c.state.scan, null);
    pfStatus = 200; assert.strictEqual(await c.refresh(), true); assert.strictEqual(c.state.scan, Date.parse(t1)); assert.strictEqual(c.state.pfScan, Date.parse(t1)); assert.strictEqual(c.state.unaligned, false);
    sentScan = Date.parse("2026-11-27T19:34:00Z"); meta.meta.start_valid = meta.meta.end_valid = "2026-11-27T19:32:00Z";
    await assert.rejects(c.refresh(), /doesn't match the radar scan/); assert.strictEqual(c.state.unaligned, true);
    delete globalThis.Worker;
  });
  /* ---- sleet and freezing rain from the HRRR model (IEM refp) ---- */
  await ok("HRRR refp groups: 45-66 freezing rain, 67-88 ice pellets (sleet); rain, snow and no data (157) are neither", () => {
    for (let v = 0; v < 256; v++) assert.strictEqual(R.iceGroup(v), v >= 45 && v <= 66 ? 1 : v >= 67 && v <= 88 ? 2 : 0, "index " + v);
    assert.strictEqual(R.iceGroup(157), 0); assert.ok(/mesonet\.agron\.iastate\.edu\/data\/gis\/images\/4326\/hrrr\/refp_$/.test(R.HRRR_BASE));
  });
  await ok("sleet/mix and freezing rain colours: the shared palette's purple and pink ramps by MRMS intensity; below 5 dBZ nothing; legends match rain's steps", () => {
    const alpha = new Uint8Array(256).fill(255), sl = R.icePalette(alpha, R.THRESHOLD, "SLEET_MIX"), fz = R.icePalette(alpha, R.THRESHOLD, "FREEZING_RAIN");
    const at = (L, d) => { const k = Math.round((d + 32) * 2) * 4; return [L[k], L[k + 1], L[k + 2], L[k + 3]]; };
    assert.deepStrictEqual(at(sl, 4.5), [0, 0, 0, 0]); assert.deepStrictEqual(at(fz, 4.5), [0, 0, 0, 0]);
    assert.deepStrictEqual(at(sl, 5), [194, 170, 232, 170]); assert.deepStrictEqual(at(sl, 50), [116, 70, 182, 255]);
    assert.deepStrictEqual(at(fz, 5), [254, 190, 246, 170]); assert.deepStrictEqual(at(fz, 50), [255, 0, 162, 255]);
    for (let d = 5; d <= 60; d += 5) { const a = at(sl, d), b = at(fz, d); assert.ok(a[2] > a[1] && a[0] > a[1], "purple at " + d + ": " + a); assert.ok(b[0] > b[1] && b[2] > b[1] && b[0] >= b[2], "pink at " + d + ": " + b); }
    for (const k of ["SLEET_MIX", "FREEZING_RAIN"]) assert.deepStrictEqual(R.iceLegend(k).map((x) => x.dbz), R.legend().map((x) => x.dbz));
  });
  await ok("precipitation-type tiles with HRRR ice: freezing rain and sleet replace rain or snow only where MRMS has an echo; below 5 dBZ, no coverage and unknown codes unchanged; without HRRR identical", () => {
    const w = 4, h = 4, geo = { dx: 90, dy: -45, firstLon: -180, firstLat: 90 }, alpha = new Uint8Array(256).fill(255);
    const ref = { width: w, height: h, indices: new Uint8Array([140, 140, 140, 140, 100, 120, 160, 70, 140, 140, 140, 140, 140, 140, 140, 140]), alpha, ...geo };
    const pf = { width: w, height: h, indices: new Uint8Array([0, 0, 0, 0, 4, 6, 9, 6, 13, 13, 13, 13, 50, 50, 50, 50]) };
    const lut = R.palette(alpha), snow = R.snowPalette(alpha), cls = R.ptypeClasses({ R: -3, E: 0, D: 0 }), pat = { hatch: R.HATCH.dark };
    /* HRRR on a finer grid (8 x 8, same extent): row 1 freezing rain under the rain/snow row, row 2 sleet, row 0 (no coverage) and row 3 (unknown) ice too */
    const hg = { width: 8, height: 8, dx: 45, dy: -22.5, firstLon: -180, firstLat: 90, indices: new Uint8Array(64) };
    for (let c = 0; c < 8; c++) { hg.indices[c] = 50; hg.indices[8 + c] = 50; hg.indices[16 + c] = 50; hg.indices[24 + c] = 50; hg.indices[32 + c] = 70; hg.indices[40 + c] = 70; hg.indices[48 + c] = 70; hg.indices[56 + c] = 70; }
    const ice = { grid: hg, sleet: R.icePalette(alpha, R.THRESHOLD, "SLEET_MIX"), fzra: R.icePalette(alpha, R.THRESHOLD, "FREEZING_RAIN") };
    const plain = R.renderPtypeTile(ref, lut, snow, pf, cls, 0, 0, 0, 64, pat), none = R.renderPtypeTile(ref, lut, snow, pf, cls, 0, 0, 0, 64, pat, null);
    assert.deepStrictEqual(none, plain);
    const t = R.renderPtypeTile(ref, lut, snow, pf, cls, 0, 0, 0, 64, pat, ice); let fz = 0, sl = 0, kept = 0;
    for (let py = 0; py < 64; py++) for (let px = 0; px < 64; px++) { const k = (py * 64 + px) * 4;
      const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (py + 0.5) / 64))) * 180 / Math.PI, row = Math.round((lat - 90) / -45), col = Math.round(((px + 0.5) / 64 * 360) / 90);
      if (row < 0 || row > 3 || col < 0 || col > 3) continue; const i = row * 4 + col, c = cls[pf.indices[i]], hr = Math.round((lat - 90) / -22.5), hc = Math.round(((px + 0.5) / 64 * 360) / 45);
      const g = hr >= 0 && hr < 8 && hc >= 0 && hc < 8 ? R.iceGroup(hg.indices[hr * 8 + hc]) : 0, idx = ref.indices[i] * 4, px4 = [0, 1, 2, 3].map((j) => t[k + j]), was = [0, 1, 2, 3].map((j) => plain[k + j]);
      if (c === 1 || c === 2 || !lut[idx + 3] || !g) { assert.deepStrictEqual(px4, was, `unchanged at row ${row} col ${col}`); kept++; continue; }
      const L = g === 1 ? ice.fzra : ice.sleet; assert.deepStrictEqual(px4, [L[idx], L[idx + 1], L[idx + 2], L[idx + 3]], `ice at row ${row} col ${col}`); if (g === 1) fz++; else sl++; }
    assert.ok(fz > 50 && sl > 50 && kept > 50, JSON.stringify({ fz, sl, kept }));
  });
  await ok("precipitation-type client and HRRR: the frame nearest the scan from IEM's latest run, within 10 minutes; downloaded once per frame; a missing or distant frame leaves rain and snow as they are", async () => {
    let t1 = "2026-11-25T22:20:00Z", init = "2026-11-25T20:00:00Z", fvalid = "2026-11-25T22:15:00Z", hrrrDown = false; const meta = { meta: { start_valid: t1, end_valid: t1, product: "lcref", units: "0.5 dBZ" } }, asked = [], sent = [];
    const fetch = async (u) => { asked.push(u); if (/lcref\.json$/.test(u)) return { ok: true, json: async () => meta };
      if (/refp_0000\.json$/.test(u)) { if (hrrrDown) throw Error("offline"); return { ok: true, json: async () => ({ model_init_utc: init, forecast_minute: 0 }) }; }
      if (/refp_\d{4}\.json$/.test(u)) return { ok: true, json: async () => ({ model_init_utc: init, model_forecast_utc: fvalid }) };
      if (/refp_\d{4}\.png$/.test(u)) return { ok: true, arrayBuffer: async () => new ArrayBuffer(16) };
      if (/refp_\d{4}\.wld$/.test(u)) return { ok: true, text: async () => "0.02\n0.0\n0.0\n-0.02\n-126.0\n50.0" };
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(8), text: async () => "0.01\n0\n0\n-0.01\n-129.995\n54.995" }; };
    globalThis.Worker = class { postMessage(m) { if (m.type === "load") sent.push(m); setTimeout(() => this.onmessage({ data: { id: m.id, ok: true, pfScan: Date.parse(meta.meta.start_valid), decodeMs: 1, width: 7000, height: 3500, codes: { "0": 5 }, ice: m.refp !== null && (m.refp !== undefined || sent.length > 1), iceCells: m.refp ? { fzra: 3, sleet: 7 } : null } }), 0); } };
    globalThis.URL.createObjectURL = () => "blob:x";
    const c = R.createPtypeClient({ base: "https://x.test/api/mrms", fetch });
    assert.strictEqual(await c.refresh(), true);
    assert.ok(asked.some((u) => /refp_0135\.png$/.test(u)), "the 20Z run's 135-minute frame (valid 22:15) for the 22:20 scan");
    assert.ok(sent[0].refp instanceof ArrayBuffer && sent[0].refpWorld.dx === 0.02 && sent[0].refpWorld.firstLon === -126);
    assert.deepStrictEqual({ ...c.state.hrrr, key: undefined }, { key: undefined, init: "2026-11-25T20:00:00.000Z", valid: "2026-11-25T22:15:00.000Z", minute: 135, bytes: 16, error: null, cells: { fzra: 3, sleet: 7 } });
    /* the next scan two minutes later: same frame, not downloaded again, the worker keeps its grid */
    meta.meta.start_valid = meta.meta.end_valid = t1 = "2026-11-25T22:22:00Z"; const n = asked.filter((u) => /refp_\d{4}\.png$/.test(u)).length;
    assert.strictEqual(await c.refresh(), true); assert.strictEqual(asked.filter((u) => /refp_\d{4}\.png$/.test(u)).length, n); assert.ok(!("refp" in sent[1]), "frame kept"); assert.strictEqual(c.state.hrrr.minute, 135);
    /* a frame more than 10 minutes from the scan: none, and the worker's grid is cleared */
    fvalid = "2026-11-25T22:00:00Z"; meta.meta.start_valid = meta.meta.end_valid = "2026-11-25T22:30:00Z";
    assert.strictEqual(await c.refresh(), true); assert.strictEqual(sent[2].refp, null); assert.ok(/not within 10 minutes/.test(c.state.hrrr.error));
    /* IEM not answering: precipitation type still draws, without ice */
    hrrrDown = true; meta.meta.start_valid = meta.meta.end_valid = "2026-11-25T22:32:00Z";
    assert.strictEqual(await c.refresh(), true); assert.strictEqual(sent[3].refp, null); assert.ok(/offline/.test(c.state.hrrr.error));
    /* a scan before the latest run: no frame */
    hrrrDown = false; init = "2026-11-25T23:00:00Z"; meta.meta.start_valid = meta.meta.end_valid = "2026-11-25T22:34:00Z";
    assert.strictEqual(await c.refresh(), true); assert.ok(/no HRRR frame/.test(c.state.hrrr.error));
    delete globalThis.Worker;
  });
  /* ---- rain palettes: "current" unchanged; "bright" (preview candidate) ---- */
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const lab = ([r, g, b]) => { const R_ = lin(r), G = lin(g), B = lin(b); let x = (0.4124 * R_ + 0.3576 * G + 0.1805 * B) / 0.95047, y = 0.2126 * R_ + 0.7152 * G + 0.0722 * B, z = (0.0193 * R_ + 0.1192 * G + 0.9505 * B) / 1.08883;
    const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116); x = f(x); y = f(y); z = f(z); return [116 * y - 16, 500 * (x - y), 200 * (y - z)]; };
  const dE = (a, b) => { const A = lab(a), B = lab(b); return Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]); };
  const over = (c, bg, op) => [c.r, c.g, c.b].map((v, i) => Math.round(v * (c.a / 255) * op + bg[i] * (1 - (c.a / 255) * op)));
  const BASE = { dark: [14, 14, 14], light: [250, 250, 248] }; // CARTO dark-matter and positron backgrounds
  await ok("rain palettes: Predictable is the default; 'current' (previous) is exactly the 14 bands it was; an unknown palette id draws as 'current'", () => {
    const alpha = new Uint8Array(256).fill(255);
    assert.strictEqual(R.DEFAULT_PALETTE, "twc", "Predictable Color Palettes is the default (user, Nov 30)"); assert.deepStrictEqual(R.palette(alpha), R.palette(alpha, R.THRESHOLD, "twc"));
    assert.deepStrictEqual(R.palette(alpha, R.THRESHOLD, "current"), R.palette(alpha, R.THRESHOLD, "nope"));
    for (let i = 0; i < 256; i++) { const c = R.dbzToRgba(R.indexDbz(i)); if (R.indexDbz(i) < 5) continue; assert.deepStrictEqual([...R.palette(alpha, R.THRESHOLD, "current").slice(i * 4, i * 4 + 4)], [c.r, c.g, c.b, c.a], "index " + i); }
    assert.deepStrictEqual(R.legend().map((x) => x.dbz), R.STOPS.map((x) => x[0]));
    assert.deepStrictEqual(Object.keys(R.RAIN_PALETTES), ["current", "twc"]);
  });
  const SPEC = require("../assets/radar-palettes.json");
  await ok("shared palette file: every product is well formed (ascending values, colours and alpha in range, end colours of 3)", () => {
    assert.strictEqual(SPEC.version, 1); assert.ok(Object.keys(SPEC.products).length >= 17);
    for (const [id, p] of Object.entries(SPEC.products)) { assert.ok(p.label && p.units && Array.isArray(p.usedBy) && p.method, id); assert.ok(!/gr2|twc|z-?storm|\.pal\b|dgnoahwx/i.test(JSON.stringify(p)), id + ": no third-party names in the shipped file");
      let prev = -Infinity; for (const st of p.stops) { assert.ok(typeof st[0] === "number" && st[0] > prev, id + " ascending at " + st[0]); prev = st[0];
        for (const c of [st[1], st[3]].filter(Boolean)) { assert.strictEqual(c.length, 3, id); c.forEach((v) => assert.ok(Number.isInteger(v) && v >= 0 && v <= 255, id)); }
        assert.ok(Number.isInteger(st[2]) && st[2] >= 0 && st[2] <= 255, id + " alpha"); } }
    for (const id of ["REFLECTIVITY", "RAIN", "SNOW", "SLEET_MIX", "FREEZING_RAIN"]) assert.ok(SPEC.products[id].usedBy.includes("threats"), id);
  });
  await ok("Threats' TWC-style tables are exactly the shared file's (no drift)", () => {
    for (const k of ["REFLECTIVITY", "RAIN", "SNOW"]) assert.deepStrictEqual(R.TWC[k], SPEC.products[k].stops, k);
    assert.ok(!("candidates" in SPEC), "no undecided candidates left in the file"); assert.strictEqual(SPEC.name, "Predictable Color Palettes");
    assert.deepStrictEqual(Object.keys(R.RAIN_PALETTES), ["current", "twc"]);
  });
  const hueOf = ({ r, g, b }) => { const M = Math.max(r, g, b), m = Math.min(r, g, b), d = M - m; if (!d) return null; let h = M === r ? ((g - b) / d) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4; return (h * 60 + 360) % 360; };
  await ok("TWC style, rain (Precipitation type): green -> yellow -> red, never blue (snow), purple (sleet and mix) or pink (freezing rain)", () => {
    for (let d = 5; d <= 80; d += 0.5) { const c = R.rainRgba(d, "twc", "rain"), h = hueOf(c);
      assert.ok(c.b < Math.max(c.r, c.g) - 30 && (h === null || h <= 125 || h >= 355), "rain at " + d + ": " + JSON.stringify(c)); }
  });
  await ok("Predictable reflectivity: weak echoes pale green fading to transparent toward 5 dBZ, then green, yellow, orange, red; magenta and purple cores only from 60 dBZ; edges at 60 and 70", () => {
    let prevA = -1; for (let d = 5; d < 21; d += 0.5) { const c = R.rainRgba(d, "twc", "refl"); assert.ok(c.g > c.r + 20 && c.g > c.b + 20 && c.a > 0 && c.a < 255 && c.a >= prevA, "fading green at " + d + ": " + JSON.stringify(c)); prevA = c.a; }
    assert.ok(R.rainRgba(5, "twc", "refl").a <= 60, "the lightest returns are mostly transparent");
    for (let d = 21; d < 60; d += 0.5) { const c = R.rainRgba(d, "twc", "refl"); assert.ok(c.b < Math.max(c.r, c.g) - 30, "no blue, purple or pink below 60 at " + d); }
    const e = (a, b) => { const x = R.rainRgba(a, "twc", "refl"), y = R.rainRgba(b, "twc", "refl"); return Math.hypot(x.r - y.r, x.g - y.g, x.b - y.b); };
    assert.ok(e(59.5, 60) > 100 && e(69.5, 70) > 100, "deliberate edges"); assert.ok(e(20.5, 21) < 40, "weak green blends into 21 dBZ"); assert.ok(e(33.5, 34) < 60 && e(34.5, 35) < 60 && e(35.5, 36) < 90, "33-36 is a ramp, not a step");
  });
  await ok("TWC style: snow blue throughout; every rain, snow and reflectivity colour visible on both basemaps at 70% (no near-black)", () => {
    for (let d = 5; d <= 80; d += 0.5) { const c = R.snowPalette(new Uint8Array(256).fill(255), 5, "twc"), i = (d + 32) * 2, px = { r: c[i * 4], g: c[i * 4 + 1], b: c[i * 4 + 2], a: c[i * 4 + 3] };
      assert.ok(px.a > 0 && px.b > px.r && px.b > px.g, "snow blue at " + d); }
    /* weak reflectivity fades out on purpose (user, Nov 30): visible on both basemaps and growing more visible up to 15 dBZ; every other colour at least the floor */
    let prevV = 0; for (let d = 5; d < 15; d += 0.5) { const c = R.rainRgba(d, "twc", "refl"), v = Math.min(dE(over(c, BASE.dark, 0.7), BASE.dark), dE(over(c, BASE.light, 0.7), BASE.light)); assert.ok(v >= 6 && v >= prevV - 0.5, "weak echo at " + d + ": " + v.toFixed(1)); prevV = v; }
    for (const [kind, pid, from] of [["rain", "twc", 5], ["refl", "twc", 15]]) for (let d = from; d <= 80; d += 0.5) { const c = R.rainRgba(d, pid, kind);
      for (const th of ["dark", "light"]) assert.ok(dE(over(c, BASE[th], 0.7), BASE[th]) >= 12, kind + " at " + d + " on the " + th + " basemap: " + dE(over(c, BASE[th], 0.7), BASE[th]).toFixed(1)); }
  });
  await ok("TWC style: the legends show the colours the tiles use (reflectivity, rain and snow); tiles from the same scan cover the same pixels", () => {
    for (const [kind, pid] of [["refl", "twc"], ["rain", "twc"]]) R.legend(pid, kind).forEach((x) => { const c = R.rainRgba(x.dbz + 0.25, pid, kind); assert.strictEqual(x.rgba, `rgba(${c.r},${c.g},${c.b},${(c.a / 255).toFixed(3)})`); });
    R.snowLegend("twc").forEach((x) => { const c = R.gradientRgba(R.TWC.SNOW, x.dbz + 0.25); assert.strictEqual(x.rgba, `rgba(${c.r},${c.g},${c.b},${(c.a / 255).toFixed(3)})`); });
    assert.deepStrictEqual(R.snowLegend(), R.snowLegend("twc"), "the default snow legend is Predictable's");
    const alpha = new Uint8Array(256).fill(255), lc = R.palette(alpha, R.THRESHOLD, "current"), lt = R.palette(alpha, R.THRESHOLD, "twc"), lr = R.palette(alpha, R.THRESHOLD, "twc", "rain");
    for (let i = 0; i < 256; i++) { assert.strictEqual(lc[i * 4 + 3] > 0, lt[i * 4 + 3] > 0, "same pixels drawn, index " + i); assert.strictEqual(lc[i * 4 + 3] > 0, lr[i * 4 + 3] > 0, "rain, index " + i); }
  });
  console.log(n + " passed");
})().catch((e) => { console.error(e); process.exit(1); });
