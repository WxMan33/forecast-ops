/* Resort map and lift inventory: the record model (forecast-ops #223, spec 8048921647). Pure functions, no DOM, no fetching.
   A resort has named areas, zones and assets (lifts). Each asset has a stable id, a type, source and as-of, a verification
   status, zone ids, line geometry and named terminals, each with its own coordinates and elevations (by kind: surveyed,
   resort, dem). Unknown values stay null; nothing is guessed. Bottom and top come from ground elevation only; a rise is
   computed only from the same elevation kind at both ends, and a DEM rise is an estimate, not a surveyed terminal height.
   No operating status, availability or lift-specific wind: none of that is in the model. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ResortCore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const M_FT = 3.28084, fin = Number.isFinite;

  /* lift types shown to people; OSM aerialway values map onto them */
  const TYPES = [
    { id: "chair", label: "Chairs", one: "chair" }, { id: "gondola", label: "Gondolas and trams", one: "gondola or tram" }, { id: "carpet", label: "Carpets", one: "carpet" },
    { id: "tow", label: "Rope tows", one: "rope tow" }, { id: "surface", label: "Other surface lifts", one: "other surface lift" }];
  const FROM_OSM = { chair_lift: "chair", gondola: "gondola", cable_car: "gondola", mixed_lift: "gondola", magic_carpet: "carpet",
    rope_tow: "tow", "t-bar": "surface", "j-bar": "surface", platter: "surface", drag_lift: "surface" };
  const typeOf = (v) => (TYPES.some((t) => t.id === v) ? v : FROM_OSM[v] || null);
  const KINDS = ["surveyed", "resort", "dem"]; // preference order for a terminal's shown elevation

  const str = (x, n) => (typeof x === "string" ? x.slice(0, n) : null);
  function cleanElevations(list) {
    return (Array.isArray(list) ? list : []).filter((e) => e && KINDS.includes(e.kind) && fin(e.m) && e.m > -500 && e.m < 9000)
      .map((e) => ({ kind: e.kind, m: e.m, source: str(e.source, 300), asOf: str(e.asOf, 40) }));
  }
  function cleanPoint(p) {
    return p && fin(p.lat) && fin(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 ? { lat: p.lat, lon: p.lon } : null;
  }
  function cleanTerminal(t) {
    const pt = cleanPoint(t); if (!t || !pt) return null;
    return { id: str(t.id, 80), role: ["bottom", "top", "mid"].includes(t.role) ? t.role : null, name: str(t.name, 80), ...pt, elevations: cleanElevations(t.elevations) };
  }
  function cleanAsset(a) {
    if (!a || typeof a.id !== "string") return null;
    const line = (Array.isArray(a.line) ? a.line : []).filter((c) => Array.isArray(c) && fin(c[0]) && fin(c[1]));
    return { id: a.id.slice(0, 80), name: str(a.name, 80) || null, type: typeOf(a.type), osmType: str(a.osmType, 30), zoneIds: (a.zoneIds || []).filter((z) => typeof z === "string"),
      line: line.length >= 2 ? line : null, point: cleanPoint(a.point), terminals: (a.terminals || []).map(cleanTerminal).filter(Boolean),
      capacity: fin(a.capacity) ? a.capacity : null, occupancy: fin(a.occupancy) ? a.occupancy : null,
      source: a.source && typeof a.source === "object" ? { name: str(a.source.name, 200), url: str(a.source.url, 300), asOf: str(a.source.asOf, 40), license: str(a.source.license, 120) } : null,
      verified: a.verified === true, note: str(a.note, 300), flags: (a.flags || []).map((f) => (typeof f === "string" ? f : f && (f.text || f.note || f.kind))).filter(Boolean).map((f) => String(f).slice(0, 200)) };
  }
  function cleanResort(r) {
    const areas = (r.areas || []).map((a) => ({ id: str(a.id, 40), name: str(a.name, 80) })).filter((a) => a.id);
    const zones = (r.zones || []).map((z) => ({ id: str(z.id, 40), name: str(z.name, 80), kind: str(z.kind, 20), areaId: str(z.areaId, 40), ...(cleanPoint(z) || {}), elevations: cleanElevations(z.elevations) })).filter((z) => z.id);
    const inv = r.inventory ? { official: Object.fromEntries(TYPES.map((t) => [t.id, r.inventory.official && fin(r.inventory.official[t.id]) ? r.inventory.official[t.id] : null])),
      total: fin(r.inventory.total) ? r.inventory.total : null, source: str(r.inventory.source, 300), note: str(r.inventory.note, 400), asOf: str(r.inventory.asOf, 40) } : null;
    return { id: str(r.id, 60), name: str(r.name, 120), state: str(r.state, 4), tz: str(r.tz, 40) || "America/New_York", note: str(r.note, 300),
      officialMap: r.officialMap && /^https:\/\//.test(r.officialMap.url || "") ? { url: r.officialMap.url, label: str(r.officialMap.label, 120) } : null,
      areas, zones, assets: (r.assets || []).map(cleanAsset).filter(Boolean), inventory: inv, forecast: r.forecast || null,
      points: (r.points || []).map((p) => ({ id: str(p.id, 80), name: str(p.name, 120), exposed: p.exposed === true, ...(cleanPoint(p) || {}), elevations: cleanElevations(p.elevations) })).filter((p) => p.id && fin(p.lat)) };
  }

  /* the elevation a terminal shows: the most authoritative kind it has */
  function bestElevation(t) {
    for (const k of KINDS) { const e = ((t && t.elevations) || []).find((x) => x.kind === k); if (e) return e; }
    return null;
  }
  /* two kinds more than 30 m apart: flagged, never resolved */
  function discrepancies(t) {
    const es = (t && t.elevations) || [], out = [];
    for (let i = 0; i < es.length; i++) for (let j = i + 1; j < es.length; j++)
      if (es[i].kind !== es[j].kind && Math.abs(es[i].m - es[j].m) > 30) out.push({ a: es[i].kind, b: es[j].kind, diffFt: Math.round(Math.abs(es[i].m - es[j].m) * M_FT) });
    return out;
  }
  /* bottom and top: an asset's two end terminals, ordered by the same elevation kind; unknown without one */
  function ends(a) {
    const ts = a.terminals || [], b = ts.find((t) => t.role === "bottom"), t = ts.find((x) => x.role === "top");
    if (b && t) return { bottom: b, top: t, ordered: "given" };
    if (ts.length < 2) return { bottom: null, top: null, ordered: null };
    const [p, q] = [ts[0], ts[ts.length - 1]];
    for (const k of KINDS) { const ep = p.elevations.find((e) => e.kind === k), eq = q.elevations.find((e) => e.kind === k);
      if (ep && eq && Math.abs(ep.m - eq.m) >= 3) return ep.m < eq.m ? { bottom: p, top: q, ordered: k } : { bottom: q, top: p, ordered: k }; }
    return { bottom: null, top: null, ordered: null, unordered: [p, q] };
  }
  /* vertical rise: same kind at both ends only; DEM rise is an estimate */
  function rise(a) {
    const e = ends(a); if (!e.bottom) return null;
    for (const k of KINDS) { const eb = e.bottom.elevations.find((x) => x.kind === k), et = e.top.elevations.find((x) => x.kind === k);
      if (eb && et) return { ft: Math.round((et.m - eb.m) * M_FT), kind: k, estimate: k === "dem" }; }
    return null;
  }
  /* horizontal length along the line, in feet */
  function lengthFt(a) {
    const L = a.line || []; let m = 0;
    for (let i = 1; i < L.length; i++) { const [x1, y1] = L[i - 1], [x2, y2] = L[i], k = Math.cos(((y1 + y2) / 2) * Math.PI / 180);
      m += Math.hypot((x2 - x1) * 111320 * k, (y2 - y1) * 110540); }
    return L.length >= 2 ? Math.round(m * M_FT) : null;
  }
  /* inventory coverage: mapped assets per type against the resort's published counts */
  function coverage(r) {
    const off = (r.inventory && r.inventory.official) || {}, rows = TYPES.map((t) => ({ type: t.id, label: t.label, one: t.one, mapped: r.assets.filter((a) => a.type === t.id && (a.line || a.point)).length, official: off[t.id] != null ? off[t.id] : null }))
      .filter((x) => x.mapped || x.official);
    const byType = rows.length && rows.every((x) => x.official != null), total = r.inventory && Number.isFinite(r.inventory.total) ? r.inventory.total : null;
    const official = byType ? rows.reduce((s, x) => s + x.official, 0) : total; // by type when published, else the resort's total
    return { rows, mapped: rows.reduce((s, x) => s + x.mapped, 0), official, missing: rows.filter((x) => x.official != null && x.mapped < x.official).map((x) => ({ ...x, missing: x.official - x.mapped })) };
  }
  function filter(r, { type = null, zone = null } = {}) {
    return r.assets.filter((a) => (!type || a.type === type) && (!zone || a.zoneIds.includes(zone)));
  }
  function bounds(r) {
    const cs = r.assets.flatMap((a) => a.line || (a.point ? [[a.point.lon, a.point.lat]] : [])).concat(r.zones.filter((z) => fin(z.lat)).map((z) => [z.lon, z.lat]));
    if (!cs.length) return null;
    return [[Math.min(...cs.map((c) => c[0])), Math.min(...cs.map((c) => c[1]))], [Math.max(...cs.map((c) => c[0])), Math.max(...cs.map((c) => c[1]))]];
  }
  /* GeoJSON for the map: one feature per mapped asset, terminals as points */
  function geojson(r) {
    const lines = r.assets.filter((a) => a.line).map((a) => ({ type: "Feature", id: undefined, properties: { id: a.id, type: a.type, name: a.name || "" }, geometry: { type: "LineString", coordinates: a.line } }));
    const pts = r.assets.flatMap((a) => { const e = ends(a); return [["bottom", e.bottom], ["top", e.top]].filter(([, t]) => t).map(([role, t]) => ({ type: "Feature", properties: { id: a.id, role }, geometry: { type: "Point", coordinates: [t.lon, t.lat] } })); });
    return { lines: { type: "FeatureCollection", features: lines }, terminals: { type: "FeatureCollection", features: pts } };
  }
  /* ws2's forecast-point input (ResortForecastPoints.plan): one location per terminal and zone point */
  function toForecastLayout(r) {
    const locs = [];
    for (const z of r.zones) if (fin(z.lat)) locs.push({ id: z.id, kind: "zone", name: z.name, zoneId: z.id, lat: z.lat, lon: z.lon, elevations: z.elevations });
    for (const a of r.assets) { const e = ends(a);
      for (const [role, t] of [["bottom", e.bottom], ["top", e.top]]) if (t) locs.push({ id: t.id, kind: "terminal", name: `${a.name || a.id} ${role}`, assetId: a.id, zoneId: a.zoneIds[0] || null, lat: t.lat, lon: t.lon, elevations: t.elevations }); }
    return { id: r.id, name: r.name, tz: r.tz, areas: r.areas, locations: locs };
  }
  /* ws2's data (ResortForecastPoints): layout + plan -> this record. Terminals keep ws2's ids (t-<asset>-bottom/top) and
     elevations by kind; zones are ws2's zone points; extra forecast points (e.g. an exposed ridge) come along as points */
  function fromPlan(layout, plan, extra = {}) {
    const loc = Object.fromEntries((layout.locations || []).map((l) => [l.id, l]));
    const inv = layout.inventory || {};
    return cleanResort({
      id: extra.id || layout.id, name: extra.name || layout.name, state: extra.state, tz: layout.tz, note: layout.geometryNote, officialMap: extra.officialMap,
      areas: layout.areas, zones: (layout.locations || []).filter((l) => l.kind === "zone").map((z) => ({ id: z.zoneId || z.id, name: z.name, lat: z.lat, lon: z.lon, elevations: z.elevations })),
      assets: (plan.assets || []).map((a) => ({ id: a.id, name: a.name, type: a.typeGroup || a.type, osmType: a.type, zoneIds: a.zones || [], line: a.line, flags: a.flags,
        terminals: (a.terminals || []).map((id) => { const t = loc[id] || {}; return { id, role: /-bottom$/.test(id) ? "bottom" : /-top$/.test(id) ? "top" : "mid", name: t.name, lat: t.lat, lon: t.lon, elevations: t.elevations }; }),
        source: { name: a.source }, verified: a.verified === true })),
      inventory: { official: inv.resortByType || null, total: inv.resortLiftCount, source: inv.resortSource, note: inv.note },
      points: (layout.locations || []).filter((l) => l.kind === "forecastPoint").map((l) => ({ id: l.id, name: l.name, exposed: l.exposed === true, lat: l.lat, lon: l.lon, elevations: l.elevations })),
      forecast: plan });
  }
  return { M_FT, TYPES, FROM_OSM, typeOf, cleanResort, fromPlan, bestElevation, discrepancies, ends, rise, lengthFt, coverage, filter, bounds, geojson, toForecastLayout };
});
