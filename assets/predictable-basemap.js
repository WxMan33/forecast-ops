/* Predictable basemap: one shared MapLibre style for Live Venue, Threat Map, Severe and Event Manager (DESIGN PREVIEW).
   Data: OpenFreeMap vector tiles (OpenMapTiles schema, built from OpenStreetMap). Glyphs: Noto Sans (SIL OFL 1.1) as
   served by OpenFreeMap. Route badges: our own canvas drawings (no sprite sheet, no sign shapes, nothing copied from another map).
   Credit that must stay visible wherever this map is shown or exported: "OpenFreeMap © OpenMapTiles Data from
   OpenStreetMap" (OpenStreetMap data is ODbL; the credit links to openstreetmap.org/copyright).

   Weather sits in three slots so it always reads above the base:
     - radar and other fields: before PB.SLOTS.radar (above land and water, under roads, boundaries and labels)
     - warnings, watches, outlooks: before PB.SLOTS.hazards (above roads and boundaries, under place labels)
     - venue pins, rings, gauges, storm markers: no beforeId (on top of everything)
   Route badges are one original rounded-label design, told apart by colour and an explicit prefix: "I-75" (blue),
   "US 50" (white, dark outline), "SR 32" (grey). No highway-sign shapes (heads-up#76 7785613862).
   County lines are thin and fade in over regional zoom (5.5-7), under state lines, as in Live Venue (heads-up#76 7784930350).
   A page with its own county lines and County lines toggle passes PB.style({ counties: false }) so lines are never doubled
   and the toggle hides them all.
   Green: no wood, grass or farmland fills; a subtle park fill appears only when the visible map is about 15 miles across
   or closer (attachShields keeps it in step with zoom and map size), so regional views carry no green patches (heads-up#76 7925575941).
   Usage: new maplibregl.Map({ style: PB.style({ theme: "light" | "dark", tv: false }) }); PB.attachShields(map).
   With a TileJSON already fetched (to know the tiles answer), pass it: PB.style({ theme, tilejson }).
   Options for pages that draw weather above the roads (Live Venue); the defaults leave the style unchanged:
     glyphs                label glyph URL template (default OpenFreeMap's Noto Sans), e.g. a local protocol when third-party hosts are blocked
     typeScale             text size multiplier (default 1, or 1.4 with tv: true)
     roadOpacity           0-1, or a zoom expression, for road casings and fills, so radar and warnings under the roads show through (default opaque)
     boundariesUnderRoads  draw state and country lines just under the first road line instead of above the roads (default false)
     badgeMinzoom          zoom where route badges start (default 6) */
