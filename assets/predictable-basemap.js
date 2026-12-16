/* Predictable basemap: one shared MapLibre style for Live Venue, Threat Map, Severe and Event Manager (DESIGN PREVIEW).
   Data: OpenFreeMap vector tiles (OpenMapTiles schema, built from OpenStreetMap). Glyphs: Noto Sans (SIL OFL 1.1) as
   served by OpenFreeMap. Route shields: our own canvas drawings (no sprite sheet, nothing copied from another map).
   Credit that must stay visible wherever this map is shown or exported: "OpenFreeMap © OpenMapTiles Data from
   OpenStreetMap" (OpenStreetMap data is ODbL; the credit links to openstreetmap.org/copyright).

   Weather sits in three slots so it always reads above the base:
     - radar and other fields: before PB.SLOTS.radar (above land and water, under roads, boundaries and labels)
     - warnings, watches, outlooks: before PB.SLOTS.hazards (above roads and boundaries, under place labels)
     - venue pins, rings, gauges, storm markers: no beforeId (on top of everything)
   Interstate routes ship as a plain blue badge with the number. The drawn Interstate shield is PREVIEW ONLY
   (PB.style({ drawnShields: true }) with PB.attachShields(map, { drawn: true })) until its commercial use is cleared (heads-up#76).
   Usage: new maplibregl.Map({ style: PB.style({ theme: "light" | "dark", tv: false }) }); PB.attachShields(map).
   With a TileJSON already fetched (to know the tiles answer), pass it: PB.style({ theme, tilejson }). */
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
      bg: "#eef0f1", water: "#bfd2e0", waterLine: "#a9c1d3", wood: "#e2e8e0", grass: "#e7ece3", park: "#dce7d9",
      residential: "#e8e9ea", industrial: "#e6e4e1", building: "#dcdde0", buildingLine: "#cbcdd1",
      motorway: "#ffffff", motorwayCase: "#a9b1bb", major: "#ffffff", majorCase: "#bcc2ca", minor: "#ffffff", minorCase: "#d1d5da",
      rail: "#c3c7cc", country: "#7b8591", state: "#949ca6", county: "#c4c9cf",
      label: "#2f3640", labelSoft: "#5d6672", labelFaint: "#7c8590", halo: "rgba(255,255,255,0.92)",
      stateLabel: "#8a929c", waterLabel: "#5a7d98", poi: "#6c7480"
    },
    dark: {
      bg: "#1a1e23", water: "#0f1820", waterLine: "#1d2a36", wood: "#1d2420", grass: "#1e2421", park: "#1c2620",
      residential: "#1f2328", industrial: "#212326", building: "#262a30", buildingLine: "#30353c",
      motorway: "#59626e", motorwayCase: "#1a1e23", major: "#454c56", majorCase: "#1a1e23", minor: "#343a42", minorCase: "#1a1e23",
      rail: "#3a4048", country: "#8a939e", state: "#6b737d", county: "#3a4048",
      label: "#dde2e8", labelSoft: "#b2bac4", labelFaint: "#8d96a1", halo: "rgba(20,23,27,0.92)",
      stateLabel: "#7f8893", waterLabel: "#6f8da6", poi: "#97a0ab"
    }
  };

  const shieldNets = ["us-interstate", "us-highway", "us-state"];

  function style(opts) {
    const o = Object.assign({ theme: "light", tv: false, drawnShields: false, tilejson: null }, opts || {});
    const tv = !!o.tv, P = PALETTE[o.theme === "dark" || tv ? "dark" : "light"];
    const k = tv ? 1.4 : 1; // TV: larger type everywhere
    const sz = (stops) => ["interpolate", ["linear"], ["zoom"], ...stops.flatMap((v, i) => (i % 2 ? [v * k] : [v]))];
    const lw = (stops) => ["interpolate", ["exponential", 1.5], ["zoom"], ...stops];
    const L = [];
    const add = (l) => L.push(l);
    const src = "openmaptiles";

    add({ id: "pb-background", type: "background", paint: { "background-color": P.bg } });
    // land cover and use: present but quiet
    add({ id: "pb-landcover-wood", type: "fill", source: src, "source-layer": "landcover", minzoom: 6, filter: ["==", ["get", "class"], "wood"],
      paint: { "fill-color": P.wood, "fill-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0.4, 10, 0.8] } });
    add({ id: "pb-landcover-grass", type: "fill", source: src, "source-layer": "landcover", minzoom: 8, filter: ["in", ["get", "class"], ["literal", ["grass", "farmland"]]],
      paint: { "fill-color": P.grass, "fill-opacity": 0.5 } });
    add({ id: "pb-landuse-residential", type: "fill", source: src, "source-layer": "landuse", minzoom: 9, filter: ["in", ["get", "class"], ["literal", ["residential", "suburb", "neighbourhood"]]],
      paint: { "fill-color": P.residential, "fill-opacity": ["interpolate", ["linear"], ["zoom"], 9, 0.3, 13, 0.8] } });
    add({ id: "pb-landuse-industrial", type: "fill", source: src, "source-layer": "landuse", minzoom: 11, filter: ["in", ["get", "class"], ["literal", ["industrial", "commercial", "retail"]]],
      paint: { "fill-color": P.industrial, "fill-opacity": 0.7 } });
    add({ id: "pb-park", type: "fill", source: src, "source-layer": "park", minzoom: 8, paint: { "fill-color": P.park, "fill-opacity": 0.8 } });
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
    // roads: casings then fills, ranked
    const road = (id, classes, minzoom, color, caseColor, wide, caseFrom) => {
      const f = ["all", ["in", ["get", "class"], ["literal", classes]], ["!=", ["get", "brunnel"], "tunnel"]];
      if (caseFrom != null) add({ id: id + "-case", type: "line", source: src, "source-layer": "transportation", minzoom: caseFrom, filter: f,
        layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": caseColor, "line-width": lw(wide.map((v, i) => (i % 2 ? v + 1.6 : v))) } });
      add({ id, type: "line", source: src, "source-layer": "transportation", minzoom, filter: f,
        layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": color, "line-width": lw(wide) } });
    };
    road("pb-road-minor", ["minor", "service"], 12, P.minor, P.minorCase, [12, 0.5, 15, 3, 18, 12], 13);
    road("pb-road-secondary", ["secondary", "tertiary"], 9, P.major, P.majorCase, [9, 0.4, 12, 1.2, 15, 4, 18, 14], 11);
    road("pb-road-primary", ["primary", "trunk"], 7, P.major, P.majorCase, [7, 0.4, 10, 1.2, 14, 4, 18, 18], 10);
    road("pb-road-motorway", ["motorway"], 5, P.motorway, P.motorwayCase, [5, 0.5, 8, 1.2, 12, 2.6, 15, 6, 18, 22], 7);
    add({ id: "pb-rail", type: "line", source: src, "source-layer": "transportation", minzoom: 11, filter: ["==", ["get", "class"], "rail"],
      paint: { "line-color": P.rail, "line-width": lw([11, 0.5, 16, 1.5]), "line-dasharray": [3, 2] } });
    // boundaries
    add({ id: "pb-boundary-county", type: "line", source: src, "source-layer": "boundary", minzoom: 8, filter: ["all", ["==", ["get", "admin_level"], 6], ["!=", ["get", "maritime"], 1]],
      paint: { "line-color": P.county, "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.4, 12, 1], "line-dasharray": [2, 2] } });
    add({ id: "pb-boundary-state", type: "line", source: src, "source-layer": "boundary", minzoom: 2, filter: ["all", ["==", ["get", "admin_level"], 4], ["!=", ["get", "maritime"], 1]],
      paint: { "line-color": P.state, "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.6, 7, 1.2, 12, 2], "line-dasharray": [4, 2, 1, 2] } });
    add({ id: "pb-boundary-country", type: "line", source: src, "source-layer": "boundary", filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1], ["!=", ["get", "disputed"], 1]],
      paint: { "line-color": P.country, "line-width": ["interpolate", ["linear"], ["zoom"], 2, 0.8, 7, 1.6, 12, 2.5] } });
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
    // route shields: original drawings registered at run time (PB.attachShields)
    const shieldFilter = ["all", ["in", ["get", "network"], ["literal", tv ? ["us-interstate"] : shieldNets]], ["has", "ref"], ["<=", ["get", "ref_length"], 3]];
    add({ id: "pb-shield", type: "symbol", source: src, "source-layer": "transportation_name", minzoom: tv ? 6 : 6, filter: shieldFilter,
      layout: {
        "symbol-placement": "line", "symbol-spacing": tv ? 420 : ["interpolate", ["linear"], ["zoom"], 6, 260, 12, 380],
        "icon-image": ["concat", "pb-shield-", ["get", "network"], "-", ["to-string", ["get", "ref_length"]]],
        "icon-rotation-alignment": "viewport", "icon-size": tv ? 1.25 : ["interpolate", ["linear"], ["zoom"], 6, 0.82, 10, 1],
        "text-field": ["get", "ref"], "text-font": FONT.bold, "text-size": tv ? 13.5 : ["interpolate", ["linear"], ["zoom"], 6, 9.5, 10, 11],
        "text-rotation-alignment": "viewport", "text-offset": o.drawnShields ? ["case", ["==", ["get", "network"], "us-interstate"], ["literal", [0, 0.15]], ["literal", [0, 0]]] : ["literal", [0, 0]],
        "symbol-sort-key": ["match", ["get", "network"], "us-interstate", 1, "us-highway", 2, 3]
      },
      paint: { "text-color": ["match", ["get", "network"], "us-interstate", "#ffffff", "#1c2128"] } });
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
      glyphs: OFM + "/fonts/{fontstack}/{range}.pbf",
      sources: { [src]: o.tilejson && o.tilejson.tiles && o.tilejson.tiles.length
        ? { type: "vector", tiles: o.tilejson.tiles, minzoom: o.tilejson.minzoom || 0, maxzoom: o.tilejson.maxzoom || 14, attribution: ATTRIBUTION }
        : { type: "vector", url: TILEJSON, attribution: ATTRIBUTION } },
      layers: L
    };
  }

  /* Route badges, drawn on a canvas at device resolution. Interstate (default): a plain blue rounded badge.
     Interstate (drawn, preview only): blue body with a red crown band, our own drawing of the generic form.
     US highway: white shield with a black outline. State: white rounded box. */
  function drawShield(network, chars, ratio, drawn) {
    const w = (chars <= 1 ? 22 : chars === 2 ? 26 : 32) * ratio, h = (network === "us-state" ? 18 : 24) * ratio, c = document.createElement("canvas");
    c.width = Math.round(w); c.height = Math.round(h);
    const g = c.getContext("2d"), s = ratio, lwid = 1.4 * s;
    if (network === "us-interstate" && !drawn) {
      const r = 5 * s; g.beginPath(); g.roundRect ? g.roundRect(1 * s, 2 * s, w - 2 * s, h - 4 * s, r) : g.rect(1 * s, 2 * s, w - 2 * s, h - 4 * s);
      g.fillStyle = "#1f4fa3"; g.fill(); g.strokeStyle = "#ffffff"; g.lineWidth = lwid; g.stroke();
    } else if (network === "us-interstate") {
      const path = () => { g.beginPath(); g.moveTo(1 * s, 3 * s); g.quadraticCurveTo(w / 2, 0, w - 1 * s, 3 * s); g.lineTo(w - 1 * s, h * 0.52);
        g.quadraticCurveTo(w - 2 * s, h * 0.86, w / 2, h - 0.6 * s); g.quadraticCurveTo(2 * s, h * 0.86, 1 * s, h * 0.52); g.closePath(); };
      path(); g.fillStyle = "#ffffff"; g.fill();
      g.save(); path(); g.clip(); g.fillStyle = "#1f4fa3"; g.fillRect(0, 0, w, h); g.fillStyle = "#c8202f"; g.fillRect(0, 0, w, h * 0.27); g.restore();
      path(); g.strokeStyle = "#ffffff"; g.lineWidth = lwid; g.stroke();
    } else if (network === "us-highway") {
      g.beginPath(); g.moveTo(2 * s, 2 * s); g.lineTo(w - 2 * s, 2 * s); g.lineTo(w - 2 * s, h * 0.55);
      g.quadraticCurveTo(w - 3 * s, h - 2 * s, w / 2, h - 1 * s); g.quadraticCurveTo(3 * s, h - 2 * s, 2 * s, h * 0.55); g.closePath();
      g.fillStyle = "#ffffff"; g.fill(); g.strokeStyle = "#1c2128"; g.lineWidth = lwid; g.stroke();
    } else {
      const r = 4 * s; g.beginPath(); g.roundRect ? g.roundRect(1.5 * s, 1.5 * s, w - 3 * s, h - 3 * s, r) : g.rect(1.5 * s, 1.5 * s, w - 3 * s, h - 3 * s);
      g.fillStyle = "#ffffff"; g.fill(); g.strokeStyle = "#1c2128"; g.lineWidth = 1.2 * s; g.stroke();
    }
    return g.getImageData(0, 0, c.width, c.height);
  }
  function attachShields(map, opts) {
    const drawn = !!(opts && opts.drawn);
    const ratio = Math.min(3, Math.max(1, Math.ceil(window.devicePixelRatio || 1)));
    map.on("styleimagemissing", (e) => {
      const m = /^pb-shield-(us-interstate|us-highway|us-state)-(\d)$/.exec(e.id);
      if (!m || map.hasImage(e.id)) return;
      map.addImage(e.id, drawShield(m[1], +m[2], ratio, drawn), { pixelRatio: ratio });
    });
  }

  root.PB = { style, attachShields, SLOTS, ATTRIBUTION, ATTRIBUTION_TEXT, PALETTE, TILEJSON };
})(typeof window !== "undefined" ? window : globalThis);
