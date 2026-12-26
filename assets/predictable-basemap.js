/* Predictable basemap: one shared MapLibre style for Live Venue, Threat Map, Severe and Event Manager (DESIGN PREVIEW).
   Data: OpenFreeMap vector tiles (OpenMapTiles schema, built from OpenStreetMap). Glyphs: Noto Sans (SIL OFL 1.1), the
   blocks OpenFreeMap serves, hosted with the site (assets/maps/fonts/noto-sans-v1, README and OFL.txt there). Route badges: our own canvas drawings (no sprite sheet, no sign shapes, nothing copied from another map).
   Credit that must stay visible wherever this map is shown or exported: "OpenFreeMap © OpenMapTiles Data from
   OpenStreetMap" (OpenStreetMap data is ODbL; the credit links to openstreetmap.org/copyright).

   Weather sits in three slots so it always reads above the base:
     - radar and other fields: before PB.SLOTS.radar (above land and water, under roads, boundaries and labels)
     - warnings, watches, outlooks: before PB.SLOTS.hazards (above roads and boundaries, under place labels)
     - venue pins, rings, gauges, storm markers: no beforeId (on top of everything)
   Route markers are our own flat, muted drawings, one shape per network, each with its full ref (heads-up#76 7935408151,
   7935448680): Interstates an original shield (clipped shoulders, a shallow point, one muted outline; not the official
   red/white/blue artwork or its silhouette) with a muted cap (Style B, heads-up#76 8002137468), US routes a capsule, state routes a small square-cornered label prefixed with
   the state ("OH 126", "KY 9", "IN 46"). The state comes from the route itself (OpenStreetMap's route relation, "US:OH"),
   so every segment of one route reads the same; a segment with no route relation falls back to the site's own state
   outlines, drawn about 4 km in from each border so a road near the Ohio River is never given the wrong state, and
   otherwise stays "SR" (heads-up#76 8002915568). Official state marker
   shapes wait until each is checked against the state DOT's own reference. Interstates show from badgeMinzoom, state routes
   from zoom 9, spaced well apart.
   County lines are thin and fade in over regional zoom (5.5-7), under state lines, as in Live Venue (heads-up#76 7784930350).
   A page with its own county lines and County lines toggle passes PB.style({ counties: false }) so lines are never doubled
   and the toggle hides them all.
   Green: no wood, grass or farmland fills; a subtle park fill appears only when the visible map is about 15 miles across
   or closer (attachShields keeps it in step with zoom and map size), so regional views carry no green patches (heads-up#76 7925575941).
   Usage: new maplibregl.Map({ style: PB.style({ theme: "light" | "dark", tv: false }) }); PB.attachShields(map).
   With a TileJSON already fetched (to know the tiles answer), pass it: PB.style({ theme, tilejson }).
   Options for pages that draw weather above the roads (Live Venue); the defaults leave the style unchanged:
     glyphs                label glyph URL template (default the bundled Noto Sans, GLYPHS), e.g. a local protocol
     typeScale             text size multiplier (default 1, or 1.4 with tv: true)
     roadOpacity           0-1, or a zoom expression, for road casings and fills, so radar and warnings under the roads show through (default opaque)
     boundariesUnderRoads  draw state and country lines just under the first road line instead of above the roads (default false)
     badgeMinzoom          zoom where route badges start (default 6) */