(function (root) {
  "use strict";
  const OFM = "https://tiles.openfreemap.org", TILEJSON = OFM + "/planet";
  const ATTRIBUTION = '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> '
    + '<a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a> '
    + 'Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
  const ATTRIBUTION_TEXT = "OpenFreeMap © OpenMapTiles Data from OpenStreetMap";
  const SLOTS = { radar: "pb-slot-radar", hazards: "pb-slot-hazards" };
  const FONT = { regular: ["Noto Sans Regular"], bold: ["Noto Sans Bold"], italic: ["Noto Sans Italic"] };

  /* Palettes: low-chroma base so NWS warning colours, radar and gauge colours keep their meaning and contrast.
     Roads stay neutral (no yellow or orange motorways that read as a hazard). */
  const PALETTE = {
    light: {
      // water and waterways: Live Venue's light water, so the portfolio maps match
      bg: "#eef0f1", water: "#b8d4ea", waterLine: "#9fc3e0", wood: "#e2e8e0", grass: "#e7ece3", park: "#dce7d9",
      residential: "#e8e9ea", industrial: "#e6e4e1", building: "#dcdde0", buildingLine: "#cbcdd1",
      motorway: "#ffffff", motorwayCase: "#a9b1bb", major: "#ffffff", majorCase: "#bcc2ca", minor: "#ffffff", minorCase: "#d1d5da",
      rail: "#c3c7cc", country: "#7b8591", state: "#949ca6", county: "#737d87",
      label: "#2f3640", labelSoft: "#5d6672", labelFaint: "#7c8590", halo: "rgba(255,255,255,0.92)",
      stateLabel: "#8a929c", waterLabel: "#5a7d98", poi: "#6c7480"
    },
    dark: {
      // background: Live Venue's dark background
      bg: "#121519", water: "#0f1820", waterLine: "#1d2a36", wood: "#1d2420", grass: "#1e2421", park: "#1c2620",
      residential: "#1f2328", industrial: "#212326", building: "#262a30", buildingLine: "#30353c",
      motorway: "#59626e", motorwayCase: "#121519", major: "#454c56", majorCase: "#121519", minor: "#343a42", minorCase: "#121519",
      rail: "#3a4048", country: "#8a939e", state: "#6b737d", county: "#929da8",
      label: "#dde2e8", labelSoft: "#b2bac4", labelFaint: "#8d96a1", halo: "rgba(20,23,27,0.92)",
      stateLabel: "#7f8893", waterLabel: "#6f8da6", poi: "#97a0ab"
    }
  };

  const shieldNets = ["us-interstate", "us-highway", "us-state"];
  const COUNTY_LAYER = "pb-boundary-county";
  const PARK_LAYER = "pb-park", PARK_MILES = 15; // park fill only when the visible map is this many miles across or closer
  /* the broad gray land-use fills (residential, commercial, industrial) follow the same local-scale rule as parks: at metro and
     regional scale they read as gray patches under radar and outlooks (heads-up#76 7935154611). Buildings and stadium
     footprints keep their own street-zoom minzooms. */
  const LANDUSE_LAYERS = ["pb-landuse-residential", "pb-landuse-industrial"], LOCAL_LAYERS = [PARK_LAYER, ...LANDUSE_LAYERS];
  /* Route badges: the label carries its own prefix, so the kind of road reads without relying on colour. */
  const BADGE = {
    "us-interstate": { prefix: "I-", fill: "#1f4fa3", line: "#ffffff", text: "#ffffff" },
    "us-highway": { prefix: "US ", fill: "#ffffff", line: "#1c2128", text: "#1c2128" },
    "us-state": { prefix: "SR ", fill: "#e9ebee", line: "#6c7480", text: "#1c2128" }
  };

  function style(opts) {
    const o = Object.assign({ theme: "light", tv: false, counties: true, tilejson: null, glyphs: null, typeScale: null, roadOpacity: null, boundariesUnderRoads: false, badgeMinzoom: 6 }, opts || {});
    const tv = !!o.tv, P = PALETTE[o.theme === "dark" || tv ? "dark" : "light"];
    const k = Number(o.typeScale) > 0 ? Number(o.typeScale) : tv ? 1.4 : 1; // TV: larger type everywhere
    const sz = (stops) => ["interpolate", ["linear"], ["zoom"], ...stops.flatMap((v, i) => (i % 2 ? [v * k] : [v]))];
    const lw = (stops) => ["interpolate", ["exponential", 1.5], ["zoom"], ...stops];
    const L = [];
    const add = (l) => L.push(l);
    const src = "openmaptiles";

    add({ id: "pb-background", type: "background", paint: { "background-color": P.bg } });
    // land cover and use: present but quiet
    /* No wood, grass or farmland fills: at regional scale they read as green patches that compete with radar and
       outlooks (heads-up#76 7925575941). Parks are the only green, and only at local scale (see attachShields). */
    // residential, commercial and industrial: hidden until the visible map is about 15 miles across or closer (attachShields)
    add({ id: "pb-landuse-residential", type: "fill", source: src, "source-layer": "landuse", minzoom: 9, layout: { visibility: "none" }, filter: ["in", ["get", "class"], ["literal", ["residential", "suburb", "neighbourhood"]]],
      paint: { "fill-color": P.residential, "fill-opacity": ["interpolate", ["linear"], ["zoom"], 9, 0.3, 13, 0.8] } });
    add({ id: "pb-landuse-industrial", type: "fill", source: src, "source-layer": "landuse", minzoom: 11, layout: { visibility: "none" }, filter: ["in", ["get", "class"], ["literal", ["industrial", "commercial", "retail"]]],
      paint: { "fill-color": P.industrial, "fill-opacity": 0.7 } });
    // parks: a subtle fill, hidden until the visible map is about 15 miles across or closer (attachShields shows it)
    add({ id: PARK_LAYER, type: "fill", source: src, "source-layer": "park", minzoom: 10, layout: { visibility: "none" }, paint: { "fill-color": P.park, "fill-opacity": 0.55 } });
    add({ id: "pb-landuse-stadium", type: "fill", source: src, "source-layer": "landuse", minzoom: 13, filter: ["in", ["get", "class"], ["literal", ["stadium", "pitch"]]],
      paint: { "fill-color": P.park, "fill-outline-color": P.buildingLine } });
    // water
    add({ id: "pb-water", type: "fill", source: src, "source-layer": "water", filter: ["!=", ["get", "brunnel"], "tunnel"], paint: { "fill-color": P.water } });
    add({ id: "pb-waterway", type: "line", source: src, "source-layer": "waterway", minzoom: 8, filter: ["!=", ["get", "brunnel"], "tunnel"],
      paint: { "line-color": P.waterLine, "line-width": lw([8, 0.5, 14, 2, 18, 6]) } });
    // radar and other fields go here: above land and water, under roads, boundaries and labels
    add({ id: SLOTS.radar, type: "background", paint: { "background-opacity": 0 } });
    // buildings: subtle, street zoom only
    add({ id: "pb-building", type: "fill", source: src, "source-layer": "building", minzoom: 14,
      paint: { "fill-color": P.building, "fill-outline-color": P.buildingLine, "fill-opacity": ["interpolate", ["linear"], ["zoom"], 14, 0, 15, 0.9] } });
    add({ id: "pb-aeroway", type: "line", source: src, "source-layer": "aeroway", minzoom: 11, filter: ["in", ["get", "class"], ["literal", ["runway", "taxiway"]]],
      paint: { "line-color": P.majorCase, "line-width": lw([11, 1, 15, 10]) } });
    const boundaries = () => {
      // boundaries
      // county lines: Live Venue's look (thin, subdued, fading in over regional zoom, no names), always under state lines
      if (o.counties !== false) add({ id: COUNTY_LAYER, type: "line", source: src, "source-layer": "boundary", minzoom: 5.5, filter: ["all", ["==", ["get", "admin_level"], 6], ["!=", ["get", "maritime"], 1]],
        paint: { "line-color": P.county, "line-opacity": ["interpolate", ["linear"], ["zoom"], 5.5, 0, 7, 0.55], "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.45, 10, 0.75, 14, 1] } });
      add({ id: "pb-boundary-state", type: "line", source: src, "source-layer": "boundary", minzoom: 2, filter: ["all", ["==", ["get", "admin_level"], 4], ["!=", ["get", "maritime"], 1]],
        paint: { "line-color": P.state, "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.6, 7, 1.2, 12, 2], "line-dasharray": [4, 2, 1, 2] } });
      add({ id: "pb-boundary-country", type: "line", source: src, "source-layer": "boundary", filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1], ["!=", ["get", "disputed"], 1]],
        paint: { "line-color": P.country, "line-width": ["interpolate", ["linear"], ["zoom"], 2, 0.8, 7, 1.6, 12, 2.5] } });
    };
    if (o.boundariesUnderRoads) boundaries(); // just under the first road line
    // roads: casings then fills, ranked (see-through when roadOpacity is set, so weather under them stays readable)
    const ro = Number(o.roadOpacity), roadOp = Array.isArray(o.roadOpacity) ? { "line-opacity": o.roadOpacity } : o.roadOpacity != null && ro >= 0 && ro < 1 ? { "line-opacity": ro } : {};
    const road = (id, classes, minzoom, color, caseColor, wide, caseFrom) => {
      const f = ["all", ["in", ["get", "class"], ["literal", classes]], ["!=", ["get", "brunnel"], "tunnel"]];
      if (caseFrom != null) add({ id: id + "-case", type: "line", source: src, "source-layer": "transportation", minzoom: caseFrom, filter: f,
        layout: { "line-cap": "round", "line-join": "round" }, paint: Object.assign({ "line-color": caseColor, "line-width": lw(wide.map((v, i) => (i % 2 ? v + 1.6 : v))) }, roadOp) });
      add({ id, type: "line", source: src, "source-layer": "transportation", minzoom, filter: f,
        layout: { "line-cap": "round", "line-join": "round" }, paint: Object.assign({ "line-color": color, "line-width": lw(wide) }, roadOp) });
    };
    road("pb-road-minor", ["minor", "service"], 12, P.minor, P.minorCase, [12, 0.5, 15, 3, 18, 12], 13);
    road("pb-road-secondary", ["secondary", "tertiary"], 9, P.major, P.majorCase, [9, 0.4, 12, 1.2, 15, 4, 18, 14], 11);
    road("pb-road-primary", ["primary", "trunk"], 7, P.major, P.majorCase, [7, 0.4, 10, 1.2, 14, 4, 18, 18], 10);
    road("pb-road-motorway", ["motorway"], 5, P.motorway, P.motorwayCase, [5, 0.5, 8, 1.2, 12, 2.6, 15, 6, 18, 22], 7);
    add({ id: "pb-rail", type: "line", source: src, "source-layer": "transportation", minzoom: 11, filter: ["==", ["get", "class"], "rail"],
      paint: { "line-color": P.rail, "line-width": lw([11, 0.5, 16, 1.5]), "line-dasharray": [3, 2] } });
    if (!o.boundariesUnderRoads) boundaries();
    // warnings, watches, outlooks go here: above roads and boundaries, under place labels
    add({ id: SLOTS.hazards, type: "background", paint: { "background-opacity": 0 } });

    const name = ["coalesce", ["get", "name_en"], ["get", "name"]];
    const textBase = (font, size, color, extra) => ({ layout: Object.assign({ "text-field": name, "text-font": font, "text-size": size }, extra && extra.layout),
      paint: Object.assign({ "text-color": color, "text-halo-color": P.halo, "text-halo-width": 1.4 * (tv ? 1.15 : 1), "text-halo-blur": 0.4 }, extra && extra.paint) });
    // water and street names (TV: lakes, major streets and stadiums only, still at street zoom)
    {
      if (!tv) add(Object.assign({ id: "pb-label-water", type: "symbol", source: src, "source-layer": "water_name", minzoom: 5, filter: ["in", ["get", "class"], ["literal", ["lake", "bay", "sea", "ocean"]]] },
        textBase(FONT.italic, sz([5, 10, 10, 13]), P.waterLabel, { layout: { "text-letter-spacing": 0.08 } })));
      if (!tv) add(Object.assign({ id: "pb-label-river", type: "symbol", source: src, "source-layer": "waterway", minzoom: 11, filter: ["==", ["get", "class"], "river"] },
        textBase(FONT.italic, sz([11, 10, 16, 13]), P.waterLabel, { layout: { "symbol-placement": "line", "text-letter-spacing": 0.1 } })));
      add(Object.assign({ id: "pb-label-road", type: "symbol", source: src, "source-layer": "transportation_name", minzoom: tv ? 14 : 13,
        filter: ["in", ["get", "class"], ["literal", tv ? ["primary", "secondary", "trunk"] : ["primary", "secondary", "tertiary", "minor", "trunk"]]] },
        textBase(FONT.regular, sz([13, 10, 17, 13]), P.labelSoft, { layout: { "symbol-placement": "line", "text-max-angle": 30 } })));
      add(Object.assign({ id: "pb-label-poi", type: "symbol", source: src, "source-layer": "poi", minzoom: 15,
        filter: ["all", ["in", ["get", "class"], ["literal", tv ? ["stadium"] : ["stadium", "sports", "park", "hospital", "college", "school", "attraction", "theatre"]]], ["<=", ["get", "rank"], 25]] },
        textBase(FONT.regular, sz([15, 10.5, 18, 12.5]), P.poi, { layout: { "text-max-width": 8 } })));
    }
    // route badges: one original rounded label, sized to its text (icon-text-fit), registered at run time (PB.attachShields)
    const shieldFilter = ["all", ["in", ["get", "network"], ["literal", tv ? ["us-interstate"] : shieldNets]], ["has", "ref"], ["<=", ["get", "ref_length"], 3]];
    const net = (k) => ["match", ["get", "network"], "us-interstate", BADGE["us-interstate"][k], "us-highway", BADGE["us-highway"][k], BADGE["us-state"][k]];
    add({ id: "pb-shield", type: "symbol", source: src, "source-layer": "transportation_name", minzoom: Number(o.badgeMinzoom) >= 0 ? Number(o.badgeMinzoom) : 6, filter: shieldFilter,
      layout: {
        "symbol-placement": "line", "symbol-spacing": tv ? 420 : ["interpolate", ["linear"], ["zoom"], 6, 260, 12, 380],
        "icon-image": ["concat", "pb-badge-", ["get", "network"]], "icon-text-fit": "both", "icon-text-fit-padding": [2, 4, 2, 4],
        "icon-rotation-alignment": "viewport",
        "text-field": ["concat", net("prefix"), ["get", "ref"]], "text-font": FONT.bold,
        "text-size": tv ? 13.5 : ["interpolate", ["linear"], ["zoom"], 6, 9.5, 10, 11],
        "text-rotation-alignment": "viewport", "text-letter-spacing": 0.02,
        "symbol-sort-key": ["match", ["get", "network"], "us-interstate", 1, "us-highway", 2, 3]
      },
      paint: { "text-color": net("text") } });
    // places, ranked by zoom; TV keeps states, cities and larger towns only
    add(Object.assign({ id: "pb-label-neighbourhood", type: "symbol", source: src, "source-layer": "place", minzoom: tv ? 13 : 12,
      filter: ["in", ["get", "class"], ["literal", ["suburb", "neighbourhood", "quarter"]]] },
      textBase(FONT.regular, sz([12, 10.5, 16, 13]), P.labelFaint, { layout: { "text-transform": "uppercase", "text-letter-spacing": 0.12, "text-max-width": 7 } })));
    add(Object.assign({ id: "pb-label-village", type: "symbol", source: src, "source-layer": "place", minzoom: tv ? 22 : 10,
      filter: ["in", ["get", "class"], ["literal", ["village", "hamlet"]]] }, textBase(FONT.regular, sz([10, 10.5, 14, 13]), P.labelSoft)));
    add(Object.assign({ id: "pb-label-town", type: "symbol", source: src, "source-layer": "place", minzoom: tv ? 9 : 7.5,
      filter: ["==", ["get", "class"], "town"] }, textBase(FONT.regular, sz([7.5, 10.5, 12, 14]), P.labelSoft, { layout: { "symbol-sort-key": ["get", "rank"] } })));
    add(Object.assign({ id: "pb-label-city", type: "symbol", source: src, "source-layer": "place", minzoom: 4,
      filter: ["all", ["==", ["get", "class"], "city"], ["<=", ["coalesce", ["get", "rank"], 10], ["step", ["zoom"], tv ? 2 : 3, 5, tv ? 4 : 6, 7, 10]]] },
      textBase(FONT.bold, ["interpolate", ["linear"], ["zoom"], 4, ["match", ["get", "rank"], [1, 2], 12 * k, 10.5 * k], 8, ["match", ["get", "rank"], [1, 2, 3], 15 * k, 13 * k], 12, 17 * k],
        P.label, { layout: { "symbol-sort-key": ["get", "rank"], "text-max-width": 8 } })));
    add(Object.assign({ id: "pb-label-state", type: "symbol", source: src, "source-layer": "place", minzoom: 3, maxzoom: 8,
      filter: ["==", ["get", "class"], "state"] },
      textBase(FONT.bold, sz([3, 9, 5, 12, 7, 14]), P.stateLabel, { layout: { "text-transform": "uppercase", "text-letter-spacing": 0.32, "text-max-width": 9, "text-padding": 6 },
        paint: { "text-halo-width": 1 } })));
    add(Object.assign({ id: "pb-label-country", type: "symbol", source: src, "source-layer": "place", minzoom: 1, maxzoom: 6,
      filter: ["all", ["==", ["get", "class"], "country"], ["!=", ["get", "iso_a2"], "US"]] },
      textBase(FONT.bold, sz([1, 10, 5, 13]), P.labelSoft, { layout: { "text-transform": "uppercase", "text-letter-spacing": 0.2 } })));

    return {
      version: 8, name: `Predictable ${tv ? "TV" : o.theme}`,
      metadata: { "predictable:slots": SLOTS, "predictable:theme": tv ? "tv" : o.theme },
      glyphs: typeof o.glyphs === "string" && o.glyphs ? o.glyphs : OFM + "/fonts/{fontstack}/{range}.pbf",
      sources: { [src]: o.tilejson && o.tilejson.tiles && o.tilejson.tiles.length
        ? { type: "vector", tiles: o.tilejson.tiles, minzoom: o.tilejson.minzoom || 0, maxzoom: o.tilejson.maxzoom || 14, attribution: ATTRIBUTION }
        : { type: "vector", url: TILEJSON, attribution: ATTRIBUTION } },
      layers: L
    };
  }

  /* Route badge: a rounded label in the network's colours, drawn on a canvas at device resolution. The middle stretches
     (stretchX/stretchY) so MapLibre sizes it to "I-75", "US 127" or "SR 32" with icon-text-fit. */
  function drawBadge(network, ratio) {
    const b = BADGE[network], s = ratio, w = 20 * s, h = 18 * s, r = 4 * s, c = document.createElement("canvas");
    c.width = Math.round(w); c.height = Math.round(h);
    const g = c.getContext("2d"), inset = 1 * s;
    g.beginPath(); g.roundRect ? g.roundRect(inset, inset, w - 2 * inset, h - 2 * inset, r) : g.rect(inset, inset, w - 2 * inset, h - 2 * inset);
    g.fillStyle = b.fill; g.fill(); g.strokeStyle = b.line; g.lineWidth = 1.3 * s; g.stroke();
    return { data: g.getImageData(0, 0, c.width, c.height),
      opts: { pixelRatio: ratio, stretchX: [[6 * s, 14 * s]], stretchY: [[6 * s, 12 * s]], content: [4 * s, 3 * s, 16 * s, 15 * s] } };
  }
  /* Visible map width in miles, east to west through the centre (no rotation or pitch on these maps). */
  function milesAcross(map) {
    const c = map.getCenter(), w = map.getContainer().clientWidth || 0;
    return w * 40075016.686 * Math.cos(c.lat * Math.PI / 180) / (512 * Math.pow(2, map.getZoom())) / 1609.344;
  }
  /* Park and land-use fills at local scale only: shown when the visible map is about PARK_MILES across or closer, on phone and
     desktop alike. */
  function localParks(map) {
    const sync = () => { const on = milesAcross(map) <= PARK_MILES ? "visible" : "none";
      for (const id of LOCAL_LAYERS) if (map.getLayer(id) && map.getLayoutProperty(id, "visibility") !== on) map.setLayoutProperty(id, "visibility", on); };
    map.on("styledata", sync); map.on("zoomend", sync); map.on("moveend", sync); map.on("resize", sync); sync();
  }
  function attachShields(map) {
    localParks(map); // every page that uses this style calls attachShields, so the local-only park and land-use rule rides along
    const ratio = Math.min(3, Math.max(1, Math.ceil(window.devicePixelRatio || 1)));
    map.on("styleimagemissing", (e) => {
      const m = /^pb-badge-(us-interstate|us-highway|us-state)$/.exec(e.id);
      if (!m || map.hasImage(e.id)) return;
      const b = drawBadge(m[1], ratio); map.addImage(e.id, b.data, b.opts);
    });
  }
  /* County lines on or off for a page that keeps the street map's county layer (the default style). */
  function setCountyLines(map, on) {
    if (map.getLayer(COUNTY_LAYER)) map.setLayoutProperty(COUNTY_LAYER, "visibility", on ? "visible" : "none");
  }

  root.PB = { style, attachShields, setCountyLines, milesAcross, COUNTY_LAYER, PARK_LAYER, PARK_MILES, LANDUSE_LAYERS, BADGE, SLOTS, ATTRIBUTION, ATTRIBUTION_TEXT, PALETTE, TILEJSON };
})(typeof window !== "undefined" ? window : globalThis);
