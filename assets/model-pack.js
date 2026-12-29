/* Model guidance packs for Severe and Storm timing (severe-pack-v1): pure reader, shared by the pages and their checks.

   The pipeline (forecast-ops-maps, HRRR job) publishes, per model run, the convective fields the old Open-Meteo panels
   showed, on a coarse copy of the model's own grid (every `every`-th native cell, never resampled or smoothed), cut into
   `tile` x `tile`-cell regional tiles. One tile file holds every field and every forecast hour of that region, so a venue
   needs one manifest and one tile per run.

   index.json   {schema:1, product:"severe-pack-v1", model, runs:[{id, cycle, status, hours:[fh...], path}]}
   manifest     {schema:1, product:"severe-pack-v1", model, cycle, hours:[fh...], grid (the GRIB projection, as in conus-v1),
                 every, nx, ny (coarse cells), tile, tilesX, tilesY, order:[field...], fields:{name:{scale, units, grib}},
                 winds:[[u, v]...], windsGridRelative, missing:{name:[fh...]}, attribution}
   t_TX_TY.bin.gz  gzip of, for each field in `order` and each hour in `hours`, one block in the conus-v1 tile encoding
                 ([low bytes][high bytes] of zigzag-coded row differences of int16; -32768 = missing; value = stored x scale).

   Nothing here fills a gap: a missing cell, hour or field stays null, and every refusal says why. Model guidance only. */
