/* Resort forecast points: matches lift terminals, zones and extra forecast points to forecast grid cells, so each distinct
   point/grid/source is requested once, shared cells are said out loud, and target vs model elevation is shown.
   Pure functions, no fetching and no DOM (spec forecast-ops #223 8048921647; Berthoud proof 8046943148).
   Elevation kinds are never mixed: surveyed or resort-published values, DEM estimates, model grid heights and station
   metadata each keep their own field and source. A DEM sample is a terrain estimate, not a surveyed terminal height.
   Nothing here implies lift-specific wind, lift status or availability: a terrain point's forecast is a weather input. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ResortForecastPoints = factory();
})(typeof self !== "undefined" ? self : globalThis, function () {
  "use strict";
  const M_FT = 3.28084, D2R = Math.PI / 180;
  const round = (v, d = 0) => (v == null || !isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);

  /* HRRR CONUS grid (from the GRIB2 header): Lambert conformal, tangent at 38.5 N, LoV 262.5 E, 1799 x 1059, 3 km,
     first point 21.138123 N 237.280472 E, spherical Earth R = 6,371,229 m. Cells are found locally: no request per location. */
  const HRRR = { nx: 1799, ny: 1059, dx: 3000, lat0: 38.5, lov: 262.5, la1: 21.138123, lo1: 237.280472, R: 6371229 };
  const lcc = (() => {
    const p1 = HRRR.lat0 * D2R, n = Math.sin(p1), F = Math.cos(p1) * Math.pow(Math.tan(Math.PI / 4 + p1 / 2), n) / n;
    const rho = (lat) => HRRR.R * F / Math.pow(Math.tan(Math.PI / 4 + lat * D2R / 2), n), rho0 = rho(HRRR.lat0);
    const fwd = (lat, lon) => { const L = (((lon < 0 ? lon + 360 : lon) - HRRR.lov) * D2R) * n, r = rho(lat); return [r * Math.sin(L), rho0 - r * Math.cos(L)]; };
    const inv = (x, y) => { const dy = rho0 - y, r = Math.sign(n) * Math.hypot(x, dy), th = Math.atan2(x, dy);
      const lat = (2 * Math.atan(Math.pow(HRRR.R * F / r, 1 / n)) - Math.PI / 2) / D2R; let lon = HRRR.lov + th / n / D2R; if (lon > 180) lon -= 360; return [lat, lon]; };
    const [x1, y1] = fwd(HRRR.la1, HRRR.lo1);
    return { fwd, inv, x1, y1 };
  })();
  function hrrrCell(lat, lon) {
    const [x, y] = lcc.fwd(lat, lon), fi = (x - lcc.x1) / HRRR.dx, fj = (y - lcc.y1) / HRRR.dx, i = Math.round(fi), j = Math.round(fj);
    if (i < 0 || j < 0 || i >= HRRR.nx || j >= HRRR.ny) return null;
    const [clat, clon] = lcc.inv(lcc.x1 + i * HRRR.dx, lcc.y1 + j * HRRR.dx);
    const km = Math.hypot((clat - lat) * 111.2, (clon - lon) * 111.2 * Math.cos(lat * D2R));
    return { i, j, key: `hrrr:${i},${j}`, centerLat: round(clat, 4), centerLon: round(clon, 4), distKm: round(km, 2) };
  }
  const nwsKeyOf = (p) => (p && p.gridId ? `nws:${p.gridId}/${p.gridX},${p.gridY}` : null);

  /* the elevation a location is compared against: surveyed, then resort-published, then a DEM estimate. Kind and source
     always travel with the value. */
  const TARGET_ORDER = ["surveyed", "resort", "dem"];
  function targetElevation(elevs) {
    for (const k of TARGET_ORDER) { const e = (elevs || []).find((x) => x.kind === k && x.m != null && isFinite(x.m)); if (e) return { kind: k, m: e.m, ft: round(e.m * M_FT), source: e.source || null, asOf: e.asOf || null }; }
    return null;
  }
  /* two kinds disagreeing by more than this (e.g. a resort figure vs a DEM sample) is flagged, never silently resolved */
  const DISCREPANCY_M = 30;

  const distKm = (a, b) => Math.hypot((a.lat - b.lat) * 111.2, (a.lon - b.lon) * 111.2 * Math.cos(a.lat * D2R));

  /* plan(resort, lookups)
     resort.locations[]: {id, kind: zone|terminal|forecastPoint, name, assetId?, zoneId?, lat, lon, exposed?, elevations: [{kind, m, source, asOf}]}
     resort.stations[]:  {id, name, kind, lat, lon, elevM, elevSource, lastReportT}
     lookups: {nwsPoints: {locationId: {gridId, gridX, gridY}}, hrrrTerrainM: {"hrrr:i,j": m}, nwsElevM: {"nws:X/x,y": m}, nowMs} */
  function plan(resort, lookups = {}) {
    const L = resort.locations || [], now = lookups.nowMs != null ? lookups.nowMs : Date.now();
    const fp = new Map();
    const addFp = (key, source, extra, id) => { if (!key) return; if (!fp.has(key)) fp.set(key, { key, source, ...extra, members: [] }); fp.get(key).members.push(id); };
    const locs = L.map((l) => {
      const hc = hrrrCell(l.lat, l.lon), np = (lookups.nwsPoints || {})[l.id] || null, nk = nwsKeyOf(np);
      addFp(hc && hc.key, "hrrr", hc && { cell: [hc.i, hc.j], centerLat: hc.centerLat, centerLon: hc.centerLon }, l.id);
      addFp(nk, "nws", np && { grid: `${np.gridId}/${np.gridX},${np.gridY}` }, l.id);
      const tgt = targetElevation(l.elevations), byKind = {};
      (l.elevations || []).forEach((e) => { (byKind[e.kind] = byKind[e.kind] || []).push({ m: e.m, ft: round(e.m * M_FT), source: e.source || null, asOf: e.asOf || null }); });
      const kinds = Object.keys(byKind).filter((k) => byKind[k][0].m != null), disc = [];
      for (let a = 0; a < kinds.length; a++) for (let b = a + 1; b < kinds.length; b++) { const d = byKind[kinds[a]][0].m - byKind[kinds[b]][0].m; if (Math.abs(d) > DISCREPANCY_M) disc.push({ kinds: [kinds[a], kinds[b]], diffFt: round(d * M_FT) }); }
      const hm = hc ? (lookups.hrrrTerrainM || {})[hc.key] : null, nm = nk ? (lookups.nwsElevM || {})[nk] : null;
      return { id: l.id, kind: l.kind, name: l.name, geometrySource: l.geometrySource || null, assetId: l.assetId || null, zoneId: l.zoneId || null, lat: l.lat, lon: l.lon, exposed: !!l.exposed, verified: l.verified === true,
        elevations: byKind, target: tgt, discrepancies: disc,
        hrrr: hc ? { key: hc.key, cell: [hc.i, hc.j], distKm: hc.distKm, gridElevFt: round(hm * M_FT), diffFt: hm != null && tgt ? round((hm - tgt.m) * M_FT) : null } : { unavailable: "outside the HRRR grid" },
        nws: nk ? { key: nk, grid: `${np.gridId}/${np.gridX},${np.gridY}`, gridElevFt: round(nm * M_FT), diffFt: nm != null && tgt ? round((nm - tgt.m) * M_FT) : null } : { unavailable: "NWS point not looked up" } };
    });
    const points = [...fp.values()].map((p) => ({ ...p, gridElevFt: round(((p.source === "hrrr" ? lookups.hrrrTerrainM : lookups.nwsElevM) || {})[p.key] * M_FT), shared: p.members.length > 1 }));
    const byKey = Object.fromEntries(points.map((p) => [p.key, p]));
    locs.forEach((l) => { l.sharedWith = { hrrr: l.hrrr.key ? byKey[l.hrrr.key].members.filter((x) => x !== l.id) : [], nws: l.nws.key ? byKey[l.nws.key].members.filter((x) => x !== l.id) : [] }; });
    /* one request per distinct forecast point: the dedupe the page and any cache must use */
    const requests = points.map((p) => ({ key: p.key, source: p.source, cell: p.cell || null, grid: p.grid || null, forLocations: p.members.length }));
    /* exposed upper points: their own cell or a stated share, never a lift wind */
    const exposed = locs.filter((l) => l.exposed).map((l) => ({ id: l.id, hrrrKey: l.hrrr.key || null, sharesCellWith: l.sharedWith.hrrr, note: "Forecast at a terrain point. Not a lift-specific wind, lift status or availability." }));
    /* stations: separate from forecasts, with age and their nearest locations */
    const stations = (resort.stations || []).map((s) => {
      const near = locs.map((l) => ({ id: l.id, km: round(distKm(s, l), 1) })).sort((a, b) => a.km - b.km).slice(0, 3);
      return { id: s.id, name: s.name, kind: s.kind, lat: s.lat, lon: s.lon, elevFt: round(s.elevM * M_FT), elevSource: s.elevSource || null, lastReportT: s.lastReportT || null,
        ageH: s.lastReportT ? round((now - s.lastReportT) / 3600e3, 1) : null, nearest: near, note: "Station reading: observed, not a forecast" };
    });
    /* lifts: terminals in the given order (bottom first), zones and cells crossed, rise from matching elevation kinds */
    const assets = [];
    locs.filter((l) => l.kind === "terminal" && l.assetId).forEach((l) => { let a = assets.find((x) => x.id === l.assetId); if (!a) assets.push((a = { id: l.assetId, terminals: [] })); a.terminals.push(l.id); });
    const meta = Object.fromEntries((resort.assets || []).map((a) => [a.id, a]));
    assets.forEach((a) => { const t = a.terminals.map((id) => locs.find((l) => l.id === id)), m = meta[a.id] || {};
      Object.assign(a, { name: m.name || null, type: m.type || null, typeGroup: m.typeGroup || null, source: m.source || null, verified: m.verified === true,
        line: m.line || null, lineReversed: m.lineReversed === true, flags: m.flags || [] });
      a.zones = [...new Set(t.map((x) => x.zoneId).filter(Boolean))]; a.crossesZones = a.zones.length > 1;
      a.hrrrCells = [...new Set(t.map((x) => x.hrrr.key).filter(Boolean))]; a.nwsCells = [...new Set(t.map((x) => x.nws.key).filter(Boolean))];
      a.rise = t.length > 1 ? rise(t[0], t[t.length - 1]) : null; });
    return { resort: resort.id, name: resort.name, tz: resort.tz, geometryNote: resort.geometryNote || null, inventory: resort.inventory || null, boundary: resort.boundary || null, excluded: resort.excluded || null, locations: locs, assets, forecastPoints: points, requests, sharedGroups: points.filter((p) => p.shared).map((p) => ({ key: p.key, members: p.members })), exposed, stations,
      counts: { locations: locs.length, hrrrCells: points.filter((p) => p.source === "hrrr").length, nwsCells: points.filter((p) => p.source === "nws").length } };
  }

  /* vertical rise between two terminals, only from the same elevation kind at both ends (never a DEM top minus a surveyed bottom) */
  function rise(bottom, top) {
    for (const k of TARGET_ORDER) { const a = (bottom.elevations || {})[k], b = (top.elevations || {})[k];
      if (a && b && a[0].m != null && b[0].m != null) return { ft: round((b[0].m - a[0].m) * M_FT), kind: k, estimate: k === "dem" }; }
    return null;
  }

  /* matchStations(stations, plan, opts): which forecast point each observing station is compared with. Time-free (age and
     staleness are judged by the observation path at the replay time).
     stations[]: {id, kind, public?, lat, lon, elevFt | elevM, band?}. public: as given; else true for SNOTEL/AWOS/ASOS, otherwise null. A station with a band (a zone id, or a location id)
       is compared with that band's location; otherwise with the nearest mapped location.
     Returns one entry per station: {stationId, kind, public, stationElevFt, match: {locationId, band, gridId, cellElevFt},
       elevGapFt (station minus forecast-cell ground, signed), distanceKm, flags: [plain text]}. */
  const OFF_MOUNTAIN_KM = 2, GAP_FT = 1000;
  const KIND = { snotel: "snotel", awos: "anemometer", asos: "anemometer", anemometer: "anemometer" };
  /* Public networks: NRCS SNOTEL and airport AWOS/ASOS. Any other station is public only when it says so; otherwise unknown (null). */
  const PUBLIC_KINDS = new Set(["snotel", "awos", "asos"]);
  const fmtFt = (x) => Math.abs(x).toLocaleString("en-US");
  function matchStations(stations, pl, opts = {}) {
    const offKm = opts.offMountainKm != null ? opts.offMountainKm : OFF_MOUNTAIN_KM, locs = (pl && pl.locations) || [];
    const comparable = locs.filter((l) => l.kind === "zone" || l.kind === "forecastPoint"), pool = comparable.length ? comparable : locs;
    return (stations || []).map((s) => {
      const has = s.lat != null && s.lon != null && isFinite(s.lat) && isFinite(s.lon);
      const elevFt = s.elevFt != null ? round(s.elevFt) : s.elevM != null ? round(s.elevM * M_FT) : null, flags = [];
      let loc = null; const asked = s.band || null;
      if (asked) { loc = locs.find((l) => l.kind === "zone" && l.zoneId === asked) || locs.find((l) => l.id === asked) || null; if (!loc) flags.push(`no mapped location for band "${asked}"`); }
      const bandMatched = !!(asked && loc);
      if (!loc && has && pool.length) loc = pool.map((l) => [l, distKm(s, l)]).sort((a, b) => a[1] - b[1])[0][0];
      const cell = loc && loc.hrrr && loc.hrrr.key ? loc.hrrr : null, cellElevFt = cell && cell.gridElevFt != null ? cell.gridElevFt : null;
      const nearestKm = has && locs.length ? Math.min(...locs.map((l) => distKm(s, l))) : null;
      if (!has) flags.push("station location not given");
      if (nearestKm != null && nearestKm > offKm) flags.push(`station not on the mountain (${round(nearestKm, 1)} km from the nearest mapped point)`);
      if (has && cell) { const own = hrrrCell(s.lat, s.lon); if (own && own.key !== cell.key) flags.push(`different forecast cell from the ${bandMatched ? "band" : "point"} it's compared with`); }
      const gap = elevFt != null && cellElevFt != null ? elevFt - cellElevFt : null;
      if (gap != null && Math.abs(gap) > GAP_FT) flags.push(`elevation gap over ${fmtFt(GAP_FT)} ft (station ${fmtFt(gap)} ft ${gap > 0 ? "above" : "below"} the cell ground)`);
      if (loc && cell && cellElevFt == null) flags.push("forecast cell ground height not looked up");
      if (elevFt == null) flags.push("station elevation not given");
      return { stationId: s.id, kind: KIND[s.kind] || s.kind || null, public: typeof s.public === "boolean" ? s.public : PUBLIC_KINDS.has(s.kind) ? true : null, stationElevFt: elevFt,
        match: { locationId: loc ? loc.id : null, band: loc ? loc.zoneId || (bandMatched ? asked : null) : null, gridId: cell ? cell.key : null, cellElevFt },
        elevGapFt: gap, distanceKm: has && loc ? round(distKm(s, loc), 1) : null, flags };
    });
  }

  return { HRRR, hrrrCell, targetElevation, plan, rise, matchStations, DISCREPANCY_M, TARGET_ORDER, OFF_MOUNTAIN_KM };
});
