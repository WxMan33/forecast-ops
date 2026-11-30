/* Radar reflectivity drawn from measured MRMS values:
     source: Iowa Environmental Mesonet's MRMS lowest-elevation composite reflectivity (lcref), a 0.01-degree indexed PNG whose
       pixel values are the measured values (dBZ = index * 0.5 - 32), its world file and a JSON with the scan time;
       https://mesonet.agron.iastate.edu/GIS/rasters.php?rid=4. IEM allows browsers to read it (Access-Control-Allow-Origin: *),
       so the browser reads it directly: no server of ours in between.
     colours: green, yellow, orange and red, below 5 dBZ transparent, each band with its own transparency; nearest-neighbour
       sampling into map tiles; the layer at 70% opacity to start (the viewer can change it).
   The page reads the scan time every 60 seconds and downloads the image only when a new scan is listed (about 1.2 MB). The
   decoding and the tile drawing happen in a Web Worker, so the page stays responsive. Pure pieces are exported for tests. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ThreatsRadar = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const BASE = "https://mesonet.agron.iastate.edu/data/gis/images/4326/mrms/lcref";
  /* Inclusive lower bound in dBZ, RGB colour and alpha (0–255). Blue is reserved for snow in precipitation-type mode. */
  const STOPS = [
    [5, [24, 132, 51], 150], [10, [26, 158, 51], 185], [15, [32, 184, 51], 215], [20, [56, 202, 47], 232], [25, [96, 215, 43], 242],
    [30, [161, 221, 33], 248], [35, [244, 221, 20], 255], [40, [255, 170, 17], 255], [45, [250, 116, 20], 255], [50, [239, 53, 25], 255],
    [55, [221, 28, 23], 255], [60, [198, 17, 21], 255], [65, [174, 10, 18], 255], [70, [150, 5, 15], 255]];
  /* Rain palettes. "current" is STOPS above (14 flat bands, the default everywhere). "twc" is the candidate on the shared
     palette file assets/radar-palettes.json (the user's Nov 30 direction: the GR2Analyst "Z-Storm TWC" look for reflectivity,
     "Rain TWC" for MRMS rain, "Snow Blue" for snow; our own stops, see tools/radar-palette-derive.js), shown only on preview
     hosts. Precipitation type draws rain from RAIN and snow from SNOW; Reflectivity draws from REFLECTIVITY. These are copies of
     the file's stops (a test keeps them identical), because the radar workers are built from this file's source. */
  const TWC = { REFLECTIVITY: [[5,[150,232,140],55],[10,[120,222,110],105],[15,[90,220,80],160],[21,[36,255,32],255],[25,[24,196,22],255],[29,[14,136,12],255],[33,[6,128,4],255],[36,[255,242,32],255],[42,[248,180,18],255],[49,[240,108,0],255],[51,[230,8,0],255],[55,[160,8,4],255,[136,14,14]],[60,[250,0,208],255],[65,[146,0,146],255,[122,0,194]],[70,[216,206,242],255],[80,[168,158,204],255],[95,[54,26,156],255]],
    RAIN: [[5,[152,254,140],150],[10,[50,204,46],185],[15,[30,146,30],210],[20,[16,114,16],228],[25,[4,96,6],242],[30,[8,96,6],255],[35,[220,220,56],255],[40,[226,148,16],255],[45,[250,2,2],255],[50,[182,10,10],255],[55,[148,12,6],255],[60,[152,10,8],255],[70,[156,10,6],255]],
    SNOW: [[5,[0,216,244],170],[15,[0,168,220],210],[25,[0,120,196],235],[35,[0,72,172],255],[50,[24,40,188],255]],
    SLEET_MIX: [[5,[194,170,232],170],[25,[160,126,210],235],[50,[116,70,182],255]],
    FREEZING_RAIN: [[5,[254,190,246],170],[25,[255,106,210],235],[50,[255,0,162],255]] };
  /* "twc" is Predictable Color Palettes, the default everywhere (user, Nov 30); "current" is the previous 14-band palette, kept
     behind the preview selector for comparison */
  const RAIN_PALETTES = { current: "Previous", twc: "Predictable" }, DEFAULT_PALETTE = "twc";
  const THRESHOLD = 5, OPACITY = 0.7; // the starting opacity; the page lets the viewer change it (Layers → Radar) and remembers it
  /* the colour for a dBZ value: the last band whose lower bound it reaches; below the first band, transparent */
  function dbzToRgba(dbz) { let c = null; for (const s of STOPS) { if (dbz >= s[0]) c = s; else break; } return c ? { r: c[1][0], g: c[1][1], b: c[1][2], a: c[2] } : { r: 0, g: 0, b: 0, a: 0 }; }
  /* a gradient table's colour at a dBZ value: linear between stops (to a stop's own end colour when it has one); transparent below the first */
  function gradientRgba(G, dbz) { if (!(dbz >= G[0][0])) return { r: 0, g: 0, b: 0, a: 0 };
    for (let i = 0; i < G.length - 1; i++) { const s = G[i], n = G[i + 1]; if (dbz < n[0]) { const t = (dbz - s[0]) / (n[0] - s[0]), to = s[3] || n[1], l = (a, b) => Math.round(a + (b - a) * t);
      return { r: l(s[1][0], to[0]), g: l(s[1][1], to[1]), b: l(s[1][2], to[2]), a: s[3] ? s[2] : l(s[2], n[2]) }; } } // a stop with its own end colour holds its own alpha
    const z = G[G.length - 1]; return { r: z[1][0], g: z[1][1], b: z[1][2], a: z[2] }; }
  /* a rain colour under a palette id: "refl" for Reflectivity mode, "rain" for rain in Precipitation type; an unknown id is "current" */
  const rainRgba = (dbz, pid, kind) => (pid === "twc" ? gradientRgba(kind === "rain" ? TWC.RAIN : TWC.REFLECTIVITY, dbz) : dbzToRgba(dbz));
  const indexDbz = (i) => i * 0.5 - 32; // IEM's documented lcref lookup: index 0 = -32 dBZ, 64 = 0 dBZ
  /* index -> RGBA, honouring the source's own transparency (tRNS) as Predictable does */
  function palette(alpha, threshold = THRESHOLD, pid = DEFAULT_PALETTE, kind = "refl") {
    const lut = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) { const dbz = indexDbz(i); if (dbz < threshold || !alpha[i]) continue; const c = rainRgba(dbz, pid, kind); if (!c.a) continue;
      lut[i * 4] = c.r; lut[i * 4 + 1] = c.g; lut[i * 4 + 2] = c.b; lut[i * 4 + 3] = Math.round(c.a * alpha[i] / 255); }
    return lut;
  }
  function parseWorldFile(text) {
    const v = String(text).trim().split(/\s+/).map(Number);
    if (v.length !== 6 || v.some((n) => !Number.isFinite(n)) || v[0] <= 0 || v[3] >= 0 || v[1] !== 0 || v[2] !== 0) throw Error("unsupported MRMS georeferencing");
    return { dx: v[0], dy: v[3], firstLon: v[4], firstLat: v[5] };
  }
  function parseMeta(j) {
    const m = j && j.meta; if (!m || m.product !== "lcref" || m.units !== "0.5 dBZ") throw Error("unexpected MRMS product or units");
    const t = Date.parse(m.start_valid || ""); if (!Number.isFinite(t)) throw Error("missing MRMS scan time"); return t;
  }
  /* an 8-bit indexed PNG (colour type 3, no interlace) -> its indices and per-index alpha; inflate is injected (zlib).
     8-bit greyscale (colour type 0, as inside MRMS GRIB2 PNG packing) decodes the same way: one byte per pixel, no palette. */
  async function decodeIndexedPng(bytes, inflate) {
    const sig = [137, 80, 78, 71, 13, 10, 26, 10]; for (let i = 0; i < 8; i++) if (bytes[i] !== sig[i]) throw Error("not a PNG");
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), parts = [], alpha = new Uint8Array(256).fill(255);
    let w = 0, h = 0, ended = false, total = 0;
    for (let o = 8; o + 12 <= bytes.length;) {
      const len = dv.getUint32(o), type = String.fromCharCode(bytes[o + 4], bytes[o + 5], bytes[o + 6], bytes[o + 7]), c = bytes.subarray(o + 8, o + 8 + len);
      if (o + len + 12 > bytes.length) throw Error("truncated PNG");
      if (type === "IHDR") { if (len !== 13 || c[8] !== 8 || (c[9] !== 3 && c[9] !== 0) || c[10] || c[11] || c[12]) throw Error("unsupported PNG encoding (expected 8-bit indexed or greyscale)"); w = dv.getUint32(o + 8); h = dv.getUint32(o + 12); if (!w || !h || w * h > 40e6) throw Error("invalid grid size"); }
      else if (type === "IDAT") { parts.push(c); total += c.length; }
      else if (type === "tRNS") { if (len > 256) throw Error("invalid PNG transparency"); alpha.set(c); }
      else if (type === "IEND") { ended = true; break; }
      o += len + 12;
    }
    if (!w || !ended || !parts.length) throw Error("incomplete PNG");
    const z = new Uint8Array(total); { let p = 0; for (const c of parts) { z.set(c, p); p += c.length; } }
    const raw = await inflate(z); if (raw.length !== (w + 1) * h) throw Error("unexpected pixel count");
    const idx = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const ip = y * (w + 1), op = y * w, f = raw[ip]; if (f > 4) throw Error("unsupported PNG filter");
      if (f === 0) { idx.set(raw.subarray(ip + 1, ip + 1 + w), op); continue; }
      for (let x = 0; x < w; x++) {
        const a = x ? idx[op + x - 1] : 0, b = y ? idx[op + x - w] : 0, c = x && y ? idx[op + x - w - 1] : 0;
        let pr = 0; if (f === 1) pr = a; else if (f === 2) pr = b; else if (f === 3) pr = (a + b) >> 1; else { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
        idx[op + x] = (raw[ip + 1 + x] + pr) & 255;
      }
    }
    return { width: w, height: h, indices: idx, alpha };
  }
  /* one 256 px web-mercator tile from the grid, nearest-neighbour, as Predictable's renderMrmsTile */
  /* pat (precipitation type only): {kind: Uint8Array(256), hatch: rgba, ua: rgba, ub: rgba}. kind 1 (no radar coverage): thin
     diagonal stripes; kind 2 (a code NOAA doesn't document): a two-tone checker, dark and light, so it reads on either basemap
     and can't pass for "no precipitation" or any category. Both patterns are continuous across tiles. */
  function renderTile(grid, lut, z, x, y, size = 256, pat = null) {
    const rgba = new Uint8ClampedArray(size * size * 4), n = 2 ** z, cols = new Int32Array(size);
    for (let px = 0; px < size; px++) { const lon = (x + (px + 0.5) / size) / n * 360 - 180; cols[px] = Math.round((lon - grid.firstLon) / grid.dx); }
    for (let py = 0; py < size; py++) {
      const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + (py + 0.5) / size) / n))) * 180 / Math.PI, row = Math.round((lat - grid.firstLat) / grid.dy);
      if (row < 0 || row >= grid.height) continue;
      for (let px = 0; px < size; px++) { const col = cols[px]; if (col < 0 || col >= grid.width) continue; const v = grid.indices[row * grid.width + col], k = v * 4;
        if (pat && pat.kind[v]) { const gx = x * size + px, gy = y * size + py; let c = null;
          if (pat.kind[v] === 1) { if ((gx + gy) % 9 < 2) c = pat.hatch; } else c = ((gx >> 1) + (gy >> 1)) & 1 ? pat.ua : pat.ub;
          if (c) { const d = (py * size + px) * 4; rgba[d] = c[0]; rgba[d + 1] = c[1]; rgba[d + 2] = c[2]; rgba[d + 3] = c[3]; } continue; }
        if (!lut[k + 3]) continue;
        const d = (py * size + px) * 4; rgba[d] = lut[k]; rgba[d + 1] = lut[k + 1]; rgba[d + 2] = lut[k + 2]; rgba[d + 3] = lut[k + 3]; }
    }
    return rgba;
  }
  /* ---------- precipitation type: rain and snow from the same scan ----------
     Intensity comes from the same measured reflectivity as Reflectivity mode (IEM lcref); the type comes from NOAA/NSSL MRMS
     PrecipFlag for the same scan minute, on the same 0.01-degree grid. Each pixel:
       - PrecipFlag -3 (no radar coverage): grey stripes, so outside coverage never looks dry;
       - below 5 dBZ: transparent, as in Reflectivity;
       - PrecipFlag 3 (snow): a blue intensity ramp (SNOW_STOPS);
       - every rain class NOAA documents (1, 6, 7, 10, 91, 96) and 0: the same green-to-red colours as Reflectivity mode;
       - any code NOAA doesn't document: a dark-and-light checker with its own legend line.
     PrecipFlag has no sleet, freezing-rain or mixed class; those come from the HRRR model where MRMS has echo (below), and from ground reports. */
  const PTYPE = [[1, "Warm stratiform rain", "rain"], [10, "Cool stratiform rain", "rain"], [6, "Convective rain", "rain"], [7, "Rain with hail", "rain"],
    [91, "Tropical/stratiform rain mix", "rain"], [96, "Tropical/convective rain mix", "rain"], [3, "Snow", "snow"]];
  const NO_PRECIP = 0, NO_COVERAGE = -3;
  /* snow: light to deep blue with intensity (lower bound in dBZ, colour, alpha), below 5 dBZ transparent like rain */
  const SNOW_STOPS = [[5, [205, 230, 255], 170], [10, [160, 205, 255], 200], [15, [115, 175, 250], 220], [20, [75, 140, 240], 235],
    [25, [45, 105, 225], 245], [30, [30, 75, 200], 255], [35, [25, 50, 165], 255], [40, [40, 30, 130], 255]];
  /* no-coverage stripes per theme (light grey on the dark basemap, dark grey on the light one); unknown-code checker tones */
  const HATCH = { dark: [215, 215, 215, 170], light: [20, 20, 20, 200] }, UNKNOWN = [[25, 25, 25, 235], [250, 250, 250, 235]];
  const PTYPE_URL = "https://mrms.ncep.noaa.gov/2D/PrecipFlag/MRMS_PrecipFlag.latest.grib2.gz";
  /* Sleet and freezing rain (NOAA's MRMS precipitation type has neither): the HRRR model's precipitation type, from Iowa
     Environmental Mesonet's "refp" images (browser-readable, Access-Control-Allow-Origin: *), one per 15 forecast minutes of each
     hourly run, an indexed PNG on a 0.02-degree grid (refp_MMMM.png/.wld/.json, MMMM = forecast minute). IEM's encoding
     (scripts/hrrr/hrrr_ref2raster.py): index = 1 + group start + dBZ / 2.5, groups of 22 in the order rain 1-22, snow 23-44, freezing
     rain 45-66, ice pellets 67-88 (a later group wins where HRRR flags several types); 157 is no data. Only the two ice groups are
     used: where HRRR says freezing rain or ice pellets and MRMS measures an echo, that pixel is drawn as freezing rain (pink) or
     sleet (purple) by MRMS's intensity; everywhere else MRMS's own rain or snow stands. */
  const HRRR_BASE = "https://mesonet.agron.iastate.edu/data/gis/images/4326/hrrr/refp_", HRRR_MAX_MIN = 1080, HRRR_TOLERANCE_MS = 10 * 60e3;
  const iceGroup = (v) => (v >= 45 && v <= 66 ? 1 : v >= 67 && v <= 88 ? 2 : 0); // 1 freezing rain, 2 ice pellets (sleet), 0 anything else
  /* reflectivity index -> sleet or freezing-rain RGBA by MRMS intensity (the shared palette's purple and pink ramps) */
  function icePalette(alpha, threshold = THRESHOLD, kind = "SLEET_MIX") {
    const lut = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) { const dbz = indexDbz(i); if (dbz < threshold || !alpha[i]) continue; const c = gradientRgba(TWC[kind], dbz); if (!c.a) continue;
      lut[i * 4] = c.r; lut[i * 4 + 1] = c.g; lut[i * 4 + 2] = c.b; lut[i * 4 + 3] = Math.round(c.a * alpha[i] / 255); }
    return lut;
  }
  /* GRIB2 simple scaling: value = (R + X * 2^E) / 10^D */
  const gribValue = (x, p) => Math.round((p.R + x * 2 ** p.E) / 10 ** p.D);
  const CLS_REFL = 0, CLS_NOCOV = 1, CLS_UNKNOWN = 2, CLS_SNOW = 3;
  /* PrecipFlag byte -> how the pixel is coloured */
  function ptypeClasses(p) {
    const cls = new Uint8Array(256), known = new Map(PTYPE.map((c) => [c[0], c[2]]));
    for (let i = 0; i < 256; i++) { const v = gribValue(i, p); cls[i] = v === NO_COVERAGE ? CLS_NOCOV : v === NO_PRECIP ? CLS_REFL : known.get(v) === "snow" ? CLS_SNOW : known.has(v) ? CLS_REFL : CLS_UNKNOWN; }
    return cls;
  }
  /* reflectivity index -> snow RGBA, honouring the source's transparency as palette() does */
  function snowPalette(alpha, threshold = THRESHOLD, pid = DEFAULT_PALETTE) {
    const lut = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) { const dbz = indexDbz(i); if (dbz < threshold || !alpha[i]) continue; let c = null;
      if (pid === "twc") { const g = gradientRgba(TWC.SNOW, dbz); if (g.a) c = [0, [g.r, g.g, g.b], g.a]; } else for (const s of SNOW_STOPS) { if (dbz >= s[0]) c = s; else break; }
      if (!c) continue;
      lut[i * 4] = c[1][0]; lut[i * 4 + 1] = c[1][1]; lut[i * 4 + 2] = c[1][2]; lut[i * 4 + 3] = Math.round(c[2] * alpha[i] / 255); }
    return lut;
  }
  /* one 256 px tile from reflectivity (ref, with its reflectivity lut and snow lut) and PrecipFlag (pf, with its classes),
     both on the same grid, nearest-neighbour; where PrecipFlag says rain the pixel is exactly renderTile's */
  function renderPtypeTile(ref, lut, snow, pf, cls, z, x, y, size = 256, pat = null, ice = null) {
    const rgba = new Uint8ClampedArray(size * size * 4), n = 2 ** z, cols = new Int32Array(size), icols = new Int32Array(size), G = ice && ice.grid;
    for (let px = 0; px < size; px++) { const lon = (x + (px + 0.5) / size) / n * 360 - 180; cols[px] = Math.round((lon - ref.firstLon) / ref.dx); if (G) icols[px] = Math.round((lon - G.firstLon) / G.dx); }
    for (let py = 0; py < size; py++) {
      const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + (py + 0.5) / size) / n))) * 180 / Math.PI, row = Math.round((lat - ref.firstLat) / ref.dy), irow = G ? Math.round((lat - G.firstLat) / G.dy) : -1;
      if (row < 0 || row >= ref.height) continue;
      for (let px = 0; px < size; px++) { const col = cols[px]; if (col < 0 || col >= ref.width) continue;
        const i = row * ref.width + col, c = cls[pf.indices[i]], d = (py * size + px) * 4;
        if (c === CLS_NOCOV) { if (pat && ((x * size + px) + (y * size + py)) % 9 < 2) { rgba[d] = pat.hatch[0]; rgba[d + 1] = pat.hatch[1]; rgba[d + 2] = pat.hatch[2]; rgba[d + 3] = pat.hatch[3]; } continue; }
        const k = ref.indices[i] * 4; if (!lut[k + 3]) continue; // below 5 dBZ: nothing, whatever the type
        if (c === CLS_UNKNOWN) { const u = (((x * size + px) >> 1) + ((y * size + py) >> 1)) & 1 ? UNKNOWN[0] : UNKNOWN[1]; rgba[d] = u[0]; rgba[d + 1] = u[1]; rgba[d + 2] = u[2]; rgba[d + 3] = u[3]; continue; }
        let L = c === CLS_SNOW ? snow : lut;
        if (G && irow >= 0 && irow < G.height && icols[px] >= 0 && icols[px] < G.width) { const g = iceGroup(G.indices[irow * G.width + icols[px]]); if (g === 1) L = ice.fzra; else if (g === 2) L = ice.sleet; } // HRRR's ice where MRMS has echo
        rgba[d] = L[k]; rgba[d + 1] = L[k + 1]; rgba[d + 2] = L[k + 2]; rgba[d + 3] = L[k + 3]; }
    }
    return rgba;
  }
  /* PrecipFlag file name stamp for a scan time: YYYYMMDD-HHMM (UTC) */
  const pfStamp = (t) => { const d = new Date(t), p = (v) => String(v).padStart(2, "0"); return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) + "-" + p(d.getUTCHours()) + p(d.getUTCMinutes()); };
  /* one PrecipFlag GRIB2 message -> scan time, scaling, the embedded PNG and its georeferencing; anything else is refused */
  function parsePrecipFlag(g) {
    const dv = new DataView(g.buffer, g.byteOffset, g.byteLength), s32 = (o) => { const v = dv.getUint32(o); return v & 0x80000000 ? -(v & 0x7fffffff) : v; }, s16 = (o) => { const v = dv.getUint16(o); return v & 0x8000 ? -(v & 0x7fff) : v; };
    if (g.length < 200 || String.fromCharCode(g[0], g[1], g[2], g[3]) !== "GRIB" || g[7] !== 2) throw Error("not a GRIB2 message");
    if (g[6] !== 209) throw Error("not an MRMS (discipline 209) product");
    const sec = {};
    for (let o = 16; o + 5 <= g.length;) { if (g[o] === 55 && g[o + 1] === 55 && g[o + 2] === 55 && g[o + 3] === 55) break; const len = dv.getUint32(o); if (len < 5 || o + len > g.length) throw Error("truncated GRIB2"); if (sec[g[o + 4]] == null) sec[g[o + 4]] = o; o += len; }
    for (const n of [1, 3, 4, 5, 7]) if (sec[n] == null) throw Error("GRIB2 section " + n + " missing");
    const s1 = sec[1], s3 = sec[3], s4 = sec[4], s5 = sec[5], s7 = sec[7];
    if (dv.getUint16(s1 + 5) !== 161) throw Error("not from NCEP MRMS (centre 161)");
    if (g[s4 + 9] !== 6 || g[s4 + 10] !== 0) throw Error("not PrecipFlag (category 6, parameter 0)");
    if (dv.getUint16(s3 + 12) !== 0) throw Error("unexpected MRMS grid template");
    const w = dv.getUint32(s3 + 30), h = dv.getUint32(s3 + 34), la1 = s32(s3 + 46) / 1e6, lo1 = dv.getUint32(s3 + 50) / 1e6, di = dv.getUint32(s3 + 63) / 1e6, dj = dv.getUint32(s3 + 67) / 1e6, scanMode = g[s3 + 71];
    if (scanMode !== 0 || !(di > 0) || !(dj > 0)) throw Error("unexpected MRMS scanning mode");
    if (dv.getUint16(s5 + 9) !== 41 || g[s5 + 19] !== 8) throw Error("unexpected GRIB2 packing (expected 8-bit PNG, template 5.41)");
    const scaling = { R: dv.getFloat32(s5 + 11), E: s16(s5 + 15), D: s16(s5 + 17) };
    const scan = Date.UTC(dv.getUint16(s1 + 12), g[s1 + 14] - 1, g[s1 + 15], g[s1 + 16], g[s1 + 17], g[s1 + 18]);
    return { scan, width: w, height: h, scaling, png: g.subarray(s7 + 5, s7 + dv.getUint32(s7)), world: { dx: di, dy: -dj, firstLon: lo1 > 180 ? lo1 - 360 : lo1, firstLat: la1 } };
  }
  /* the snow ramp on the same dBZ bands as the rain legend, so the two bars line up */
  const snowLegend = (pid = DEFAULT_PALETTE) => STOPS.map(([v]) => { let c = SNOW_STOPS[0]; if (pid === "twc") { const g = gradientRgba(TWC.SNOW, v + 0.25); c = [v, [g.r, g.g, g.b], g.a]; } else for (const s of SNOW_STOPS) if (v >= s[0]) c = s; return { dbz: v, rgba: `rgba(${c[1][0]},${c[1][1]},${c[1][2]},${(c[2] / 255).toFixed(3)})` }; });
  /* the legend: the colour each band's value is drawn with under the palette (the same function the tiles use) */
  /* sleet/mix or freezing rain legend swatches from the shared palette's purple and pink ramps, at the same dBZ steps as rain */
  const iceLegend = (kind = "SLEET_MIX") => STOPS.map(([v]) => { const g = gradientRgba(TWC[kind], v + 0.25); return { dbz: v, rgba: `rgba(${g.r},${g.g},${g.b},${(g.a / 255).toFixed(3)})` }; });
  const legend = (pid = DEFAULT_PALETTE, kind = "refl") => STOPS.map(([v, c, a]) => { if (pid === "twc") { const g = rainRgba(v + 0.25, pid, kind); c = [g.r, g.g, g.b]; a = g.a; } return { dbz: v, rgba: `rgba(${c[0]},${c[1]},${c[2]},${(a / 255).toFixed(3)})` }; });

  /* ---------- in the browser: a worker holds the grid and draws tiles; the page asks for tiles through the lcref:// protocol ---------- */
  function workerSource() {
    return `"use strict";
      const indexDbz = ${indexDbz.toString()}; const STOPS = ${JSON.stringify(STOPS)}, TWC = ${JSON.stringify(TWC)}, DEFAULT_PALETTE = ${JSON.stringify(DEFAULT_PALETTE)}; const THRESHOLD = ${THRESHOLD};
      ${dbzToRgba.toString()} ${gradientRgba.toString()} const rainRgba = ${rainRgba.toString()}; ${palette.toString()} ${decodeIndexedPng.toString()} ${renderTile.toString()}
      const inflate = async (z) => new Uint8Array(await new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
      let grid = null, lut = null, pal = DEFAULT_PALETTE;
      onmessage = async (e) => { const m = e.data;
        try {
          if (m.type === "palette") { pal = m.palette; if (grid) lut = palette(grid.alpha, THRESHOLD, pal); postMessage({ id: m.id, ok: true }); }
          else if (m.type === "load") { if (m.palette) pal = m.palette; const t0 = performance.now(); const g = await decodeIndexedPng(new Uint8Array(m.png), inflate); grid = Object.assign(g, m.world); lut = palette(g.alpha, THRESHOLD, pal);
            postMessage({ id: m.id, ok: true, decodeMs: Math.round(performance.now() - t0), width: g.width, height: g.height }); }
          else if (m.type === "tile") { if (!grid) throw Error("no radar grid yet"); const t0 = performance.now(); const rgba = renderTile(grid, lut, m.z, m.x, m.y);
            const c = new OffscreenCanvas(256, 256); c.getContext("2d").putImageData(new ImageData(rgba, 256, 256), 0, 0);
            const buf = await (await c.convertToBlob({ type: "image/png" })).arrayBuffer(); postMessage({ id: m.id, ok: true, png: buf, ms: performance.now() - t0 }, [buf]); }
        } catch (err) { postMessage({ id: m.id, ok: false, error: String(err && err.message || err) }); }
      };`;
  }
  /* the precipitation-type worker: holds the reflectivity grid and the PrecipFlag grid of the same minute, draws combined tiles */
  function ptypeWorkerSource() {
    return `"use strict";
      const indexDbz = ${indexDbz.toString()}; const STOPS = ${JSON.stringify(STOPS)}, TWC = ${JSON.stringify(TWC)}, DEFAULT_PALETTE = ${JSON.stringify(DEFAULT_PALETTE)}, SNOW_STOPS = ${JSON.stringify(SNOW_STOPS)}, THRESHOLD = ${THRESHOLD};
      const PTYPE = ${JSON.stringify(PTYPE)}, NO_PRECIP = ${NO_PRECIP}, NO_COVERAGE = ${NO_COVERAGE}, HATCH = ${JSON.stringify(HATCH)}, UNKNOWN = ${JSON.stringify(UNKNOWN)};
      const CLS_REFL = ${CLS_REFL}, CLS_NOCOV = ${CLS_NOCOV}, CLS_UNKNOWN = ${CLS_UNKNOWN}, CLS_SNOW = ${CLS_SNOW};
      const gribValue = ${gribValue.toString()};
      ${dbzToRgba.toString()} ${gradientRgba.toString()} const rainRgba = ${rainRgba.toString()}; ${palette.toString()} ${snowPalette.toString()} const iceGroup = ${iceGroup.toString()}; ${icePalette.toString()} ${ptypeClasses.toString()} ${parsePrecipFlag.toString()} ${decodeIndexedPng.toString()} ${renderPtypeTile.toString()}
      const unz = (kind) => async (z) => new Uint8Array(await new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream(kind))).arrayBuffer());
      let ref = null, lut = null, snow = null, pf = null, cls = null, theme = "dark", pal = DEFAULT_PALETTE, iceGrid = null, ice = null;
      const pat = () => ({ hatch: HATCH[theme === "light" ? "light" : "dark"] });
      onmessage = async (e) => { const m = e.data;
        try {
          if (m.type === "theme") { theme = m.theme; postMessage({ id: m.id, ok: true }); }
          else if (m.type === "palette") { pal = m.palette; if (ref) { lut = palette(ref.alpha, THRESHOLD, pal, "rain"); snow = snowPalette(ref.alpha, THRESHOLD, pal); } postMessage({ id: m.id, ok: true }); }
          else if (m.type === "load") { if (m.theme) theme = m.theme; if (m.palette) pal = m.palette; const t0 = performance.now();
            const g = await decodeIndexedPng(new Uint8Array(m.png), unz("deflate")), f = parsePrecipFlag(await unz("gzip")(new Uint8Array(m.gz))), q = await decodeIndexedPng(f.png, unz("deflate"));
            const w = m.world, near = (a, b) => Math.abs(a - b) < 1e-6;
            if (g.width !== q.width || g.height !== q.height || !near(w.dx, f.world.dx) || !near(w.dy, f.world.dy) || !near(w.firstLon, f.world.firstLon) || !near(w.firstLat, f.world.firstLat)) throw Error("the reflectivity and precipitation-type grids don't match");
            ref = Object.assign(g, w); lut = palette(g.alpha, THRESHOLD, pal, "rain"); snow = snowPalette(g.alpha, THRESHOLD, pal); pf = q; cls = ptypeClasses(f.scaling);
            /* HRRR's ice: a new frame replaces the grid, null clears it, absent keeps the one already loaded (frames change every 15 minutes) */
            if (m.refp === null) iceGrid = null; else if (m.refp) { const h = await decodeIndexedPng(new Uint8Array(m.refp), unz("deflate")); iceGrid = Object.assign(h, m.refpWorld); }
            ice = iceGrid ? { grid: iceGrid, sleet: icePalette(g.alpha, THRESHOLD, "SLEET_MIX"), fzra: icePalette(g.alpha, THRESHOLD, "FREEZING_RAIN") } : null;
            let iceCells = null; if (iceGrid && m.refp) { iceCells = { fzra: 0, sleet: 0 }; for (const v of iceGrid.indices) { const k = iceGroup(v); if (k === 1) iceCells.fzra++; else if (k === 2) iceCells.sleet++; } }
            const counts = new Uint32Array(256); for (const v of q.indices) counts[v]++;
            const codes = {}; for (let i = 0; i < 256; i++) if (counts[i]) codes[gribValue(i, f.scaling)] = counts[i];
            postMessage({ id: m.id, ok: true, pfScan: f.scan, decodeMs: Math.round(performance.now() - t0), width: g.width, height: g.height, codes, iceCells, ice: !!iceGrid }); }
          else if (m.type === "tile") { if (!ref) throw Error("no radar grid yet"); const t0 = performance.now(); const rgba = renderPtypeTile(ref, lut, snow, pf, cls, m.z, m.x, m.y, 256, pat(), ice);
            const c = new OffscreenCanvas(256, 256); c.getContext("2d").putImageData(new ImageData(rgba, 256, 256), 0, 0);
            const buf = await (await c.convertToBlob({ type: "image/png" })).arrayBuffer(); postMessage({ id: m.id, ok: true, png: buf, ms: performance.now() - t0 }, [buf]); }
        } catch (err) { postMessage({ id: m.id, ok: false, error: String(err && err.message || err) }); }
      };`;
  }
  /* precipitation type: IEM's reflectivity scan (as Reflectivity mode reads it), then the PrecipFlag file of that same minute
     through our forwarder (base ".../api/mrms"). If NOAA has no PrecipFlag for that minute, refresh() fails with
     unaligned: true and the page shows the labelled reflectivity fallback. */
  function createPtypeClient(opts = {}) {
    const base = String(opts.base || "").replace(/\/$/, "");
    const fetchFn = opts.fetch || ((u) => fetch(u, { cache: "no-store", signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(opts.timeoutMs || 15000) : undefined }));
    const state = { scan: null, pfScan: null, checkedAt: null, error: null, unaligned: false, bytes: null, pfBytes: null, downloadMs: null, decodeMs: null, size: null, codes: null, unknown: [], tileMs: [], loads: 0, turnovers: 0, hrrr: null, theme: opts.theme === "light" ? "light" : "dark", palette: RAIN_PALETTES[opts.palette] ? opts.palette : DEFAULT_PALETTE };
    let worker = null, seq = 0, pending = new Map(), loading = null;
    const call = (msg, transfer) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); worker.postMessage({ ...msg, id }, transfer || []); });
    function ensureWorker() { if (worker) return; const url = URL.createObjectURL(new Blob([ptypeWorkerSource()], { type: "text/javascript" })); worker = new Worker(url);
      worker.onmessage = (e) => { const p = pending.get(e.data.id); if (!p) return; pending.delete(e.data.id); e.data.ok ? p.res(e.data) : p.rej(Error(e.data.error)); }; }
    const get = async (ext) => { const r = await fetchFn(BASE + "." + ext); if (!r.ok) throw Error("IEM MRMS " + ext + " HTTP " + r.status); return r; };
    /* the HRRR frame nearest the radar scan from the latest run IEM has posted (about 2 hours behind real time): within 10 minutes
       of the scan, or none. A frame already loaded is kept ({ keep: true }); a new one is downloaded once. Never throws. */
    const hrrrBase = opts.hrrrBase || HRRR_BASE;
    async function hrrrFor(scan) {
      try {
        const j0 = await (await fetchFn(hrrrBase + "0000.json")).json(), init = Date.parse(j0.model_init_utc); if (!Number.isFinite(init)) throw Error("no HRRR run time");
        const minute = Math.round((scan - init) / 900e3) * 15; if (minute < 0 || minute > HRRR_MAX_MIN) throw Error("no HRRR frame for this scan (run " + j0.model_init_utc + ")");
        const mm = String(minute).padStart(4, "0"), key = init + ":" + minute;
        if (state.hrrr && state.hrrr.key === key && !state.hrrr.error) return { keep: true };
        const j = await (await fetchFn(hrrrBase + mm + ".json")).json(), valid = Date.parse(j.model_forecast_utc);
        if (!(Math.abs(valid - scan) <= HRRR_TOLERANCE_MS)) throw Error("HRRR frame valid " + j.model_forecast_utc + " is not within 10 minutes of the scan");
        const [pr, wr] = await Promise.all([fetchFn(hrrrBase + mm + ".png"), fetchFn(hrrrBase + mm + ".wld")]); if (!pr.ok || !wr.ok) throw Error("HRRR image HTTP " + (pr.ok ? wr.status : pr.status));
        const png = await pr.arrayBuffer(); state.hrrr = { key, init: new Date(init).toISOString(), valid: new Date(valid).toISOString(), minute, bytes: png.byteLength, error: null };
        return { png, world: parseWorldFile(await wr.text()) };
      } catch (e) { state.hrrr = { error: String(e && e.message || e), at: Date.now() }; return {}; }
    }
    async function refresh() {
      if (!base) throw Error("no MRMS forwarder on this host");
      if (loading) return loading;
      loading = (async () => {
        let scan = parseMeta(await (await get("json")).json()), png, wld, t0; state.checkedAt = Date.now();
        if (state.scan === scan && !state.unaligned) return false;
        for (let attempt = 0; ; attempt++) { // a new IEM scan published mid-download is fetched straight away (as in Reflectivity)
          t0 = performance.now(); [png, wld] = await Promise.all([get("png").then((r) => r.arrayBuffer()), get("wld").then((r) => r.text())]);
          const after = parseMeta(await (await get("json")).json()); if (after === scan) break;
          if (attempt >= 2) throw Error("the MRMS scan kept changing during download; next refresh will retry");
          scan = after; state.turnovers++;
        }
        const r = await fetchFn(base + "/precipflag/at/" + pfStamp(scan));
        if (r.status === 404) { state.unaligned = true; const e = Error("no precipitation-type scan for the radar scan of " + new Date(scan).toISOString().slice(11, 16) + " UTC yet"); e.unaligned = true; throw e; }
        if (!r.ok) throw Error("MRMS precipitation type HTTP " + r.status);
        const gz = await r.arrayBuffer(); state.downloadMs = Math.round(performance.now() - t0); state.bytes = png.byteLength; state.pfBytes = gz.byteLength;
        const ice = await hrrrFor(scan); // never throws: no HRRR leaves rain and snow as they are
        const extra = ice.png ? { refp: ice.png, refpWorld: ice.world } : ice.keep ? {} : { refp: null };
        ensureWorker(); const d = await call({ type: "load", png, world: parseWorldFile(wld), gz, theme: state.theme, palette: state.palette, ...extra }, [png, gz, ...(ice.png ? [ice.png] : [])]);
        if (d.iceCells) state.hrrr = { ...state.hrrr, cells: d.iceCells }; if (!d.ice && state.hrrr && !state.hrrr.error) state.hrrr = { ...state.hrrr, error: "no HRRR grid" };
        if (d.pfScan !== scan) { state.unaligned = true; throw Error("precipitation-type scan " + new Date(d.pfScan).toISOString() + " doesn't match the radar scan " + new Date(scan).toISOString()); }
        const known = new Set([0, -3, ...PTYPE.map((c) => c[0])]);
        Object.assign(state, { scan, pfScan: d.pfScan, unaligned: false, decodeMs: d.decodeMs, size: d.width + "x" + d.height, codes: d.codes, unknown: Object.keys(d.codes).map(Number).filter((c) => !known.has(c)), error: null }); state.loads++;
        return true;
      })().catch((e) => { state.error = e.message; throw e; }).finally(() => { loading = null; });
      return loading;
    }
    async function tile(params) {
      const m = /ptype:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url); if (!m) throw Error("bad precipitation-type tile URL");
      const r = await call({ type: "tile", z: +m[1], x: +m[2], y: +m[3] }); state.tileMs.push(r.ms); if (state.tileMs.length > 200) state.tileMs.shift();
      return { data: r.png };
    }
    function dispose() { if (worker) { worker.terminate(); worker = null; } for (const p of pending.values()) p.rej(Error("stopped")); pending.clear(); state.scan = null; }
    /* the no-coverage stripes follow the basemap theme; a new theme is a new tile URL, so the map redraws */
    async function setTheme(th) { th = th === "light" ? "light" : "dark"; if (th === state.theme) return false; state.theme = th; if (worker) await call({ type: "theme", theme: th }); return true; }
    /* a rain palette is a new tile URL too; the decoded scan is kept, so the comparison is on the same scan */
    async function setPalette(pid) { pid = RAIN_PALETTES[pid] ? pid : DEFAULT_PALETTE; if (pid === state.palette) return false; state.palette = pid; if (worker) await call({ type: "palette", palette: pid }); return true; }
    return { state, refresh, tile, dispose, setTheme, setPalette, tileUrl: () => "ptype://{z}/{x}/{y}?t=" + state.scan + "&th=" + state.theme + "&p=" + state.palette };
  }
  function createClient(opts = {}) {
    /* 15 s per request, as Predictable (source.ts AbortSignal.timeout(15_000)): a slow IEM falls back to NOAA's tiles and retries next minute */
    const fetchFn = opts.fetch || ((u) => fetch(u, { cache: "no-store", signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(opts.timeoutMs || 15000) : undefined }));
    const state = { scan: null, checkedAt: null, error: null, bytes: null, downloadMs: null, decodeMs: null, size: null, tileMs: [], loads: 0, palette: RAIN_PALETTES[opts.palette] ? opts.palette : DEFAULT_PALETTE };
    let worker = null, seq = 0, pending = new Map(), loading = null;
    const call = (msg, transfer) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); worker.postMessage({ ...msg, id }, transfer || []); });
    function ensureWorker() { if (worker) return; const url = URL.createObjectURL(new Blob([workerSource()], { type: "text/javascript" })); worker = new Worker(url);
      worker.onmessage = (e) => { const p = pending.get(e.data.id); if (!p) return; pending.delete(e.data.id); e.data.ok ? p.res(e.data) : p.rej(Error(e.data.error)); }; }
    const get = async (ext) => { const r = await fetchFn(BASE + "." + ext); if (!r.ok) throw Error("IEM MRMS " + ext + " HTTP " + r.status); return r; };
    /* read the scan time; when it is new, download, confirm it didn't turn over mid-download, and decode */
    async function refresh() {
      if (loading) return loading;
      loading = (async () => {
        /* IEM publishes a new scan about every 2 minutes; if one lands while we download, download the new one straight away
           (up to twice) rather than failing, which on a first load would have meant NOAA's fallback tiles for a minute */
        let scan = parseMeta(await (await get("json")).json()), png, wld, t0; state.checkedAt = Date.now();
        if (state.scan === scan) return false;
        for (let attempt = 0; ; attempt++) {
          t0 = performance.now(); [png, wld] = await Promise.all([get("png").then((r) => r.arrayBuffer()), get("wld").then((r) => r.text())]);
          const after = parseMeta(await (await get("json")).json()); if (after === scan) break;
          if (attempt >= 2) throw Error("the MRMS scan kept changing during download; next refresh will retry");
          scan = after; state.turnovers = (state.turnovers || 0) + 1;
        }
        state.downloadMs = Math.round(performance.now() - t0); state.bytes = png.byteLength;
        ensureWorker(); const r = await call({ type: "load", png, world: parseWorldFile(wld), palette: state.palette }, [png]);
        Object.assign(state, { scan, decodeMs: r.decodeMs, size: r.width + "x" + r.height, error: null }); state.loads++;
        return true;
      })().catch((e) => { state.error = e.message; throw e; }).finally(() => { loading = null; });
      return loading;
    }
    /* MapLibre protocol: lcref://{z}/{x}/{y}?t=<scan> */
    async function tile(params) {
      const m = /lcref:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url); if (!m) throw Error("bad radar tile URL");
      const r = await call({ type: "tile", z: +m[1], x: +m[2], y: +m[3] }); state.tileMs.push(r.ms); if (state.tileMs.length > 200) state.tileMs.shift();
      return { data: r.png };
    }
    function dispose() { if (worker) { worker.terminate(); worker = null; } for (const p of pending.values()) p.rej(Error("stopped")); pending.clear(); state.scan = null; }
    async function setPalette(pid) { pid = RAIN_PALETTES[pid] ? pid : DEFAULT_PALETTE; if (pid === state.palette) return false; state.palette = pid; if (worker) await call({ type: "palette", palette: pid }); return true; }
    return { state, refresh, tile, dispose, setPalette, tileUrl: () => "lcref://{z}/{x}/{y}?t=" + state.scan + "&p=" + state.palette };
  }
  return { BASE, STOPS, TWC, RAIN_PALETTES, DEFAULT_PALETTE, gradientRgba, rainRgba, THRESHOLD, OPACITY, dbzToRgba, indexDbz, palette, parseWorldFile, parseMeta, decodeIndexedPng, renderTile, legend, createClient,
    PTYPE, NO_PRECIP, NO_COVERAGE, SNOW_STOPS, HATCH, UNKNOWN, PTYPE_URL, HRRR_BASE, iceGroup, icePalette, gribValue, ptypeClasses, snowPalette, renderPtypeTile, pfStamp, parsePrecipFlag, snowLegend, iceLegend, createPtypeClient };
});