(function (root) {
  "use strict";
  const PRODUCT = "severe-pack-v1", MISS = -32768;
  const dep = (name, file) => root[name] || (typeof require === "function" ? require(file) : null);
  const MapsCore = dep("MapsCore", "./maps-core.js"), MapsConusCore = dep("MapsConusCore", "./maps-conus-core.js");
  const rad = (d) => (d * Math.PI) / 180;
  const wrap180 = (d) => ((((d + 180) % 360) + 360) % 360) - 180;

  function checkManifest(man) {
    if (!man || man.schema !== 1 || man.product !== PRODUCT) throw new Error(`unsupported pack: ${man && man.product} schema ${man && man.schema}`);
    ["every", "nx", "ny", "tile", "tilesX", "tilesY"].forEach((k) => { if (!(Number.isInteger(man[k]) && man[k] > 0)) throw new Error(`manifest ${k} is not a positive integer`); });
    if (man.tilesX !== Math.ceil(man.nx / man.tile) || man.tilesY !== Math.ceil(man.ny / man.tile)) throw new Error("manifest tile counts do not match the grid");
    if (!Array.isArray(man.order) || !man.order.length || man.order.some((f) => !man.fields[f] || !(man.fields[f].scale > 0))) throw new Error("manifest field list is incomplete");
    if (!Array.isArray(man.hours) || !man.hours.length) throw new Error("manifest has no hours");
    (man.winds || []).forEach(([u, v]) => { if (!man.fields[u] || !man.fields[v]) throw new Error(`wind pair ${u}/${v} is not in the pack`); });
    if (!man.tiles || typeof man.tiles !== "object") throw new Error("manifest has no tile checksums");
    return man;
  }

  const projector = (grid) => (MapsConusCore.isLatLon(grid) ? MapsConusCore.latlonProjector(grid) : MapsCore.projector(grid));

  function km(a1, o1, a2, o2) {
    const p = rad(a2 - a1), q = rad(o2 - o1), h = Math.sin(p / 2) ** 2 + Math.cos(rad(a1)) * Math.cos(rad(a2)) * Math.sin(q / 2) ** 2;
    return 2 * 6371.229 * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  /* The coarse cell nearest a venue, its tile and the cell's own position; {why:"not-covered"} off the grid. */
  function locate(man, lat, lon) {
    const P = projector(man.grid), [fi, fj] = P.toCell(lat, lon), e = man.every;
    if (!Number.isFinite(fi) || !Number.isFinite(fj)) return { why: "not-covered" };
    const ci = Math.round(fi / e), cj = Math.round(fj / e);
    if (ci < 0 || cj < 0 || ci >= man.nx || cj >= man.ny) return { why: "not-covered" };
    const [cla, clo] = P.fromCell(ci * e, cj * e), tx = Math.floor(ci / man.tile), ty = Math.floor(cj / man.tile);
    return { ci, cj, tx, ty, i: ci - tx * man.tile, j: cj - ty * man.tile, nx: Math.min(man.tile, man.nx - tx * man.tile), ny: Math.min(man.tile, man.ny - ty * man.tile),
      lat: cla, lon: clo, km: km(lat, lon, cla, clo) };
  }

  const tileName = (tx, ty) => `t_${tx}_${ty}.bin.gz`;

  /* One gunzipped tile file -> value(field, hourIndex, i, j), null where missing. */
  function decodeTile(man, raw, loc) {
    const nb = 2 * loc.nx * loc.ny, nh = man.hours.length, need = man.order.length * nh * nb;
    if (!raw || raw.length !== need) throw new Error(`tile ${tileName(loc.tx, loc.ty)}: ${raw ? raw.length : 0} bytes, layout needs ${need}`);
    const cache = new Map();
    const block = (f, h) => {
      const k = f * nh + h;
      if (!cache.has(k)) cache.set(k, MapsConusCore.decodeTile(raw.subarray(k * nb, (k + 1) * nb), loc.ny, loc.nx).values);
      return cache.get(k);
    };
    return (name, h, i, j) => {
      const f = man.order.indexOf(name);
      if (f < 0 || h < 0 || h >= nh || i < 0 || j < 0 || i >= loc.nx || j >= loc.ny) return null;
      const v = block(f, h)[j * loc.nx + i];
      return v === MISS ? null : v * man.fields[name].scale;
    };
  }

  /* Grid-relative wind on a Lambert grid -> earth-relative (NCEP's rotation by the cone constant times the longitude
     offset from LoV). Lat-lon grids and earth-relative packs pass through unchanged. */
  function coneConstant(grid) {
    const p1 = rad(grid.Latin1InDegrees), p2 = rad(grid.Latin2InDegrees);
    return Math.abs(p1 - p2) < 1e-12 ? Math.sin(p1) : Math.log(Math.cos(p1) / Math.cos(p2)) / Math.log(Math.tan(Math.PI / 4 + p2 / 2) / Math.tan(Math.PI / 4 + p1 / 2));
  }
  function rotate(man, lon, u, v) {
    if (u == null || v == null) return [null, null];
    if (!man.windsGridRelative || MapsConusCore.isLatLon(man.grid)) return [u, v];
    const a = coneConstant(man.grid) * rad(wrap180(lon - man.grid.LoVInDegrees)), c = Math.cos(a), s = Math.sin(a);
    return [c * u + s * v, -s * u + c * v];
  }

  const cycleMs = (man) => Date.parse(man.cycle);
  /* A run's age: "stale" once its cycle is more than maxAgeH hours old. */
  function status(man, nowMs, maxAgeH) {
    const age = (nowMs - cycleMs(man)) / 3600e3;
    return { ageH: age, stale: !(age <= maxAgeH) };
  }

  /* The venue's hourly values from one run. Winds come back earth-relative; listed missing hours are null. */
  function series(man, raw, loc) {
    const at = decodeTile(man, raw, loc), c = cycleMs(man), values = {};
    man.order.forEach((name) => {
      const miss = new Set((man.missing && man.missing[name]) || []);
      values[name] = man.hours.map((fh, h) => (miss.has(fh) ? null : at(name, h, loc.i, loc.j)));
    });
    (man.winds || []).forEach(([u, v]) => {
      man.hours.forEach((_, h) => { const [a, b] = rotate(man, loc.lon, values[u][h], values[v][h]); values[u][h] = a; values[v][h] = b; });
    });
    return { model: man.model, cycle: man.cycle, times: man.hours.map((fh) => c + fh * 3600e3), cycles: man.hours.map(() => man.cycle),
      cell: { lat: loc.lat, lon: loc.lon, km: loc.km }, values };
  }

  /* The newest complete run, plus the newest complete run that reaches further (HRRR's 48 h runs at 00/06/12/18Z)
     when it is no older than maxExtendH hours. */
  function pickRuns(index, maxExtendH = 12) {
    if (!index || index.product !== PRODUCT || !Array.isArray(index.runs)) return { why: "unavailable" };
    const ok = index.runs.filter((r) => r.status === "complete" && Array.isArray(r.hours) && r.hours.length && Number.isFinite(Date.parse(r.cycle)))
      .sort((a, b) => Date.parse(b.cycle) - Date.parse(a.cycle));
    if (!ok.length) return { why: "unavailable" };
    const end = (r) => Date.parse(r.cycle) + Math.max(...r.hours) * 3600e3, primary = ok[0];
    const extend = ok.find((r) => r !== primary && end(r) > end(primary) && (Date.parse(primary.cycle) - Date.parse(r.cycle)) / 3600e3 <= maxExtendH) || null;
    return { primary, extend };
  }

  /* The primary run's hours, then the extending run's later hours; each hour keeps the cycle it came from. */
  function merge(a, b) {
    if (!b) return a;
    const last = a.times[a.times.length - 1], keep = b.times.map((t, k) => (t > last ? k : -1)).filter((k) => k >= 0), values = {};
    Object.keys(a.values).forEach((n) => (values[n] = a.values[n].concat(keep.map((k) => (b.values[n] ? b.values[n][k] : null)))));
    return { ...a, times: a.times.concat(keep.map((k) => b.times[k])), cycles: a.cycles.concat(keep.map((k) => b.cycles[k])), values, extendedBy: keep.length ? b.cycle : null };
  }

  /* Browser and check entry point. base: the bucket root that run paths are relative to. opts: index (key of the index under
     base; default "index.json", the pipeline's is "data/conus/severe-hrrr/index.json"), fetch (url -> Response), gunzip
     (Uint8Array -> Promise<Uint8Array>), sha256 (Uint8Array -> Promise<hex>; default Web Crypto), now (ms), maxAgeH
     (default 12). Every tile is checked against the manifest's [bytes, sha256] before it is decoded. Returns {ok:true, series, ...} or {ok:false, why} with why one of
     not-covered | unavailable | stale | error. */
  async function load(base, lat, lon, opts = {}) {
    const get = opts.fetch || root.fetch, now = opts.now == null ? Date.now() : opts.now, maxAgeH = opts.maxAgeH == null ? 12 : opts.maxAgeH;
    const gunzip = opts.gunzip || (async (b) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()));
    const sha256 = opts.sha256 || (async (b) => [...new Uint8Array(await root.crypto.subtle.digest("SHA-256", b))].map((x) => x.toString(16).padStart(2, "0")).join(""));
    const url = (p) => `${base.replace(/\/$/, "")}/${p}`;
    const json = async (p) => { const r = await get(url(p)); if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`); return r.json(); };
    try {
      const pick = pickRuns(await json(opts.index || "index.json"));
      if (pick.why) return { ok: false, why: pick.why };
      const one = async (run) => {
        const man = checkManifest(await json(`${run.path}/manifest.json`)), loc = locate(man, lat, lon);
        if (loc.why) return { why: loc.why, man };
        const name = tileName(loc.tx, loc.ty), want = man.tiles[name], r = await get(url(`${run.path}/${name}`));
        if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
        const z = new Uint8Array(await r.arrayBuffer());
        if (!want || z.length !== want[0] || (await sha256(z)) !== want[1]) throw new Error(`${name}: checksum does not match the manifest`);
        return { man, s: series(man, await gunzip(z), loc) };
      };
      const a = await one(pick.primary);
      if (a.why) return { ok: false, why: a.why };
      const st = status(a.man, now, maxAgeH);
      if (st.stale) return { ok: false, why: "stale", cycle: a.man.cycle, ageH: st.ageH };
      let b = null;
      if (pick.extend) { try { const x = await one(pick.extend); b = x.why ? null : x.s; } catch (e) { b = null; } } // the extension is optional
      return { ok: true, series: merge(a.s, b), attribution: a.man.attribution, fields: a.man.fields };
    } catch (e) {
      return { ok: false, why: "error", detail: String(e && e.message ? e.message : e) };
    }
  }

  const api = { PRODUCT, MISS, checkManifest, locate, tileName, decodeTile, coneConstant, rotate, status, series, pickRuns, merge, load, km };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.ModelPack = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
