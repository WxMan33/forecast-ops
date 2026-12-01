/* Street basemap shared by the Maps page and the Event Manager map, matching the Threat Map (assets/threats.js):
   OpenFreeMap Positron (light) or Dark, the street map Predictable uses (OpenStreetMap data via OpenMapTiles; commercial
   use allowed, no keys or request limits, credit required: MapLibre shows the style's own attribution).

   The tuning (tune) and the layer order (stack) are copied from threats.js (tuneBasemap, stackOurLayers, baseLines), so
   the maps look and stack alike. If you change one, change the other.

   Order, bottom to top (the forecaster's rule): land and water → colour fills (the model field) → political boundaries →
   roads (see-through over data) → outlines and markers → labels (road names join the labels).

   If OpenFreeMap does not answer in 6 s, load() returns null and the page keeps its own drawn outline map. */
(function (root) {
  "use strict";
  const URLS = { light: "https://tiles.openfreemap.org/styles/positron", dark: "https://tiles.openfreemap.org/styles/dark" };
  const FONT = ["Noto Sans Bold"]; // a font the street map's glyph server has (our own labels switch to it)

  /* the street map tuned for weather (as Predictable): no buildings, points of interest, airports, rail, house numbers, one-way
     arrows or minor road names; quieter roads on dark; place names bright enough to read over radar (threats.js tuneBasemap) */
  function tune(st, theme) {
    if (!st.sources || !st.sources.openmaptiles) return st;
    const dark = theme === "dark", drop = new Set(["poi", "building", "aeroway", "housenumber", "aerialway", "mountain_peak"]);
    st.layers = st.layers.filter((l) => !drop.has(l["source-layer"]) && !(st.sources[l.source] && st.sources[l.source].type === "raster") && !/^(road_oneway|railway|highway_name_other|highway-name-path|highway-name-minor|highway_path|road_path|bridge_path|tunnel_path|airport)/.test(l.id));
    for (const l of st.layers) {
      const p = l.paint || (l.paint = {});
      if (l.type === "background" && dark) p["background-color"] = "#121519";
      if (!dark && l.type === "fill" && l["source-layer"] === "water") p["fill-color"] = "#b8d4ea";
      if (!dark && l.type === "line" && l["source-layer"] === "waterway") p["line-color"] = "#9fc3e0";
      if (dark && l.type === "line" && l["source-layer"] === "transportation") p["line-color"] = /casing/.test(l.id) ? "#1B1F25" : /motorway/.test(l.id) ? "#3A424C" : "#2A3038";
      if (l.type === "symbol" && l["source-layer"] === "place") { const mz = /state/.test(l.id) ? 5 : /city/.test(l.id) ? 4.5 : /country/.test(l.id) ? 0 : 7; if (mz > (l.minzoom || 0)) l.minzoom = mz; }
      if (l.type === "symbol" && l["source-layer"] === "place") { const big = /city|state|country/.test(l.id);
        p["text-color"] = dark ? (big ? "#D3D9E0" : "#AEB7C1") : (big ? "#2F3843" : "#4A5562"); p["text-halo-color"] = dark ? "rgba(10,13,17,0.9)" : "rgba(255,255,255,0.9)"; p["text-halo-width"] = 1.3; p["text-halo-blur"] = 0.3; }
    }
    st.layers.forEach((l) => { l.metadata = { ...(l.metadata || {}), "fo:street": 1 }; }); // marks the street map's own layers (theme swaps)
    return st;
  }
  async function load(theme, ms = 6000) {
    const c = typeof AbortController === "function" ? new AbortController() : null, timer = setTimeout(() => c && c.abort(), ms);
    try { const r = await fetch(URLS[theme === "dark" ? "dark" : "light"], c ? { signal: c.signal } : {}); if (!r.ok) throw Error("HTTP " + r.status);
      const j = await r.json(); if (!j || !j.layers || !j.sources || !j.sources.openmaptiles) throw Error("not a style"); return tune(j, theme === "dark" ? "dark" : "light"); }
    catch (e) { return null; } finally { clearTimeout(timer); }
  }
  const isStreet = (l) => !!(l && l.metadata && l.metadata["fo:street"]);
  const isBoundary = (l) => isStreet(l) && l.type === "line" && /^boundar(y|ies)$/.test(l["source-layer"] || "");
  const isRoad = (l) => isStreet(l) && l.type === "line" && /^(roads|transportation)$/.test(l["source-layer"] || "") && !/^aeroway/.test(l.id);
  const ROAD_OPACITY = ["interpolate", ["linear"], ["zoom"], 4, 0.25, 7, 0.45, 10, 0.7, 13, 0.85]; // threats.js stackOurLayers

  /* clearer state lines than the street map's own (threats.js baseLines: "hu-state", from the same vector tiles) */
  function stateLines(map, light) {
    const col = light ? "#52606d" : "#b8c2cc";
    if (!map.getLayer("hu-state")) map.addLayer({ id: "hu-state", type: "line", source: "openmaptiles", "source-layer": "boundary", minzoom: 3, filter: ["all", ["==", ["get", "admin_level"], 4], ["!=", ["get", "maritime"], 1]],
      paint: { "line-color": col, "line-opacity": 0.85, "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.8, 8, 1.8] } });
    else map.setPaintProperty("hu-state", "line-color", col);
  }
  /* put every layer in the forecaster's order. ours = { fills, boundaries, outlines, labels }: our own layer ids per group */
  function stack(map, ours) {
    const layers = map.getStyle().layers, have = (id) => !!map.getLayer(id), mine = new Set([].concat(ours.fills || [], ours.boundaries || [], ours.outlines || [], ours.labels || [], ["hu-state"]));
    const street = layers.filter((l) => isStreet(l));
    const base = street.filter((l) => l.type !== "symbol" && !isBoundary(l) && !isRoad(l)).map((l) => l.id);
    const order = [
      ...layers.filter((l) => !isStreet(l) && !mine.has(l.id) && l.type === "background").map((l) => l.id),
      ...base,
      ...(ours.fills || []),
      ...street.filter(isBoundary).map((l) => l.id), "hu-state", ...(ours.boundaries || []),
      ...street.filter(isRoad).map((l) => l.id),
      ...(ours.outlines || []),
      ...street.filter((l) => l.type === "symbol").map((l) => l.id),
      ...(ours.labels || []),
    ].filter(have);
    for (const id of order) map.moveLayer(id); // each to the top in turn: the list becomes the stack
    for (const l of street) if (isRoad(l)) map.setPaintProperty(l.id, "line-opacity", ROAD_OPACITY);
  }
  /* light/dark: both styles share tiles, fonts and icons, so only the street map's layers are swapped (our layers, including a
     custom WebGL layer, stay where they are) */
  function swapTheme(map, next) {
    for (const l of map.getStyle().layers) if (isStreet(l)) map.removeLayer(l.id);
    const first = map.getStyle().layers[0];
    for (const l of next.layers) map.addLayer(l, first && first.id);
  }
  const api = { URLS, FONT, tune, load, stack, swapTheme, stateLines, isStreet, isBoundary, isRoad };
  if (typeof module === "object" && module.exports) module.exports = api; else root.StreetBasemap = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