(function (root) {
  "use strict";
  const OFM = "https://tiles.openfreemap.org", TILEJSON = OFM + "/planet";
  /* label glyphs hosted with the site, resolved next to this script so pages under docs/beta work too */
  const HERE = (typeof document !== "undefined" && document.currentScript && document.currentScript.src) || (typeof location !== "undefined" && location.href) || "";
  const GLYPHS = HERE ? new URL("maps/fonts/noto-sans-v1/{fontstack}/{range}.pbf", HERE).href.replace(/%7B/g, "{").replace(/%7D/g, "}")
    : "assets/maps/fonts/noto-sans-v1/{fontstack}/{range}.pbf";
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

  const COUNTY_LAYER = "pb-boundary-county";
  const PARK_LAYER = "pb-park", PARK_MILES = 15; // park fill only when the visible map is this many miles across or closer
  /* the broad gray land-use fills (residential, commercial, industrial) follow the same local-scale rule as parks: at metro and
     regional scale they read as gray patches under radar and outlooks (heads-up#76 7935154611). Buildings and stadium
     footprints keep their own street-zoom minzooms. */
  const LANDUSE_LAYERS = ["pb-landuse-residential", "pb-landuse-industrial"], LOCAL_LAYERS = [PARK_LAYER, ...LANDUSE_LAYERS];
  /* Route markers: the label carries its own prefix, so the kind of road reads without relying on colour or shape.
     Flat, muted colours per theme; no gradients, shadows or gloss. */
  const BADGE = {
    light: {
      "us-interstate": { prefix: "I-", fill: "#eef2f7", cap: "#8a9bb3", line: "#5a6a80", text: "#1f2d40" },
      "us-highway": { prefix: "US ", fill: "#ffffff", line: "#68717c", text: "#1c2128" },
      "us-state": { prefix: "SR ", fill: "#f1f2f4", line: "#8a929c", text: "#2f3640" }
    },
    dark: {
      "us-interstate": { prefix: "I-", fill: "#232b35", cap: "#566780", line: "#8b9ab0", text: "#e4eaf2" },
      "us-highway": { prefix: "US ", fill: "#1d2228", line: "#9aa3ae", text: "#e4e8ed" },
      "us-state": { prefix: "SR ", fill: "#24282e", line: "#727a85", text: "#d5dbe2" }
    }
  };
  /* Ohio, Kentucky and Indiana, about 4 km in from each border (the site's state outlines, assets/severe-research/states.json,
     shrunk by 0.04 degrees and simplified): a state route wholly inside one is labelled with that state. */
  /* The state named by the route itself: route_N_network "US:OH" (two letters after "US:", not the US-route network "US:US")
     for the route whose ref is this segment's ref. One route reads one state along its whole length. */
  const ROUTE_STATE = [1, 2, 3];
  const routeState = (i) => { const n = ["to-string", ["get", `route_${i}_network`]];
    return ["all", ["==", ["length", n], 5], ["==", ["slice", n, 0, 3], "US:"], ["!=", n, "US:US"], ["==", ["to-string", ["get", `route_${i}_ref`]], ["to-string", ["get", "ref"]]]]; };
  const STATE_AREAS = {"IN":{"type":"MultiPolygon","coordinates":[[[[-87.977,37.875],[-87.952,37.822],[-88.001,37.832],[-88.014,37.855],[-87.977,37.875]]],[[[-87.998,37.933],[-87.974,37.963],[-87.968,38.026],[-87.936,38.044],[-87.921,38.099],[-87.886,38.142],[-87.931,38.21],[-87.918,38.23],[-87.823,38.25],[-87.78,38.329],[-87.747,38.346],[-87.698,38.421],[-87.693,38.451],[-87.619,38.489],[-87.613,38.56],[-87.587,38.617],[-87.519,38.647],[-87.455,38.739],[-87.461,38.794],[-87.507,38.864],[-87.474,38.966],[-87.536,39.013],[-87.537,39.073],[-87.594,39.126],[-87.598,39.15],[-87.535,39.209],[-87.564,39.272],[-87.561,39.297],[-87.506,39.317],[-87.491,39.348],[-87.485,41.636],[-87.462,41.634],[-87.435,41.605],[-87.334,41.584],[-87.218,41.584],[-87.108,41.608],[-86.815,41.721],[-84.846,41.72],[-84.843,40.303],[-84.861,39.128],[-84.918,39.094],[-84.936,39.05],[-84.88,38.974],[-84.911,38.928],[-84.893,38.874],[-84.861,38.857],[-84.871,38.835],[-84.99,38.818],[-85.164,38.734],[-85.204,38.738],[-85.257,38.777],[-85.417,38.777],[-85.474,38.743],[-85.492,38.708],[-85.465,38.558],[-85.524,38.503],[-85.634,38.469],[-85.705,38.331],[-85.745,38.311],[-85.798,38.328],[-85.858,38.305],[-85.885,38.245],[-85.946,38.175],[-85.945,38.091],[-85.967,38.043],[-86.054,38.024],[-86.086,38.048],[-86.164,38.05],[-86.228,38.082],[-86.244,38.167],[-86.329,38.231],[-86.377,38.234],[-86.411,38.211],[-86.411,38.16],[-86.454,38.16],[-86.499,38.121],[-86.501,38.085],[-86.552,38.064],[-86.566,37.964],[-86.625,37.942],[-86.682,37.955],[-86.717,37.94],[-86.773,38.023],[-86.865,38.027],[-86.925,37.98],[-87.023,37.958],[-87.073,37.924],[-87.106,37.827],[-87.139,37.874],[-87.207,37.887],[-87.366,37.974],[-87.457,37.981],[-87.507,37.953],[-87.552,38.001],[-87.599,38.013],[-87.633,37.999],[-87.662,37.938],[-87.817,37.92],[-87.853,37.957],[-87.907,37.965],[-87.975,37.91],[-87.998,37.933]]]]},"KY":{"type":"MultiPolygon","coordinates":[[[[-89.303,36.547],[-89.359,36.543],[-89.338,36.588],[-89.303,36.547]]],[[[-89.122,36.655],[-89.145,36.712],[-89.101,36.722],[-89.077,36.771],[-89.084,36.798],[-89.112,36.818],[-89.079,36.875],[-89.06,36.971],[-89.136,37.04],[-89.047,37.148],[-88.978,37.189],[-88.924,37.185],[-88.822,37.152],[-88.769,37.118],[-88.646,37.084],[-88.573,37.038],[-88.516,37.025],[-88.439,37.039],[-88.384,37.151],[-88.417,37.23],[-88.473,37.282],[-88.442,37.362],[-88.411,37.38],[-88.356,37.363],[-88.282,37.41],[-88.055,37.445],[-88.024,37.528],[-88.098,37.597],[-88.115,37.655],[-88.031,37.713],[-88.009,37.751],[-87.937,37.733],[-87.877,37.783],[-87.864,37.818],[-87.89,37.882],[-87.837,37.837],[-87.709,37.858],[-87.701,37.8],[-87.633,37.787],[-87.556,37.837],[-87.556,37.885],[-87.499,37.869],[-87.441,37.9],[-87.39,37.897],[-87.24,37.813],[-87.183,37.802],[-87.157,37.757],[-87.126,37.745],[-87.075,37.75],[-87.034,37.784],[-87.01,37.87],[-86.993,37.882],[-86.893,37.905],[-86.84,37.948],[-86.818,37.949],[-86.777,37.882],[-86.701,37.857],[-86.662,37.811],[-86.63,37.803],[-86.567,37.841],[-86.555,37.885],[-86.474,37.907],[-86.481,38.007],[-86.43,38.018],[-86.398,38.067],[-86.359,38.092],[-86.309,38.098],[-86.306,38.048],[-86.289,38.023],[-86.185,37.971],[-86.112,37.969],[-86.068,37.925],[-86.034,37.922],[-86.006,37.955],[-85.936,37.969],[-85.891,38.001],[-85.865,38.079],[-85.867,38.146],[-85.799,38.245],[-85.736,38.228],[-85.654,38.267],[-85.579,38.406],[-85.481,38.433],[-85.384,38.517],[-85.377,38.547],[-85.409,38.69],[-85.274,38.696],[-85.235,38.663],[-85.151,38.652],[-84.973,38.738],[-84.783,38.763],[-84.77,38.79],[-84.78,38.821],[-84.751,38.848],[-84.746,38.878],[-84.771,38.92],[-84.805,38.932],[-84.792,38.957],[-84.8,38.999],[-84.84,39.048],[-84.746,39.105],[-84.697,39.063],[-84.606,39.035],[-84.474,39.068],[-84.45,39.021],[-84.353,38.994],[-84.272,38.87],[-84.269,38.813],[-84.234,38.771],[-84.073,38.73],[-83.957,38.745],[-83.879,38.716],[-83.863,38.687],[-83.814,38.665],[-83.786,38.618],[-83.675,38.589],[-83.641,38.596],[-83.594,38.648],[-83.527,38.661],[-83.478,38.637],[-83.38,38.62],[-83.316,38.561],[-83.255,38.581],[-83.148,38.581],[-83.005,38.689],[-82.916,38.705],[-82.875,38.567],[-82.815,38.526],[-82.741,38.519],[-82.639,38.436],[-82.638,38.339],[-82.612,38.286],[-82.651,38.25],[-82.645,38.211],[-82.675,38.187],[-82.678,38.131],[-82.582,38.046],[-82.53,37.962],[-82.535,37.911],[-82.372,37.756],[-82.319,37.639],[-82.263,37.625],[-82.135,37.524],[-82.078,37.508],[-82.372,37.302],[-82.504,37.268],[-82.747,37.149],[-82.764,37.123],[-82.765,37.065],[-82.841,37.043],[-82.901,37.0],[-82.906,36.922],[-82.976,36.898],[-83.092,36.89],[-83.172,36.781],[-83.459,36.705],[-83.538,36.705],[-83.665,36.66],[-83.709,36.623],[-84.543,36.636],[-85.29,36.667],[-85.489,36.655],[-85.832,36.662],[-86.507,36.693],[-86.558,36.678],[-86.591,36.693],[-87.812,36.674],[-87.844,36.703],[-88.07,36.718],[-88.099,36.705],[-88.109,36.679],[-88.082,36.537],[-89.194,36.546],[-89.122,36.655]]]]},"OH":{"type":"Polygon","coordinates":[[[-83.485,41.692],[-83.382,41.648],[-83.332,41.658],[-83.21,41.594],[-83.117,41.575],[-83.021,41.504],[-82.943,41.475],[-82.853,41.497],[-82.829,41.526],[-82.8,41.503],[-82.76,41.501],[-82.635,41.392],[-82.479,41.342],[-82.326,41.391],[-82.244,41.395],[-82.01,41.474],[-81.883,41.443],[-81.727,41.45],[-81.274,41.721],[-80.999,41.815],[-80.892,41.83],[-80.561,41.922],[-80.561,40.667],[-80.656,40.65],[-80.705,40.587],[-80.703,40.554],[-80.662,40.512],[-80.638,40.459],[-80.65,40.404],[-80.641,40.324],[-80.651,40.292],[-80.688,40.265],[-80.744,40.167],[-80.747,40.121],[-80.777,40.091],[-80.78,39.992],[-80.841,39.935],[-80.837,39.887],[-80.863,39.863],[-80.866,39.816],[-80.908,39.766],[-80.891,39.722],[-80.913,39.656],[-80.957,39.648],[-81.068,39.569],[-81.23,39.431],[-81.283,39.424],[-81.361,39.385],[-81.39,39.424],[-81.478,39.443],[-81.587,39.366],[-81.603,39.309],[-81.704,39.305],[-81.725,39.258],[-81.791,39.199],[-81.789,39.129],[-81.833,39.116],[-81.851,39.095],[-81.839,39.03],[-81.809,39.001],[-81.812,38.986],[-81.872,38.958],[-81.922,39.028],[-81.968,39.034],[-82.019,39.068],[-82.053,39.06],[-82.124,38.999],[-82.176,38.92],[-82.183,38.863],[-82.255,38.813],[-82.214,38.636],[-82.263,38.637],[-82.322,38.603],[-82.35,38.486],[-82.531,38.446],[-82.561,38.454],[-82.575,38.489],[-82.704,38.592],[-82.786,38.602],[-82.813,38.62],[-82.837,38.691],[-82.832,38.745],[-82.887,38.796],[-83.038,38.766],[-83.142,38.699],[-83.175,38.661],[-83.29,38.653],[-83.352,38.696],[-83.455,38.714],[-83.518,38.743],[-83.63,38.721],[-83.679,38.672],[-83.736,38.686],[-83.755,38.724],[-83.806,38.748],[-83.827,38.781],[-83.938,38.824],[-84.068,38.811],[-84.191,38.841],[-84.197,38.903],[-84.294,39.052],[-84.396,39.088],[-84.423,39.149],[-84.478,39.161],[-84.515,39.137],[-84.562,39.138],[-84.605,39.117],[-84.657,39.134],[-84.717,39.182],[-84.781,39.178],[-84.763,40.303],[-84.766,41.657],[-83.485,41.692]]]}};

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
    // route markers: one original shape per network, sized to its text (icon-text-fit), drawn at run time (PB.attachShields).
    // Interstates and US routes from badgeMinzoom; state routes closer in (zoom 9); TV keeps Interstates only.
    const B = BADGE[o.theme === "dark" || tv ? "dark" : "light"], themeKey = o.theme === "dark" || tv ? "dark" : "light";
    const bmz = Number(o.badgeMinzoom) >= 0 ? Number(o.badgeMinzoom) : 6;
    const shieldFilter = ["all", ["in", ["get", "network"], ["literal", tv ? ["us-interstate"] : ["us-interstate", "us-highway"]]], ["has", "ref"], ["<=", ["get", "ref_length"], 3]];
    const net = (k) => ["match", ["get", "network"], "us-interstate", B["us-interstate"][k], "us-highway", B["us-highway"][k], B["us-state"][k]];
    const statePrefix = ["case", ...ROUTE_STATE.flatMap((i) => [routeState(i), ["concat", ["slice", ["get", `route_${i}_network`], 3], " "]]),
      ["within", STATE_AREAS.OH], "OH ", ["within", STATE_AREAS.KY], "KY ", ["within", STATE_AREAS.IN], "IN ", B["us-state"].prefix];
    add({ id: "pb-shield", type: "symbol", source: src, "source-layer": "transportation_name", minzoom: bmz, filter: shieldFilter,
      layout: {
        "symbol-placement": "line", "symbol-spacing": tv ? 420 : ["interpolate", ["linear"], ["zoom"], 6, 320, 12, 460],
        "icon-image": ["concat", "pb-badge-", themeKey, "-", ["get", "network"]], "icon-text-fit": "both", "icon-text-fit-padding": [1, 4, 1, 4], "icon-padding": 14, // a wide margin, so a route's second carriageway doesn't repeat its marker alongside
        "icon-rotation-alignment": "viewport",
        "text-field": ["concat", net("prefix"), ["get", "ref"]], "text-font": FONT.bold,
        "text-size": tv ? 13 : ["interpolate", ["linear"], ["zoom"], 6, 9, 10, 10.5],
        "text-rotation-alignment": "viewport", "text-letter-spacing": 0.02,
        "symbol-sort-key": ["match", ["get", "network"], "us-interstate", 1, "us-highway", 2, 3]
      },
      paint: { "text-color": net("text") } });
    if (!tv) add({ id: "pb-shield-state", type: "symbol", source: src, "source-layer": "transportation_name", minzoom: Math.max(9, bmz),
      filter: ["all", ["==", ["get", "network"], "us-state"], ["has", "ref"], ["<=", ["get", "ref_length"], 3]],
      layout: {
        "symbol-placement": "line", "symbol-spacing": ["interpolate", ["linear"], ["zoom"], 9, 380, 13, 520],
        "icon-image": "pb-badge-" + themeKey + "-us-state", "icon-text-fit": "both", "icon-text-fit-padding": [1, 3, 1, 3], "icon-padding": 12,
        "icon-rotation-alignment": "viewport", "text-field": ["concat", statePrefix, ["get", "ref"]], "text-font": FONT.bold,
        "text-size": ["interpolate", ["linear"], ["zoom"], 9, 8.5, 13, 10], "text-rotation-alignment": "viewport", "text-letter-spacing": 0.02,
        "symbol-sort-key": 3
      },
      paint: { "text-color": B["us-state"].text } });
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
      glyphs: typeof o.glyphs === "string" && o.glyphs ? o.glyphs : GLYPHS,
      sources: { [src]: o.tilejson && o.tilejson.tiles && o.tilejson.tiles.length
        ? { type: "vector", tiles: o.tilejson.tiles, minzoom: o.tilejson.minzoom || 0, maxzoom: o.tilejson.maxzoom || 14, attribution: ATTRIBUTION }
        : { type: "vector", url: TILEJSON, attribution: ATTRIBUTION } },
      layers: L
    };
  }

  /* Route markers, drawn on a canvas at device resolution. Only flat areas stretch (stretchX/stretchY), so MapLibre sizes each
     to "I-275", "US 127" or "OH 126" with icon-text-fit and the corners, the capsule ends and the shield's point keep their shape.
     Interstate: an original shield, clipped shoulders and a shallow centred point, one muted outline (stretch zones sit either
     side of the point). US route: a capsule. State route: a small label with tight corners. */
  function drawBadge(themeKey, network, ratio) {
    const b = BADGE[themeKey][network], s = ratio, c = document.createElement("canvas"), lw = 1.2 * s, i = lw / 2 + 0.5 * s;
    let w, h, opts; const g = () => c.getContext("2d");
    if (network === "us-interstate") {
      const capH = 5 * s; // the muted cap: Style B, Brad's choice (heads-up#76 8002137468)
      w = 28 * s; h = 22 * s + capH; c.width = Math.round(w); c.height = Math.round(h); const x = g(), sh = 3.5 * s, side = 14 * s + capH;
      const outline = () => { x.beginPath(); x.moveTo(i + sh, i); x.lineTo(w - i - sh, i); x.lineTo(w - i, i + sh); x.lineTo(w - i, side); x.lineTo(w / 2, h - i); x.lineTo(i, side); x.lineTo(i, i + sh); x.closePath(); };
      outline(); x.fillStyle = b.fill; x.fill();
      x.save(); outline(); x.clip(); x.fillStyle = b.cap; x.fillRect(0, 0, w, capH + i); x.restore();
      outline(); x.lineJoin = "round"; x.strokeStyle = b.line; x.lineWidth = lw; x.stroke();
      opts = { stretchX: [[5 * s, w / 2 - 4 * s], [w / 2 + 4 * s, w - 5 * s]], stretchY: [[capH + 5 * s, capH + 12 * s]], content: [4 * s, capH + 2 * s, w - 4 * s, capH + 15 * s] };
    } else if (network === "us-highway") {
      w = 26 * s; h = 18 * s; c.width = Math.round(w); c.height = Math.round(h); const x = g(), r = h / 2 - i;
      x.beginPath(); x.roundRect ? x.roundRect(i, i, w - 2 * i, h - 2 * i, r) : x.rect(i, i, w - 2 * i, h - 2 * i);
      x.fillStyle = b.fill; x.fill(); x.strokeStyle = b.line; x.lineWidth = lw; x.stroke();
      opts = { stretchX: [[9 * s, w - 9 * s]], stretchY: [[8 * s, 10 * s]], content: [6 * s, 2 * s, w - 6 * s, h - 2 * s] };
    } else {
      w = 20 * s; h = 16 * s; c.width = Math.round(w); c.height = Math.round(h); const x = g();
      x.beginPath(); x.roundRect ? x.roundRect(i, i, w - 2 * i, h - 2 * i, 1.5 * s) : x.rect(i, i, w - 2 * i, h - 2 * i);
      x.fillStyle = b.fill; x.fill(); x.strokeStyle = b.line; x.lineWidth = lw; x.stroke();
      opts = { stretchX: [[4 * s, w - 4 * s]], stretchY: [[4 * s, h - 4 * s]], content: [3 * s, 2 * s, w - 3 * s, h - 2 * s] };
    }
    return { data: c.getContext("2d").getImageData(0, 0, c.width, c.height), opts: Object.assign({ pixelRatio: ratio }, opts) };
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
      const m = /^pb-badge-(light|dark)-(us-interstate|us-highway|us-state)$/.exec(e.id);
      if (!m || map.hasImage(e.id)) return;
      const b = drawBadge(m[1], m[2], ratio); map.addImage(e.id, b.data, b.opts);
    });
  }
  /* County lines on or off for a page that keeps the street map's county layer (the default style). */
  function setCountyLines(map, on) {
    if (map.getLayer(COUNTY_LAYER)) map.setLayoutProperty(COUNTY_LAYER, "visibility", on ? "visible" : "none");
  }

  root.PB = { style, attachShields, setCountyLines, milesAcross, COUNTY_LAYER, PARK_LAYER, PARK_MILES, LANDUSE_LAYERS, BADGE, STATE_AREAS, SLOTS, ATTRIBUTION, ATTRIBUTION_TEXT, PALETTE, TILEJSON, GLYPHS, FONT };
})(typeof window !== "undefined" ? window : globalThis);
