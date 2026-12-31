/* Weather threats page (preview). Official products and our research model on one map:
   warnings > watches > Mesoscale Discussions > outlooks, each with its own line style, label and legend.
   This preview runs on DEMO fixtures only (assets/threats-demo.js); live feeds come after the layout is approved. */
(function () {
  "use strict";
  const O = window.Ops, T = window.ThreatsCore, Demo = window.ThreatsDemo, G = window.SevereResearchContours, Live = window.ThreatsLive;
  const $ = (id) => document.getElementById(id), esc = O.esc;
  O.shell("threats", "Weather threats", { forecastPoint: false, subtitle: "Preview · weather threats" });
  /* embed=1 (the Overview page's threats card): the map and the 7-day panel only, filling the frame; the full map opens on top */
  const EMBED_TX = new URLSearchParams(location.search).get("embed") === "1";
  if (EMBED_TX) document.body.classList.add("tx-embed"); // the host card links to the full map

  const CITIES = [["Seattle", 47.61, -122.33], ["Portland", 45.52, -122.68], ["San Francisco", 37.77, -122.42], ["Los Angeles", 34.05, -118.24], ["Las Vegas", 36.17, -115.14], ["Phoenix", 33.45, -112.07], ["Salt Lake City", 40.76, -111.89], ["Denver", 39.74, -104.99], ["Albuquerque", 35.08, -106.65], ["Dallas", 32.78, -96.80], ["Houston", 29.76, -95.37], ["San Antonio", 29.42, -98.49], ["Oklahoma City", 35.47, -97.52], ["Kansas City", 39.10, -94.58], ["Omaha", 41.26, -95.93], ["Des Moines", 41.59, -93.62], ["Minneapolis", 44.98, -93.27], ["Chicago", 41.88, -87.63], ["St. Louis", 38.63, -90.20], ["Memphis", 35.15, -90.05], ["Tupelo", 34.26, -88.70], ["New Orleans", 29.95, -90.07], ["Nashville", 36.16, -86.78], ["Huntsville", 34.73, -86.59], ["Louisville", 38.25, -85.76], ["Indianapolis", 39.77, -86.16], ["Cincinnati", 39.10, -84.51], ["Columbus", 39.96, -83.00], ["Dayton", 39.76, -84.19], ["Lexington", 38.04, -84.50], ["Detroit", 42.33, -83.05], ["Cleveland", 41.50, -81.69], ["Pittsburgh", 40.44, -80.00], ["Charleston WV", 38.35, -81.63], ["Atlanta", 33.75, -84.39], ["Birmingham", 33.52, -86.80], ["Jackson", 32.30, -90.18], ["Charlotte", 35.23, -80.84], ["Raleigh", 35.78, -78.64], ["Washington", 38.90, -77.04], ["Philadelphia", 39.95, -75.17], ["New York", 40.71, -74.01], ["Boston", 42.36, -71.06], ["Jacksonville", 30.33, -81.66], ["Tampa", 27.95, -82.46], ["Miami", 25.76, -80.19]];
  const ST = { Cincinnati: "OH", Louisville: "KY", Dayton: "OH", Tupelo: "MS", Huntsville: "AL", Birmingham: "AL", Dallas: "TX", "Des Moines": "IA", Memphis: "TN", Nashville: "TN", "Oklahoma City": "OK" };
  const PLACES = CITIES.map(([name, lat, lon]) => ({ name: name + (ST[name] ? ", " + ST[name] : ""), lat, lon }));
  const CONUS = [[-124.8, 24.6], [-66.9, 49.4]];
  const ERO_COLOR = { MRGL: "#8BD28B", SLGT: "#F2D45C", MDT: "#EE7466", HIGH: "#D36AD6" }; // WPC's own colour order
  const FX = window.ThreatsFeeds;
  /* outlook names: SPC "Enhanced risk (3 of 5)"; WPC "High excessive rainfall risk (4 of 4)" */
  const olabel = (p) => /^spcfire-/.test(p.program || "") ? (p.day >= 3 ? (p.category === "CRIT" ? "Critical fire weather area" : FX.FIRE_NAME[p.category] + " chance of critical " + (p.part === "dryt" ? "dry thunderstorms" : "fire weather")) : FX.FIRE_NAME[p.category] + (p.part === "dryt" ? "" : " fire weather")) : p.program === "ero" ? FX.ERO_NAME[p.category] + " excessive rainfall risk (" + (FX.ERO_CATS.indexOf(p.category) + 1) + " of 4)" : T.outlookLabel(p.category);
  const OUTLOOK_COLOR = { TSTM: "#C1E9C1", MRGL: "#66A366", SLGT: "#F6E05E", ENH: "#FFA05C", MDT: "#E06666", HIGH: "#EE99EE" };
  const SCOPE_NOTE = "This page covers NWS warnings, watches and advisories for the hazards on in Layers, with SPC and WPC outlooks and the other sources listed below.";
  /* WPC WSSI-P: probability of at least the chosen impact level in a 24-hour window (5–95%) */
  const WSSI_PROBS = [5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 95];
  const WSSI_COLOR = { 5: "#E3EEF9", 10: "#C6DBEF", 20: "#9ECAE1", 30: "#6BAED6", 40: "#4292C6", 50: "#2171B5", 60: "#6A51A3", 70: "#807DBA", 80: "#9E3E9E", 90: "#C51B8A", 95: "#7A0177" };
  const wssiColor = (p) => WSSI_COLOR[WSSI_PROBS.filter((x) => x <= p).pop() || 5];
  /* SPC fire weather outlook colours (SPC's own order: elevated tan, critical red, extremely critical magenta; dry
     thunderstorms brown/red) and NIFC incident colours */
  const FIRE_COLOR = { ELEV: "#E8A33D", CRIT: "#E0412C", EXTM: "#C2178F", IDRT: "#A87A4B", SDRT: "#D2402A", P40: "#E8A33D", P70: "#E0412C" };
  /* NWS hazard colours for tropical and coastal products; NHC graphics */
  const TROP_COLOR = { "Hurricane Warning": "#DC143C", "Hurricane Watch": "#FF00FF", "Tropical Storm Warning": "#B22222", "Tropical Storm Watch": "#F08080", "Storm Surge Warning": "#B524F7", "Storm Surge Watch": "#DB7FF7" };
  const COAST_COLOR = { "Coastal Flood Warning": "#228B22", "Coastal Flood Watch": "#66CDAA", "Coastal Flood Advisory": "#7CFC00", "High Surf Warning": "#228B22", "High Surf Advisory": "#BA55D3", "Rip Current Statement": "#40E0D0", "Beach Hazards Statement": "#40E0D0" };
  const FLT_COLOR = { VFR: "#3fb950", MVFR: "#4c8dff", IFR: "#f85149", LIFR: "#d24ce0" }; // AWC's own flight-category colours
  const TWO_COLOR = { Low: "#F2D45C", Medium: "#F59E3B", High: "#E5484D" };
  const HMS_FILL = { Light: ["#B9B2A6", 0.22], Medium: ["#8E8576", 0.32], Heavy: ["#5F5547", 0.45] };
  const AQI_COLOR = { Good: "#00E400", Moderate: "#FFFF00", "Unhealthy for Sensitive Groups": "#FF7E00", Unhealthy: "#FF0000", "Very Unhealthy": "#8F3F97", Hazardous: "#7E0023" }; // EPA's AQI colours
  const INC_COLOR = { WF: "#FF5A1F", CX: "#FF5A1F", RX: "#9C8F80" };
  const WLEVEL_LABEL = { WWA: "Any winter weather", MINOR: "Minor", MODERATE: "Moderate", MAJOR: "Major", EXTREME: "Extreme" };
  const empty = { type: "FeatureCollection", features: [] };

  const S = { warn: true, rday: 1, air: [], ap: null, layers: { severe: false, flood: false, winter: false, heat: false, wind: false, fire: false, smoke: false, tropical: false, coastal: false, aviation: false }, en: { on: false, at: 0, alt: null, age: 2 }, av: { apt: true, pireps: true, adv: true }, gtg: { on: false, fh: 0, ft: 30000, cls: "medium" }, ifi: { on: false, field: "prob", src: null, cyc: null }, route: null, fit: null, rx: false, fday: 1, wlevel: "MINOR", wwin: null, radar: false, auto: false, autoAdded: {}, autoNeed: null, gaugeWhy: null, pin: true, counties: true, scenario: "live", venueKey: "inside", liveVenue: "fp", entryVenue: null, view: "active", scope: "national", sel: null, hover: null, point: null, model: false, hazard: "tornado", sheet: "open", list: null, show: { labels: false, spc: false, ero: false, reports: false, points: false, nhc: false }, gauges: "off" };
  let framedAp = false, framedSel = false, mapLoaded = false, drawnAct = [], drawnSets = {}, mapListSig = "", legendHtml = null; // Planner airport "View on map": framed once
  let data, now, venue, map, ready = false, liveReady = false, meshes = new Map(), tzCache = {}, marker, pinTap = null, grid = null, mesh = null, mask = null, gridLoading = null, hull = null;
  const phone = () => matchMedia("(max-width: 760px)").matches;
  const light = () => document.documentElement.getAttribute("data-theme") === "light";

  /* ---------- colors: NWS-style product colors, darkened in light mode so lines keep contrast ---------- */
  function pal() {
    const L = light();
    return { land: L ? "#f1f2ee" : "#151a22", line: L ? "#4a525e" : "#aeb6c2", water: L ? "#dfe9f5" : "#18293a", text: L ? "#172438" : "#e7ecf3", halo: L ? "#ffffff" : "#0d1117", muted: L ? "#5b6472" : "#8a94a6",
      ffw: L ? "#0B7A4B" : "#2FD08A", wsw: L ? "#C2187A" : "#FF69B4", bzw: L ? "#C23A00" : "#FF6A33", isw: L ? "#7A0F86" : "#D36AE0", lew: L ? "#00706F" : "#22C7C7", wsa: L ? "#2F5F9E" : "#7FB2E5", wwy: L ? "#5141B8" : "#A497FF", rfw: L ? "#C2186B" : "#FF3D9A", fww: L ? "#8A5A00" : "#F5C97A", torW: L ? "#C8102E" : "#FF4040", svrW: L ? "#B85400" : "#FFA024", torA: L ? "#8F7200" : "#FFE14D", svrA: L ? "#A23A68" : "#F28DB8", md: L ? "#1D5FD1" : "#5FB0FF" };
  }
  const isTor = (p) => /tornado/i.test(p.event || "");
  const LSR_COLOR = { tornado: "#e0262b", wind: "#2f6fe0", hail: "#2fa84f" };
  /* NOAA river gauges by flood category (NWPS colours); grey when no stages are set or the data isn't current */
  const GAUGE_COLOR = { no_flooding: "#3aa757", action: "#ffd400", minor: "#ff8c00", moderate: "#e0262b", major: "#b000b5" };
  /* NWS base alerts (warnings, watches, advisories, statements) use the official NWS Hazards Map colour for their event, the
     same hue in both themes (assets/nws-alert-colors.js); everything else keeps its own palette below */
  const NC = window.NwsAlertColors;
  const nwsAlert = (p) => ["warning", "watch", "advisory", "statement"].includes(p.kind) && !p.program;
  function colorOf(p) {
    if (nwsAlert(p)) return NC.color(p.event);
    const c = pal();
    if (p.kind === "lsr") return LSR_COLOR[p.type] || "#888";
    if (p.kind === "gauge") return GAUGE_COLOR[p.category] || "#8a8f98";
    if (p.family === "tropical" && TROP_COLOR[p.event]) return TROP_COLOR[p.event];
    if (p.family === "coastal" && COAST_COLOR[p.event]) return COAST_COLOR[p.event];
    if (p.family === "heat") return /Heat/.test(p.event) ? (/Warning/.test(p.event) ? "#c8102e" : /Watch/.test(p.event) ? "#a0522d" : "#ff7f50") : /Freeze|Frost/.test(p.event) ? (/Warning/.test(p.event) ? "#483d8b" : "#6495ed") : /Warning/.test(p.event) ? "#0050b3" : /Watch/.test(p.event) ? "#5f9ea0" : "#7fa7d6";
    if (p.family === "wind") return /Fog|Smoke/.test(p.event) ? "#8a8f98" : /Dust/.test(p.event) ? "#bd8b3a" : /Extreme Wind/.test(p.event) ? "#ff0090" : /Warning/.test(p.event) ? "#b8860b" : /Watch/.test(p.event) ? "#a08850" : "#d2b48c";
    if (p.kind === "metar" || p.kind === "taf") return FLT_COLOR[p.category || (p.periods && p.periods[0] && p.periods[0].category)] || "#9aa3ad";
    if (p.kind === "tcoutlook") return TWO_COLOR[p.category] || TWO_COLOR.Low;
    if (p.kind === "tctrack") return p.part === "watchwarning" ? TROP_COLOR[p.category] || "#DC143C" : light() ? "#333" : "#f2f2f2";
    if (p.kind === "smoke") return HMS_FILL[p.density][0];
    if (p.kind === "aqobs" || p.kind === "aqfcst") return AQI_COLOR[p.category] || "#999";
    if (p.kind === "smokefcst") return "#8E8576";
    if (p.kind === "incident") return INC_COLOR[p.category] || INC_COLOR.WF;
    if (p.program && /^spcfire-/.test(p.program)) return FIRE_COLOR[p.category];
    if (p.family === "fire") return p.kind === "watch" ? c.fww : c.rfw;
    if (p.family === "winter") return /blizzard/i.test(p.event) ? c.bzw : /ice storm/i.test(p.event) ? c.isw : /lake effect/i.test(p.event) ? c.lew : p.kind === "watch" ? c.wsa : p.kind === "advisory" ? c.wwy : c.wsw;
    if (p.kind === "warning") return p.family === "flood" ? c.ffw : isTor(p) ? c.torW : c.svrW;
    if (p.kind === "outlook" && p.program === "ero") return ERO_COLOR[p.category];
    if (p.kind === "watch") return isTor(p) ? c.torA : c.svrA;
    if (p.kind === "md") return c.md;
    return OUTLOOK_COLOR[p.category];
  }
  const KIND_WORD = { metar: "METAR", taf: "TAF", statement: "STATEMENT", tcoutlook: "NHC OUTLOOK", tctrack: "NHC", incident: "WILDFIRE", warning: "WARNING", watch: "WATCH", advisory: "ADVISORY", md: "MD", outlook: "OUTLOOK" };
  /* a small line sample matching the map style, so the list and the map read the same way without color */
  function swatch(p, w = 30) {
    const c = colorOf(p);
    if (p.kind === "gauge") return `<svg class="tx-sw" width="${w}" height="16" aria-hidden="true"><circle cx="${w / 2}" cy="8" r="5" fill="${GAUGE_COLOR[p.category] ? c : "none"}" stroke="${GAUGE_COLOR[p.category] ? "#fff" : "#8a8f98"}" stroke-width="1.4"/></svg>`;
    if (p.kind === "lsr") return `<svg class="tx-sw" width="${w}" height="16" aria-hidden="true">${p.type === "tornado" ? `<path d="M${w / 2} 2 L${w / 2 + 6} 14 L${w / 2 - 6} 14 Z" fill="${c}" stroke="#111" stroke-width="1"/>` : `<circle cx="${w / 2}" cy="8" r="5" fill="${c}" stroke="#111" stroke-width="1"/>`}</svg>`;
    if (p.kind === "warning") return `<svg class="tx-sw" width="${w}" height="16" aria-hidden="true"><rect x="2" y="2" width="${w - 4}" height="12" rx="2" fill="${c}" fill-opacity=".35" stroke="${c}" stroke-width="3"/></svg>`;
    if (p.kind === "incident") return `<svg class="tx-sw" width="${w}" height="16" aria-hidden="true"><rect x="2" y="2" width="${w - 4}" height="12" rx="2" fill="${c}" fill-opacity=".3" stroke="${c}" stroke-width="2"/><circle cx="${w / 2}" cy="8" r="3.4" fill="${c}" stroke="${pal().halo}" stroke-width="1.2"/></svg>`;
    if (p.kind === "advisory" || p.kind === "statement") return `<svg class="tx-sw" width="${w}" height="16" aria-hidden="true"><rect x="2" y="2" width="${w - 4}" height="12" rx="2" fill="${c}" fill-opacity=".18" stroke="${c}" stroke-width="2"/></svg>`;
    if (p.kind === "watch") return `<svg class="tx-sw" width="${w}" height="16" aria-hidden="true"><rect x="2" y="2" width="${w - 4}" height="12" rx="2" fill="${c}" fill-opacity=".1" stroke="${c}" stroke-width="2.2" stroke-dasharray="5 3"/></svg>`;
    if (p.kind === "md") return `<svg class="tx-sw" width="${w}" height="16" aria-hidden="true"><rect x="2" y="2" width="${w - 4}" height="12" rx="2" fill="none" stroke="${c}" stroke-width="2.6" stroke-dasharray=".1 4.2" stroke-linecap="round"/></svg>`;
    return `<svg class="tx-sw" width="${w}" height="16" aria-hidden="true"><rect x="2" y="2" width="${w - 4}" height="12" rx="2" fill="${c}" fill-opacity=".75" stroke="${c}" stroke-width="1"/></svg>`;
  }

  /* ---------- data ---------- */
  const SRC_OF = (p) => p.kind === "gauge" ? "gauges" : p.kind === "lsr" ? "reports" : ["warning", "watch", "advisory", "statement"].includes(p.kind) ? "alerts" : ["tcoutlook", "tctrack", "tcwind"].includes(p.kind) ? "nhc" : p.kind === "metar" || p.kind === "taf" ? "awc" : ["pirep", "sigmet", "gairmet", "cwa"].includes(p.kind) ? "enroute" : p.kind === "faa" ? "faa" : p.kind === "incident" ? "nifc" : p.kind === "smoke" ? "hms" : p.kind === "aqobs" ? "aqobs" : p.kind === "aqfcst" ? "aqfcst" : p.kind === "smokefcst" ? "naqfc" : p.kind === "md" ? "md" : p.program === "wssip" ? "wssip" : /^spcfire-/.test(p.program || "") ? "fire" + p.day : (p.program === "ero" ? "ero" : "day") + p.day;
  // minutes since the last successful check before a source counts as stale (outlooks change a few times a day)
  const STALE_MIN = { gauges: 60, reports: 20, awc: 20, nhc: 60, hms: 180, aqobs: 120, aqfcst: 180, naqfc: 360, monitors: 120, nifc: 20, fire1: 60, fire2: 60, fire3: 180, fire4: 180, fire5: 180, fire6: 180, fire7: 180, fire8: 180, wssip: 60, alerts: 10, md: 15, day1: 60, day2: 60, day3: 60, ero1: 60, ero2: 60, ero3: 60, ero4: 180, ero5: 180 };
  const SRC_NAME = { gauges: "NOAA river gauges (in view)", reports: "SPC storm reports (preliminary, last 24 h)", enroute: "Aviation Weather Center en route (pilot reports, SIGMETs, G-AIRMETs, CWAs)", faa: "FAA airport status", awc: "Aviation Weather Center (METAR, TAF)", nhc: "NHC tropical outlooks and storms", hms: "NOAA satellite smoke (HMS)", aqobs: "AirNow observations near the venue (preliminary)", aqfcst: "AirNow forecast (venue's area)", naqfc: "NOAA smoke guidance (NAQFC)", monitors: "AirNow monitors (map, preliminary)", nifc: "NIFC wildfire incidents (WFIGS)", fire1: "SPC fire weather · Day 1", fire2: "SPC fire weather · Day 2", fire3: "SPC fire weather · Day 3", fire4: "SPC fire weather · Day 4", fire5: "SPC fire weather · Day 5", fire6: "SPC fire weather · Day 6", fire7: "SPC fire weather · Day 7", fire8: "SPC fire weather · Day 8", wssip: "WPC winter storm severity (WSSI-P)", alerts: "NWS warnings, watches and advisories", md: "SPC Mesoscale Discussions", day1: "SPC Day 1 outlook", day2: "SPC Day 2 outlook", day3: "SPC Day 3 outlook", ero1: "WPC excessive rainfall · Day 1", ero2: "WPC excessive rainfall · Day 2", ero3: "WPC excessive rainfall · Day 3", ero4: "WPC excessive rainfall · Day 4", ero5: "WPC excessive rainfall · Day 5" };
  const isLive = () => S.scenario === "live";
  const isArchive = () => /^archive-/.test(S.scenario);
  const official = () => isLive() || isArchive();
  /* archived official samples: real venues chosen to show each sample's behaviour */
  const ARCHIVE_VENUES = {
    "archive-lox": [{ id: "sofi", name: "SoFi Stadium", city: "Inglewood, CA", lat: 33.9535, lon: -118.3392, tz: "America/Los_Angeles", label: "SoFi Stadium (the last update moves off it)" }, { id: "lbcc", name: "Long Beach Convention Center", city: "Long Beach, CA", lat: 33.7642, lon: -118.1893, tz: "America/Los_Angeles", label: "Long Beach Convention Center (stays covered)" }],
    "archive-mtr": [{ id: "boardwalk", name: "Santa Cruz Beach Boardwalk", city: "Santa Cruz, CA", lat: 36.9643, lon: -122.0177, tz: "America/Los_Angeles", label: "Santa Cruz Beach Boardwalk" }],
    "archive-ww705": [{ id: "linc", name: "Lincoln Financial Field", city: "Philadelphia, PA", lat: 39.9008, lon: -75.1675, tz: "America/New_York", label: "Lincoln Financial Field (inside)" }, { id: "cure", name: "CURE Insurance Arena", city: "Trenton, NJ", lat: 40.2207, lon: -74.7569, tz: "America/New_York", label: "CURE Insurance Arena, Trenton (inside)" }, { id: "metlife", name: "MetLife Stadium", city: "East Rutherford, NJ", lat: 40.8135, lon: -74.0745, tz: "America/New_York", label: "MetLife Stadium (outside the watch)" }],
  };
  const FLOOD_VENUES = [{ id: "daytona", name: "Daytona International Speedway", city: "Daytona Beach, FL", lat: 29.1852, lon: -81.0705, tz: "America/New_York", label: "Daytona International Speedway" }, { id: "fairgrounds", name: "Flagler County Fairgrounds", city: "Bunnell, FL", lat: 29.4447, lon: -81.2896, tz: "America/New_York", label: "Flagler County Fairgrounds" }, { id: "atlanta", name: "Mercedes-Benz Stadium", city: "Atlanta, GA", lat: 33.7554, lon: -84.4008, tz: "America/New_York", label: "Mercedes-Benz Stadium, Atlanta (outside)" }];
  const WINTER_VENUES = [{ id: "snowbird", name: "Snowbird", city: "Little Cottonwood Canyon, UT", lat: 40.5813, lon: -111.6556, tz: "America/Denver", label: "Snowbird (Wasatch Mountains zone)" }, { id: "parkcity", name: "Park City Mountain", city: "Park City, UT", lat: 40.6514, lon: -111.508, tz: "America/Denver", label: "Park City Mountain (Wasatch Back zone)" }, { id: "crystal", name: "Crystal Mountain", city: "Enumclaw, WA", lat: 46.935, lon: -121.475, tz: "America/Los_Angeles", label: "Crystal Mountain, WA (Cascades)" }];
  const FIRE_OUTLOOK_VENUES = [{ id: "moseslake", name: "Grant County Fairgrounds", city: "Moses Lake, WA", lat: 47.1166, lon: -119.2783, tz: "America/Los_Angeles", label: "Grant County Fairgrounds, Moses Lake" }, { id: "spokane", name: "Spokane Arena", city: "Spokane, WA", lat: 47.665, lon: -117.4235, tz: "America/Los_Angeles", label: "Spokane Arena" }, { id: "missoula", name: "Caras Park", city: "Missoula, MT", lat: 46.8721, lon: -113.994, tz: "America/Denver", label: "Caras Park, Missoula" }];
  const RFW_VENUES = [{ id: "canvas", name: "Canvas Stadium", city: "Fort Collins, CO", lat: 40.5718, lon: -105.0897, tz: "America/Denver", label: "Canvas Stadium, Fort Collins (watch, then warning)" }, { id: "folsom", name: "Folsom Field", city: "Boulder, CO", lat: 40.0092, lon: -105.2669, tz: "America/Denver", label: "Folsom Field, Boulder" }, { id: "empower", name: "Empower Field at Mile High", city: "Denver, CO", lat: 39.7439, lon: -105.0201, tz: "America/Denver", label: "Empower Field, Denver (watch cancelled)" }];
  const INC_VENUES = [{ id: "lakepueblo", name: "Lake Pueblo State Park", city: "Pueblo, CO", lat: 38.2655, lon: -104.7246, tz: "America/Denver", label: "Lake Pueblo State Park (Aspen Acres within 15 mi)" }, { id: "fairco", name: "Colorado State Fairgrounds", city: "Pueblo, CO", lat: 38.2611, lon: -104.6189, tz: "America/Denver", label: "Colorado State Fairgrounds (17 mi)" }];
  ["archive-fire-day4", "archive-fire-day2", "archive-fire-day1"].forEach((k) => { ARCHIVE_VENUES[k] = FIRE_OUTLOOK_VENUES; });
  ["archive-fire-watch", "archive-fire-warning"].forEach((k) => { ARCHIVE_VENUES[k] = RFW_VENUES; });
  ARCHIVE_VENUES["archive-fire-incidents"] = INC_VENUES;
  const SMOKE_VENUES = [{ id: "soldier", name: "Soldier Field", city: "Chicago, IL", lat: 41.8623, lon: -87.6167, tz: "America/Chicago", label: "Soldier Field, Chicago" }, { id: "metlife", name: "MetLife Stadium", city: "East Rutherford, NJ", lat: 40.8135, lon: -74.0745, tz: "America/New_York", label: "MetLife Stadium, New York area" }, { id: "linc", name: "Lincoln Financial Field", city: "Philadelphia, PA", lat: 39.9008, lon: -75.1675, tz: "America/New_York", label: "Lincoln Financial Field, Philadelphia" }];
  const TROP_VENUES = [{ id: "wharf", name: "The Wharf, Orange Beach", city: "Orange Beach, AL", lat: 30.297, lon: -87.56, tz: "America/Chicago", label: "The Wharf, Orange Beach (Baldwin Coastal)" }, { id: "bayminette", name: "Bay Minette", city: "Bay Minette, AL", lat: 30.8829, lon: -87.7731, tz: "America/Chicago", label: "Bay Minette (Baldwin Inland)" }];
  ["archive-tropical-watch", "archive-tropical-warning"].forEach((k) => { ARCHIVE_VENUES[k] = TROP_VENUES; });
  ARCHIVE_VENUES["archive-reports-delaware"] = [{ id: "linc", name: "Lincoln Financial Field", city: "Philadelphia, PA", lat: 39.9008, lon: -75.1675, tz: "America/New_York", label: "Lincoln Financial Field (reports nearby)" }, { id: "nwk", name: "Delaware Stadium", city: "Newark, DE", lat: 39.6618, lon: -75.7474, tz: "America/New_York", label: "Delaware Stadium, Newark (a tornado 2 mi away)" }];
  ARCHIVE_VENUES["archive-aviation-enroute"] = [{ id: "ml", name: "MetLife Stadium", city: "East Rutherford, NJ", lat: 40.8135, lon: -74.0745, tz: "America/New_York", label: "MetLife Stadium, East Rutherford" }];
  ARCHIVE_VENUES["archive-aviation-chicago"] = [{ id: "uc", name: "United Center", city: "Chicago, IL", lat: 41.8807, lon: -87.6742, tz: "America/Chicago", label: "United Center, Chicago" }];
  ARCHIVE_VENUES["archive-coastal-flagler"] = [{ id: "flaglerpier", name: "Flagler Beach Pier", city: "Flagler Beach, FL", lat: 29.4802, lon: -81.1065, tz: "America/New_York", label: "Flagler Beach Pier (Coastal Flagler shoreline)" }, { id: "jaxbeach", name: "Jacksonville Beach Pier", city: "Jacksonville Beach, FL", lat: 30.2858, lon: -81.3889, tz: "America/New_York", label: "Jacksonville Beach Pier (Coastal Duval)" }];
  ["archive-smoke-chicago", "archive-smoke-metlife", "archive-smoke-forecast-0714", "archive-smoke-forecast-0715"].forEach((k) => { ARCHIVE_VENUES[k] = SMOKE_VENUES; });
  ["archive-winter-advisory", "archive-winter-warning", "archive-winter-outlook"].forEach((k) => { ARCHIVE_VENUES[k] = WINTER_VENUES; });
  ARCHIVE_VENUES["archive-flood-day"] = FLOOD_VENUES; ARCHIVE_VENUES["archive-flood-afternoon"] = FLOOD_VENUES; ARCHIVE_VENUES["archive-flood-outage"] = FLOOD_VENUES; ARCHIVE_VENUES["archive-flood-night"] = FLOOD_VENUES;
  const archiveData = new Map();
  function loadArchive() {
    const key = S.scenario + "|" + S.step;
    if (archiveData.has(key)) return archiveData.get(key);
    archiveData.set(key, null);
    Live.archiveSnapshot(S.scenario, S.step).then((d) => { archiveData.set(key, d); if (S.scenario + "|" + S.step === key) { load(); renderBar(); drawAll(); fitArchive(); } })
      .catch((e) => { archiveData.set(key, { error: e.message }); load(); drawAll(); });
    return null;
  }
  /* live venues: the Forecast Ops point, its built-in places and Event Manager's saved venues */
  function liveVenues() {
    const L = O.location, split = (n) => { const i = n.indexOf(", "); return i > 0 ? [n.slice(0, i), n.slice(i + 2)] : [n, ""]; };
    const list = [{ id: "fp", label: "Forecast point: " + L.name, name: split(L.name)[0], city: split(L.name)[1], lat: +L.lat, lon: +L.lon }];
    (O.PRESETS || []).forEach((x, i) => list.push({ id: "p" + i, label: x[0], name: split(x[0])[0], city: split(x[0])[1], lat: x[1], lon: x[2] }));
    try { (JSON.parse(localStorage.getItem("beta_venues_v1") || "[]") || []).forEach((v) => { if (v && isFinite(+v.lat) && isFinite(+v.lon) && v.lat !== null) list.push({ id: "ev-" + v.id, label: "Event venue: " + v.name, name: v.name, city: v.city || "", lat: +v.lat, lon: +v.lon, tz: v.tz }); }); } catch (e) { /* no storage */ }
    return list;
  }
  function withTz(v) {
    const k = v.lat.toFixed(3) + "," + v.lon.toFixed(3);
    // the venue's own zone: from the NWS point record (through /api/nws), else fallbackZone; never an outside lookup
    if (!v.tz && !tzCache[k]) { tzCache[k] = "pending"; (Live.pointTz ? Live.pointTz(v.lat, v.lon) : Promise.reject()).catch(() => fallbackZone(v)).then((z) => { tzCache[k] = z; load(); drawAll(); }).catch(() => { tzCache[k] = "America/New_York"; }); }
    const z = v.tz || (tzCache[k] && tzCache[k] !== "pending" ? tzCache[k] : "America/New_York");
    return { ...v, tz: typeof z === "string" ? z : z.tz, tzApprox: !v.tz && typeof z === "object" && !!z.approx };
  }
  /* when the NWS point record fails: the nearest county's zone from our own files (county centroids and the county
     time-zone table built from NWS's county zones; IANA, so daylight time is right), else the longitude offset, shown as
     approximate (ThreatsCore.venueZone). Same-origin files only: never an outside lookup. */
  async function fallbackZone(v) {
    const [labels, table] = await Promise.all([getJSON("assets/geo/county-labels.json"), getJSON("assets/geo/county-tz.json")].map((p) => p.catch(() => null)));
    return T.venueZone(labels, table, v.lat, v.lon);
  }
  function load() {
    if (isArchive()) {
      const a = loadArchive(), list = ARCHIVE_VENUES[S.scenario];
      // a link from Event Planner names its venue: use the matching sample venue, or that venue itself
      const ent = S.entryVenue && !S.archiveVenue ? list.find((v) => Math.hypot(v.lat - S.entryVenue.lat, v.lon - S.entryVenue.lon) < 0.01) : null;
      venue = ent || list.find((v) => v.id === S.archiveVenue) || (S.entryVenue && !S.archiveVenue ? withTz(S.entryVenue) : list[0]);
      data = a && !a.error ? { ...a } : { clock: new Date().toISOString(), products: [], sources: { alerts: { state: "failed", lastOk: null }, md: { state: "na" }, day1: { state: "na" }, day2: { state: "na" } }, loading: !a, loadError: a && a.error };
      now = Date.parse(data.clock);
    } else if (isLive()) {
      data = Live.snapshot(); data.loading = !liveReady; now = Date.parse(data.clock);
      venue = withTz(S.entryVenue || liveVenues().find((v) => v.id === S.liveVenue) || liveVenues()[0]);
    } else { data = Demo.scenario(S.scenario); now = Date.parse(data.clock); venue = S.entryVenue ? withTz(S.entryVenue) : data.venues[S.venueKey]; }
    data.state = {}; for (const k of Object.keys(data.sources)) data.state[k] = data.sources[k].state === "off" ? { kind: "off", text: S.auto && isLive() ? "Not loaded · nothing near the venue calls for it" : "Layer off" } : data.sources[k].state === "pending" ? { kind: "loading", text: "Loading" } : data.sources[k].state === "na" ? { kind: "na", text: "Not part of this sample" } : data.loading ? { kind: "loading", text: "Loading" } : isArchive() ? { kind: data.sources[k].count ? "current" : "empty", text: "Archived" } : outlookEnded(data.sources[k]) ? { kind: "stale", text: "Valid time ended " + t(data.sources[k].validEnd), expired: data.sources[k].validEnd } : T.sourceState(data.sources[k], now, STALE_MIN[k]);
  }
  const tz = () => venue.tz;
  /* a time zone as people say it: "Eastern Time (EST)", never the database name (America/New_York) */
  /* spanDays: a period that may cross a clock change shows both abbreviations ("Eastern Time (EST/EDT)") */
  const tzName = (z, spanDays = 0) => { try { const part = (o, d) => new Intl.DateTimeFormat("en-US", { timeZone: z, ...o }).formatToParts(d).find((x) => x.type === "timeZoneName").value, now = new Date();
    const long = part({ timeZoneName: "longGeneric" }, now), abbrs = [...new Set([now, new Date(now.getTime() + spanDays * 864e5)].map((d) => part({ timeZoneName: "short" }, d)))];
    return abbrs.some((a) => /^GMT/.test(a)) || long === abbrs[0] ? long : long + " (" + abbrs.join("/") + ")"; } catch (e) { return z; } };
  const t = (iso, day) => T.fmtTime(iso, tz(), { day });
  const tEnd = (iso) => t(iso, T.otherDay(iso, now, tz())); // an end time names its day when it is not today
  const shown = (p) => S.layers[p.family || "severe"] !== false;
  /* NWS alerts and SPC MDs stay in the side panel whatever the map shows: a hazard turned off in Layers hides it from the map only */
  const panelAlert = (p) => isLive() && (p.sourceId === "nws-alerts" || p.kind === "md");
  const active = () => data.products.filter((p) => p.kind !== "outlook" && p.family !== "aviation" && (shown(p) || panelAlert(p)) && (Date.parse(p.expires) > now || (p.kind === "md" && p.expires == null)));
  /* "NWS warnings, watches and advisories" off hides the NWS alerts on the map only, for this visit (S.warn is never saved):
     hazard layers and their outlooks stay, so the WPC rainfall outlook can be seen alone; the venue's own alerts stay in the panel */
  const mapActive = () => active().filter((p) => shown(p) && (p.kind !== "md" || S.show.spc) && (S.warn || p.sourceId !== "nws-alerts"));
  // reached its published expiration while the source was down: not active, and not described as cleared
  const lapsed = () => data.products.filter((p) => p.kind !== "outlook" && T.expiredUnconfirmed(p, data.sources[SRC_OF(p)], now));
  /* SPC convective outlooks only (live program "spc"; demo fixtures carry no program). Every other outlook program (WPC
     rainfall, WSSI-P, SPC fire weather) has its own selector: a fire weather area here once broke the Day 1 map. */
  const isConvective = (p) => p.kind === "outlook" && (!p.program || p.program === "spc");
  const outlooks = (day) => data.products.filter((p) => isConvective(p) && p.day === day);
  const eroOut = (day) => data.products.filter((p) => p.kind === "outlook" && p.program === "ero" && p.day === day);
  const byId = (id) => data.products.find((p) => p.id === id);
  /* a product's relation to the venue, kept per outline and venue (outlines are stable objects between redraws) */
  const relCache = new WeakMap();
  const rel = (p) => { const g = p.geometry; if (!g || typeof g !== "object") return T.relation(p, venue); const vk = venue.lat + "," + venue.lon + "|" + p.kind, c = relCache.get(g);
    if (c && c.vk === vk) return c.r; const r = T.relation(p, venue); relCache.set(g, { vk, r }); return r; };
  const relText = (p) => T.relationText(rel(p), p);
  const unconfirmed = (p) => (data.state[SRC_OF(p)] || {}).kind === "stale" ? data.sources[SRC_OF(p)].lastOk : null;
  const endOf = (p) => p.expires || p.validEnd;
  const viewDay = () => ({ day1: 1, day2: 2, day3: 3 })[S.view] || null;
  const winterView = () => S.view === "winter";
  const outlookView = () => S.view === "outlook" && isLive();
  const fireView = () => S.view === "fire";
  /* Rainfall · 5 days: the WPC Excessive Rainfall Outlook alone, Days 1-5 (Brad, heads-up#84). No current alerts or SPC areas. */
  const rainView = () => S.view === "rain";
  /* NIFC incidents (prescribed fires only when asked for) and SPC fire outlook areas for one day */
  /* fully contained fires (100%, still listed by NIFC until declared out) are hidden unless asked for, or linked to */
  const incidents = () => !S.layers.fire ? [] : data.products.filter((p) => p.kind === "incident" && (p.category !== "RX" || S.rx) && (p.contained !== 100 || S.ctn || p.id === S.sel));
  const fireOut = (d) => data.products.filter((p) => p.kind === "outlook" && /^spcfire-/.test(p.program || "") && p.day === d);
  const incRel = (p) => p.geometry ? T.relation(p, venue) : (() => { const d = T.pointDistance([venue.lon, venue.lat], p.point); return d.km <= T.NEAR_KM ? { kind: "near", km: d.km, dir: d.dir, point: true } : { kind: "outside", km: d.km, dir: d.dir, point: true }; })();
  const acresTxt = (v) => (v == null ? "size not reported" : Math.round(v).toLocaleString("en-US") + " acres");
  const incFacts = (p) => acresTxt(p.acres) + " · " + (p.contained != null ? p.contained + "% contained" : "containment not reported");
  const nearbyIncidents = () => incidents().filter((p) => p.category !== "RX").map((p) => ({ p, r: incRel(p) })).filter((x) => x.r.kind === "covers" || x.r.kind === "near").sort((a, b) => (a.r.km || 0) - (b.r.km || 0));
  function incItem(p, r) {
    const where = r ? (r.kind === "covers" ? "Perimeter includes the venue" : T.distanceText(r.km) + " " + r.dir + " of the venue" + (r.point ? " (reported location)" : " (perimeter edge)")) : (p.county ? p.county + ", " : "") + p.state;
    return `<button type="button" class="tx-item${S.hover === p.id ? " hl" : ""}" data-id="${esc(p.id)}" style="--tx-c:${colorOf(p)}">${swatch(p)}<span><span class="tx-kind k-incident">${esc(p.category === "RX" ? "PRESCRIBED" : "WILDFIRE")}</span><b>${esc(p.name)}</b>`
      + `<span class="tx-meta">${esc(incFacts(p))}</span><span class="tx-rel ${r ? r.kind : ""}">${esc(where)}</span><span class="tx-meta">NIFC updated ${esc(p.updated ? t(p.updated, true) : "unknown")}${p.geometry ? "" : " · no mapped perimeter"}</span></span></button>`;
  }
  function gaugeDetail(p) {
    const W = FX.GAUGE_WORD, d = T.pointDistance([venue.lon, venue.lat], p.point), stage = (x) => !x || x.value == null ? "not reported" : x.value + " " + x.unit + (x.flow != null ? " · " + x.flow + " " + x.flowUnit : "");
    const rows = [["Now", esc(stage(p.obs)) + (p.obs ? " · <b>" + esc(W[p.obs.category] || p.obs.category) + "</b>" + (p.obs.time ? ` <span style="color:var(--muted)">(${esc(t(p.obs.time, true))})</span>` : "") : "")],
      ["Forecast", p.fcst && p.fcst.time ? esc(stage(p.fcst)) + " · <b>" + esc(W[p.fcst.category] || p.fcst.category) + "</b>" + ` <span style="color:var(--muted)">(${esc(t(p.fcst.time, true))})</span>` : esc(W[(p.fcst || {}).category] || "No current forecast")],
      ["Venue", `<b>${esc(T.distanceText(d.km) + " " + d.dir)}</b> <span style="color:var(--muted)">of ${esc(venue.name)}</span>`], ["Gauge", esc(p.lid + (p.wfo ? " · NWS " + p.wfo : "") + (p.state ? " · " + p.state : ""))],
      ["Source", esc(p.source.name)]];
    /* the station's own NOAA hydrograph page, named for this gauge (live and archived data; the demo has no real station) */
    const link = official() ? `<a class="px-hydro-go" data-hydro-link href="${esc(p.source.url)}" target="_blank" rel="noopener">Hydrograph for ${esc(p.lid)} on water.noaa.gov ↗</a>` : "";
    /* what else covers this gauge (a flood warning, a watch, an outlook): one tap away from the gauge */
    const also = spotAreas(p.point).filter((x) => x.id !== p.id), alsoH = also.length ? `<div class="px-h" data-gauge-also><span>Also at this gauge</span><span>${also.length}</span></div>` + also.map(spotItem).join("") : "";
    return `<button type="button" class="px-back" data-back>← Back</button><div style="--tx-c:${colorOf(p)}">${swatch(p, 40)} <span class="tx-kind">RIVER GAUGE</span></div><div class="px-title">${esc(p.name)}</div><p class="px-headline">${esc(W[p.category] || p.category)}${p.rank >= 0 && p.fcst && p.fcst.category === p.category && p.fcst.time ? " (forecast)" : ""}</p>${link}${hydroBlock(p)}<dl class="px-rows">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>`
      + `<p class="lg-note">Flood categories are the gauge's own stages set by NWS. "No flood stages defined" and "no current forecast" are not the same as no flooding.</p>` + alsoH;
  }
  /* our own hydrograph (user, Dec 1): the last 3 days observed and NWS's forecast from NWPS stageflow, over the gauge's flood
     stages; loaded when the gauge is opened and redrawn when it arrives. Archived samples are past events: no live series. */
  const hydro = new Map(); // lid -> { state: "loading" | "ok" | "failed", series, cats, error }
  function hydroBlock(p) {
    if (!isLive() || !Live.gaugeSeries) return `<div class="px-hydro px-hydro-none" data-hydro="archive">The graph is drawn with live data only (this is ${isArchive() ? "an archived sample" : "a demo"}).</div>`;
    let h = hydro.get(p.lid);
    if (!h) { h = { state: "loading" }; hydro.set(p.lid, h);
      Promise.all([Live.gaugeSeries(p.lid), Live.gaugeDetail(p.lid).catch((e) => ({ failed: (e && e.message) || "no answer" }))]).then(([series, cats]) => { hydro.set(p.lid, { state: "ok", series, cats: cats && cats.failed ? null : cats, stagesError: cats && cats.failed ? cats.failed : null }); if (S.sel === p.id) stage("panel", renderPanel); },
        (e) => { hydro.set(p.lid, { state: "failed", error: e.message }); if (S.sel === p.id) stage("panel", renderPanel); }); }
    if (h.state === "loading") return `<div class="px-hydro" aria-busy="true" data-hydro="loading"><div class="px-hydro-wait">Loading the hydrograph…</div></div>`;
    /* unavailable is not quiet: say so plainly, apart from the gauge's own category, and point to NOAA's page for the station */
    if (h.state === "failed") return `<div class="px-hydro px-hydro-off" role="status" data-hydro="failed"><b>Graph unavailable</b> for ${esc(p.lid)}: ${esc(h.error || "NWPS did not answer")}. This says nothing about the river's level; use NOAA's page for this gauge.</div>`;
    /* the flood-stage request failed while the series answered: no bands, and say so, so a missing band never reads as no flooding */
    const stagesOff = h.stagesError ? `<div class="px-hydro-note" role="status" data-hydro-stages="failed"><b>Flood stages unavailable</b> for ${esc(p.lid)}: ${esc(h.stagesError)}. The graph is drawn without flood bands; this says nothing about flooding.</div>` : "";
    return `<div class="px-hydro" data-hydro="ok">${hydroSvg(h.series, h.cats)}${stagesOff}</div>`;
  }
  /* compressed broadcast layout (user, Dec 1): NOW and FORECAST CREST tiles, the chart over solid flood bands with the stage heights
     on the axis, the next forecast points in a strip, and the category key */
  function hydroSvg(sr, cats) {
    const W = 340, H = 168, L = 34, R = 6, Tp = 8, B = 20, now = Date.parse(data.clock) || Date.now(), all = [...sr.obs, ...sr.fcst];
    const tMin = Math.min(all[0][0], now - 72 * 3600e3), tMax = Math.max(all[all.length - 1][0], now + 6 * 3600e3);
    const NAME = { action: "Action", minor: "Minor", moderate: "Moderate", major: "Major" };
    const stages = sr.isStage && cats ? [["action", cats.action], ["minor", cats.minor], ["moderate", cats.moderate], ["major", cats.major]].filter(([, v]) => v != null) : [];
    let vMin = Math.min(...all.map((x) => x[1])), vMax = Math.max(...all.map((x) => x[1]));
    const next = stages.find(([, v]) => v > vMax); if (next) vMax = next[1];
    const pad = Math.max((vMax - vMin) * 0.12, 0.5); vMin -= pad * 0.6; vMax += pad;
    const X = (tm) => L + ((tm - tMin) / (tMax - tMin)) * (W - L - R), Y = (v) => Tp + (1 - (v - vMin) / (vMax - vMin)) * (H - Tp - B);
    const path = (pts) => pts.map(([tm, v], i) => (i ? "L" : "M") + X(tm).toFixed(1) + " " + Y(v).toFixed(1)).join("");
    /* solid bands from each stage up to the next (the top one to the frame), as on air */
    let bands = "", axis = "", lastY = -99; const shown = stages.filter(([, v]) => v <= vMax);
    shown.forEach(([k, v], i) => { const top = i + 1 < shown.length ? shown[i + 1][1] : vMax;
      bands += `<rect x="${L}" width="${W - L - R}" y="${Y(top)}" height="${Math.max(0, Y(v) - Y(top))}" fill="${GAUGE_COLOR[k]}" opacity=".3"/>`; });
    const used = []; // label y positions: stage heights first (bold, in their colour), then light reference values where there's room
    for (const [k, v] of [...shown].reverse()) { const y = Y(v); if (used.some((u) => Math.abs(u - y) < 11)) continue; used.push(y); axis += `<text x="${L - 4}" y="${y + 3.5}" text-anchor="end" class="hg-ax hg-axs">${+v.toFixed(1)}</text><line x1="${L - 2}" x2="${L}" y1="${y}" y2="${y}" stroke="${GAUGE_COLOR[k]}" stroke-width="2"/>`; }
    { const step = ((r) => { const raw = r / 4, m = 10 ** Math.floor(Math.log10(raw)), f = raw / m; return (f >= 5 ? 5 : f >= 2 ? 2 : 1) * m; })(vMax - vMin);
      for (let v = Math.ceil(vMin / step) * step; v <= vMax; v += step) { const y = Y(v); if (used.some((u) => Math.abs(u - y) < 12)) continue; used.push(y);
        axis += `<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" class="hg-grid"/><text x="${L - 4}" y="${y + 3.5}" text-anchor="end" class="hg-ax">${+v.toFixed(2)}</text>`; } }
    const tz = venue && venue.tz ? { timeZone: venue.tz } : {}, day = new Intl.DateTimeFormat("en-US", { weekday: "short", ...tz });
    let days = ""; for (let tm = tMin - (tMin % 864e5) + 864e5 * 0.5; tm < tMax; tm += 864e5) { if (tm < tMin) continue; days += `<text x="${X(tm)}" y="${H - 5}" text-anchor="middle" class="hg-ax">${day.format(new Date(tm))}</text>`; }
    const lastObs = sr.obs[sr.obs.length - 1], fc = sr.fcst.length && lastObs ? [lastObs, ...sr.fcst] : sr.fcst;
    const crest = sr.fcst.length ? sr.fcst.reduce((a, x) => (x[1] > a[1] ? x : a)) : null;
    const catOf = (v) => stages.reduce((c, [k, st]) => (v >= st ? k : c), null), catName = (v) => (catOf(v) ? FX.GAUGE_WORD[catOf(v)] : stages.length ? "No flooding" : "");
    const when = (tm) => new Intl.DateTimeFormat("en-US", { hour: "numeric", month: "numeric", day: "numeric", ...tz }).format(new Date(tm)).replace(/, /, " · ").replace(/:00/, "");
    const tile = (label, v, tm, cls) => `<div class="hg-tile ${cls}"${catOf(v) ? ` style="--hg-c:${GAUGE_COLOR[catOf(v)]}"` : ""}><span class="hg-tl">${label}</span><b>${v} <small>${esc(sr.unit)}</small></b><span class="hg-tt">${esc(when(tm))}${catName(v) ? " · " + esc(catName(v)) : ""}</span></div>`;
    const tiles = `<div class="hg-tiles">${lastObs ? tile("Now", lastObs[1], lastObs[0], "now") : `<div class="hg-tile"><span class="hg-tl">Now</span><b>—</b><span class="hg-tt">no recent reading</span></div>`}`
      + (crest ? tile("Forecast crest", crest[1], crest[0], "crest") : `<div class="hg-tile"><span class="hg-tl">Forecast</span><b>—</b><span class="hg-tt">no NWS forecast</span></div>`) + `</div>`;
    /* the next five forecast points, spread over the forecast */
    let pick = sr.fcst.length <= 5 ? sr.fcst : [0, 1, 2, 3, 4].map((k) => sr.fcst[Math.round((k * (sr.fcst.length - 1)) / 4)]);
    if (crest && !pick.includes(crest)) { const near = pick.reduce((a, x, i) => (Math.abs(x[0] - crest[0]) < Math.abs(pick[a][0] - crest[0]) ? i : a), 0); pick = pick.slice(); pick[near] = crest; pick.sort((a, b) => a[0] - b[0]); } // the crest always shows
    const strip = pick.length ? `<div class="hg-strip">${pick.map(([tm, v]) => `<div${catOf(v) ? ` style="--hg-c:${GAUGE_COLOR[catOf(v)]}"` : ""}><b>${v}</b><span>${esc(when(tm))}</span></div>`).join("")}</div>` : "";
    const key = stages.length ? `<div class="hg-stages">${stages.map(([k, v]) => `<span><i style="background:${GAUGE_COLOR[k]}"></i>${NAME[k]} ${v}</span>`).join("")}</div>` : "";
    return tiles + `<svg class="hg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Hydrograph: ${esc(sr.name)} in ${esc(sr.unit)}, observed for 3 days${sr.fcst.length ? " and the NWS forecast" : ""}">${bands}${axis}`
      + `<line x1="${X(now)}" x2="${X(now)}" y1="${Tp}" y2="${H - B}" class="hg-now"/>`
      + (sr.obs.length ? `<path d="${path(sr.obs)}" class="hg-obs"/>` : "") + (fc.length ? `<path d="${path(fc)}" class="hg-fc"/>` : "")
      + (lastObs ? `<circle cx="${X(lastObs[0])}" cy="${Y(lastObs[1])}" r="3.4" class="hg-nowdot"/>` : "") + (crest ? `<circle cx="${X(crest[0])}" cy="${Y(crest[1])}" r="3.2" class="hg-crest"/>` : "") + days + `</svg>`
      + strip + key + `<div class="hg-key"><span><i class="hg-k-obs"></i>Observed</span><span><i class="hg-k-fc"></i>NWS forecast${sr.fcstIssued ? " · " + esc(t(sr.fcstIssued)) : ""}</span><span>${esc(sr.name)}, ${esc(sr.unit)}</span></div>`;
  }
  function lsrDetail(p) {
    const d = T.pointDistance([venue.lon, venue.lat], p.point), rows = [["Report", esc(p.event + (p.type === "tornado" ? "" : " · " + p.magText))], ["Time", esc(t(p.observed, true)) + ` <span style="color:var(--muted)">(${esc(T.fmtZ(p.observed))})</span>`],
      ["Where", esc(p.location + " · " + p.county + " County, " + p.state)], ["Venue", `<b>${esc(T.distanceText(d.km) + " " + d.dir)}</b> <span style="color:var(--muted)">of ${esc(venue.name)}</span>`],
      ["Reported via", esc(p.office ? "NWS " + p.office : "NWS")], ["Source", official() ? `<a href="${esc(p.source.url)}" target="_blank" rel="noopener">${esc(p.source.name)}</a>` : esc(p.source.name)]];
    return `<button type="button" class="px-back" data-back>← Back</button><div style="--tx-c:${colorOf(p)}">${swatch(p, 40)} <span class="tx-kind">STORM REPORT</span></div><div class="px-title">${esc(p.title)}</div>`
      + `<dl class="px-rows">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>` + (p.comments ? `<p class="px-headline">${esc(p.comments)}</p>` : "")
      + `<p class="lg-note">A preliminary report, not a confirmed survey: it can be revised, and a single storm can produce several reports.</p>`;
  }
  function incidentDetail(p) {
    const r = incRel(p), rows = [["Type", esc(p.event + (p.imt ? " · " + p.imt : ""))], ["Size", esc(acresTxt(p.acres)) + " (as reported for the incident)"], ["Containment", esc(p.contained != null ? p.contained + "%" : "not reported")],
      ["Discovered", p.discovered ? esc(t(p.discovered, true)) : "not reported"], ["Updated", p.updated ? esc(t(p.updated, true)) + " (NIFC incident record)" : "unknown"],
      ["Perimeter", p.perimeter ? "Mapped " + (p.perimeter.date ? esc(t(p.perimeter.date, true)) : "") + (p.perimeter.acres ? " · " + esc(acresTxt(p.perimeter.acres)) : "") + (p.perimeter.method ? " · " + esc(p.perimeter.method) : "") : "No mapped perimeter; the dot is the reported location"],
      ["Venue", `<b>${esc(r.kind === "covers" ? "Inside the mapped perimeter" : T.distanceText(r.km) + " " + r.dir + " of the venue")}</b> <span style="color:var(--muted)">(${esc(venue.name)})</span>`],
      ["Location", esc([p.county, p.state].filter(Boolean).join(", ") + (p.unit ? " · " + p.unit : ""))], ["Incident ID", esc(p.uniqueId || p.irwinId)],
      ["Source", official() ? `<a href="${esc(p.source.url)}" target="_blank" rel="noopener">${esc(p.source.name)}</a>` : esc(p.source.name)]];
    return `<button type="button" class="px-back" data-back>← Back</button><div style="--tx-c:${colorOf(p)}">${swatch(p, 40)} <span class="tx-kind k-incident">${esc(p.category === "RX" ? "PRESCRIBED FIRE" : "WILDFIRE")}</span></div>`
      + `<div class="px-title">${esc(p.name)}</div><p class="px-headline">${esc(incFacts(p))}</p><dl class="px-rows">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>`
      + `<p class="lg-note">Incidents stay in NIFC's current list until declared contained, controlled or out, or until they go 3 to 14 days without an update (by size). Follow local officials for evacuations and closures.</p>`;
  }
  /* ---------- aviation: the event's airports (from ?air=, or every airport in an archived sample) ---------- */
  const avProducts = () => !S.layers.aviation || !S.av.apt ? [] : data.products.filter((p) => (p.kind === "metar" || p.kind === "taf") && (!S.air.length || S.air.includes(p.airport)));
  const zt = (iso) => { const d = new Date(iso); return String(d.getUTCHours()).padStart(2, "0") + String(d.getUTCMinutes()).padStart(2, "0") + "Z"; };
  function airportsSection() {
    if (!S.layers.aviation) return "";
    const ps = avProducts(), ids = S.air.length ? S.air : [...new Set(ps.map((p) => p.airport))], st = data.state.awc;
    if (!ids.length) return "";
    let h = `<div class="px-h"><span>Airports · Aviation Weather Center</span><span>METAR and TAF</span></div>`;
    if (st && ["unavailable", "stale"].includes(st.kind)) h += `<p class="px-empty">Airport weather not confirmed${data.sources.awc && data.sources.awc.error ? " (" + esc(data.sources.awc.error) + ")" : ""}.</p>`;
    for (const id of ids) {
      const m = ps.filter((p) => p.kind === "metar" && p.airport === id).sort((a, b) => (a.observed < b.observed ? 1 : -1))[0], t = ps.filter((p) => p.kind === "taf" && p.airport === id).sort((a, b) => (a.issued < b.issued ? 1 : -1))[0];
      h += `<button type="button" class="tx-item${S.ap === id ? " hl" : ""}" data-id="${esc((t || m || { id: "" }).id)}" style="--tx-c:${m ? FLT_COLOR[m.category] : "var(--line)"}"><svg class="tx-sw" width="30" height="16" aria-hidden="true"><circle cx="15" cy="8" r="6" fill="${m ? FLT_COLOR[m.category] : "#9aa3ad"}" stroke="#222"/></svg><span><span class="tx-kind k-av">${esc(id)}</span><b>${esc(m ? m.category + " now" : "No METAR")}</b>`
        + `<span class="tx-meta">${m ? "Observed " + esc(t0(m.observed)) + (m.ceiling != null ? " · ceiling " + m.ceiling + " ft" : "") + (m.wx ? " · " + esc(m.wx) : "") : ""}</span>`
        + `<span class="tx-meta">${t ? "TAF " + esc(zt(t.issued)) + (t.amended ? " AMD" : "") + ": " + esc(t.periods.filter((pd) => Date.parse(pd.to) > now).slice(0, 4).map((pd) => (pd.change === "BASE" ? "" : pd.change + " ") + t0(pd.from) + " " + (pd.category || "")).join(" · ")) : "No TAF for this airport"}</span></span></button>`;
    }
    return h + `<p class="lg-note">Airport conditions are for the airport (TAF: within 5 statute miles), not the venue.</p>`;
  }
  const t0 = (iso) => new Date(iso).toLocaleString("en-US", { timeZone: tz(), weekday: "short", hour: "numeric", minute: "2-digit" });
  function avDetail(p) {
    const rows = p.kind === "metar" ? [["Observed", esc(t(p.observed, true)) + ` <span class="mono">${esc(zt(p.observed))}</span>`], ["Flight category", esc(p.category)], ["Conditions", esc((p.ceiling != null ? "ceiling " + p.ceiling + " ft · " : "") + (p.visText ? "visibility " + p.visText + " mi · " : "") + (p.wind != null ? "wind " + p.wind + (p.gust ? "G" + p.gust : "") + " kt" : "") + (p.wx ? " · " + p.wx : ""))], ["Raw", `<span class="mono">${esc(p.raw)}</span>`]]
      : [["Issued", esc(t(p.issued, true)) + ` <span class="mono">${esc(zt(p.issued))}${p.amended ? " AMD" : ""}</span>`], ["Valid", esc(t(p.validStart, true) + " → " + t(p.validEnd, true))], ["Periods", p.periods.map((pd) => esc((pd.change === "BASE" ? "Base" : pd.change) + (pd.prob ? " " + pd.prob + "%" : "") + " " + t0(pd.from) + "–" + t0(pd.to) + ": " + (pd.category || "") + (pd.ceiling != null ? ", ceiling " + pd.ceiling + " ft" : "") + (pd.wind ? ", wind " + pd.wind + (pd.gust ? "G" + pd.gust : "") + " kt" : "") + (pd.wx ? ", " + pd.wx : ""))).join("<br>")], ["Raw", `<span class="mono">${esc(p.raw)}</span>`]];
    return `<button type="button" class="px-back" data-back>← Back</button><div style="--tx-c:${colorOf(p)}"><span class="tx-kind k-av">${esc(p.airport)} ${esc(p.kind.toUpperCase())}</span></div><div class="px-title">${esc(p.airportName || p.airport)}</div><dl class="px-rows">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}<dt>Source</dt><dd><a href="${esc(p.source.url)}" target="_blank" rel="noopener">${esc(p.source.name)}</a></dd></dl><p class="lg-note">Airport weather, not the venue. Flight category from ceiling and visibility (FAA definitions).</p>`;
  }

  /* ---------- aviation en route: pilot reports (observations), advisories (SIGMET, CWA, G-AIRMET), FAA airport status ---------- */
  const EN = window.ThreatsEnroute;
  const EN_COLOR = { turbulence: "#E07B00", icing: "#2B7BD6", convective: "#D62728", low: "#8C8C8C", wind: "#8E44AD", ash: "#6B4F2A", other: "#777777" };
  const PIREP_COLOR = (r) => (r >= 3 ? "#7A0F0F" : r >= 2.5 ? "#B42318" : r >= 2 ? "#E5484D" : r >= 1.5 ? "#F2994A" : "#F2C94C");
  const EN_ALT = [[null, "All altitudes"], [[0, 10000], "Below 10,000 ft"], [[10000, 18000], "10,000 ft–FL180"], [[18000, 29000], "FL180–FL290"], [[29000, 60000], "Above FL290"]];
  const enOn = () => !!(EN && S.layers.aviation && (S.en.on || S.air.length || S.route || /^archive-aviation/.test(S.scenario)));
  const enTime = () => { const c = Date.parse(data.clock); if (S.en.atIso && !S.en.atFixed) { S.en.at = Math.max(0, Math.min(12, Math.round((Date.parse(S.en.atIso) - c) / 3 / 3600e3) * 3)); S.en.atFixed = true; } return c + S.en.at * 3600e3; };
  const enAll = () => (data.products || []).filter((x) => x.kind === "pirep" || x.kind === "sigmet" || x.kind === "gairmet" || x.kind === "cwa");
  function enShown() {
    if (!enOn()) return [];
    const tMs = enTime(), c = Date.parse(data.clock), [lo, hi] = S.en.alt || [null, null];
    return enAll().filter((x) => (x.kind === "pirep" ? S.av.pireps : S.av.adv)).filter((x) => (x.kind === "pirep" ? S.en.at === 0 && c - Date.parse(x.observed) <= S.en.age * 3600e3 && c >= Date.parse(x.observed) : EN.validAt(x, tMs)) && EN.inBand(x, lo, hi));
  }
  const routeEnds = () => { if (!S.route) return null; const pt = (id) => { const x = (data.products || []).find((q) => (q.kind === "metar" || q.kind === "taf") && q.airport === id && Array.isArray(q.point)); return x ? x.point : null; }; const o = pt(S.route.o), d = pt(S.route.d); return o && d ? { o, d } : null; };
  const faaShown = () => { const ids = S.air.map((x) => EN.faaId(x)); return (data.products || []).filter((x) => x.kind === "faa" && ids.includes(x.airportFaa) && !(x.end && Date.parse(x.end) <= Date.parse(data.clock))); };
  /* Aviation's own controls, one row: what it shows (the same switches as in Layers) */
  function avControls() {
    const on = { apt: S.av.apt, pireps: S.av.pireps && enOn(), adv: S.av.adv && enOn(), gtg: S.gtg.on, ifi: S.ifi.on }, L = { apt: "Airport weather", pireps: "Pilot reports", adv: "Advisories", gtg: "Turbulence guidance", ifi: "Icing guidance" };
    return `<div class="px-h"><span>Aviation shows</span><span>also in Layers</span></div><div class="tx-filters tx-avctl" role="group" aria-label="What Aviation shows">${Object.keys(L).map((k) => `<button type="button" class="tx-fb" data-avt="${k}" aria-pressed="${!!on[k]}">${on[k] ? "✓ " : ""}${esc(L[k])}</button>`).join("")}</div>`;
  }
  /* list rows for aviation reports and advisories (the En route section and At this spot) */
  const advItem = (x) => `<button type="button" class="tx-item" data-id="${esc(x.id)}" style="--tx-c:${EN_COLOR[x.hazardFamily] || EN_COLOR.other}"><svg class="tx-sw" width="30" height="16" aria-hidden="true"><rect x="3" y="3" width="24" height="10" fill="${EN_COLOR[x.hazardFamily] || EN_COLOR.other}" fill-opacity=".25" stroke="${EN_COLOR[x.hazardFamily] || EN_COLOR.other}" stroke-width="2"${x.kind === "gairmet" ? ' stroke-dasharray="4 2"' : ""}/></svg><span><span class="tx-kind k-av">${esc(x.kind === "gairmet" ? "G-AIRMET" : x.kind === "cwa" ? "CWA" : "SIGMET")}</span><b>${esc((x.severity === "MOD" ? "Moderate " : x.severity === "SEV" ? "Severe " : "") + x.hazardWord)}</b><span class="tx-meta">${esc(x.baseFt == null && x.topFt == null ? (x.surface ? "near the surface" : "altitude not stated") : EN.bandText(x.baseFt, x.topFt))} · ${esc(x.kind === "gairmet" ? "snapshot " + t(x.validTime) : "until " + t(x.validEnd))}</span></span></button>`;
  const pirepItem = (x) => `<button type="button" class="tx-item" data-id="${esc(x.id)}" style="--tx-c:${PIREP_COLOR(x.rank)}"><svg class="tx-sw" width="30" height="16" aria-hidden="true"><circle cx="15" cy="8" r="6" fill="${x.turb.length ? PIREP_COLOR(x.rank) : "none"}" stroke="${x.turb.length ? "#111" : PIREP_COLOR(x.rank)}" stroke-width="${x.turb.length ? 1 : 3}"/></svg><span><span class="tx-kind k-av">PILOT REPORT</span><b>${esc(EN.pirepText(x))}</b><span class="tx-meta">${esc(t(x.observed) + (x.acType ? " · " + x.acType : ""))}</span></span></button>`;
  function enrouteSection() {
    if (!S.layers.aviation || !EN) return "";
    if (!enOn()) return `<div class="px-h"><span>Aviation en route</span></div><button type="button" class="px-link" data-en-on="1">Show pilot reports and en-route advisories (SIGMETs, G-AIRMETs, CWAs) →</button>`;
    const st = data.state.enroute, list = enShown(), adv = list.filter((x) => x.kind !== "pirep"), rp = list.filter((x) => x.kind === "pirep"), strong = rp.filter((x) => x.rank >= 2).sort((a, b) => b.rank - a.rank);
    const tMs = enTime(), btn = (attr, val, on, label) => `<button type="button" class="tx-fb" data-${attr}="${esc(String(val))}" aria-pressed="${on}">${esc(label)}</button>`;
    let h = `<div class="px-h"><span>${S.route ? "En route · approximate route " + esc(S.route.o + " → " + S.route.d) : "En route · regional context"}</span><span>${esc(t(new Date(tMs).toISOString()))}</span></div>`;
    if (st && ["unavailable", "stale"].includes(st.kind)) h += `<p class="px-empty">En-route advisories and pilot reports not confirmed${data.sources.enroute && data.sources.enroute.error ? " (" + esc(data.sources.enroute.error) + ")" : ""}.</p>`;
    else if (!st || st.kind === "loading") h += `<p class="px-empty">Loading pilot reports and advisories…</p>`;
    h += `<div class="tx-filters" role="group" aria-label="Time"><span class="tx-fl">Time</span>${[0, 3, 6, 9, 12].map((n) => btn("en-at", n, S.en.at === n, n ? "+" + n + " h" : "Now")).join("")}</div>`;
    h += `<div class="tx-filters" role="group" aria-label="Altitude"><span class="tx-fl">Altitude</span>${EN_ALT.map(([b, label]) => btn("en-alt", b ? b.join("-") : "all", JSON.stringify(S.en.alt) === JSON.stringify(b), label)).join("")}${S.route ? btn("en-alt", S.route.lo + "-" + S.route.hi, JSON.stringify(S.en.alt) === JSON.stringify([S.route.lo, S.route.hi]), "Your band " + EN.bandText(S.route.lo, S.route.hi)) : ""}</div>`;
    h += `<div class="tx-filters" role="group" aria-label="Report age"><span class="tx-fl">Pilot reports</span>${(isArchive() ? [1, 2, 3] : [1, 2]).map((n) => btn("en-age", n, S.en.age === n, "last " + n + " h")).join("")}</div>`;
    h += `<p class="lg-note" data-en-counts>${S.en.at ? "Pilot reports are past observations and show at Now only. " : esc(rp.length + " pilot report" + (rp.length === 1 ? "" : "s") + " of turbulence or icing (" + strong.length + " moderate or worse). ")}${esc(adv.length + " advisor" + (adv.length === 1 ? "y" : "ies") + " in effect at that time.")}</p>`;
    const order = { convective: 0, turbulence: 1, icing: 2, ash: 3, wind: 4, low: 5, other: 6 };
    if (adv.length) h += adv.slice().sort((a, b) => (order[a.hazardFamily] ?? 9) - (order[b.hazardFamily] ?? 9)).slice(0, 10).map(advItem).join("") + (adv.length > 10 ? `<p class="lg-note">${adv.length - 10} more on the map.</p>` : "");
    if (strong.length && S.en.at === 0) h += strong.slice(0, 6).map(pirepItem).join("");
    h += `<div class="lg-note en-legend"><b>Pilot reports</b> are observations (dots: turbulence; rings: icing; darker is stronger). <b>Advisories</b> are official: SIGMETs and CWAs solid, G-AIRMETs dashed (a forecast snapshot every 3 hours). <b>Model guidance</b>: NOAA's Graphical Turbulence Guidance (GTG), a violet fill, below when turned on; never mixed with the reports or advisories.${S.route ? " The route is a straight line between the airports, not a flight plan." : ""}</div>`;
    h += gtgSection();
    const fs = faaShown();
    if (S.air.length) {
      h += `<div class="px-h"><span>Flight disruptions · FAA</span><span>${esc(S.air.join(", "))}</span></div>`;
      const fst = data.state.faa;
      if (!fst || fst.kind === "loading") h += `<p class="px-empty">Checking FAA airport status…</p>`;
      else if (["unavailable", "stale"].includes(fst.kind)) h += `<p class="px-empty">FAA airport status not confirmed.</p>`;
      else if (!fs.length) h += `<p class="px-empty">No FAA-reported delays, ground stops or closures at ${esc(S.air.join(", "))}.</p>`;
      h += fs.map((x) => `<button type="button" class="tx-item" data-id="${esc(x.id)}" style="--tx-c:${x.weather ? "#D62728" : "#9aa3ad"}"><span><span class="tx-kind k-av">FAA ${esc(x.airportFaa)}${x.planned ? " · PLANNED" : ""}</span><b>${esc(x.typeWord)}</b><span class="tx-meta">${esc(x.notice ? x.text.slice(0, 90) : EN.faaText(x))}</span><span class="tx-meta">${esc((x.weather ? "Weather-related · " : "") + (x.planned && x.start ? "from " + t(x.start) : "active") + (x.end ? " until " + t(x.end) : ""))}</span></span></button>`).join("");
    }
    return h;
  }
  function enDetail(p) {
    const rows = p.kind === "pirep" ? [["Report", esc(EN.pirepText(p) + (p.urgent ? " · urgent" : ""))], ["Observed", esc(t(p.observed, true)) + ` <span class="mono">${esc(zt(p.observed))}</span>`], ["Aircraft", esc(p.acType || "not given")], ["Raw", `<span class="mono">${esc(p.raw)}</span>`]]
      : p.kind === "faa" ? [["Airport", esc(p.airportName + " (" + p.airportFaa + ")")], ["Status", esc(p.notice ? "Notice" : p.planned ? "Planned" : "Active")], ["FAA's stated cause", esc((p.cause || "not stated") + (p.weather ? " · weather-related" : ""))], ["Times", esc((p.start ? t(p.start, true) : "start not given") + " → " + (p.end ? t(p.end, true) : "no end time given"))], ...(p.notice ? [["Notice", `<span class="mono">${esc(p.text)}</span>`]] : [["Delays", esc(EN.faaText(p))]]), ["Updated", p.updated ? esc(t(p.updated, true)) : "not stated"], ...(p.advisoryUrl ? [["FAA advisory", `<a href="${esc(p.advisoryUrl)}" target="_blank" rel="noopener">ATCSCC advisory</a>`]] : [])]
      : [["Hazard", esc((p.severity ? p.severity + " " : "") + p.hazardWord + (p.dueTo ? " · " + p.dueTo : "") + (p.qualifier ? " · " + p.qualifier : ""))], ["Altitude", esc(p.baseFt == null && p.topFt == null ? (p.surface ? "near the surface" : "not stated") : EN.bandText(p.baseFt, p.topFt) + (p.freezingLevel ? " (from the freezing level)" : ""))],
        [p.kind === "gairmet" ? "Snapshot" : "Valid", esc(p.kind === "gairmet" ? t(p.validTime, true) + " (+" + p.forecastHour + " h; read as 90 minutes either side)" : t(p.validStart, true) + " → " + t(p.validEnd, true))], ["Issued", p.issued ? esc(t(p.issued, true)) : "not stated"], ...(p.raw ? [["Raw", `<span class="mono">${esc(p.raw)}</span>`]] : [])];
    const kindLabel = p.kind === "pirep" ? "PILOT REPORT · OBSERVATION" : p.kind === "faa" ? "FAA AIRPORT STATUS" : p.kind === "gairmet" ? "G-AIRMET · FORECAST ADVISORY" : p.kind === "cwa" ? "CENTER WEATHER ADVISORY" : (p.outlook ? "CONVECTIVE SIGMET OUTLOOK" : "SIGMET · ADVISORY");
    const note = p.kind === "pirep" ? "A pilot's observation at that place, altitude and time; turbulence depends on the aircraft. Not a forecast." : p.kind === "faa" ? "As reported by the FAA; check with the airline for a specific flight." : "An official advisory for an area of airspace, not a forecast for any one flight.";
    return `<button type="button" class="px-back" data-back>← Back</button><div><span class="tx-kind k-av">${esc(kindLabel)}</span></div><div class="px-title">${esc(p.kind === "faa" ? p.typeWord + " · " + p.airportFaa : p.title)}</div><dl class="px-rows">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}<dt>Source</dt><dd><a href="${esc(p.source.url)}" target="_blank" rel="noopener">${esc(p.source.name)}</a> · ${esc(p.office)}</dd></dl><p class="lg-note">${esc(note)}</p>`;
  }

  /* ---------- aviation model guidance: NOAA NCEP Graphical Turbulence Guidance (GTG), one height and forecast hour ---------- */
  const GT = window.ThreatsGTG, BLANK_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
  const gtg = { latest: null, latestAt: 0, state: "off", error: null, key: null, dec: null, P: null, cache: new Map(), drawn: null, pending: null };
  const gtgBase = () => (Live.NWS.base || "").replace(/\/api\/nws$/, "/api/gtg");
  const gtgHeight = () => GT.HEIGHTS.find((h) => h.ft === S.gtg.ft) || GT.HEIGHTS.find((h) => h.ft === 30000);
  async function gtgGet(u, as) { const r = await fetch(u, { cache: "no-store" }); if (!r.ok) { let m = "HTTP " + r.status; try { m = (await r.json()).error || m; } catch (x) { /* not JSON */ } throw Error(m); } return { body: as === "json" ? await r.json() : new Uint8Array(await r.arrayBuffer()), headers: r.headers }; }
  function ensureGtg() {
    if (!GT || !map || !ready) return;
    const fix = S.gtg.src === "fixture", on = S.gtg.on && enOn() && (fix || (!isArchive() && Live.NWS.mode === "function"));
    map.setLayoutProperty("gtg-img", "visibility", on && gtg.state === "ok" ? "visible" : "none");
    if (!S.gtg.on || !enOn()) return;
    if (!fix && (isArchive() || Live.NWS.mode !== "function")) { gtg.state = "na"; return; }
    const h = gtgHeight(), want = S.gtg.fh + "|" + h.m + "|" + S.gtg.cls;
    if (gtg.pending === want || (gtg.drawn === want + "|" + (gtg.latest && gtg.latest.cycle) && Date.now() - gtg.latestAt < 15 * 60e3)) return;
    gtg.pending = want; gtg.state = "loading"; gtg.error = null;
    (async () => {
      if (fix) { if (!gtg.latest || !gtg.latest.fixture) { const r = await fetch("tests/fixtures/threats/gtg/manifest.json", { cache: "no-store" }); if (!r.ok) throw Error("saved records: HTTP " + r.status); const m = await r.json(); gtg.latest = { cycle: m.cycle, records: m.records, hours: Array.from({ length: 19 }, (_, k) => k), pinned: true, fixture: true }; } gtg.latestAt = Date.now(); }
      else if (S.gtg.cyc) { gtg.latest = { cycle: S.gtg.cyc, hours: Array.from({ length: 19 }, (_, k) => k), pinned: true }; gtg.latestAt = Date.now(); }
      else if (!gtg.latest || Date.now() - gtg.latestAt > 15 * 60e3) { gtg.latest = (await gtgGet(gtgBase() + "/latest", "json")).body; gtg.latestAt = Date.now(); }
      const cyc = gtg.latest.cycle, rk = cyc + "|" + S.gtg.fh + "|" + h.m; let dec = gtg.cache.get(rk);
      if (!dec) { if (fix && !gtg.latest.records[S.gtg.fh + "|" + h.m]) throw Error("not in this replay (it has " + Object.keys(gtg.latest.records).map((x) => { const [a, m] = x.split("|"); const hh = GT.HEIGHTS.find((q) => q.m === +m); return (hh ? GT.levelLabel(hh.ft) : m + " m") + " +" + a + " h"; }).join(", ") + ")");
        const r = fix ? await (async () => { const q = await fetch("tests/fixtures/threats/gtg/" + gtg.latest.records[S.gtg.fh + "|" + h.m], { cache: "no-store" }); if (!q.ok) throw Error("saved record HTTP " + q.status); return { body: new Uint8Array(await q.arrayBuffer()), headers: new Headers() }; })() : await gtgGet(gtgBase() + "/record?cycle=" + cyc + "&fh=" + S.gtg.fh + "&m=" + h.m, "bin"); dec = GT.decode(r.body); dec.bytes = r.body.length; dec.record = r.headers.get("X-GTG-Record"); dec.fileBytes = +r.headers.get("X-GTG-File-Bytes") || null; dec.fetchedAt = r.headers.get("X-Upstream-Fetched-At");
        if (dec.product.category !== 19 || dec.product.number !== 30 || Math.round(dec.product.level) !== h.m) throw Error("unexpected record (" + dec.product.category + "/" + dec.product.number + " at " + dec.product.level + " m)");
        gtg.cache.set(rk, dec); if (gtg.cache.size > 6) gtg.cache.delete(gtg.cache.keys().next().value); }
      const img = GT.render(dec, { width: 1100, cls: S.gtg.cls }), cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height; cv.getContext("2d").putImageData(new ImageData(img.rgba, img.width, img.height), 0, 0);
      map.getSource("gtg").updateImage({ url: cv.toDataURL("image/png"), coordinates: img.coordinates });
      Object.assign(gtg, { dec, P: GT.projection(dec.grid), key: rk, state: "ok", drawn: want + "|" + cyc });
    })().catch((e) => { gtg.state = "failed"; gtg.error = e.message; }).finally(() => { gtg.pending = null; stage("panel", renderPanel); stage("legend", renderLegend); if (map) map.setLayoutProperty("gtg-img", "visibility", S.gtg.on && gtg.state === "ok" ? "visible" : "none"); });
  }
  const gtgAt = (pt) => { if (!gtg.dec || !pt) return null; const v = GT.valueAt(gtg.dec, pt[0], pt[1], gtg.P); return v.inside ? { ...v, cat: GT.category(v.value, S.gtg.cls) } : null; };
  const gtgWord = (x) => (!x ? "outside the GTG grid" : x.value == null ? "no value (masked)" : "EDR " + x.value.toFixed(2) + " · " + (x.cat ? GT.CAT_WORD[x.cat] : "below light") + " for " + S.gtg.cls + " aircraft");
  /* ---------- modeled icing: NOAA NCEP In-Flight Icing (IFI), probability or severity, one height and hour ----------
     The altitude and valid-time controls are shared with GTG: the valid time is the base cycle (GTG's when turbulence is
     on, else IFI's) plus the hour chosen; IFI then reads its own forecast hour for that time, which may not exist (IFI starts
     at +1 h and stops at 30,000 ft): then nothing is drawn and the panel says why. */
  const IF = window.ThreatsIFI, IFI_FIX = "tests/fixtures/threats/ifi/";
  const ifi = { latest: null, latestAt: 0, state: "off", error: null, key: null, dec: null, mask: null, P: null, cache: new Map(), drawn: null, pending: null, reason: null };
  const mgBaseCycle = () => (S.gtg.on && gtg.latest ? gtg.latest.cycle : ifi.latest ? ifi.latest.cycle : gtg.latest ? gtg.latest.cycle : null);
  const mgValidMs = () => { const c = mgBaseCycle(); return c ? gtgCycleMs(c) + S.gtg.fh * 3600e3 : null; };
  async function ifiRecord(cyc, fh, ft, field) {
    const k = cyc + "|" + fh + "|" + ft + "|" + field; if (ifi.cache.has(k)) return ifi.cache.get(k);
    let body, headers = new Headers();
    if (S.ifi.src === "fixture") { const f = ifi.latest.records[fh + "|" + ft + "|" + field]; if (!f) throw Error("not in this replay (it has " + Object.keys(ifi.latest.records).map((x) => { const [a, b, c] = x.split("|"); return c + " " + IF.levelLabel(+b) + " +" + a + " h"; }).join(", ") + ")"); const r = await fetch(IFI_FIX + f, { cache: "no-store" }); if (!r.ok) throw Error("fixture HTTP " + r.status); body = new Uint8Array(await r.arrayBuffer()); }
    else { const r = await gtgGet(gtgBase().replace(/\/api\/gtg$/, "/api/ifi") + "/record?cycle=" + cyc + "&fh=" + fh + "&ft=" + ft + "&field=" + field, "bin"); body = r.body; headers = r.headers; }
    const dec = GT.decode(body); IF.check(dec, field, ft, fh); dec.bytes = body.length; dec.fileBytes = +headers.get("X-IFI-File-Bytes") || null;
    ifi.cache.set(k, dec); if (ifi.cache.size > 8) ifi.cache.delete(ifi.cache.keys().next().value); return dec;
  }
  function ensureIfi() {
    if (!IF || !GT || !map || !ready) return;
    const live = !isArchive() && Live.NWS.mode === "function", usable = S.ifi.on && enOn() && (S.ifi.src === "fixture" || live);
    map.setLayoutProperty("ifi-img", "visibility", usable && ifi.state === "ok" ? "visible" : "none");
    if (!S.ifi.on || !enOn()) return;
    if (!usable) { ifi.state = "na"; return; }
    const before = ifi.state + "|" + ifi.key + "|" + ifi.reason;
    (async () => {
      if (S.ifi.src === "fixture") { if (!ifi.latest) { const r = await fetch(IFI_FIX + "manifest.json", { cache: "no-store" }); if (!r.ok) throw Error("fixture manifest HTTP " + r.status); const m = await r.json(); ifi.latest = { cycle: m.cycle, records: m.records, label: m.label, pinned: true, fixture: true }; ifi.latestAt = Date.now(); } }
      else if (S.ifi.cyc) { if (!ifi.latest) ifi.latest = { cycle: S.ifi.cyc, pinned: true }; }
      else if (!ifi.latest || Date.now() - ifi.latestAt > 15 * 60e3) { ifi.latest = (await gtgGet(gtgBase().replace(/\/api\/gtg$/, "/api/ifi") + "/latest", "json")).body; ifi.latestAt = Date.now(); }
      const v = mgValidMs(), cyc = ifi.latest.cycle, fh = Math.round((v - gtgCycleMs(cyc)) / 3600e3), ft = S.gtg.ft, field = S.ifi.field, want = cyc + "|" + fh + "|" + ft + "|" + field;
      if (ifi.pending === want || ifi.drawn === want) return;
      if (ft > IF.TOP_FT || fh < IF.FIRST_FH || fh > IF.LAST_FH || Math.abs(v - gtgCycleMs(cyc) - fh * 3600e3) > 60e3) {
        Object.assign(ifi, { state: "unavailable", drawn: null, key: want, dec: null, reason: ft > IF.TOP_FT ? "IFI stops at 30,000 ft (FL300)" : "IFI cycle " + T.fmtZ(new Date(gtgCycleMs(cyc)).toISOString()) + " has no forecast for that time (it covers +1 to +18 h)" });
        return; }
      ifi.pending = want; ifi.state = "loading"; ifi.error = null;
      try {
        const dec = await ifiRecord(cyc, fh, ft, field), mask = field === "sev" ? await ifiRecord(cyc, fh, ft, "prob") : null;
        const img = IF.render(dec, field, { width: 1100, mask }), cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height; cv.getContext("2d").putImageData(new ImageData(img.rgba, img.width, img.height), 0, 0);
        map.getSource("ifi").updateImage({ url: cv.toDataURL("image/png"), coordinates: img.coordinates });
        Object.assign(ifi, { dec, mask, P: GT.projection(dec.grid), key: want, state: "ok", drawn: want, reason: null });
      } catch (e) { Object.assign(ifi, { state: "unavailable", error: e.message, reason: e.message, dec: null, drawn: null, key: want }); }
      finally { ifi.pending = null; }
    })().catch((e) => { Object.assign(ifi, { state: "unavailable", reason: e.message, dec: null, drawn: null }); })
      .finally(() => { if (map) map.setLayoutProperty("ifi-img", "visibility", S.ifi.on && ifi.state === "ok" ? "visible" : "none"); if (ifi.state + "|" + ifi.key + "|" + ifi.reason !== before) { stage("panel", renderPanel); stage("legend", renderLegend); } });
  }
  const ifiAt = (pt) => (ifi.dec && pt ? IF.valueAt(ifi.dec, S.ifi.field, pt[0], pt[1], ifi.mask, ifi.P) : null);
  function ifiBlock() {
    let h = `<div class="px-h"><span>Model guidance · NOAA IFI</span><span>icing forecast</span></div>`;
    if (isArchive()) return h + `<p class="px-empty">Live only: IFI guidance is not part of this archived replay.</p>`;
    if (!S.ifi.on) return h + `<button type="button" class="px-link" data-ifi-on="1">Show forecast icing guidance (one height and hour, about 0.5 MB) →</button>`;
    h += `<div class="tx-filters"><span class="tx-fl">Icing field</span>${Object.entries(IF.FIELDS).map(([k, f]) => `<button type="button" class="tx-fb" data-ifi-field="${k}" aria-pressed="${S.ifi.field === k}">${esc(f.label)}</button>`).join("")}</div>`;
    const sw = (c) => `<span class="gtg-sw" style="background:rgba(${c.slice(0, 3).join(",")},${(c[3] / 255).toFixed(2)})"></span>`;
    h += `<div class="lg-row gtg-legend ifi-legend">${S.ifi.field === "prob" ? IF.PROB_BINS.map(([, l], i) => sw(IF.PROB_COLORS[i]) + `<span>${esc(l)}</span>`).join("") : [1, 2, 3, 4].map((c) => sw(IF.SEV_COLORS[c]) + `<span>${esc(IF.SEV_WORD[c])}</span>`).join("")}</div>`;
    if (ifi.state === "loading") h += `<p class="px-empty">Loading IFI ${esc(IF.FIELDS[S.ifi.field].label.toLowerCase())}…</p>`;
    else if (ifi.state === "unavailable" || ifi.state === "na") h += `<p class="px-empty" data-ifi-unavailable>Icing guidance not shown: ${esc(ifi.state === "na" ? "needs the preview's same-origin function" : ifi.reason || "record unavailable")}. Nothing is drawn rather than another height, hour or an old field.</p>`;
    else if (ifi.state === "ok" && ifi.dec) {
      const d = ifi.dec, L = ifi.latest, at = ifiAt([venue.lon, venue.lat]);
      h += `<p class="lg-note" data-ifi-status>${esc(IF.FIELDS[S.ifi.field].label)} (${esc(IF.FIELDS[S.ifi.field].grib)}) · cycle ${esc(T.fmtZ(d.refTime))}${L.fixture ? " (saved official records)" : L.pinned ? " (pinned)" : ""}, valid ${esc(t(d.validTime, true))} (+${d.product.forecast} h) · ${esc(IF.levelLabel(S.gtg.ft))} (${d.product.level.toLocaleString("en-US")} m MSL) · record ${(d.bytes / 1048576).toFixed(2)} MB${d.fileBytes ? " of a " + (d.fileBytes / 1048576).toFixed(0) + " MB file" : ""}</p>`;
      h += `<p class="lg-note" data-ifi-venue>At ${esc(venue.name)}: ${esc(!at || !at.inside ? "outside the IFI grid" : at.text)}.</p>`;
    }
    h += `<div class="lg-note"><b>Model guidance</b>: NOAA's In-Flight Icing forecast, ${S.ifi.field === "prob" ? "icing probability as NOAA publishes it (0–1, non-dimensional)" : "icing severity in NOAA's categories (Table 4.228: none, trace, light, moderate, severe); cells below the ground have no value"}. Cyan fill, apart from turbulence guidance (violet), icing advisories (blue outlines) and pilot reports (rings).</div>`;
    return h;
  }
  function gtgSection() {
    if (!GT || !enOn()) return "";
    const L = gtg.latest, hh = gtgHeight(), base = mgBaseCycle();
    let h = "";
    if ((!isArchive() || S.gtg.src === "fixture" || S.ifi.src === "fixture") && (S.gtg.on || S.ifi.on)) { // shared by turbulence and icing
      h += `<div class="px-h"><span>Model guidance · height and time</span><span>${base ? "base cycle " + esc(T.fmtZ(new Date(gtgCycleMs(base)).toISOString())) : ""}</span></div>`;
      h += `<div class="tx-filters"><span class="tx-fl">Altitude</span><select class="input tx-sel" data-gtg-ft aria-label="Model guidance altitude">${GT.HEIGHTS.filter((x) => x.ft >= 1000).map((x) => `<option value="${x.ft}"${x.ft === hh.ft ? " selected" : ""}>${esc(GT.levelLabel(x.ft))} MSL</option>`).join("")}</select></div>`;
      h += `<div class="tx-filters"><span class="tx-fl">Valid</span><select class="input tx-sel" data-gtg-fh aria-label="Model guidance valid time">${Array.from({ length: 19 }, (_, f) => `<option value="${f}"${f === S.gtg.fh ? " selected" : ""}>${base ? esc(t(new Date(gtgCycleMs(base) + f * 3600e3).toISOString())) + " · " : ""}+${f} h</option>`).join("")}</select></div>`;
    }
    h += `<div class="px-h"><span>Model guidance · NOAA GTG</span><span>turbulence forecast</span></div>`;
    if (isArchive() && S.gtg.src !== "fixture") return h + `<p class="px-empty">Live only: GTG guidance is not part of this archived replay.</p>` + (IF ? ifiBlock() : "");
    if (!S.gtg.on) return h + `<button type="button" class="px-link" data-gtg-on="1">Show forecast turbulence guidance (one height and hour, about 1 MB) →</button>` + (IF ? ifiBlock() : "");
    h += `<div class="tx-filters"><span class="tx-fl">Aircraft</span>${["light", "medium", "heavy"].map((c) => `<button type="button" class="tx-fb" data-gtg-cls="${c}" aria-pressed="${S.gtg.cls === c}">${c}</button>`).join("")}</div>`;
    const th = GT.CLASSES[S.gtg.cls].t;
    h += `<div class="lg-row gtg-legend">${[1, 2, 3, 4].map((c) => `<span class="gtg-sw" style="background:rgba(${GT.PALETTE[c].slice(0, 3).join(",")},${(GT.PALETTE[c][3] / 255).toFixed(2)})"></span><span>${esc(GT.CAT_WORD[c])} ≥ ${th[c - 1].toFixed(2)}</span>`).join("")}</div>`;
    if (gtg.state === "loading") h += `<p class="px-empty">Loading GTG ${esc(GT.levelLabel(hh.ft))}, +${S.gtg.fh} h…</p>`;
    else if (gtg.state === "failed") h += `<p class="px-empty">GTG guidance not available (${esc(gtg.error || "unknown")}). Nothing is shown rather than an old field.</p>`;
    else if (gtg.state === "ok" && gtg.dec) {
      const d = gtg.dec, at = gtgAt([venue.lon, venue.lat]);
      h += `<p class="lg-note" data-gtg-status>Cycle ${esc(T.fmtZ(d.refTime))}${L && L.fixture ? " (saved official records)" : L && L.pinned ? " (pinned)" : ""}, valid ${esc(t(d.validTime, true))} (+${d.product.forecast} h) · EDR at ${esc(GT.levelLabel(hh.ft))} (${d.product.level.toLocaleString("en-US")} m MSL) · record ${(d.bytes / 1048576).toFixed(1)} MB of a ${d.fileBytes ? (d.fileBytes / 1048576).toFixed(0) + " MB" : ""} file</p>`;
      h += `<p class="lg-note" data-gtg-venue>At ${esc(venue.name)}: ${esc(gtgWord(at))}.</p>`;
    }
    h += `<div class="lg-note"><b>Model guidance</b>, not an observation or an advisory: GTG forecasts eddy dissipation rate (EDR, m<sup>2/3</sup> s<sup>-1</sup>) on a 3 km grid. Categories use AWC's EDR thresholds for the chosen aircraft class; what a flight feels depends on the aircraft. Tap the map for the value at a spot.</div>`;
    return h + (IF ? ifiBlock() : "");
  }
  const gtgCycleMs = (c) => Date.UTC(+c.slice(0, 4), +c.slice(4, 6) - 1, +c.slice(6, 8), +c.slice(8, 10));

  /* ---------- tropical (NHC context) ---------- */
  const nhcShown = () => !S.layers.tropical ? [] : data.products.filter((p) => p.kind === "tcoutlook" || p.kind === "tctrack");
  function tropicsSection() {
    if (!S.layers.tropical) return "";
    const ps = nhcShown(), cones = ps.filter((p) => p.part === "cone"), two = ps.filter((p) => p.kind === "tcoutlook"), st = data.state.nhc;
    let h = `<div class="px-h"><span>Tropics · NHC</span><span>regional context</span></div>`;
    if (!st || st.kind === "na") return h + `<p class="px-empty">NHC products are not part of this sample.</p>`;
    if (st.kind === "loading") return h + `<p class="px-empty">Loading NHC…</p>`;
    if (["unavailable", "stale"].includes(st.kind)) h += `<p class="px-empty">NHC not confirmed${data.sources.nhc && data.sources.nhc.error ? " (" + esc(data.sources.nhc.error) + ")" : ""}.</p>`;
    h += cones.length ? cones.map((p) => `<button type="button" class="tx-item" data-id="${esc(p.id)}" style="--tx-c:${colorOf(p)}"><span class="tx-kind k-nhc">NHC</span><span><b>${esc((p.stormType === "HU" ? "Hurricane " : p.stormType === "TS" ? "Tropical Storm " : "") + (p.storm || "Storm"))}</b><span class="tx-meta">Forecast cone · advisory ${esc(p.advisory || "")}${p.issued ? " · " + esc(t(p.issued, true)) : ""}</span><span class="tx-meta">The cone is the likely path of the storm's center; impacts reach well outside it. Use the NWS watches and warnings for the venue.</span></span></button>`).join("")
      : `<p class="px-empty">${["current", "empty"].includes(st.kind) ? "No active tropical cyclones in NHC's products." : ""}</p>`;
    if (two.length) h += two.map((p) => `<button type="button" class="tx-item" data-id="${esc(p.id)}" style="--tx-c:${colorOf(p)}"><span class="tx-kind k-nhc">OUTLOOK</span><span><b>${esc(p.basin || "")} area · ${esc(p.category)} chance of formation</b><span class="tx-meta">7 days ${esc(p.prob7 || "?")} · 2 days ${esc(p.prob2 || "?")}${p.issued ? " · " + esc(t(p.issued, true)) : ""}</span><span class="tx-meta">Graphical Tropical Weather Outlook: where a tropical cyclone could form, not a forecast of impacts</span></span></button>`).join("");
    return h;
  }
  function nhcDetail(p) {
    const rows = p.kind === "tcoutlook" ? [["Chance of formation", esc("2 days " + (p.prob2 || "?") + " · 7 days " + (p.prob7 || "?") + " (" + p.category + ")")], ["Basin", esc(p.basin || "")], ["Issued", p.issued ? esc(t(p.issued, true)) : ""], ["What it means", "Where NHC expects a tropical cyclone could form. It is not a forecast of where impacts will occur."]]
      : [["Storm", esc((p.storm || "") + (p.stormType ? " (" + p.stormType + ")" : ""))], ["Advisory", esc((p.advisory || "") + (p.issued ? " · " + t(p.issued, true) : ""))], ["Shown", esc(p.event + (p.validLabel ? " · " + p.validLabel : ""))], ["What it means", p.part === "cone" ? "The probable track of the storm's center (about two-thirds of the time). Hazards such as surge, wind and rain often extend well outside the cone." : p.part === "watchwarning" ? "The coastal segment under this NHC watch or warning. Planner uses the NWS products issued for each zone." : "NHC forecast for the storm's center."]];
    return `<button type="button" class="px-back" data-back>← Back</button><div style="--tx-c:${colorOf(p)}"><span class="tx-kind k-nhc">${esc(KIND_WORD[p.kind])}</span></div><div class="px-title">${esc(p.kind === "tcoutlook" ? "Tropical Weather Outlook area" : (p.storm || "Storm") + " · " + p.event)}</div><dl class="px-rows">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}<dt>Source</dt><dd><a href="${esc(p.source.url)}" target="_blank" rel="noopener">${esc(p.source.name)}</a></dd></dl>`;
  }

  /* ---------- smoke and air quality ---------- */
  const hmsShown = () => !S.layers.smoke ? [] : data.products.filter((p) => p.kind === "smoke" && Date.parse(p.obsEnd) <= now && now - Date.parse(p.obsEnd) < 24 * 3600e3);
  const monitorsShown = () => !S.layers.smoke ? [] : (isLive() && Live.monitorsAll ? Live.monitorsAll() : data.products.filter((p) => p.kind === "aqobs")).filter((p) => now - Date.parse(p.observed) <= 3 * 3600e3);
  const smokeAtVenue = () => { const at = hmsShown().filter((p) => T.contains(p.geometry, [venue.lon, venue.lat])); if (!at.length) return null; const latest = at.map((p) => p.obsEnd).sort().pop(); return at.filter((p) => p.obsEnd === latest).sort((a, b) => FX.HMS_DENSITY.indexOf(b.density) - FX.HMS_DENSITY.indexOf(a.density))[0]; };
  const nearMonitors = () => { const ids = new Set(), list = []; for (const p of [...monitorsShown(), ...data.products.filter((x) => x.kind === "aqobs")]) { if (ids.has(p.id)) continue; ids.add(p.id); const d = T.pointDistance([venue.lon, venue.lat], p.point); if (d.km <= T.NEAR_KM && now - Date.parse(p.observed) <= 3 * 3600e3) list.push({ p, d }); } return list.sort((a, b) => a.d.km - b.d.km); };
  function aqItem(p, d) {
    return `<button type="button" class="tx-item${S.hover === p.id ? " hl" : ""}" data-id="${esc(p.id)}" style="--tx-c:${colorOf(p)}"><svg class="tx-sw" width="30" height="16" aria-hidden="true"><circle cx="15" cy="8" r="6" fill="${colorOf(p)}" stroke="${pal().halo}" stroke-width="1.5"/></svg><span><span class="tx-kind k-aq">AIR NOW</span><b>AQI ${esc(p.aqi)} · ${esc(p.category)}</b>`
      + `<span class="tx-meta">${esc(p.pollutant)} at ${esc(p.site)}${d ? " · " + esc(T.distanceText(d.km) + " " + d.dir) : ""}</span><span class="tx-meta">Observed ${esc(t(p.observed, true))} · AirNow, preliminary</span></span></button>`;
  }
  function smokeSection(venueScope) {
    if (!S.layers.smoke) return "";
    const sm = smokeAtVenue(), near = nearMonitors(), fc = data.products.filter((p) => p.kind === "aqfcst" && (p.forVenue || T.pointDistance([venue.lon, venue.lat], p.point).km <= 80) && Date.parse(p.validEnd) > now), st = data.state;
    let h = `<div class="px-h"><span>Smoke and air quality</span><span>observed vs forecast</span></div>`;
    h += sm ? `<button type="button" class="tx-item" data-id="${esc(sm.id)}" style="--tx-c:${colorOf(sm)}">${swatch({ kind: "outlook", category: "x" }).replace(/fill="[^"]*"/, `fill="${colorOf(sm)}"`)}<span><span class="tx-kind k-aq">SATELLITE</span><b>Smoke detected over the area · ${esc(sm.density)}</b><span class="tx-meta">${esc(sm.satellite || "")} ${esc(t(sm.obsStart, true))} → ${esc(t(sm.obsEnd))}</span><span class="tx-meta">Smoke in the air column overhead; not a ground reading</span></span></button>`
      : `<p class="px-empty">${st.hms && ["current", "empty"].includes(st.hms.kind) ? "No smoke outlined over the venue in NOAA's satellite analysis (last 24 hours)." : st.hms && st.hms.kind === "na" ? "Satellite smoke is not part of this sample." : "Satellite smoke not confirmed" + (data.sources.hms && data.sources.hms.error ? " (" + esc(data.sources.hms.error) + ")" : "") + "."}</p>`;
    h += near.length ? near.slice(0, 3).map((x) => aqItem(x.p, x.d)).join("") : `<p class="px-empty">${st.aqobs && st.aqobs.kind === "na" ? "Surface readings are not part of this sample." : st.aqobs && st.aqobs.kind === "loading" ? "Loading AirNow readings…" : "No AirNow monitor reading within 15 miles in the last 3 hours: surface air quality isn't reported for this venue."}</p>`;
    if (fc.length) h += `<div class="px-also">AirNow forecast (${esc(fc[0].area)}): ${fc.sort((a, b) => (a.validDate < b.validDate ? -1 : 1)).map((p) => esc(new Date(p.validStart).toLocaleDateString("en-US", { timeZone: tz(), weekday: "short" }) + " " + p.category + (p.aqi != null ? " " + p.aqi : "") + " (" + p.pollutant + ")")).join(" · ")}</div>`;
    return h;
  }
  function smokeDetail(p) {
    const r = p.kind === "aqobs" ? T.pointDistance([venue.lon, venue.lat], p.point) : null;
    const rows = p.kind === "smoke" ? [["Observed", esc(t(p.obsStart, true)) + " → " + esc(t(p.obsEnd, true)) + ` <span class="mono" style="color:var(--muted)">${esc(T.fmtZ(p.obsStart))}–${esc(T.fmtZ(p.obsEnd))}</span>`], ["Satellite", esc(p.satellite || "")], ["Density", esc(p.density)], ["Venue", `<b>${esc(T.contains(p.geometry, [venue.lon, venue.lat]) ? "Over the venue" : relText(p))}</b>`], ["What it means", "Smoke anywhere in the air column, outlined by NOAA analysts from satellite imagery. It does not measure air quality at the ground."], ["Source", `<a href="${esc(p.source.url)}" target="_blank" rel="noopener">${esc(p.source.name)}</a>`]]
      : [["Reading", esc("AQI " + p.aqi + " " + p.category + " (" + p.pollutant + ")") + (p.pm25 != null ? esc(" · PM2.5 " + p.pm25 + " µg/m³") : "")], ["All pollutants", esc(Object.entries(p.values).map(([k, v]) => k + " " + v).join(", "))], ["Observed", esc(t(p.observed, true)) + " (hourly)"], ["Monitor", esc(p.site + (p.aqsid ? " · " + p.aqsid : ""))], ["Reporting area", esc((p.area || "").split("|")[0] || "not given")], ["Venue", `<b>${esc(T.distanceText(r.km) + " " + r.dir + " of the venue")}</b>`], ["Agency", esc(p.agency || "")], ["Note", "Preliminary AirNow data, not fully validated."], ["Source", `<a href="${esc(p.source.url)}" target="_blank" rel="noopener">${esc(p.source.name)}</a>`]];
    return `<button type="button" class="px-back" data-back>← Back</button><div style="--tx-c:${colorOf(p)}"><span class="tx-kind k-aq">${p.kind === "smoke" ? "SATELLITE SMOKE" : "AIR QUALITY"}</span></div><div class="px-title">${esc(p.kind === "smoke" ? p.density + " smoke detected" : p.site)}</div><dl class="px-rows">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>`;
  }
  const FDAY_NAME = (d) => { const o = fireOut(d)[0], st = data.sources["fire" + d]; const v = o ? o.validStart : null; return v ? new Date(v).toLocaleDateString("en-US", { timeZone: tz(), weekday: "short", month: "short", day: "numeric" }) : "Day " + d; };
  function fireAt(d) { const pt = [venue.lon, venue.lat], ins = fireOut(d).filter((p) => T.contains(p.geometry, pt)); const pick = (part, order) => ins.filter((p) => p.part === part).sort((a, b) => order.indexOf(b.category) - order.indexOf(a.category))[0]; return { windrh: pick("windrh", d >= 3 ? FX.FIRE38_CATS : FX.FIRE_CATS), dryt: pick("dryt", d >= 3 ? FX.FIRE38_CATS : FX.DRYT_CATS) }; }
  const fireCatText = (p) => !p ? "" : p.day >= 3 ? (p.category === "CRIT" ? "Critical area" : FX.FIRE_NAME[p.category] + " chance of critical " + (p.part === "dryt" ? "dry thunderstorms" : "conditions")) : FX.FIRE_NAME[p.category] + (p.part === "dryt" ? "" : " (wind and humidity)");
  /* a day's WPC state in words: never "no risk" unless WPC itself sent "none expected" for that day */
  function eroDayWord(d) {
    const st = data.state["ero" + d] || {}, src = data.sources["ero" + d], o = eroOut(d);
    if (o.length) return "";
    if (!src) return "Day " + d + " is not available in this view's data";
    if (st.kind === "empty") return "No excessive rainfall areas (WPC, Day " + d + ")";
    if (src.outlook === "expired") return "Day " + d + " outlook's valid time has ended; the next is not in yet";
    if (st.kind === "loading" || src.state === "off" || src.state === "pending") return "Loading the WPC Day " + d + " outlook…";
    return "Day " + d + " outlook not available: not issued yet, or WPC's answer could not be confirmed. Not a sign of no risk";
  }
  function rainPanel() {
    const d = S.rday, ol = eroOut(d), at = T.outlookAt(ol, [venue.lon, venue.lat]), src = data.sources["ero" + d] || {};
    let h = S.scope !== "venue" ? venueStrip() : "";
    h += `<div class="px-wlevels" role="group" aria-label="Outlook day">${[1, 2, 3, 4, 5].map((x) => `<button type="button" data-rday="${x}" aria-pressed="${x === d}">Day ${x}</button>`).join("")}</div>`;
    h += `<div class="px-brief"><div class="px-where">Excessive rainfall at ${esc(venue.name)} · WPC Day ${d}</div><div class="px-big">${at ? esc(lastKnownArea("ero" + d, FX.ERO_NAME[at.category] + " risk (" + (FX.ERO_CATS.indexOf(at.category) + 1) + " of 4)")) : ol.length ? "Below Marginal (no area at the venue)" : esc(eroDayWord(d))}</div>`
      + `<div class="px-sub">${ol[0] ? "Valid " + esc(t(ol[0].validStart, true)) + " → " + esc(t(ol[0].validEnd, true)) : ""}</div>`
      + (at ? `<div class="px-also">A forecast risk of rain exceeding flash flood guidance within 25 miles of a point, for the whole period: not a warning, and not timing within it.</div>` : "") + `</div>`;
    h += `<div class="px-h"><span>Outlook areas · Day ${d}</span><span>${ol[0] ? "issued " + esc(T.fmtZ(ol[0].issued)) : ""}</span></div>`
      + (ol.length ? ol.slice().sort((a, b) => FX.ERO_CATS.indexOf(b.category) - FX.ERO_CATS.indexOf(a.category)).map((p) => item(p, { tag: at && p.id === at.id ? "Highest category at the venue" : "" })).join("") : `<p class="px-empty">${esc(eroDayWord(d))}</p>`);
    h += outlookNotice("ero" + d);
    h += `<p class="lg-note">Rainfall · 5 days shows only WPC's Excessive Rainfall Outlook. Current NWS warnings, radar and SPC outlooks are not drawn here: see Active now and Days 1–3.</p>`;
    return h;
  }
  function firePanel() {
    const d = S.fday, st = data.state["fire" + d], src = data.sources["fire" + d], at = fireAt(d), ol = fireOut(d);
    let h = S.scope !== "venue" ? venueStrip() : "";
    h += `<div class="px-wlevels" role="group" aria-label="Outlook day">${[1, 2, 3, 4, 5, 6, 7, 8].map((x) => `<button type="button" data-fday="${x}" aria-pressed="${x === d}">${x <= 2 ? "Day " + x : "D" + x}</button>`).join("")}</div>`;
    const top = at.windrh || at.dryt;
    h += `<div class="px-brief"><div class="px-where">Fire weather at ${esc(venue.name)} · SPC Day ${d} · ${esc(FDAY_NAME(d))}</div><div class="px-big">${top ? esc(lastKnownArea("fire" + d, [at.windrh && fireCatText(at.windrh), at.dryt && fireCatText(at.dryt)].filter(Boolean).join(" · "))) : st && st.kind === "loading" ? "Loading…" : esc(sayNone("fire" + d, "No fire weather area at the venue", "Fire weather"))}</div>`
      + `<div class="px-sub">${ol[0] ? "Valid " + esc(t(ol[0].validStart, true)) + " → " + esc(t(ol[0].validEnd, true)) : src && src.phrase ? "SPC: " + esc(src.phrase) : ""}</div>`
      + (top ? `<div class="px-also">${esc(FX.FIRE_MEANING[top.category] || "")} It rates the weather and fuels for the whole period, not whether a fire starts.</div>` : "") + `</div>`;
    h += `<div class="px-h"><span>Outlook areas · Day ${d}</span><span>${ol[0] ? "issued " + esc(T.fmtZ(ol[0].issued)) : ""}</span></div>` + (ol.length ? ol.slice().sort((a, b) => FX.FIRE_CATS.concat(FX.FIRE38_CATS).indexOf(b.category) - FX.FIRE_CATS.concat(FX.FIRE38_CATS).indexOf(a.category)).map((p) => item(p)).join("") : `<p class="px-empty">${st && st.kind === "na" ? "Not part of this archived sample." : src && src.phrase ? "SPC: " + esc(src.phrase) + "." : "No areas."}</p>`);
    h += outlookNotice("fire" + d);
    if (d >= 3) h += `<p class="lg-note">Days 3–8: SPC's probability of critical fire weather conditions (or dry thunderstorms) within 12 miles of a point, 40% or 70%.</p>`;
    const near = nearbyIncidents();
    h += `<div class="px-h"><span>Wildfires near the venue</span><span>within ${Math.round(T.miles(T.NEAR_KM))} mi</span></div>` + (near.length ? near.map((x) => incItem(x.p, x.r)).join("") : `<p class="px-empty">${data.state.nifc && ["current", "empty"].includes(data.state.nifc.kind) ? "No active wildfire within 15 miles." : "NIFC incidents not confirmed."}</p>`);
    const fa = active().filter((p) => p.family === "fire" && rel(p).kind === "covers");
    if (fa.length) h += `<div class="px-h">Fire weather alerts in effect at the venue</div>` + fa.map((p) => item(p)).join("");
    return h;
  }

  /* ---------- WPC WSSI-P (winter view): windows, the chosen level's areas, and the chances at the venue ----------
     Archived samples carry the shapes; live, the windows, one level's shapes and the venue's point values come from the
     NOAA map service on demand (ThreatsLive.wssiWindows / wssiArea / wssiFor). */
  const W = { wins: null, area: new Map(), err: null, asked: new Set() };
  const wssiProducts = () => data.products.filter((p) => p.program === "wssip");
  function wssiWins() {
    if (!isLive()) { const m = new Map(); for (const p of wssiProducts()) m.set(p.validStart, { start: p.validStart, end: p.validEnd, issued: p.issued }); return [...m.values()].sort((a, b) => (a.start < b.start ? -1 : 1)); }
    return (W.wins || []).filter((w) => Date.parse(w.end) > now);
  }
  const curWin = () => { const ws = wssiWins(); return ws.find((w) => w.start === S.wwin) || ws[0] || null; };
  function wssiAreas() {
    const w = curWin(); if (!w) return [];
    if (!isLive()) return wssiProducts().filter((p) => p.geometry && p.category === S.wlevel && p.validStart === w.start);
    return W.area.get(S.wlevel + "|" + w.start) || [];
  }
  /* chances at the venue for every window: {start: {WWA: 95, MINOR: 60, ...}} */
  function venueWssi() {
    const out = new Map(), pt = [venue.lon, venue.lat];
    for (const p of wssiProducts()) {
      const hit = p.pointHit ? Math.abs(p.pointHit[0] - venue.lon) < 1e-3 && Math.abs(p.pointHit[1] - venue.lat) < 1e-3 : p.geometry && T.contains(p.geometry, pt);
      if (!hit) continue;
      if (!out.has(p.validStart)) out.set(p.validStart, {}); const o = out.get(p.validStart); o[p.category] = Math.max(o[p.category] || 0, p.prob);
    }
    return out;
  }
  function ensureWssi() {
    if (!isLive() || !winterView()) return;
    const once = (k, fn) => { if (W.asked.has(k)) return; W.asked.add(k); fn().then(() => { load(); drawAll(); }).catch((e) => { W.err = e.message; drawAll(); setTimeout(() => { W.asked.delete(k); drawAll(); }, 60e3); }); }; // failed: tried again in a minute, not on every redraw
    once("wins", () => Live.wssiWindows().then((l) => { W.wins = l; W.err = null; }));
    const w = curWin(); if (w) once(S.wlevel + "|" + w.start, () => Live.wssiArea(S.wlevel, w.start).then((ps) => { W.area.set(S.wlevel + "|" + w.start, ps); }));
    once("pt|" + venue.lat.toFixed(3) + "," + venue.lon.toFixed(3), () => Live.wssiFor(venue.lat, venue.lon));
  }
  const pctTxt = (v) => (v >= 5 ? v + "%" : "under 5%");
  const winSpan = (w) => t(w.start, true) + " → " + t(w.end, true);
  const winShort = (w) => new Date(w.start).toLocaleString("en-US", { timeZone: tz(), weekday: "short", hour: "numeric" }) + " → " + new Date(w.end).toLocaleString("en-US", { timeZone: tz(), weekday: "short", hour: "numeric" });
  function topLevel(o) { let lv = null; for (const L of FX.WSSI_LEVELS) if (o && o[L] >= 30) lv = L; return lv; }
  function winterPanel() {
    const ws = wssiWins(), w = curWin(), vw = venueWssi(), st = data.state.wssip;
    let h = S.scope !== "venue" ? venueStrip() : "";
    if (!ws.length) {
      h += `<div class="px-brief"><div class="px-where">Winter outlook · WPC WSSI-P</div><div class="px-big">${st && st.kind === "loading" || (isLive() && !W.wins && !W.err) ? "Loading…" : W.err || (st && ["unavailable", "stale"].includes(st.kind)) ? "Not confirmed" : "No winter outlook in this sample"}</div><div class="px-sub">${esc(W.err ? "The NOAA map service did not answer (" + W.err + ")." : isArchive() && !wssiProducts().length ? "WSSI-P was not captured for this time; it is shown in the Nov 20 archived sample." : "")}</div></div>`;
      return h;
    }
    const o = vw.get(w.start) || {}, lv = topLevel(o);
    h += `<div class="px-brief"><div class="px-where">Winter outlook at ${esc(venue.name)} · WPC WSSI-P</div>`
      + `<div class="px-big">${lv ? esc(pctTxt(o[lv]) + " chance of at least " + (lv === "WWA" ? "winter weather" : WLEVEL_LABEL[lv] + " impacts")) : o.WWA ? esc(pctTxt(o.WWA) + " chance of winter weather") : "Under 5% for winter weather"}</div>`
      + `<div class="px-sub">24 hours ${esc(winSpan(w))}</div>`
      + `<div class="px-wlv">${FX.WSSI_LEVELS.map((L) => `<span><b>${esc(L === "WWA" ? "Winter weather" : WLEVEL_LABEL[L])}</b> ${esc(((data.sources.wssip || {}).unavailable || []).includes(L) ? "unavailable" : pctTxt(o[L] || 0))}</span>`).join("")}</div></div>`;
    h += `<label class="px-wsel"><span>24-hour window</span><select id="wssiWin">${ws.map((x) => `<option value="${esc(x.start)}"${x.start === w.start ? " selected" : ""}>${esc(winShort(x))}</option>`).join("")}</select></label>`;
    h += `<div class="px-wlevels" role="group" aria-label="Impact level drawn on the map">${FX.WSSI_LEVELS.map((L) => `<button type="button" data-wlevel="${L}" aria-pressed="${L === S.wlevel}">${esc(L === "WWA" ? "Any" : WLEVEL_LABEL[L])}</button>`).join("")}</div>`;
    h += `<p class="lg-note">Map: chance of at least <b>${esc(S.wlevel === "WWA" ? "winter weather" : WLEVEL_LABEL[S.wlevel] + " impacts")}</b> in this window. ${esc(FX.WSSI_MEANING[S.wlevel])}</p>`;
    h += `<div class="px-h"><span>Next 7 days at the venue</span><span>highest level with at least a 30% chance</span></div><div class="px-wdays">`
      + ws.filter((x) => +new Date(x.start).getUTCHours() % 12 === 0).map((x) => { const v = vw.get(x.start) || {}, l = topLevel(v); return `<button type="button" data-wwin="${esc(x.start)}" aria-pressed="${x.start === w.start}"><span>${esc(winShort(x))}</span><b>${l ? esc((l === "WWA" ? "Winter weather" : WLEVEL_LABEL[l]) + " " + v[l] + "%") : v.WWA ? "Winter weather " + esc(pctTxt(v.WWA)) : "Under 30%"}</b></button>`; }).join("") + `</div>`;
    const last = ws[ws.length - 1];
    h += `<p class="lg-note">WPC publishes rolling 24-hour windows every 6 hours out to Day 7; the last one ends ${esc(t(last.end, true))}. Issued ${esc(T.fmtZ(w.issued || ""))}. A chance for the whole 24 hours, not timing within it. <a href="${esc(SRC_LINK.wssip)}" target="_blank" rel="noopener">WPC WSSI-P</a></p>`;
    const wa = active().filter((p) => p.family === "winter" && rel(p).kind === "covers");
    if (wa.length) h += `<div class="px-h">Winter alerts in effect at the venue</div>` + wa.map((p) => item(p)).join("");
    return h;
  }
  const shortTitle = (p) => p.kind === "watch" ? p.event : p.kind === "md" ? "Mesoscale Discussion " + p.title.replace(/\D+/g, "") : p.title;
  const venueCovers = () => T.sort(active().filter((p) => rel(p).kind === "covers"));
  const venueNear = () => T.sort(active().filter((p) => rel(p).kind === "near"));
  const known = (k) => ["current", "empty", "na", "off"].includes((data.state[k] || {}).kind); // a missing state entry is not known
  const srcOn = (k) => data.state[k] && data.state[k].kind !== "off";
  /* THR-01 source-state rule: what a summary may say about one source at the venue.
       confirmed     the source answered and is current: a found area is named; only here may "no …" be said plainly
       stale         last known: anything said carries "last confirmed <time>"
       unknown       failed, still loading, or the outlook's valid time has ended: the status is unknown, never "no …"
       notRequested  the layer is off, so the source was not loaded: say so, never "no …"
       na            not part of this archived sample
     sayNone() is the only way the outlook and fire summaries below state an absence. */
  function outlookEnded(src) { return !!(src && src.state === "ok" && src.outlook === "expired" && src.validEnd); }
  function srcStatus(k) {
    const st = data.state[k], src = data.sources[k] || {};
    if (!st) return { status: "unknown", note: "not loaded" };
    if (st.expired) return { status: "unknown", note: "valid time ended " + t(st.expired) };
    if (st.kind === "current" || st.kind === "empty") return { status: "confirmed", note: "" };
    if (st.kind === "stale") return { status: "stale", note: src.lastOk ? "last confirmed " + t(src.lastOk) : "not confirmed" };
    if (st.kind === "off") return { status: "notRequested", note: "layer off" };
    if (st.kind === "na") return { status: "na", note: "not part of this sample" };
    if (st.kind === "loading") return { status: "unknown", note: "loading" };
    return { status: "unknown", note: "not responding" };
  }
  function sayNone(k, clearText, what) {
    const s = srcStatus(k);
    return s.status === "confirmed" ? clearText : s.status === "stale" ? what + " unknown · " + s.note.replace(/^last confirmed /, "no area when last confirmed ") : s.status === "na" ? "Not part of this sample"
      : s.status === "notRequested" ? what + " not checked · " + s.note : what + " unknown · " + s.note;
  }
  /* a found area from a last-known (stale) answer is still named, led by "Last known" and followed by its age */
  const lastKnownArea = (k, text) => { const s = srcStatus(k); return s.status === "stale" ? "Last known: " + text + " · " + s.note.replace(/^last /, "") : text; };
  /* the outlook source notice for a Day or Fire panel: not responding, last confirmed, or valid time ended */
  function outlookNotice(k) {
    const st = data.state[k], src = data.sources[k] || {}, name = esc(SRC_NAME[k] || k);
    if (!st) return `<div class="px-notice"><b>${name}</b>: not loaded, so the current risk is unknown.</div>`;
    if (st.expired) return `<div class="px-notice"><b>${name}</b>: valid time ended ${esc(t(st.expired))} and no newer issuance has been received, so the current risk is unknown, not none.</div>`;
    if (st.kind === "stale") return `<div class="px-notice"><b>${name}</b>: last confirmed ${esc(t(src.lastOk))}; the source is not responding, so the current risk is unknown.</div>`;
    if (st.kind === "unavailable") return `<div class="px-notice"><b>${name}</b>: not responding, so the current risk is unknown.</div>`;
    return "";
  }
  /* the hazards whose NWS warnings, watches and advisories are loaded now, in words ("severe storm and winter") */
  const ALERT_WORD = { heat: "heat or cold", wind: "wind or visibility", severe: "severe storm", flood: "flood", winter: "winter", fire: "fire weather", tropical: "tropical", coastal: "coastal" };
  const alertWords = () => { const w = Object.keys(ALERT_WORD).filter((k) => S.layers[k]).map((k) => ALERT_WORD[k]); return w.length <= 2 ? w.join(" or ") : w.slice(0, -1).join(", ") + " or " + w[w.length - 1]; };
  const activeKnown = () => known("alerts") && known("md");
  /* when only one source is unconfirmed, say exactly which part is known */
  function quietText() {
    if (!srcOn("alerts")) return { big: "No warning layer on", sub: "The layers on now don't include NWS warnings and watches. Turn on Severe storms, Flooding, Winter, Fire, Tropical or Coastal to check the venue." };
    if (activeKnown()) return { big: "Nothing active at the venue", sub: "No " + alertWords() + " warning, watch or advisory is in effect at the venue" + (srcOn("md") ? ", and no SPC Mesoscale Discussion covers it." : ".") };
    if (known("alerts")) return { big: "No warning or watch at the venue", sub: "NWS checked " + t(data.sources.alerts.lastOk) + ". SPC Mesoscale Discussion status is unknown: that source is not responding." };
    return { big: "Venue status not confirmed", sub: "No product covers the venue in the data we have, but NWS warnings and watches are not confirmed (see below)." };
  }
  const SRC_LINK = { gauges: "https://water.noaa.gov/", reports: "https://www.spc.noaa.gov/climo/reports/", enroute: "https://aviationweather.gov/gfa/", faa: "https://nasstatus.faa.gov/", awc: "https://aviationweather.gov/", nhc: "https://www.nhc.noaa.gov/", hms: "https://www.ospo.noaa.gov/products/land/hms.html", aqobs: "https://www.airnow.gov/", aqfcst: "https://www.airnow.gov/", naqfc: "https://airquality.weather.gov/", monitors: "https://www.airnow.gov/", nifc: "https://data-nifc.opendata.arcgis.com/datasets/nifc::wfigs-current-incident-locations/about", fire1: "https://www.spc.noaa.gov/products/fire_wx/fwdy1.html", fire2: "https://www.spc.noaa.gov/products/fire_wx/fwdy2.html", fire3: "https://www.spc.noaa.gov/products/exper/fire_wx/", fire4: "https://www.spc.noaa.gov/products/exper/fire_wx/", fire5: "https://www.spc.noaa.gov/products/exper/fire_wx/", fire6: "https://www.spc.noaa.gov/products/exper/fire_wx/", fire7: "https://www.spc.noaa.gov/products/exper/fire_wx/", fire8: "https://www.spc.noaa.gov/products/exper/fire_wx/", wssip: "https://www.wpc.ncep.noaa.gov/wwd/wssi/prob_wssi.php", ero1: FX.SOURCES.find((x) => x.id === "wpc-ero").url, ero2: FX.SOURCES.find((x) => x.id === "wpc-ero").url, ero3: FX.SOURCES.find((x) => x.id === "wpc-ero").url, day3: "https://www.spc.noaa.gov/products/outlook/day3otlk.html", alerts: "https://api.weather.gov/alerts/active?event=Tornado%20Warning,Severe%20Thunderstorm%20Warning,Tornado%20Watch,Severe%20Thunderstorm%20Watch", md: "https://www.spc.noaa.gov/products/md/", day1: "https://www.spc.noaa.gov/products/outlook/day1otlk.html", day2: "https://www.spc.noaa.gov/products/outlook/day2otlk.html" };

  /* ---------- map ---------- */
  async function getJSON(path) { const r = await fetch(path); if (!r.ok) throw Error(path + " " + r.status); return r.json(); }
  /* ---------- basemap: the Predictable street map (assets/predictable-basemap.js): our own style on OpenFreeMap vector tiles
     (OpenStreetMap data: streets, towns, counties, water; free for commercial use with the credit shown). If the tiles don't
     answer in 6 s, the simple outline map (states, lakes, major cities), and the street map is tried again every 5 minutes. ---------- */
  const STREET_FONT = ["Noto Sans Bold"], STREET_MAXZ = 16;
  let street = false, FONT = ["Open Sans Semibold"], OUR = [], attrib = null, streetRetry = null;
  /* the fallback map is up: try the street map again; on success swap to it, keeping our sources and layers (labels move to its font) */
  async function retryStreet() {
    if (street || !map || !ready) return; const next = await streetStyle(light() ? "light" : "dark"); if (!next || street) return;
    clearInterval(streetRetry); streetRetry = null; street = true; FONT = STREET_FONT;
    const prev = map.getStyle(), keepSrc = Object.fromEntries(Object.entries(prev.sources).filter(([k]) => !next.sources[k]));
    // the outline map's lakes, states and cities stay, hidden, so a later street-tile outage can show them again under the weather
    const ours = prev.layers.filter((l) => OUR.includes(l.id) || l.id === "radar")
      .map((l) => (l.type === "symbol" && l.layout && l.layout["text-font"] ? { ...l, layout: { ...l.layout, "text-font": FONT } } : l));
    baseDown = false; glyphsDown = false;
    map.once("style.load", () => { outlineUnderStreets(); orderOverBase(); themePaints(pal()); map.setMaxZoom(STREET_MAXZ); radar.tiles = null;
      if (attrib) map.removeControl(attrib); attrib = new maplibregl.AttributionControl({ compact: true }); map.addControl(attrib, "bottom-left"); drawAll(); checkGlyphs(); healthSoon(); });
    map.setStyle(next, { diff: false, transformStyle: () => ({ ...next, sources: { ...next.sources, ...keepSrc }, layers: [...next.layers, ...ours] }) });
  }
  /* the street map's style, once its tiles' TileJSON answers (the style itself is ours, built locally) */
  async function streetStyle(theme) {
    if (!window.PB) return null;
    const c = new AbortController(), timer = setTimeout(() => c.abort(), 6000);
    try { const r = await fetch(window.PB.TILEJSON, { signal: c.signal }); if (!r.ok) throw Error("HTTP " + r.status); const tj = await r.json(); if (!tj.tiles || !tj.tiles.length) throw Error("no tiles");
      return window.PB.style({ theme, tilejson: tj, counties: false }); } // our own county lines and their toggle (ensureCounties): never two sets
    catch (e) { return null; } finally { clearTimeout(timer); }
  }
  /* The street map up but failing in part (ported from the reviewed CARTO outage handling, heads-up#76 7608099987, 7631210655).
     Only the street map's own vector source counts: NWS alerts, radar and our GeoJSON never flip the basemap. Street tiles: when a
     third or more of the tiles MapLibre holds for the view have failed, the outline map's state lines, lakes and cities show under
     the weather; they hide again only once no tile in view has failed, so an isolated failed tile changes nothing and a neighbouring
     tile loading can't hide the outline. Fonts: while the street map's glyphs fail, our labels (warnings included) use the bundled
     Open Sans. Every minute while either is out, the failed tiles are asked again and the fonts re-tested. (MapLibre 4.7.1, vendored:
     its source cache is read for tile states.) */
  const LOCAL_GLYPHS = new URL("assets/maps/fonts/open-sans-v1/{fontstack}/{range}.pbf", location.href).href.replace(/%7B/g, "{").replace(/%7D/g, "}");
  let baseDown = false, glyphsDown = false, healthTimer = null, healthT = null;
  const STREET_SRC = "openmaptiles", fontNow = () => (street && !glyphsDown ? STREET_FONT : ["Open Sans Semibold"]);
  function outlineUnderStreets() { for (const id of ["lakes", "states", "cities"]) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", street && !baseDown ? "none" : "visible"); }
  function healthSoon() { clearTimeout(healthT); healthT = setTimeout(baseHealth, 300); }
  function baseHealth() {
    const sc = street && map.style && map.style.sourceCaches && map.style.sourceCaches[STREET_SRC]; if (!sc) return;
    if (!sc.loaded()) return healthSoon(); // weighed once every tile for the view has loaded or failed, not on the first one or two
    let bad = 0, n = 0; for (const id of sc.getIds()) { const t = sc.getTileByID(id); if (!t) continue; if (t.state === "errored") bad++; if (t.state === "errored" || t.state === "loaded") n++; }
    const down = baseDown ? bad > 0 : n > 0 && bad * 3 >= n; if (down === baseDown) return;
    baseDown = down; outlineUnderStreets(); if (down) checkGlyphs(); watchHealth();
  }
  const streetGlyphs = () => { const st = map && map.getStyle(); return st && st.glyphs && st.glyphs !== LOCAL_GLYPHS ? st.glyphs : window.PB ? "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf" : null; };
  async function glyphsOk() {
    const g = streetGlyphs(); if (!g) return true; const c = new AbortController(), timer = setTimeout(() => c.abort(), 6000);
    try { return (await fetch(g.replace("{fontstack}", encodeURIComponent(STREET_FONT[0])).replace("{range}", "0-255"), { signal: c.signal })).ok; }
    catch (e) { return false; } finally { clearTimeout(timer); }
  }
  function checkGlyphs() { if (street && !glyphsDown) glyphsOk().then((ok) => { if (!ok) setGlyphsDown(true); }); }
  let savedGlyphs = null;
  function setGlyphsDown(down) {
    if (!street || !mapLoaded || down === glyphsDown) return; const st = map.getStyle(); if (down) savedGlyphs = st.glyphs;
    glyphsDown = down; FONT = fontNow(); st.glyphs = down ? LOCAL_GLYPHS : savedGlyphs || st.glyphs;
    for (const l of st.layers) if (OUR.includes(l.id) && l.type === "symbol" && l.layout && l.layout["text-font"]) l.layout = { ...l.layout, "text-font": FONT };
    map.setStyle(st, { diff: true }); watchHealth();
  }
  function watchHealth() { if ((baseDown || glyphsDown) && street) { if (!healthTimer) healthTimer = setInterval(recheckBase, 60e3); } else { clearInterval(healthTimer); healthTimer = null; } }
  async function recheckBase() {
    if (!street) return watchHealth();
    if (glyphsDown && await glyphsOk()) setGlyphsDown(false);
    const s = baseDown && map.getSource(STREET_SRC); if (s) { if (s.tiles && s.setTiles) s.setTiles(s.tiles); else if (s.url && s.setUrl) s.setUrl(s.url); }
    watchHealth();
  }
  /* river gauges for the map's view, at regional zoom with Flooding on and River gauges chosen in Layers (queried by area, kept 15 minutes per area) */
  let gaugeTimer = null;
  let gaugeAsked = { k: null, at: 0 };
  function ensureGauges() {
    if (!map || !mapLoaded || !isLive() || !Live.gaugesIn || !S.layers.flood || viewDay() > 1 || winterView() || fireView() || rainView() || map.getZoom() < 6) return;
    // river gauges only where a Flood Warning (river, areal or flash) is in effect inside the view
    if (S.gauges === "off") return; // river gauges only when chosen in Layers (At flood stage / All gauges)
    // ask once per area (and again after the 15-minute refresh); redraw only when an answer arrives. Asking on every redraw,
    // with the cached answer redrawing again, kept the panel and map redrawing twice a second wherever gauges were shown.
    const b = map.getBounds(), r = (v) => Math.round(v * 2) / 2, box = [r(b.getWest()) - 0.5, r(b.getSouth()) - 0.5, r(b.getEast()) + 0.5, r(b.getNorth()) + 0.5], k = box.join(",");
    if (gaugeAsked.k === k && Date.now() - gaugeAsked.at < 15 * 60e3) return;
    clearTimeout(gaugeTimer); gaugeTimer = setTimeout(() => { gaugeAsked = { k, at: Date.now() };
      Live.gaugesIn(box).then(() => { load(); drawAll(); }, () => { gaugeAsked = { k, at: Date.now() - 14 * 60e3 }; drawAll(); }); }, 400); // a failure: this area is tried again in a minute
  }
  /* county lines and names: fetched once, on the first zoom in to regional level with County lines on */
  let countiesAsked = false, cntyNamesAsked = false;
  function ensureCounties() {
    if (!map || !mapLoaded || !map.getLayer("cnty-lines")) return; const vis = S.counties ? "visible" : "none";
    for (const id of ["cnty-lines", "cnty-labels"]) if (map.getLayoutProperty(id, "visibility") !== vis) map.setLayoutProperty(id, "visibility", vis);
    if (!S.counties) return;
    /* lines at every zoom (faint at national scale: basemap context, heads-up#76); the names only once they can show (zoom 7.5) */
    if (!countiesAsked) { countiesAsked = true; getJSON("assets/geo/county-lines.json").then((l) => { map.getSource("cnty-lines").setData(l); }).catch(() => { countiesAsked = false; }); }
    if (!cntyNamesAsked && map.getZoom() >= 7) { cntyNamesAsked = true; getJSON("assets/geo/county-labels.json").then((n) => { map.getSource("cnty-labels").setData(n); }).catch(() => { cntyNamesAsked = false; }); }
  }
  /* our hazard fills and lines go in the street map's hazard slot: above its roads and boundaries, under its place and street
     names (towns and streets stay readable); radar goes in its radar slot, under roads and names; our own labels stay on top */
  function orderOverBase() {
    const slots = window.PB && window.PB.SLOTS, st = map.getStyle(), ours = new Set(OUR);
    const before = slots && map.getLayer(slots.hazards) ? slots.hazards : (st.layers.find((l) => l.type === "symbol" && !ours.has(l.id)) || {}).id;
    if (!before) return; for (const l of st.layers) if (ours.has(l.id) && (l.type !== "symbol" || l.id === "cnty-labels")) map.moveLayer(l.id, before); // county names yield to town names
    if (slots && map.getLayer("radar") && map.getLayer(slots.radar)) map.moveLayer("radar", slots.radar);
  }
  async function createMap() {
    const [states, lakes, base] = await Promise.all([getJSON("assets/severe-research/states.json"), getJSON("assets/severe-research/lakes.json"), streetStyle(light() ? "light" : "dark")]);
    const p = pal(); street = !!base; if (street) FONT = STREET_FONT;
    map = new maplibregl.Map({ container: "txMap", bounds: CONUS, fitBoundsOptions: { padding: pad() }, minZoom: 1.5, maxZoom: street ? STREET_MAXZ : 11, renderWorldCopies: false, dragRotate: false, pitchWithRotate: false, attributionControl: false,
      style: base || { version: 8, glyphs: new URL("assets/maps/fonts/open-sans-v1/{fontstack}/{range}.pbf", location.href).href.replace(/%7B/g, "{").replace(/%7D/g, "}"), sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": p.land } }] } });
    map.touchZoomRotate.disableRotation();
    if (window.PB) window.PB.attachShields(map); // route badges for the street map (registered as its tiles ask for them)
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    attrib = new maplibregl.AttributionControl({ compact: true, customAttribution: street ? "" : "US Census / us-atlas · Natural Earth" }); map.addControl(attrib, "bottom-left");
    if (!street) streetRetry = setInterval(retryStreet, 5 * 60e3); // the street map is tried again every 5 minutes while the fallback is up
    map.on("load", () => {
      const src = (id, d) => map.addSource(id, { type: "geojson", data: d || empty });
      src("states", states); src("lakes", lakes); src("cnty-lines"); src("cnty-labels");
      ["outlook", "ero", "wssi", "enr", "avroute", "pirep", "apt", "two", "tcone", "tline", "tpts", "hms", "aqmon", "fireo", "inc", "inc-pt", "lsr", "gauge", "active", "hl", "leaders", "labels", "ring", "m-fill", "m-lines", "m-outside", "m-hull", "cities", "pt", "venue-block"].forEach((id) => src(id));
      map.addImage("hatch", hatch(), { pixelRatio: 2 });
      const L = (o) => { OUR.push(o.id); map.addLayer(o); };
      L({ id: "lakes", type: "fill", source: "lakes", paint: { "fill-color": p.water } });
      /* county lines (US Census, us-atlas 10m; inside each state) from regional zoom, names from zoom 7.5: our own files, loaded on first zoom-in */
      L({ id: "cnty-lines", type: "line", source: "cnty-lines", paint: { "line-color": p.muted, "line-opacity": ["interpolate", ["linear"], ["zoom"], 2, 0.07, 3.5, 0.11, 4.5, 0.18, 7, 0.4, 10, 0.55], "line-width": ["interpolate", ["linear"], ["zoom"], 2, 0.25, 4.5, 0.4, 8, 0.8, 11, 1.2] } });
      L({ id: "outlook-fill", type: "fill", source: "outlook", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.55 } });
      L({ id: "m-fill", type: "fill", source: "m-fill", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.62 } });
      L({ id: "m-lines", type: "line", source: "m-lines", paint: { "line-color": "#222", "line-width": 0.7, "line-opacity": 0.6 } });
      L({ id: "m-outside", type: "fill", source: "m-outside", paint: { "fill-pattern": "hatch", "fill-opacity": 0.3 } });
      L({ id: "m-hull", type: "line", source: "m-hull", paint: { "line-color": p.muted, "line-width": 1.2, "line-dasharray": [4, 3] } });
      L({ id: "states", type: "line", source: "states", paint: { "line-color": p.line, "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.6, 8, 1.4], "line-opacity": 0.8 } });
      L({ id: "outlook-line", type: "line", source: "outlook", paint: { "line-color": ["get", "edge"], "line-width": ["get", "w"], "line-opacity": 0.95 } });
      L({ id: "ero-fill", type: "fill", source: "ero", paint: { "fill-color": ["get", "color"], "fill-opacity": ["get", "fill"] } });
      L({ id: "ero-line", type: "line", source: "ero", paint: { "line-color": ["get", "edge"], "line-width": ["get", "w"], "line-dasharray": [2.5, 1.2], "line-opacity": 0.95 } });
      L({ id: "wssi-fill", type: "fill", source: "wssi", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.62 } });
      L({ id: "wssi-line", type: "line", source: "wssi", paint: { "line-color": ["get", "color"], "line-width": 0.8, "line-opacity": 0.9 } });
      L({ id: "two-fill", type: "fill", source: "two", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.22 } });
      L({ id: "two-line", type: "line", source: "two", paint: { "line-color": ["get", "color"], "line-width": 2, "line-dasharray": [2, 1.5] } });
      L({ id: "tcone-fill", type: "fill", source: "tcone", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.14 } });
      L({ id: "tcone-line", type: "line", source: "tcone", paint: { "line-color": ["get", "color"], "line-width": 1.4 } });
      L({ id: "tline", type: "line", source: "tline", layout: { "line-cap": "round" }, paint: { "line-color": ["get", "color"], "line-width": ["get", "w"] } });
      L({ id: "tpts", type: "circle", source: "tpts", paint: { "circle-radius": 5.5, "circle-color": ["get", "color"], "circle-stroke-color": "#000", "circle-stroke-width": 1 } });
      L({ id: "hms-fill", type: "fill", source: "hms", paint: { "fill-color": ["get", "color"], "fill-opacity": ["get", "op"] } });
      L({ id: "hms-line", type: "line", source: "hms", paint: { "line-color": ["get", "color"], "line-width": 0.8, "line-opacity": 0.8 } });
      L({ id: "fireo-fill", type: "fill", source: "fireo", paint: { "fill-color": ["get", "color"], "fill-opacity": ["get", "fill"] } });
      L({ id: "fireo-line", type: "line", source: "fireo", paint: { "line-color": ["get", "color"], "line-width": 2.2, "line-opacity": 0.95 } });
      L({ id: "inc-fill", type: "fill", source: "inc", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.28 } });
      L({ id: "inc-line", type: "line", source: "inc", paint: { "line-color": ["get", "color"], "line-width": 1.6 } });
      // aviation en route: advisories (SIGMET and CWA solid, G-AIRMET dashed: a forecast snapshot), the approximate route, pilot reports
      // GTG model guidance: a raster under everything aviation (advisories are outlines, pilot reports dots and rings)
      map.addSource("gtg", { type: "image", url: BLANK_PNG, coordinates: [[-125, 50], [-66, 50], [-66, 24], [-125, 24]] });
      L({ id: "gtg-img", type: "raster", source: "gtg", layout: { visibility: "none" }, paint: { "raster-opacity": 0.85, "raster-resampling": "nearest", "raster-fade-duration": 0 } });
      map.addSource("ifi", { type: "image", url: BLANK_PNG, coordinates: [[-125, 50], [-66, 50], [-66, 24], [-125, 24]] });
      L({ id: "ifi-img", type: "raster", source: "ifi", layout: { visibility: "none" }, paint: { "raster-opacity": 0.85, "raster-resampling": "nearest", "raster-fade-duration": 0 } });
      L({ id: "enr-fill", type: "fill", source: "enr", paint: { "fill-color": ["get", "color"], "fill-opacity": ["get", "fill"] } });
      L({ id: "enr-line", type: "line", source: "enr", filter: ["!=", ["get", "kind"], "gairmet"], layout: { "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": 2.2, "line-opacity": 0.95 } });
      L({ id: "enr-line-fc", type: "line", source: "enr", filter: ["==", ["get", "kind"], "gairmet"], layout: { "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": 1.8, "line-dasharray": [3, 2], "line-opacity": 0.95 } });
      L({ id: "route-case", type: "line", source: "avroute", filter: ["==", ["geometry-type"], "LineString"], layout: { "line-cap": "round" }, paint: { "line-color": p.halo, "line-width": 6, "line-opacity": 0.8 } });
      L({ id: "route-line", type: "line", source: "avroute", filter: ["==", ["geometry-type"], "LineString"], layout: { "line-cap": "butt" }, paint: { "line-color": p.text, "line-width": 3, "line-dasharray": [3, 2], "line-opacity": 1 } });
      L({ id: "route-label", type: "symbol", source: "avroute", filter: ["==", ["geometry-type"], "LineString"], layout: { "symbol-placement": "line-center", "text-field": ["get", "label"], "text-font": FONT, "text-size": 11.5, "text-offset": [0, -0.9] }, paint: { "text-color": p.text, "text-halo-color": p.halo, "text-halo-width": 2 } });
      L({ id: "pirep-turb", type: "circle", source: "pirep", filter: ["==", ["get", "ice"], false], paint: { "circle-radius": ["get", "r"], "circle-color": ["get", "color"], "circle-stroke-color": "#111", "circle-stroke-width": 1 } });
      L({ id: "pirep-ice", type: "circle", source: "pirep", filter: ["==", ["get", "ice"], true], paint: { "circle-radius": ["get", "r"], "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": ["get", "color"], "circle-stroke-width": 3 } });
      L({ id: "hl", type: "line", source: "hl", layout: { "line-join": "round" }, paint: { "line-color": p.text, "line-width": 9, "line-opacity": 0.55, "line-blur": 1 } });
      L({ id: "watch-fill", type: "fill", source: "active", filter: ["==", ["get", "kind"], "watch"], paint: { "fill-color": ["get", "color"], "fill-opacity": ["*", 0.08, ["coalesce", ["get", "dim"], 1]] } });
      L({ id: "watch-case", type: "line", source: "active", filter: ["==", ["get", "kind"], "watch"], layout: { "line-join": "round" }, paint: { "line-color": ["get", "case"], "line-width": 4.6, "line-opacity": ["*", ["get", "op"], 0.85, ["coalesce", ["get", "dim"], 1]] } }); // contrasting casing: legible over radar and either basemap
      L({ id: "watch-line", type: "line", source: "active", filter: ["==", ["get", "kind"], "watch"], paint: { "line-color": ["get", "color"], "line-width": 2.6, "line-dasharray": [3, 2], "line-opacity": ["*", ["get", "op"], ["coalesce", ["get", "dim"], 1]] } });
      L({ id: "md-line", type: "line", source: "active", filter: ["==", ["get", "kind"], "md"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": 3.2, "line-dasharray": [0.1, 2.2], "line-opacity": ["*", ["get", "op"], ["coalesce", ["get", "dim"], 1]] } });
      L({ id: "adv-fill", type: "fill", source: "active", filter: ["in", ["get", "kind"], ["literal", ["advisory", "statement"]]], paint: { "fill-color": ["get", "color"], "fill-opacity": ["*", ["get", "fill"], 0.6, ["coalesce", ["get", "dim"], 1]] } });
      L({ id: "adv-case", type: "line", source: "active", filter: ["in", ["get", "kind"], ["literal", ["advisory", "statement"]]], layout: { "line-join": "round" }, paint: { "line-color": ["get", "case"], "line-width": 4.6, "line-opacity": ["*", ["get", "op"], 0.85, ["coalesce", ["get", "dim"], 1]] } }); // contrasting casing: legible over radar and either basemap
      L({ id: "adv-line", type: "line", source: "active", filter: ["in", ["get", "kind"], ["literal", ["advisory", "statement"]]], layout: { "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": 2, "line-opacity": ["*", ["get", "op"], ["coalesce", ["get", "dim"], 1]] } });
      L({ id: "warn-fill", type: "fill", source: "active", filter: ["==", ["get", "kind"], "warning"], paint: { "fill-color": ["get", "color"], "fill-opacity": ["*", ["get", "fill"], ["coalesce", ["get", "dim"], 1]] } });
      L({ id: "warn-case", type: "line", source: "active", filter: ["==", ["get", "kind"], "warning"], layout: { "line-join": "round" }, paint: { "line-color": ["get", "case"], "line-width": 6, "line-opacity": ["*", 0.85, ["coalesce", ["get", "dim"], 1]] } });
      L({ id: "warn-line", type: "line", source: "active", filter: ["==", ["get", "kind"], "warning"], layout: { "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": 3.4, "line-opacity": ["coalesce", ["get", "dim"], 1] } });
      /* the selected or hovered area's own outline again, above every alert: an advisory under another advisory, a watch under
         a warning, still shows which outline is which (the wide glow under the alerts stays as the soft halo) */
      L({ id: "hl-top-case", type: "line", source: "hl", layout: { "line-join": "round" }, paint: { "line-color": p.halo, "line-width": 7, "line-opacity": 0.9 } });
      L({ id: "hl-top", type: "line", source: "hl", layout: { "line-join": "round" }, paint: { "line-color": ["coalesce", ["get", "color"], p.text], "line-width": 3.4 } });
      L({ id: "aqmon", type: "circle", source: "aqmon", paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 3, 3.2, 8, 6.5], "circle-color": ["get", "color"], "circle-stroke-color": "#222", "circle-stroke-width": 0.8, "circle-opacity": 0.95 } });
      // SPC storm reports: tornado red, wind blue, hail green; small dots, a white edge
      // NOAA river gauges (Flooding, regional zoom): filled by flood category, a grey ring when no category applies
      L({ id: "gauge", type: "circle", source: "gauge", minzoom: 5.5, paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, ["match", ["get", "rank"], -1, 3, 4.5], 10, ["match", ["get", "rank"], -1, 5, 7.5]], "circle-color": ["get", "color"], "circle-opacity": ["match", ["get", "rank"], -1, 0, 0.95], "circle-stroke-color": ["match", ["get", "rank"], -1, "#8a8f98", "#fff"], "circle-stroke-width": ["match", ["get", "rank"], -1, 1.4, 1] } });
      L({ id: "lsr", type: "circle", source: "lsr", paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 3, ["match", ["get", "type"], "tornado", 4.5, 3.2], 8, ["match", ["get", "type"], "tornado", 7, 5.5]], "circle-color": ["get", "color"], "circle-stroke-color": "#fff", "circle-stroke-width": 1, "circle-opacity": 0.95 } });
      L({ id: "inc-pt", type: "circle", source: "inc-pt", paint: { "circle-radius": ["get", "r"], "circle-color": ["get", "color"], "circle-stroke-color": p.halo, "circle-stroke-width": 1.4, "circle-opacity": 0.92 } });
      L({ id: "apt", type: "circle", source: "apt", paint: { "circle-radius": 9, "circle-color": ["get", "color"], "circle-stroke-color": "#111", "circle-stroke-width": 2 } });
      L({ id: "apt-label", type: "symbol", source: "apt", layout: { "text-field": ["get", "label"], "text-font": FONT, "text-size": 12, "text-offset": [0, 1.4], "text-anchor": "top" }, paint: { "text-color": p.text, "text-halo-color": p.halo, "text-halo-width": 2 } });
      L({ id: "ring", type: "line", source: "ring", paint: { "line-color": p.text, "line-width": 1.2, "line-dasharray": [2, 3], "line-opacity": 0.7 } });
      L({ id: "pt", type: "circle", source: "pt", paint: { "circle-radius": 6, "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": p.text, "circle-stroke-width": 2 } });
      /* the venue pin and its name (an HTML marker) reserve their space on the map: an invisible box of the marker's size, always
         placed and never overlapped, so street-map place names under the pin are hidden instead of drawn through it (heads-up#76) */
      L({ id: "venue-block", type: "symbol", source: "venue-block", layout: { "icon-image": "venue-block", "icon-anchor": "top", "icon-offset": [0, -9], "icon-allow-overlap": true, "icon-ignore-placement": false, "icon-padding": 4 }, paint: { "icon-opacity": 0 } });
      L({ id: "cities", type: "symbol", source: "cities", layout: { "text-field": ["get", "name"], "text-font": FONT, "text-size": ["interpolate", ["linear"], ["zoom"], 3, 10, 8, 13], "text-padding": 6, "symbol-sort-key": ["get", "rank"] }, paint: { "text-color": p.muted, "text-halo-color": p.halo, "text-halo-width": 1.4 } });
      // leader lines (close zoom): a thin line from a name placed beside its area to a dot inside the area
      L({ id: "leader-case", type: "line", source: "leaders", filter: ["==", ["geometry-type"], "LineString"], layout: { "line-cap": "round" }, paint: { "line-color": p.halo, "line-width": 3.4, "line-opacity": 0.85 } });
      L({ id: "leader-line", type: "line", source: "leaders", filter: ["==", ["geometry-type"], "LineString"], layout: { "line-cap": "round" }, paint: { "line-color": p.text, "line-width": 1.3 } });
      L({ id: "leader-dot", type: "circle", source: "leaders", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 3.6, "circle-color": ["get", "color"], "circle-stroke-color": p.text, "circle-stroke-width": 1.4 } });
      // watch and MD names repeat along their own edges, so they stay readable at any zoom
      L({ id: "edge-labels", type: "symbol", source: "active", filter: ["in", ["get", "kind"], ["literal", ["watch", "md"]]], layout: { "symbol-placement": "line", "symbol-spacing": 340, "text-field": ["step", ["zoom"], ["get", "text"], CLOSE_Z, ["get", "full"]], "text-font": FONT, "text-size": 11.5, "text-offset": [0, -0.9], "text-letter-spacing": 0.05 },
        paint: { "text-color": ["get", "tc"], "text-halo-color": ["get", "hc"], "text-halo-width": 2 } });
      L({ id: "labels", type: "symbol", source: "labels", filter: ["all", ["!=", ["get", "kind"], "warning"], ["!", ["get", "leader"]]], layout: { "text-field": ["get", "text"], "text-font": FONT, "text-size": ["get", "size"], "text-padding": 6, "symbol-sort-key": ["get", "rank"], "text-max-width": ["case", ["get", "full"], 30, 9], "text-variable-anchor": ["center", "top", "bottom", "left", "right"], "text-radial-offset": 0.6 },
        paint: { "text-color": ["get", "tc"], "text-halo-color": ["get", "hc"], "text-halo-width": 2 } });
      // labels avoid each other (collision); the most urgent wins the space: tornado, severe thunderstorm, flash flood, other warnings
      L({ id: "warn-labels", type: "symbol", source: "labels", filter: ["all", ["==", ["get", "kind"], "warning"], ["!", ["get", "leader"]]], layout: { "text-field": ["get", "text"], "text-font": FONT, "text-size": ["interpolate", ["linear"], ["zoom"], 3, 11, 7, 12.5], "text-padding": 6, "symbol-sort-key": ["get", "rank"], "text-variable-anchor": ["center", "top", "bottom", "left", "right"], "text-radial-offset": 0.6, "text-max-width": 20, "text-letter-spacing": 0.06 },
        paint: { "text-color": ["get", "tc"], "text-halo-color": ["get", "hc"], "text-halo-width": 2.4 } });
      // a full name beside its area, at the end of its leader line: drawn where placeLabels put it, clear of the other labels
      L({ id: "leader-labels", type: "symbol", source: "labels", filter: ["==", ["get", "leader"], true], layout: { "text-field": ["get", "text"], "text-font": FONT, "text-size": 12.5, "text-anchor": "center", "text-allow-overlap": true, "text-letter-spacing": 0.04, "text-max-width": 30, "symbol-sort-key": ["get", "rank"] },
        paint: { "text-color": ["get", "tc"], "text-halo-color": ["get", "hc"], "text-halo-width": 2.4 } });
      L({ id: "cnty-labels", type: "symbol", source: "cnty-labels", minzoom: 7.5, layout: { "text-field": ["get", "n"], "text-font": FONT, "text-size": ["interpolate", ["linear"], ["zoom"], 7.5, 10, 11, 12], "text-transform": "uppercase", "text-letter-spacing": 0.08, "text-max-width": 8, "symbol-sort-key": 1 }, paint: { "text-color": p.muted, "text-halo-color": p.halo, "text-halo-width": 1.4, "text-opacity": 0.85 } });
      if (street) { outlineUnderStreets(); orderOverBase(); checkGlyphs(); }
      // street-map health: weighed as its tiles settle (load or fail) and after each move; the outline map stays hidden while they're fine
      map.on("error", (e) => { if (e && e.sourceId === STREET_SRC) healthSoon(); }); map.on("sourcedata", (e) => { if (e && e.sourceId === STREET_SRC && e.tile) healthSoon(); }); map.on("moveend", healthSoon);
      map.getCanvasContainer().addEventListener("pointerdown", () => { if (phone() && $("txLegend").open) $("txLegend").open = false; }); // phone: touching the map closes the Legend
      map.on("moveend", ensureCounties); map.on("moveend", () => stage("labels", placeLabels)); map.on("moveend", ensureGauges); map.on("moveend", syncZoneArea); map.on("moveend", () => stage("alerts on this map", syncMapList)); map.on("resize", () => stage("alerts on this map", syncMapList)); // the street map has its own water, borders and places
      ready = true; drawAll();
    });
    map.on("click", mapClick);
    // dots under a point (padded: they're small, and a finger on a phone is not), any of them clickable
    function dotsAt(pt) {
      const dots = ["pirep-turb", "pirep-ice", "lsr", "gauge", "inc-pt", "aqmon", "apt", "tpts"].filter((l) => map.getLayer(l)), r = phone() ? 12 : 6;
      return dots.length ? map.queryRenderedFeatures([[pt.x - r, pt.y - r], [pt.x + r, pt.y + r]], { layers: dots }) : [];
    }
    function mapClick(e) {
      if (S.pickEvent) S.pickEvent = null; // a tap outside the Legend clears its picked type
      /* a dot (fire incident, air-quality monitor, airport, storm point, pilot report) or an advisory: its own detail. Dots are
         small, so the hit area is padded (a finger on a phone); areas go to "At this spot", which lists everything covering it */
      const f = dotsAt(e.point), g = map.getLayer("enr-fill") ? map.queryRenderedFeatures(e.point, { layers: ["enr-fill"] }) : [];
      const dist = (x) => { const q = map.project(x.geometry.coordinates); return Math.hypot(q.x - e.point.x, q.y - e.point.y); };
      const ids = [...new Set([...f.slice().sort((a, b) => dist(a) - dist(b)), ...g].map((x) => x.properties.id))].filter((id) => byId(id)), pt = [e.lngLat.lng, e.lngLat.lat];
      /* exactly one thing here (one dot or one advisory, and no other area): open it. Several overlap (reports on top of
         advisories, advisories on top of each other, a dot inside a warning): list them all to choose from */
      const areas = spotAreas(pt).filter((p) => !ids.includes(p.id));
      /* one dot under the click (a gauge, fire, report…) opens it even inside a warning: its detail lists what else covers it */
      if (ids.length === 1 && (!areas.length || f.length)) { S.sel = ids[0]; S.point = null; S.pointHits = null; openSheet(); drawAll(); return; }
      S.point = pt; S.pointHits = ids; S.sel = null; openSheet(); drawAll(); }
    pinTap = (e) => { // the venue pin sits above the map: a tap on it that lands on a dot (a gauge next to the venue) opens that dot
      const c = map.getCanvas().getBoundingClientRect(), point = new maplibregl.Point(e.clientX - c.left, e.clientY - c.top);
      if (!dotsAt(point).length) return false;
      mapClick({ point, lngLat: map.unproject(point) }); return true; };
    const hits = ["gauge", "lsr", "pirep-turb", "pirep-ice", "enr-fill", "apt", "tpts", "tcone-fill", "two-fill", "aqmon", "hms-fill", "inc-pt", "inc-fill", "fireo-fill", "warn-fill", "adv-fill", "watch-fill", "outlook-fill", "wssi-fill"];
    map.on("mousemove", (e) => { if (!ready) return; const f = map.queryRenderedFeatures(e.point, { layers: hits.filter((l) => map.getLayer(l)) }); map.getCanvas().style.cursor = f.length ? "pointer" : ""; });
  }
  function hatch() {
    const n = 24, c = document.createElement("canvas"); c.width = c.height = n; const g = c.getContext("2d");
    g.strokeStyle = light() ? "rgba(60,66,76,.5)" : "rgba(200,206,216,.45)"; g.lineWidth = 1.2;
    g.beginPath(); for (let k = -n; k <= n; k += 12) { g.moveTo(k, n); g.lineTo(k + n, 0); } g.stroke();
    return g.getImageData(0, 0, n, n);
  }
  function pad() {
    if (!phone()) return { top: 110, bottom: 40, left: 30, right: 30 };
    const sh = $("txPanel").getBoundingClientRect().height || 110, top = $("txTop") ? $("txTop").getBoundingClientRect().height + 16 : 90;
    return { top, bottom: Math.min(sh + 12, 460), left: 12, right: 12 };
  }
  const feature = (p, props) => ({ type: "Feature", properties: { id: p.id, ...props }, geometry: p.geometry });
  function ring(c, km) {
    const pts = []; for (let i = 0; i <= 64; i++) { const a = (i / 64) * 2 * Math.PI; pts.push([c[0] + (km / (111.32 * Math.cos((c[1] * Math.PI) / 180))) * Math.sin(a), c[1] + (km / 110.574) * Math.cos(a)]); }
    return { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: pts } };
  }

  const filledOl = (day, wv, fv) => day && !wv && !fv && !S.model && S.layers.severe && S.show.spc;
  function drawMap() {
    if (!ready) return;
    const c = pal(), wv = winterView(), fv = fireView(), rv = rainView(), day = wv || fv ? 1 : viewDay(), focus = S.sel || S.hover;
    // Active now: everything. Day 1: current warnings as outlines, labelled Active now. Day 2: no current geometry.
    // Winter outlook: current winter warnings and advisories as outlines over the WSSI-P areas.
    const act = day === 2 || day === 3 || rv ? [] : mapActive().filter((p) => p.geometry && (!day || p.kind === "warning" || (wv && p.family === "winter") || (fv && p.family === "fire")) && (!wv || p.family === "winter") && (!fv || p.family === "fire"));
    drawnAct = act; // "Alerts on this map" lists exactly these (the NWS ones), clipped to the view
    drawnSets = { day, eroDay: rv ? S.rday : day }; // and the Legend keys only what each source below really draws, clipped to the view
    /* one alert type (Legend hover, focus or tap) or one alert (list hover, selection) in focus: the others dim, warnings less
       so they stay readable (heads-up#76, Brad: "dim the other warnings to further highlight what I'm looking for") */
    const drawnEv = (ev) => ev && act.some((p) => (p.event || p.title) === ev);
    if (S.pickEvent && !drawnEv(S.pickEvent)) S.pickEvent = null; // the picked type is no longer drawn (expired, or this view doesn't draw it): nothing stays dimmed with no row to untap
    const fid = [S.hover, S.sel].find((id) => id && act.some((p) => p.id === id)), fev = (drawnEv(S.hoverEvent) && S.hoverEvent) || (!fid && S.pickEvent) || null;
    const dimOf = (p) => (!fev && !fid) || (fev ? (p.event || p.title) === fev : p.id === fid) ? 1 : p.kind === "warning" ? 0.45 : 0.3;
    map.getSource("active").setData({ type: "FeatureCollection", features: act.map((p) => feature(p, { dim: dimOf(p), kind: p.kind, color: colorOf(p), case: nwsAlert(p) ? NC.ink(colorOf(p)) : pal().halo, op: unconfirmed(p) ? 0.6 : 1, fill: day ? 0 : unconfirmed(p) ? 0.16 : 0.3, day: day || 0, full: fullText(p), text: labelText(p), tc: nwsAlert(p) ? NC.ink(colorOf(p)) : c.text, hc: nwsAlert(p) ? colorOf(p) : c.halo })) });
    { const ap = avProducts(), ids = [...new Set(ap.map((p) => p.airport))];
      map.getSource("apt").setData({ type: "FeatureCollection", features: ids.map((id) => { const m = ap.filter((p) => p.kind === "metar" && p.airport === id).sort((a, b) => (a.observed < b.observed ? 1 : -1))[0], any = m || ap.find((p) => p.airport === id); return { type: "Feature", properties: { id: (m || any).id, color: m ? FLT_COLOR[m.category] : "#9aa3ad", label: id + (m ? " · " + m.category : "") }, geometry: { type: "Point", coordinates: any.point } }; }) }); }
    { const en = day === 2 || day === 3 || wv || fv || rv ? [] : enShown(), adv = en.filter((x) => x.kind !== "pirep"), rp = en.filter((x) => x.kind === "pirep");
      map.getSource("enr").setData({ type: "FeatureCollection", features: adv.map((x) => feature(x, { kind: x.kind, color: EN_COLOR[x.hazardFamily] || EN_COLOR.other, fill: focus === x.id ? 0.32 : 0.12 })) });
      map.getSource("pirep").setData({ type: "FeatureCollection", features: rp.map((x) => ({ type: "Feature", properties: { id: x.id, color: PIREP_COLOR(x.rank), r: x.rank >= 2 ? 6.5 : 4.5, ice: !x.turb.length }, geometry: { type: "Point", coordinates: x.point } })) });
      const rr = routeEnds(); map.getSource("avroute").setData({ type: "FeatureCollection", features: rr ? [{ type: "Feature", properties: { label: "Approximate route " + S.route.o + " to " + S.route.d }, geometry: { type: "LineString", coordinates: [rr.o, rr.d] } }] : [] }); }
    const ns = day === 2 || day === 3 || wv || fv || rv || !S.show.nhc ? [] : nhcShown(), tcol = light() ? "#333" : "#f2f2f2";
    drawnSets.ns = ns;
    map.getSource("two").setData({ type: "FeatureCollection", features: ns.filter((p) => p.kind === "tcoutlook" && p.geometry).map((p) => feature(p, { color: colorOf(p) })) });
    map.getSource("tcone").setData({ type: "FeatureCollection", features: ns.filter((p) => p.part === "cone").map((p) => feature(p, { color: tcol })) });
    map.getSource("tline").setData({ type: "FeatureCollection", features: ns.filter((p) => p.part === "track" || p.part === "watchwarning").map((p) => feature(p, { color: colorOf(p), w: p.part === "track" ? 2 : 5 })) });
    map.getSource("tpts").setData({ type: "FeatureCollection", features: ns.filter((p) => p.part === "points").map((p) => feature(p, { color: p.category === "HU" || p.category === "MH" ? "#DC143C" : p.category === "TS" ? "#F59E3B" : "#9AA3AD" })) });
    const hs = day === 2 || day === 3 || wv || fv || rv ? [] : hmsShown(), ms = day === 2 || day === 3 || wv || fv || rv || !S.show.points ? [] : monitorsShown();
    drawnSets.hs = hs; drawnSets.ms = ms;
    map.getSource("hms").setData({ type: "FeatureCollection", features: hs.slice().sort((a, b) => FX.HMS_DENSITY.indexOf(a.density) - FX.HMS_DENSITY.indexOf(b.density)).map((p) => feature(p, { color: HMS_FILL[p.density][0], op: HMS_FILL[p.density][1] })) });
    map.getSource("aqmon").setData({ type: "FeatureCollection", features: ms.map((p) => ({ type: "Feature", properties: { id: p.id, color: AQI_COLOR[p.category] }, geometry: { type: "Point", coordinates: p.point } })) });
    const fo = fv ? fireOut(S.fday) : [];
    drawnSets.fo = fo;
    map.getSource("fireo").setData({ type: "FeatureCollection", features: fo.slice().sort((a, b) => (a.part === "dryt") - (b.part === "dryt")).map((p) => feature(p, { color: FIRE_COLOR[p.category], fill: p.part === "dryt" ? 0.15 : 0.42 })) });
    const inc = day === 2 || day === 3 || rv ? [] : incidents();
    drawnSets.inc = inc;
    map.getSource("inc").setData({ type: "FeatureCollection", features: inc.filter((p) => p.geometry).map((p) => feature(p, { color: colorOf(p) })) });
    { const ls = day === 2 || day === 3 || winterView() || fireView() || rv || !S.layers.severe || !S.show.reports ? [] : data.products.filter((p) => p.kind === "lsr"); drawnSets.ls = ls; map.getSource("lsr").setData({ type: "FeatureCollection", features: ls.map((p) => ({ type: "Feature", properties: { id: p.id, type: p.type, color: LSR_COLOR[p.type] }, geometry: { type: "Point", coordinates: p.point } })) }); }
    // river gauges: At flood stage = a current minor, moderate or major category; All gauges adds normal and uncategorized
    { const gs = day === 2 || day === 3 || winterView() || fireView() || rv || !S.layers.flood || S.gauges === "off" ? [] : data.products.filter((p) => p.kind === "gauge" && (S.gauges === "all" || p.rank >= 2)); drawnSets.gs = gs; map.getSource("gauge").setData({ type: "FeatureCollection", features: gs.map((p) => ({ type: "Feature", properties: { id: p.id, rank: p.rank, color: GAUGE_COLOR[p.category] || "#8a8f98" }, geometry: { type: "Point", coordinates: p.point } })) }); }
    map.getSource("inc-pt").setData({ type: "FeatureCollection", features: inc.map((p) => ({ type: "Feature", properties: { id: p.id, color: colorOf(p), r: p.acres >= 10000 ? 8 : p.acres >= 1000 ? 6.5 : p.acres >= 100 ? 5 : 3.6 }, geometry: { type: "Point", coordinates: p.point } })) });
    const wa = wv ? wssiAreas() : [];
    drawnSets.wa = wa;
    map.getSource("wssi").setData({ type: "FeatureCollection", features: wa.filter((p) => p.geometry).sort((a, b) => a.prob - b.prob).map((p) => feature(p, { color: wssiColor(p.prob) })) });
    // outlooks: filled in their own day view (outline only when our model is on); outlines as context in Active now
    const ol = !S.layers.severe || !S.show.spc || wv || fv || rv ? [] : day ? outlooks(day) : outlooks(1);
    // WPC excessive rainfall in the day views: filled when it is the only outlook layer on, dashed outlines over SPC otherwise
    const el = rv ? eroOut(S.rday) : day && !wv && !fv && S.show.ero ? eroOut(day) : [], eroFill = rv || (!S.layers.severe && !S.model);
    drawnSets.el = el; drawnSets.ol = ol; drawnSets.olFilled = !!filledOl(day, wv, fv);
    map.getSource("ero").setData({ type: "FeatureCollection", features: el.map((p) => feature(p, { color: ERO_COLOR[p.category], edge: eroFill ? shade(ERO_COLOR[p.category]) : ERO_COLOR[p.category], fill: eroFill ? 0.5 : 0, w: eroFill ? 1.2 : 2.8 })) });
    const filled = filledOl(day, wv, fv);
    map.getSource("outlook").setData({ type: "FeatureCollection", features: ol.map((p) => feature(p, { color: OUTLOOK_COLOR[p.category], edge: filled ? shade(OUTLOOK_COLOR[p.category]) : OUTLOOK_COLOR[p.category], w: filled ? 1 : day ? 2.6 : 1.4 })) });
    map.setLayoutProperty("outlook-fill", "visibility", filled ? "visible" : "none");
    map.setPaintProperty("warn-line", "line-dasharray", day === 1 ? [2, 1] : [1, 0]); // Day 1: current warnings dashed, "Active now"
    map.setPaintProperty("outlook-line", "line-opacity", day ? 0.95 : 0.7);
    const labels = [];
    for (const p of act) if (["warning", "advisory", "statement"].includes(p.kind)) labels.push({ p, text: (day ? "NOW · " : "") + labelText(p), full: (day ? "NOW · " : "") + fullText(p), size: 12, rank: labelRank(p), tc: NC.ink(colorOf(p)), hc: colorOf(p) });
    for (const p of ol) if (p.category !== "TSTM" || day) labels.push({ p, text: p.category, size: day ? 12 : 10, rank: 5, tc: c.text, hc: c.halo });
    for (const p of fo) if (p.label) labels.push({ p, text: p.day >= 3 ? (p.category === "CRIT" ? "CRITICAL" : FX.FIRE_NAME[p.category]) : p.category, size: 11.5, rank: 4, tc: c.text, hc: c.halo });
    for (const p of inc) if (p.acres >= 1000 || p.geometry) labels.push({ p, text: p.name + " · " + Math.round(p.acres || 0).toLocaleString("en-US") + " ac", size: 11, rank: 6, tc: c.text, hc: c.halo });
    for (const p of el) labels.push({ p, text: "ERO " + p.category, size: 11.5, rank: 4, tc: c.text, hc: c.halo });
    lastLabels = S.show.labels ? labels.filter((l) => l.p.label) : [];
    placeLabels();
    const fp = focus && byId(focus);
    const hg = !fp && (S.hoverEvent || S.pickEvent) ? act.filter((p) => (p.event || p.title) === (S.hoverEvent || S.pickEvent)) : []; // a Legend row: every area of that type
    map.getSource("hl").setData(fp && fp.geometry && !(day === 2 && fp.kind !== "outlook") ? { type: "FeatureCollection", features: [feature(fp, { color: colorOf(fp) })] } : hg.length ? { type: "FeatureCollection", features: hg.map((p) => feature(p, { color: colorOf(p) })) } : empty);
    map.getSource("ring").setData(S.scope === "venue" && S.pin ? { type: "FeatureCollection", features: [ring([venue.lon, venue.lat], T.NEAR_KM)] } : empty);
    map.getSource("pt").setData(S.point ? { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: S.point } } : empty);
    if (!marker) {
      const el = document.createElement("button"); el.type = "button"; el.className = "tx-pin"; el.innerHTML = '<span class="tx-pin-dot"></span><span class="tx-pin-label"></span>';
      // a pointer tap on the pin over a gauge or other dot opens that dot; otherwise (and always from the keyboard) the venue view
      el.addEventListener("click", (e) => { e.stopPropagation(); if (e.detail && pinTap && pinTap(e)) return; setScope("venue", true); });
      marker = new maplibregl.Marker({ element: el, anchor: "top", offset: [0, -9] }).setLngLat([venue.lon, venue.lat]).addTo(map);
    }
    // city names within 12 km of the venue would sit under its pin label
    map.getSource("cities").setData({ type: "FeatureCollection", features: CITIES.filter(([, lat, lon]) => Math.hypot((lon - venue.lon) * 85, (lat - venue.lat) * 111) > 12).map(([name, lat, lon], i) => ({ type: "Feature", properties: { name, rank: i }, geometry: { type: "Point", coordinates: [lon, lat] } })) });
    marker.setLngLat([venue.lon, venue.lat]); marker.getElement().querySelector(".tx-pin-label").textContent = venue.name;
    marker.getElement().setAttribute("aria-label", "Open venue view: " + venue.name);
    marker.getElement().style.display = S.pin ? "" : "none"; // "Venue marker" off in Layers: just the map
    venueBlock();
    drawModel();
  }
  /* the invisible box behind the venue marker (see the venue-block layer): sized to the marker, redrawn when its size changes */
  let blockKey = "";
  function venueBlock() {
    if (!map.getSource("venue-block")) return; const el = marker && marker.getElement(), r = el && S.pin ? el.getBoundingClientRect() : null;
    if (!r || !r.width) { map.getSource("venue-block").setData(empty); blockKey = ""; return; }
    const w = Math.ceil(r.width), h = Math.ceil(r.height), k = w + "x" + h;
    if (k !== blockKey || !map.hasImage("venue-block")) { if (map.hasImage("venue-block")) map.removeImage("venue-block"); map.addImage("venue-block", { width: w, height: h, data: new Uint8Array(w * h * 4) }); blockKey = k; }
    map.getSource("venue-block").setData({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [venue.lon, venue.lat] } });
  }
  let lastLabels = [];
  /* WWA labels in three tiers by how much ground the map shows (heads-up#76, Brad on PR 133):
     wide   — the view spans more than WIDE_KM east to west (several states: Chicago to Atlanta is about 950 km; the National
              button shows about 4,500 km): no WWA labels; the colours and the legend
              carry it, and dozens of names at that scale only cover the areas they name;
     region — narrower than that, below CLOSE_Z: short codes, which the map's own collision thins;
     close  — CLOSE_Z and in (about 0.23 km a pixel: some 240 km across a desktop map, a few counties; 90 km on a phone, a metro area):
              the full plain-language name, inside its area where it fits, otherwise beside it with a leader line, otherwise the code.
     Measured by width rather than zoom so a phone and a desktop agree on what counts as wide. */
  const WIDE_KM = 1500, CLOSE_Z = 8;
  /* label variants (heads-up#76 7470972552, 7489406328), chosen with ?labelv=:
     fit (default) — Brad: "no labels at a wide view, labels when it fits". Below the wide tier each area gets its full name
       where the whole name fits inside the area on screen, else its short code where that fits inside, else nothing; every
       label clear of the venue pin and of labels already placed, most urgent first, so crowded ones drop; codes are capped at
       FIT_CODES per view. No leader lines.
     codes — comparison: regional codes, close-zoom full names where they fit;
     callouts — comparison (comprehension untested): full names beside their areas on short leader lines, at most CALLOUTS per view;
     none — polygons only (the baseline).
     In every variant the selected alert shows its full name and the Labels toggle turns WWA labels off. */
  const LABEL_VARIANTS = ["fit", "codes", "callouts", "none"], CALLOUTS = { region: 6, close: 8 }, FIT_CODES = { desktop: 10, phone: 6 };
  const labelVariant = () => LABEL_VARIANTS.includes(S.labelv) ? S.labelv : "fit";
  const viewKm = () => { const cv = map.getCanvas(), y = cv.clientHeight / 2, a = map.unproject([0, y]), b = map.unproject([cv.clientWidth, y]);
    return Math.abs(b.lng - a.lng) * 111.32 * Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180); };
  const labelTier = () => (!map ? "wide" : map.getZoom() >= CLOSE_Z ? "close" : viewKm() > WIDE_KM ? "wide" : "region");
  /* a label whose point is outside the visible map (or within 28 px of an edge, under the toolbar or the phone sheet) moves to a
     spot of its area that is in view; an area with no such spot gets no label. Run on every redraw and pan. */
  function placeLabels() {
    if (!map || !map.getSource("labels")) return;
    const cv = map.getCanvas(), w = cv.clientWidth, h = cv.clientHeight, m = 28, tb = $("txTop") ? $("txTop").getBoundingClientRect().bottom - cv.getBoundingClientRect().top + 6 : 58;
    const top = Math.max(m, Math.min(h / 3, tb)), bot = h - m - (phone() ? parseFloat(getComputedStyle($("tx")).getPropertyValue("--sheet-h")) || 0 : 0);
    const inView = (q) => q.x >= m && q.x <= w - m && q.y >= top && q.y <= bot;
    const spot = (l) => {
      const at = l.p.label; if (inView(map.project(at))) return at;
      const g = l.p.geometry; if (!g || bot <= top) return null;
      const b = T.bbox(g), nw = map.unproject([m, top]), se = map.unproject([w - m, bot]);
      const x0 = Math.max(b[0], Math.min(nw.lng, se.lng)), x1 = Math.min(b[2], Math.max(nw.lng, se.lng)), y0 = Math.max(b[1], Math.min(nw.lat, se.lat)), y1 = Math.min(b[3], Math.max(nw.lat, se.lat));
      if (!(x1 > x0 && y1 > y0)) return null;
      let best = null, bd = Infinity; const n = 7, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) { const pt = [x0 + ((x1 - x0) * (i + 0.5)) / (n + 1), y0 + ((y1 - y0) * (j + 0.5)) / (n + 1)];
        if (!T.contains(g, pt)) continue; const d = Math.hypot(pt[0] - cx, pt[1] - cy); if (d < bd) { best = pt; bd = d; } }
      return best;
    };
    /* the tier (see WIDE_KM): wide — no WWA labels; region — codes; close (or the selected alert) — the full name inside its
       area where it fits, else beside the area on a leader line, else the code, which the map's own collision hides when even
       that would crowd; most urgent first, each clear of the labels already placed and of the venue pin */
    const tier = labelTier(), lv = labelVariant(), WWA = ["warning", "watch", "advisory", "statement"], boxes = [], est = (t, sz) => String(t).length * sz * 0.62 + 10;
    const segs = []; // leader lines already drawn: no later label may sit on one
    const segBox = (p0, p1, r) => { let t0 = 0, t1 = 1; const dx = p1.x - p0.x, dy = p1.y - p0.y; // Liang–Barsky: does the segment touch the box?
      for (const [pp, qq] of [[-dx, p0.x - r[0]], [dx, r[2] - p0.x], [-dy, p0.y - r[1]], [dy, r[3] - p0.y]]) { if (pp === 0) { if (qq < 0) return false; continue; } const t = qq / pp; if (pp < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; } }
      return true; };
    const hit = (b) => boxes.some((o) => !(b[2] < o[0] || b[0] > o[2] || b[3] < o[1] || b[1] > o[3])) || segs.some(([a2, b2]) => segBox(a2, b2, [b[0] - 3, b[1] - 3, b[2] + 3, b[3] + 3]));
    const fits = (b) => b[0] >= m && b[2] <= w - m && b[1] >= top && b[3] <= bot;
    const pinEl = marker && S.pin && marker.getElement(); if (pinEl && pinEl.style.display !== "none") { const r = pinEl.getBoundingClientRect(), o = cv.getBoundingClientRect(); if (r.width) boxes.push([r.left - o.left - 4, r.top - o.top - 4, r.right - o.left + 4, r.bottom - o.top + 4]); }
    const crosses = (a, b) => boxes.some((o) => segBox(a, b, [o[0] - 3, o[1] - 3, o[2] + 3, o[3] + 3]));
    const feats = [], lines = []; let callouts = 0;
    if (map.getLayer("edge-labels")) { map.setLayoutProperty("edge-labels", "visibility", S.show.labels ? "visible" : "none"); // watch names only below the wide tier; MD numbers always
      map.setFilter("edge-labels", ["in", ["get", "kind"], ["literal", tier === "wide" || lv === "none" ? ["md"] : ["watch", "md"]]]);
      map.setLayoutProperty("edge-labels", "text-field", lv === "callouts" || lv === "fit" ? ["get", "full"] : ["step", ["zoom"], ["get", "text"], CLOSE_Z, ["get", "full"]]); }
    const inside = (g, b) => [[(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], [b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]].every(([x, y]) => T.contains(g, map.unproject([x, y]).toArray()));
    let codes = 0; const codeCap = FIT_CODES[phone() ? "phone" : "desktop"];
    /* a label must not straddle another alert's edge: wholly inside or wholly outside every other labelled area, so it reads as
       belonging to one area only */
    const others = lv === "fit" ? lastLabels.filter((o) => WWA.includes(o.p.kind) && o.p.geometry).map((o) => { const b = T.bbox(o.p.geometry), a = map.project([b[0], b[3]]), d = map.project([b[2], b[1]]);
      return { id: o.p.id, g: o.p.geometry, sb: [Math.min(a.x, d.x), Math.min(a.y, d.y), Math.max(a.x, d.x), Math.max(a.y, d.y)] }; }) : [];
    // 2: straddles another area's edge; 1: wholly inside another area (overlapping alerts); 0: clear of every other area
    const straddles = (id, b) => { let r = 0; for (const o of others) { if (o.id === id || o.sb[2] < b[0] || o.sb[0] > b[2] || o.sb[3] < b[1] || o.sb[1] > b[3]) continue;
      const n = [[(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], [b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]].filter(([x, y]) => T.contains(o.g, map.unproject([x, y]).toArray())).length;
      if (n > 0 && n < 5) return 2; if (n === 5) r = 1; } return r; };
    for (const l of lastLabels.slice().sort((a, b) => (b.p.id === S.sel) - (a.p.id === S.sel) || a.rank - b.rank)) { const wwa = WWA.includes(l.p.kind), sel = l.p.id === S.sel;
      if (wwa && !sel && (tier === "wide" || lv === "none")) continue;
      let c = spot(l); if (!c) continue;
      if (lv === "fit" && wwa && l.p.geometry) { // the full name, else the code, wholly inside the area and clear of everything placed; else nothing
        const q0 = map.project(c), b = T.bbox(l.p.geometry), a = map.project([b[0], b[3]]), d = map.project([b[2], b[1]]);
        const x0 = Math.max(Math.min(a.x, d.x), m), x1 = Math.min(Math.max(a.x, d.x), w - m), y0 = Math.max(Math.min(a.y, d.y), top), y1 = Math.min(Math.max(a.y, d.y), bot);
        const cand = [q0]; for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) cand.push({ x: x0 + ((x1 - x0) * (i + 0.5)) / 9, y: y0 + ((y1 - y0) * (j + 0.5)) / 9 });
        cand.sort((u, v) => Math.hypot(u.x - q0.x, u.y - q0.y) - Math.hypot(v.x - q0.x, v.y - q0.y));
        const box = (t, pt) => { const ww = est(t, l.size), hh = l.size * 1.5; return [pt.x - ww / 2, pt.y - hh / 2, pt.x + ww / 2, pt.y + hh / 2]; };
        const place = (t) => { let alt = null; // the nearest spot clear of every other area, else the nearest wholly inside an overlapping one
          let last = null; // a Tornado Warning is never left unnamed for want of a clean spot: wholly inside its own area, even across another's edge
          for (const pt of cand) { const bb = box(t, pt); if (!fits(bb) || hit(bb) || !inside(l.p.geometry, bb)) continue; const st = straddles(l.p.id, bb); if (st === 0) return { pt, bb }; if (st === 1 && !alt) alt = { pt, bb }; if (st === 2 && !last && isTor(l.p)) last = { pt, bb }; } return alt || last; };
        let got = l.full ? place(l.full) : null, text = l.full, full = true;
        if (!got && !sel && codes < codeCap) { got = place(l.text); text = l.text; full = false; if (got) codes++; }
        if (!got && sel) { const bb = box(l.full || l.text, q0); got = { pt: q0, bb }; text = l.full || l.text; full = !!l.full; } // the selected alert is always named
        if (!got) continue;
        boxes.push(got.bb);
        feats.push({ type: "Feature", properties: { id: l.p.id, kind: l.p.kind, tor: isTor(l.p), color: colorOf(l.p), text, full, leader: false, size: l.size, rank: l.rank, tc: l.tc, hc: l.hc }, geometry: { type: "Point", coordinates: map.unproject([got.pt.x, got.pt.y]).toArray() } });
        continue; }
      let q = map.project(c); const bx = (t, x = q.x, y = q.y, sz = l.size) => { const w = est(t, sz), hh = sz * 1.5; return [x - w / 2, y - hh / 2, x + w / 2, y + hh / 2]; };
      if (wwa && l.p.geometry && hit(bx(l.text))) { // its usual spot is under the venue pin or another label: the nearest clear spot inside the area
        const b = T.bbox(l.p.geometry), a = map.project([b[0], b[3]]), d = map.project([b[2], b[1]]), x0 = Math.max(Math.min(a.x, d.x), m), x1 = Math.min(Math.max(a.x, d.x), w - m), y0 = Math.max(Math.min(a.y, d.y), top), y1 = Math.min(Math.max(a.y, d.y), bot);
        let best = null, bd = Infinity;
        for (let i = 0; i < 11; i++) for (let j = 0; j < 11; j++) { const pt = { x: x0 + ((x1 - x0) * (i + 0.5)) / 11, y: y0 + ((y1 - y0) * (j + 0.5)) / 11 }, dd = Math.hypot(pt.x - q.x, pt.y - q.y);
          if (dd < bd && !hit(bx(l.text, pt.x, pt.y)) && T.contains(l.p.geometry, map.unproject([pt.x, pt.y]).toArray())) { best = pt; bd = dd; } }
        if (best) { q = best; c = map.unproject([best.x, best.y]).toArray(); } }
      let text = l.text, full = false, leader = null, at = c;
      const wantFull = sel || (wwa && lv === "callouts") || tier === "close";
      if (l.full && l.p.geometry && wantFull) {
        const b = T.bbox(l.p.geometry), a = map.project([b[0], b[3]]), d = map.project([b[2], b[1]]), fb = bx(l.full);
        if (fb[2] - fb[0] <= Math.abs(d.x - a.x) * 0.9 && fb[3] - fb[1] <= Math.abs(d.y - a.y) * 0.8 && fits(fb) && !hit(fb)) { text = l.full; full = true; boxes.push(fb); }
        else if (wwa && (lv === "callouts" || sel) && callouts < CALLOUTS[tier === "close" ? "close" : "region"]) { // beside the area: right, left, below, above, then the corners, 18 px off its box on screen
          const x0 = Math.max(Math.min(a.x, d.x), m), x1 = Math.min(Math.max(a.x, d.x), w - m), y0 = Math.max(Math.min(a.y, d.y), top), y1 = Math.min(Math.max(a.y, d.y), bot);
          const lw = est(l.full, 12.5) / 2, lh = 12.5 * 0.75, g = 18, yc = Math.min(Math.max(q.y, top + lh), bot - lh), xc = Math.min(Math.max(q.x, m + lw), w - m - lw);
          // the dot: a point inside the area, on screen, not under a label or the pin, nearest the name
          const free = (pt) => !boxes.some((o) => pt.x > o[0] && pt.x < o[2] && pt.y > o[1] && pt.y < o[3]), dots = free(q) ? [q] : [];
          for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) { const pt = { x: x0 + ((x1 - x0) * (i + 0.5)) / 9, y: y0 + ((y1 - y0) * (j + 0.5)) / 9 };
            if (free(pt) && T.contains(l.p.geometry, map.unproject([pt.x, pt.y]).toArray())) dots.push(pt); }
          for (const [x, y] of [[x1 + g + lw, yc], [x0 - g - lw, yc], [xc, y1 + g + lh], [xc, y0 - g - lh], [x1 + g + lw, y1 + g + lh], [x0 - g - lw, y1 + g + lh], [x1 + g + lw, y0 - g - lh], [x0 - g - lw, y0 - g - lh]]) {
            const lb = bx(l.full, x, y, 12.5); if (!fits(lb) || hit(lb) || !dots.length) continue;
            const dp = dots.reduce((a2, b2) => Math.hypot(b2.x - x, b2.y - y) < Math.hypot(a2.x - x, a2.y - y) ? b2 : a2);
            const e = { x: Math.min(Math.max(dp.x, lb[0]), lb[2]), y: Math.min(Math.max(dp.y, lb[1]), lb[3]) }; if (crosses(dp, e)) continue;
            const dc = map.unproject([dp.x, dp.y]).toArray();
            text = l.full; full = true; leader = [dc, map.unproject([e.x, e.y]).toArray()]; at = map.unproject([x, y]).toArray(); boxes.push(lb); segs.push([dp, e]); callouts++; break; } } }
      if (!full && wwa && lv === "callouts") continue; // callouts: a name on a leader line or nothing, never a code
      if (!full && wwa && segs.length && hit(bx(text))) continue; // a code would sit on a leader line: the area stays unlabelled
      if (!full) boxes.push(bx(text));
      if (leader) lines.push({ type: "Feature", properties: { id: l.p.id }, geometry: { type: "LineString", coordinates: leader } }, { type: "Feature", properties: { id: l.p.id, color: colorOf(l.p) }, geometry: { type: "Point", coordinates: leader[0] } });
      feats.push({ type: "Feature", properties: { id: l.p.id, kind: l.p.kind === "incident" ? "inc" : l.p.kind, tor: isTor(l.p), color: colorOf(l.p), text, full, leader: !!leader, size: l.size, rank: l.rank, tc: l.tc, hc: l.hc }, geometry: { type: "Point", coordinates: at } }); }
    map.getSource("labels").setData({ type: "FeatureCollection", features: feats });
    if (map.getSource("leaders")) map.getSource("leaders").setData({ type: "FeatureCollection", features: lines });
  }
  function shade(hex) { if (typeof hex !== "string" || !/^#[0-9a-f]{6}$/i.test(hex)) return "#888888"; const n = parseInt(hex.slice(1), 16), f = 0.62; return "rgb(" + [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v * f)).join(",") + ")"; }
  /* map labels: a short code per NWS alert (heads-up#76 7461172547), spelled out in the legend, the list and the details.
     Warnings and watches are NWS's VTEC phenomenon plus W (warning) or A (watch), as in FFW; Tornado, Severe Thunderstorm and
     Red Flag Warnings as NWS writes them (TOR, SVR, RFW). Advisories are the bare two-letter VTEC phenomenon, as in FA for Flood
     Advisory (heads-up#76 7469203956). The map keys codes by CAP event, so one FA covers areal (FA.Y) and river (FL.Y) Flood
     Advisories, and no separate AFA is needed. tests/threats-codes.test.js checks the table for collisions */
  const ALERT_CODE = { "Tornado Warning": "TOR", "Severe Thunderstorm Warning": "SVR", "Flash Flood Warning": "FFW", "Tornado Watch": "TOA", "Severe Thunderstorm Watch": "SVA",
    "Flood Warning": "FLW", "Flood Watch": "FFA", "Flood Advisory": "FA", "Winter Storm Warning": "WSW", "Winter Storm Watch": "WSA", "Blizzard Warning": "BZW", "Ice Storm Warning": "ISW",
    "Lake Effect Snow Warning": "LEW", "Winter Weather Advisory": "WW", "Red Flag Warning": "RFW", "Fire Weather Watch": "FWA", "Hurricane Warning": "HUW", "Hurricane Watch": "HUA",
    "Tropical Storm Warning": "TRW", "Tropical Storm Watch": "TRA", "Storm Surge Warning": "SSW", "Storm Surge Watch": "SSA", "Coastal Flood Warning": "CFW", "Coastal Flood Watch": "CFA",
    "Coastal Flood Advisory": "CF", "High Surf Warning": "SUW", "High Surf Advisory": "SU", "Rip Current Statement": "RPS", "Beach Hazards Statement": "BHS",
    "Extreme Heat Warning": "XHW", "Extreme Heat Watch": "XHA", "Heat Advisory": "HT", "Excessive Heat Warning": "EHW", "Excessive Heat Watch": "EHA", "Extreme Cold Warning": "ECW",
    "Extreme Cold Watch": "ECA", "Cold Weather Advisory": "CW", "Wind Chill Warning": "WCW", "Wind Chill Watch": "WCA", "Wind Chill Advisory": "WC", "Freeze Warning": "FZW",
    "Freeze Watch": "FZA", "Frost Advisory": "FR", "High Wind Warning": "HWW", "High Wind Watch": "HWA", "Wind Advisory": "WI", "Extreme Wind Warning": "EWW", "Dust Storm Warning": "DSW",
    "Blowing Dust Advisory": "DU", "Lake Wind Advisory": "LW", "Dense Fog Advisory": "FG", "Dense Smoke Advisory": "SM" };
  const alertCode = (p) => ALERT_CODE[p.event] || null;
  /* the full name for a map label at close zoom (watches with their number); the same markers as the code */
  const fullText = (p) => (p.kind === "md" ? "MD " + String(p.title || "").replace(/\D+/g, "") : p.event + (p.kind === "watch" && /\d/.test(p.title || "") ? " " + p.title.replace(/\D+/g, "") : ""))
    + (p.geometryIncomplete && p.zoneInfo && p.zoneInfo.counties ? "*" : "") + (unconfirmed(p) ? " (last known)" : "");
  const labelRank = (p) => isTor(p) ? 0 : p.event === "Severe Thunderstorm Warning" ? 1 : p.event === "Flash Flood Warning" ? 2 : p.kind === "warning" ? 3 : p.kind === "watch" ? 4 : p.kind === "advisory" ? 6 : 7;
  function labelText(p) {
    const u = (unconfirmed(p) ? " (last known)" : "") + (p.geometryIncomplete && p.zoneInfo && p.zoneInfo.counties ? " (area incomplete)" : "");
    if (alertCode(p)) return alertCode(p) + (p.kind === "watch" && /\d/.test(p.title || "") ? " " + p.title.replace(/\D+/g, "") : "") + (p.geometryIncomplete && p.zoneInfo && p.zoneInfo.counties ? "*" : "") + (unconfirmed(p) ? " (last known)" : "");
    if (p.kind === "warning") return p.event.toUpperCase() + u;
    if (p.kind === "watch" || p.kind === "advisory") return (p.kind === "advisory" ? p.event : p.title).toUpperCase() + u;
    if (p.kind === "md") return "MD " + p.title.replace(/\D+/g, "") + u;
    return p.category;
  }

  /* ---------- our research model (demo values on the real research grid) ---------- */
  async function loadGrid() {
    if (grid) return;
    if (!gridLoading) gridLoading = Promise.all([getJSON("assets/severe-daily/grid.json"), getJSON("assets/severe-daily/display-mask.json")]).then(([g, m]) => {
      grid = g.coordinates; mask = new Set(m.hidden); mesh = G.mesh(grid); hull = d3.Delaunay.from(grid).hullPolygon();
    }).catch((e) => { gridLoading = null; throw e; });
    return gridLoading;
  }
  /* the model field for a day: live = the Severe viewer's published, checksummed daily run; demo = invented values.
     null values are "no guidance" (masked), never zero. */
  function modelField(day) {
    if (isLive()) {
      const m = data.model;
      if (!m || m.state === "never") return { reason: "Loading our research model…" };
      if (m.state !== "ok") return { reason: "Research model unavailable (" + m.error + ")" };
      const r = m.runs[day];
      if (!r || !r.values) return { reason: r ? r.reason : "No Day " + day + " run" };
      return { grid: m.grid, hull: m.hull, values: r.values[S.hazard], run: r.run, version: r.version };
    }
    if (!grid) return { reason: "Loading our research model…" };
    return { grid, hull, values: Demo.modelValues(grid, day, S.hazard).map((v, i) => (mask.has(i) ? null : v)), demo: true };
  }
  const meshFor = (g) => { if (!meshes.has(g)) meshes.set(g, G.mesh(g)); return meshes.get(g); };
  function drawModel() {
    if (!ready) return;
    const day = viewDay(), f = day && S.model ? modelField(day) : null;
    if (!f || !f.values) { ["m-fill", "m-lines", "m-outside", "m-hull"].forEach((s) => map.getSource(s).setData(empty)); return; }
    const m = meshFor(f.grid);
    map.getSource("m-fill").setData(G.contours(m, f.values));
    map.getSource("m-lines").setData(G.isolines(m, f.values));
    if (f.hull) {
      map.getSource("m-outside").setData({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[-140, 10], [-50, 10], [-50, 62], [-140, 62], [-140, 10]], f.hull.slice().reverse()] } });
      map.getSource("m-hull").setData({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: f.hull } });
    }
  }
  function modelAtVenue(day) {
    const f = modelField(day); if (!f.values) return { reason: f.reason };
    let best = -1, bd = Infinity;
    f.grid.forEach(([x, y], i) => { const d = Math.hypot((x - venue.lon) * Math.cos((venue.lat * Math.PI) / 180), y - venue.lat); if (d < bd) { bd = d; best = i; } });
    if (bd * 111 > 20 || f.values[best] == null) return { none: true, f };
    return { p: f.values[best], f };
  }

  /* ---------- panel ---------- */
  const lastKnown = (u) => `<span class="tx-flag">LAST CONFIRMED ${esc(t(u).toUpperCase())} · SOURCE NOT RESPONDING</span>`;
  function item(p, opts = {}) {
    const r = rel(p), u = unconfirmed(p);
    const when = p.kind === "outlook" ? "Day " + p.day + " · until " + t(p.validEnd, true) : p.expires == null ? "Valid time unavailable (NOAA map service)" : (u ? "Published expiration " : "Until ") + tEnd(p.expires) + (u ? "" : " · " + T.untilText(p.expires, now));
    const title = p.kind === "outlook" ? olabel(p) : p.title;
    const showRel = opts.rel !== false && p.kind !== "outlook" && r.kind !== "none";
    return `<button type="button" class="tx-item${S.hover === p.id ? " hl" : ""}" data-id="${esc(p.id)}" style="--tx-c:${colorOf(p)}">${swatch(p)}<span>`
      + `<span class="tx-kind k-${p.kind}">${KIND_WORD[p.kind]}</span><b>${esc(title)}</b>`
      + `<span class="tx-meta">${esc(when)}</span>`
      + (showRel ? `<span class="tx-rel ${r.kind}">${esc(u ? "Last known: " + relText(p).charAt(0).toLowerCase() + relText(p).slice(1) : relText(p))}</span>` : "")
      + (p.geometrySource === "counties" ? `<span class="tx-meta">${esc(countyText(p))}</span>` : "")
      + (u ? lastKnown(u) : "") + (opts.tag ? `<span class="tx-tag">${esc(opts.tag)}</span>` : "")
      + `</span></button>`;
  }
  /* "20 counties and 3 marine zones"; with gaps, "18 of 20 counties and 3 of 3 marine zones" */
  function zoneCount(z, drawn) {
    const part = (n, d, one, many) => (n ? (drawn ? d + " of " : "") + n + " " + (n === 1 ? one : many) : "");
    return [part(z.counties.listed, z.counties.drawn, "county", "counties"), part((z.zones || {}).listed, (z.zones || {}).drawn, "NWS forecast zone", "NWS forecast zones"), part(z.marine.listed, z.marine.drawn, "marine zone", "marine zones")].filter(Boolean).join(" and ");
  }
  const countyText = (p) => !p.zoneInfo || !p.zoneInfo.counties ? "Area: listed counties and marine zones (shapes loading)" : p.geometryIncomplete ? "Incomplete area: drawn from " + zoneCount(p.zoneInfo, true) : "Area drawn from " + zoneCount(p.zoneInfo, false);
  /* how often what is on now refreshes (only feeds that are loaded) */
  function refreshNote() {
    const on = (Live.mapFeeds && Live.mapFeeds()) || [], parts = [];
    const fast = ["alerts", "md"].filter((k) => on.includes(k)).map((k) => (k === "alerts" ? "warnings" : "MDs")), slow = ["spc", "ero", "fire"].some((k) => on.includes(k));
    if (fast.length) parts.push(fast.join(" and ") + " every minute"); if (slow) parts.push("outlooks every 10 minutes"); if (on.includes("nifc")) parts.push("wildfires every 5 minutes");
    if (on.includes("hms") || on.includes("monitors")) parts.push("smoke and air quality every 10 minutes"); if (on.includes("nhc")) parts.push("NHC every 10 minutes");
    if (S.radar && isLive()) parts.push("radar every 5 minutes");
    return parts.length ? ". Refreshes: " + parts.join(", ") : "";
  }
  function sources() {
    const vd = viewDay() || 1;
    const rows = (rainView() ? ["ero" + S.rday] : winterView() ? ["alerts", "wssip"] : fireView() ? ["alerts", "fire" + S.fday, "nifc"] : ["alerts", ...(S.layers.severe ? ["md", "day" + vd, ...(!viewDay() || viewDay() === 1 ? ["reports"] : [])] : []), ...(S.layers.flood ? ["ero" + vd, ...(!viewDay() || viewDay() === 1 ? ["gauges"] : [])] : []), ...(S.layers.fire ? ["nifc"] : []), ...(S.layers.smoke ? ["hms", "aqobs", "aqfcst", ...(FX.NAQFC_ENABLED ? ["naqfc"] : []), ...(isLive() ? ["monitors"] : [])] : []), ...(S.layers.tropical ? ["nhc"] : []), ...(S.layers.aviation && (S.air.length || avProducts().length) ? ["awc"] : []), ...(enOn() ? ["enroute"] : []), ...(S.layers.aviation && (S.air.length || S.route) ? ["faa"] : [])]).filter((k) => data.sources[k] && data.state[k] && data.state[k].kind !== "off").map((k) => {
      const off = k === "gauges" && isLive() && S.gauges === "off";
      const s = off ? { kind: "off", text: "Not loaded · River gauges are off in Layers" } : data.state[k] || { kind: "unavailable", text: "Not loaded" }, src = data.sources[k] || {};
      const right = s.kind === "na" ? "Not part of this archived sample" : isArchive() ? "Archived official messages, replayed" : k === "md" && src.via === "service" && s.kind !== "stale" ? "Checked " + t(src.lastOk) + " via NOAA map service" + (s.kind === "empty" ? " · none active" : "") : s.kind === "off" ? s.text : s.kind === "loading" ? "Loading…" : s.kind === "unavailable" ? "Not responding · status unknown" : s.expired ? "Checked " + t(src.lastOk) + " · valid time ended " + t(s.expired) + " · risk unknown" : s.kind === "stale" ? "Last confirmed " + t(src.lastOk) : "Checked " + t(src.lastOk) + (k.startsWith("day") ? (src.outlook === "expired" ? " · expired, awaiting next issuance" : "") : s.kind === "empty" ? " · none active" : "");
      const name = official() && s.kind !== "na" ? `<a href="${esc(SRC_LINK[k])}" target="_blank" rel="noopener">${esc(SRC_NAME[k])}</a>` : esc(SRC_NAME[k]);
      return `<div class="px-src ${s.kind}"${src.error ? ` title="${esc(src.error)}"` : ""}><span><b>${name}</b></span><span>${esc(right)}</span></div>`;
    }).join("");
    const foot = isArchive() ? `Archived sample: ${esc(data.archive ? data.archive.label : "")}. Official messages replayed through the same adapter the live preview uses; the clock is set to the message time. Not a live observation. Times in ${esc(tzName(venue.tz))}.` : isLive() ? `Live official feeds, fetched by your browser${refreshNote()}. Times in ${esc(tzName(venue.tz))}${venue.tzApprox ? " (approximate: the venue's time zone couldn't be looked up)" : ""}. A failed refresh never clears a product.` : `Demo clock ${esc(t(data.clock, true))}. A failed refresh never clears a product.`;
    return `<div class="px-sources" aria-label="Source status">${rows}${radarRow()}<div class="lg-note">${foot}</div></div>`;
  }
  /* the one status spot (top of the side panel): when the data was last updated, and which sources are not responding */
  function renderStatus() {
    const sum = $("txStatusSum"); if (!sum || !data) return;
    const bad = Object.keys(data.state).filter((k) => data.state[k] && ["stale", "unavailable"].includes(data.state[k].kind) && SRC_NAME[k]);
    const names = bad.map((k) => SRC_NAME[k].replace(/\s*\(.*\)$/, "")), say = names.length > 2 ? names.slice(0, 2).join(", ") + " +" + (names.length - 2) + " more" : names.join(" and ");
    const when = isLive() ? (data.sources.alerts && data.sources.alerts.lastOk ? "Updated " + t(data.sources.alerts.lastOk) : data.loading ? "Loading official feeds…" : "Updated " + t(data.clock)) : isArchive() ? "Archived sample, replayed" : "Demo data (fictional)";
    sum.innerHTML = (bad.length ? `<span class="tx-st-bad"><span aria-hidden="true">\u26A0\uFE0E</span> ${esc(say)} not responding</span>` : "") + `<span class="tx-st-when">${esc(when)}</span>`;
    $("txStatus").classList.toggle("bad", !!bad.length); sum.title = bad.length ? names.join(", ") + " not responding" : when;
    $("txStatusSrc").innerHTML = (isLive() ? `<p class="lg-note">Branch preview of official NWS and SPC feeds. Not for operational decisions.</p>` : "") + sources();
  }
  function notices() {
    const out = [];
    for (const k of ["alerts", "md"]) {
      const s = data.state[k];
      if (s.kind === "unavailable") out.push(`<div class="px-notice"><b>${esc(SRC_NAME[k])}: status unknown.</b> The source has not responded since this page opened, so we can't say whether any are active. Other sources are still shown.</div>`);
      else if (s.kind === "stale") out.push(`<div class="px-notice"><b>${esc(SRC_NAME[k])}: last confirmed ${esc(t(data.sources[k].lastOk))}.</b> The source is not responding. Products from the last good check stay on the map as "last known" until their published expiration.</div>`);
    }
    for (const p of data.ended || []) { const r = rel(p); if (!["covers", "near"].includes(r.kind)) continue;
      out.push(`<div class="px-notice info"><b>${esc(p.title)} ${p.endedBy === "cancelled" ? "cancelled by NWS" : p.endedBy === "no longer listed" ? "no longer listed by NWS" : p.endedBy === "upgraded" ? "replaced by a new product" : "ended"} at ${esc(t(p.ended || p.expires))}.</b> It ${r.kind === "covers" ? "covered" : "was near"} the venue.</div>`); }
    for (const o of [1, 2]) if (data.sources["day" + o].outlook === "expired") out.push(`<div class="px-notice"><b>SPC Day ${o} outlook expired at ${esc(t(data.sources["day" + o].validEnd))}.</b> It is no longer drawn; waiting for SPC's next issuance.</div>`);
    for (const p of lapsed()) out.push(`<div class="px-notice"><b>${esc(p.title)} reached its published expiration (${esc(tEnd(p.expires))}).</b> It is no longer shown as active. We could not confirm it with NWS after ${esc(t(data.sources[SRC_OF(p)].lastOk))}, so current status, including any new warning, is unknown.</div>`);
    return out.join("");
  }

  /* Venue status lines, most urgent first: what is in effect AT the venue, then warnings nearby (with distance,
     direction and an explicit "the venue is outside"). MDs are mentioned, never presented as in effect. */
  function statusLines() {
    const covers = venueCovers(), near = venueNear().filter((p) => p.kind === "warning"), lines = [];
    for (const p of covers.filter((x) => ["warning", "watch", "advisory", "statement"].includes(x.kind))) {
      const u = unconfirmed(p);
      lines.push({ p, at: true, head: u ? `Last known: ${p.event} at the venue` : `${p.event} in effect at the venue`,
        sub: u ? `Last confirmed ${t(u)} · published expiration ${tEnd(p.expires)}` : `Until ${tEnd(p.expires)} · ${T.untilText(p.expires, now)}` });
    }
    for (const p of near) {
      const r = rel(p), u = unconfirmed(p);
      lines.push({ p, at: false, head: `${u ? "Last known: " : ""}${p.event} ${T.distanceText(r.km)} ${r.dir} of the venue`,
        sub: `The venue is outside the warning area · ${u ? "published expiration " : "until "}${tEnd(p.expires)}` });
    }
    return lines;
  }
  function statusHTML(big) {
    const all = statusLines(), lines = all.filter((l) => l.at), nearW = all.filter((l) => !l.at), mds = venueCovers().filter((p) => p.kind === "md");
    const hot = lines.find((l) => l.p.kind === "warning");
    let h = `<div class="px-brief${hot ? " hot" : ""}" data-sec="venue-alerts" style="--tx-c:${hot ? colorOf(hot.p) : "var(--line)"}"><div class="px-where">Alerts at the venue</div>`;
    if (!lines.length) {
      const q = quietText(); h += `<div class="px-big">${esc(q.big)}</div><div class="px-sub">${esc(q.sub)}</div>`;
    }
    if (nearW.length) h += `<a class="px-also px-nearlink" href="#pxNear">${nearW.length} warning${nearW.length > 1 ? "s" : ""} nearby · the venue is outside ${nearW.length > 1 ? "them" : "it"} (below)</a>`;
    lines.forEach((l, i) => {
      const first = i === 0 && big && l.at && l.p.kind === "warning";
      h += `<button type="button" class="px-stat${l.p.kind === "warning" ? " w" : ""}${l.at ? "" : " near"}${first ? " big" : ""}" data-id="${esc(l.p.id)}" style="--tx-c:${colorOf(l.p)}">${swatch(l.p, 26)}<span><span class="px-stat-h">${esc(l.head)}</span><span class="px-stat-s">${esc(l.sub)}</span></span></button>`;
    });
    if (mds.length) h += `<div class="px-also">${mds.map((p) => esc(shortTitle(p)) + ": discussion area includes the venue").join(" · ")}</div>`;
    return h + `</div>`;
  }

  function laterButtons(pt) {
    return `<div class="px-later">` + [1, 2].map((d) => {
      const o = pt ? T.outlookAt(outlooks(d), pt) : T.highestOutlook(outlooks(d));
      const what = o ? `<span class="px-oc" style="background:${OUTLOOK_COLOR[o.category]}"></span>${esc(lastKnownArea("day" + d, T.outlookLabel(o.category)))}` : esc(sayNone("day" + d, "No severe or thunder area", "Severe risk"));
      return `<button type="button" data-view-go="day${d}"><span><b>Day ${d}</b> · ${what}</span><span>${esc(o ? t(o.validStart, true).replace(/,.*$/, "") : "")} →</span></button>`;
    }).join("") + `</div>`;
  }
  function venueStrip() {
    if (!S.pin) return "";
    const l = statusLines()[0];
    const text = l ? `<b>${esc(l.head)}</b> · ${esc(l.sub)}` : esc(quietText().big);
    return `<button type="button" class="px-strip${l && l.p.kind === "warning" ? " hot" : ""}" data-scope-go="venue" style="--tx-c:${l ? colorOf(l.p) : "var(--line)"}"><span class="px-where">At ${esc(venue.name)}</span><span class="px-strip-t">${text}</span><span class="px-strip-go">Venue view →</span></button>`;
  }
  /* only Aviation on: lead with it, and say the other hazards are off (instead of an empty warnings list) */
  const avOnly = () => S.layers.aviation && !["severe", "flood", "winter", "fire", "smoke", "tropical", "coastal"].some((k) => S.layers[k]);
  /* Aviation-only view: lead with what Aviation shows at the venue, part by part, available or not (and why) */
  function avSummary() {
    const d = viewDay(), early = d === 2 || d === 3 || winterView() || fireView() || rainView(), en = enShown(), rp = en.filter((x) => x.kind === "pirep"), ad = en.filter((x) => x.kind !== "pirep"), est = data.state.enroute;
    const ids = S.air.length ? S.air : [...new Set(avProducts().map((x) => x.airport))], awc = data.state.awc;
    const enWhy = () => (early ? "shown on Active now and Day 1 only" : !enOn() ? "off" : !est || est.kind === "loading" ? "loading…" : ["unavailable", "stale"].includes(est.kind) ? "not available (Aviation Weather Center not answering)" : null);
    const mg = (on, st, err, what) => (!on ? "off" : st === "loading" ? "loading…" : st === "ok" ? what : "not available" + (err ? ": " + err : ""));
    const rows = [
      ["Airport weather", !S.av.apt ? "off" : !ids.length ? "no airports on this map (they come from an event's airports or a shared link)" : awc && ["unavailable", "stale"].includes(awc.kind) ? ids.join(", ") + ": not confirmed (Aviation Weather Center not answering)" : ids.join(", ") + ": METAR and TAF"],
      ["Pilot reports", !S.av.pireps ? "off" : enWhy() || (S.en.at ? "past observations: shown at Now only" : "National: " + rp.length + " in the last " + S.en.age + " h (" + rp.filter((x) => x.rank >= 2).length + " moderate or worse)")],
      ["Advisories", !S.av.adv ? "off" : enWhy() || "National: " + ad.length + " in effect" + (S.en.at ? " at +" + S.en.at + " h" : " now")],
      ["Turbulence guidance", mg(S.gtg.on, gtg.state, gtg.error, gtg.dec ? GT.levelLabel(gtgHeight().ft) + ", valid " + t(gtg.dec.validTime) : "")],
      ["Icing guidance", mg(S.ifi.on, ifi.state, ifi.reason, ifi.dec ? IF.levelLabel(S.gtg.ft) + ", valid " + t(ifi.dec.validTime) : "")],
    ];
    /* the venue's own part (its airports' weather) apart from the national counts, so these never read as the venue's */
    const nat = [S.av.pireps && enOn() && !early ? (enWhy() ? "pilot reports " + enWhy().replace(/…$/, "") : rp.length + " pilot report" + (rp.length === 1 ? "" : "s")) : null, S.av.adv && enOn() && !early ? (enWhy() ? "advisories " + enWhy().replace(/…$/, "") : ad.length + " advisor" + (ad.length === 1 ? "y" : "ies")) : null].filter(Boolean);
    const head = "Aviation at " + venue.name, n = [ids.length && S.av.apt ? "airport weather: " + ids.join(", ") : null, nat.length ? "National · " + nat.join(" · ") : null, S.gtg.on ? "turbulence " + (gtg.state === "ok" ? "on" : gtg.state) : null, S.ifi.on ? "icing " + (ifi.state === "ok" ? "on" : ifi.state) : null].filter(Boolean);
    return { head, sub: n.join(" · ") || "nothing turned on yet: choose in Aviation shows", rows };
  }
  function avSummaryCard() {
    const a = avSummary(), un = (v) => /^(off|loading|not |no airports|shown on|past obs)/.test(v);
    return `<div class="px-status av-status" data-av-summary><div class="px-status-l">${esc(viewName())} · ${esc(S.scope === "venue" ? "venue" : "national map")}</div><div class="px-status-h">${esc(a.head)}</div><dl class="px-rows av-rows">${a.rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd class="${un(v) ? "av-un" : ""}">${esc(v)}</dd>`).join("")}</dl></div>`;
  }
  const avOnlyNote = () => `<div class="px-h">Other hazards</div><p class="px-empty">Only Aviation is on. Turn on warnings and other hazards in Layers.</p>`;
  /* the national grouping only changes when the active products (or their drawn outlines) change: reuse it between redraws */
  let groupMemo = { key: null, groups: null }; const pairCache = new Map();
  function groupsNow() {
    const list = active(), key = list.map((p) => p.id + "|" + (p.updated || p.issued || "") + "|" + (p.geometry ? p.geometry.type + (p.geometry.coordinates || []).length + ":" + ((p.geometry.coordinates || [])[0] || []).length + (p.geometryIncomplete ? "i" : "") : 0)).join(",");
    if (groupMemo.key !== key) { if (pairCache.size > 400000) pairCache.clear(); groupMemo = { key, groups: T.group(list, PLACES, pairCache) }; }
    return groupMemo.groups;
  }
  /* storm reports in the last 24 h: near the venue (within 25 mi), and a national count */
  const reportsShown = () => !S.layers.severe || viewDay() > 1 || winterView() || fireView() || rainView() ? [] : data.products.filter((p) => p.kind === "lsr");
  function reportsSection(venueOnly) {
    const all = reportsShown(); if (!all.length && !(S.layers.severe && data.state.reports)) return "";
    const st = data.state.reports, by = (k) => all.filter((p) => p.type === k).length;
    if (venueOnly) { const near = all.map((p) => ({ p, d: T.pointDistance([venue.lon, venue.lat], p.point) })).filter((x) => T.miles(x.d.km) <= 25).sort((a, b) => (a.p.observed < b.p.observed ? 1 : -1));
      if (!near.length) return ""; return `<div class="px-h" data-reports="venue"><span>Storm reports within 25 mi · last 24 h</span><span>${near.length}</span></div>` + near.slice(0, 6).map((x) => spotItem(x.p)).join(""); }
    if (!all.length) return st && ["current", "empty"].includes(st.kind) ? `<div class="px-h" data-reports="national"><span>Storm reports · last 24 h</span><span>none</span></div>` : "";
    const top = all.slice().sort((a, b) => ({ tornado: 0, hail: 1, wind: 2 }[a.type] - { tornado: 0, hail: 1, wind: 2 }[b.type]) || (b.magnitude || 0) - (a.magnitude || 0)).slice(0, 4);
    return `<div class="px-h" data-reports="national"><span>Storm reports · last 24 h</span><span>${by("tornado")} tornado · ${by("wind")} wind · ${by("hail")} hail</span></div>` + top.map(spotItem).join("");
  }
  function nationalActive() {
    if (avOnly()) return avSummaryCard() + notices() + avControls() + airportsSection() + enrouteSection() + avOnlyNote();
    const groups = groupsNow();
    let h = venueStrip() + notices() + mapListEntry() + `<div class="px-h"><span>Most urgent now</span><span>${groups.reduce((n, g) => n + g.items.length, 0)} active</span></div>`;
    if (!groups.length) h += `<p class="px-empty">${!srcOn("alerts") ? "The layers on now don't include NWS warnings and watches." : activeKnown() ? "No active " + alertWords() + " warnings, watches or advisories" + (srcOn("md") ? ", and no SPC Mesoscale Discussions," : "") + " in the U.S." : (known("alerts") ? "No active " + alertWords() + " warnings, watches or advisories in the U.S. (NWS checked " + esc(t(data.sources.alerts.lastOk)) + "). SPC Mesoscale Discussion status is unknown." : "None in the data we have, but NWS warnings and watches are not confirmed (see below).")}</p><p class="lg-note">${esc(SCOPE_NOTE)}</p>`;
    for (const g of groups) {
      const gp = g.lead.label || g.centre, o = gp ? T.outlookAt(outlooks(1), gp) : null; // zone-based alerts have no location until their zone shapes load
      const counts = ["warning", "watch", "md"].map((k) => [k, g.items.filter((p) => p.kind === k).length]).filter(([, n]) => n).map(([k, n]) => n + " " + ({ warning: "warning", watch: "watch", md: "MD" }[k]) + (n > 1 ? (k === "watch" ? "es" : "s") : "")).join(" · ");
      h += `<div class="px-group"><div class="px-group-h">${esc(g.name)}<span>${esc(counts)}</span></div>${g.items.map((p) => item(p, { rel: false })).join("")}${o ? `<div class="px-group-f">Inside the Day 1 ${esc(T.outlookLabel(o.category).toLowerCase())} area</div>` : ""}</div>`;
    }
    h += reportsSection(false) + (S.layers.aviation ? avControls() : "") + airportsSection() + enrouteSection() + tropicsSection();
    if (S.layers.smoke) { const bad = monitorsShown().filter((p) => FX.AQI_CAT_ORDER.indexOf(p.category) >= 2).sort((a, b) => b.aqi - a.aqi); h += `<div class="px-h"><span>Air quality now · AirNow</span><span>${bad.length} monitor${bad.length === 1 ? "" : "s"} at USG or worse</span></div>` + (bad.length ? bad.slice(0, 5).map((p) => aqItem(p, null)).join("") : `<p class="px-empty">${data.state.monitors && ["current", "empty"].includes(data.state.monitors.kind) ? "No U.S. monitor at Unhealthy for Sensitive Groups or worse in the last 3 hours." : "AirNow monitors not confirmed."}</p>`) + `<p class="lg-note">${hmsShown().length} smoke areas in NOAA's satellite analysis (last 24 h). Satellite smoke is overhead smoke, not a ground reading.</p>`; }
    if (S.layers.fire) { const wf = incidents().filter((p) => p.category !== "RX"); if (wf.length) h += `<div class="px-h"><span>Largest active wildfires · NIFC</span><span>${wf.length} current</span></div>` + wf.slice().sort((a, b) => (b.acres || 0) - (a.acres || 0)).slice(0, 5).map((p) => incItem(p, null)).join(""); }
    h += `<div class="px-h">Forecast for later</div>` + laterButtons(null);
    return h;
  }
  /* the venue, named once at the top of the panel (its name only: no street address) */
  const venueHead = () => `<div class="px-venue" data-sec="venue"><span class="px-venue-k">Venue</span><b>${esc(venue.name)}</b></div>`;
  /* on-site SPC and WPC answers for today (Day 1), each with its valid time and official link; never "none" from an unconfirmed source */
  function siteSection() {
    const pt = [venue.lon, venue.lat], rows = [];
    const row = (k, what, val, color, when, sec) => `<div class="px-site" data-sec="${sec}"><span class="px-site-sw" style="background:${color || "transparent"};border-color:${color ? "transparent" : "var(--line)"}"></span><span class="px-site-k">${official() && SRC_LINK[k] ? `<a href="${esc(SRC_LINK[k])}" target="_blank" rel="noopener">${esc(what)}</a>` : esc(what)}</span><span class="px-site-v">${esc(val)}${when ? `<small>${esc(when)}</small>` : ""}</span></div>`;
    { const o = T.outlookAt(outlooks(1), pt);
      rows.push(row("day1", "SPC Day 1 outlook", o ? lastKnownArea("day1", T.outlookLabel(o.category)) : olUnknown(1) || sayNone("day1", "No severe or thunderstorm area", "Severe risk"), o ? OUTLOOK_COLOR[o.category] : null, o ? "until " + t(o.validEnd, true) : "", "spc")); }
    for (const p of venueCovers().filter((x) => x.kind === "md")) rows.push(row("md", "SPC " + shortTitle(p), "discussion area includes the venue", colorOf(p), p.expires ? "until " + tEnd(p.expires) : "", "spc-md"));
    { const at = eroOut(1).filter((p) => p.geometry && T.contains(p.geometry, pt)).sort((a, b) => FX.ERO_CATS.indexOf(b.category) - FX.ERO_CATS.indexOf(a.category))[0];
      rows.push(row("ero1", "WPC excessive rainfall, Day 1", at ? lastKnownArea("ero1", FX.ERO_NAME[at.category] + " risk (" + (FX.ERO_CATS.indexOf(at.category) + 1) + " of 4)") : sayNone("ero1", "Below Marginal (no area at the venue)", "Excessive rainfall risk"), at ? ERO_COLOR[at.category] : null, at && at.validEnd ? "until " + t(at.validEnd, true) : "", "ero")); }
    return `<div class="px-h">Today at the venue</div>` + rows.join("");
  }
  /* "Show on map" (heads-up#76 7527260230): a one-tap overlay offered beside the local hazard that warrants it, with the reason.
     Nothing loads or draws until it is chosen; at most two at a time; a choice made in Layers stands (nothing is turned on by
     itself). Active flooding at or near the venue: river gauges at flood stage (observed stage at each gauge, never read as
     flooding at the venue). Excessive rainfall forecast at the venue: WPC's outlook for that day, in that day's view. */
  const QUICK = {
    gauges: { on: () => S.layers.flood && S.gauges !== "off", set: (on, day, go) => { if (on) { S.layers.flood = true; if (S.gauges === "off") S.gauges = "flood"; if (go && (viewDay() > 1 || winterView() || fireView())) S.view = "active"; if (go && map && mapLoaded && map.getZoom() < 6 && venue) map.easeTo({ center: [venue.lon, venue.lat], zoom: 7, padding: pad(), duration: 500 }); } else S.gauges = "off"; } },
    /* the rainfall outlook on its own: never turns the Flood layer (or its warnings) on; from Active now it opens Day 1, where it is drawn */
    ero: { on: () => S.show.ero, set: (on, day, go) => { if (on) { S.show.ero = true; if (go && day && viewDay() !== day) S.view = "day" + day; else if (!viewDay() && !winterView() && !fireView()) S.view = "day1"; } else S.show.ero = false; } },
  }; // from Layers (go false) these never change the selected time or the map view; a suggestion's button (go true) opens the time it names
  const quickNote = (k) => {
    if (k === "gauges") return !isLive() ? "Live only: gauges have no archive here" : viewDay() > 1 || winterView() || fireView() ? "Observations: drawn in Active now and Today" : map && mapLoaded && map.getZoom() < 6 ? "Drawn when zoomed in to a region" : null;
    if (k === "ero") return rainView() ? null : winterView() || fireView() || outlookView() || !viewDay() ? "Drawn in the Day 1–3 views and Rainfall · 5 days" : null;
    return null; };
  const FLOOD_NOW = /^(Flash Flood Warning|Flood Warning|Flood Advisory|Flash Flood Statement|Flood Statement)$/;
  function suggestions() {
    if (!venue || !official() || S.scope !== "venue") return [];
    const out = [], d = viewDay(), stale = (k) => (data.state[k] || {}).kind === "stale";
    if (isLive() && !(d > 1) && !winterView() && !fireView()) {
      const fl = active().filter((p) => p.sourceId === "nws-alerts" && FLOOD_NOW.test(p.event || "") && ["covers", "near"].includes(rel(p).kind)).sort((a, b) => (rel(a).kind === "covers" ? 0 : 1) - (rel(b).kind === "covers" ? 0 : 1));
      if (fl.length) { const p = fl[0], r = rel(p), gs = srcStatus("gauges"), on = QUICK.gauges.on();
        out.push({ id: "gauges", on, live: isLive(), label: on ? "River gauges on the map" : "Show river gauges",
          why: (stale(SRC_OF(p)) ? "Last known: " : "") + p.event + (r.kind === "covers" ? " in effect at the venue" : " " + T.distanceText(r.km) + " from the venue") + (fl.length > 1 ? " (and " + (fl.length - 1) + " more flood alert" + (fl.length > 2 ? "s" : "") + " nearby)" : ""),
          note: "River gauges show the observed river stage at each gauge (and NWS forecast crests where issued), not flooding at the venue." + (on && ["stale", "unknown"].includes(gs.status) && gs.note && gs.note !== "not loaded" ? " Gauges: " + gs.note + "." : "") }); }
    }
    if (!winterView() && !fireView()) {
      const days = d ? [d] : [1, 2, 3], pt = [venue.lon, venue.lat];
      for (const day of days) { const k = "ero" + day, st = data.state[k]; if (!st || !["current", "stale"].includes(st.kind)) continue;
        const at = eroOut(day).filter((p) => p.geometry && T.contains(p.geometry, pt)).sort((a, b) => FX.ERO_CATS.indexOf(b.category) - FX.ERO_CATS.indexOf(a.category))[0]; if (!at) continue;
        const on = QUICK.ero.on() && d === day;
        out.push({ id: "ero", day, on, label: on ? "Rainfall outlook on the map" : "Show Day " + day + " rainfall outlook",
          why: (st.kind === "stale" ? "Last known: " : "") + "WPC excessive rainfall, Day " + day + ": " + FX.ERO_NAME[at.category] + " risk (" + (FX.ERO_CATS.indexOf(at.category) + 1) + " of 4) at the venue",
          note: "A forecast risk for " + t(at.validStart, true) + " → " + t(at.validEnd, true) + ", not a warning and not timing within it." });
        break; }
    }
    return out.filter((x) => !(S.suggHide || {})[x.id + (x.day || "")]).slice(0, 2);
  }
  function suggHTML() {
    const list = suggestions(); if (!list.length) return "";
    return `<div class="px-sugg" data-sec="suggest" aria-label="Suggested for the map">` + list.map((x) => `<div class="px-sugg-row" data-sugg-row="${x.id}"><div class="px-sugg-why">${esc(x.why)}<small>${esc(x.note)}</small></div><div class="px-sugg-act">`
      + (x.on ? `<span class="px-sugg-on">On the map</span><button type="button" class="tx-fb" data-sugg-off="${x.id}">Hide</button>`
        : x.id === "gauges" && !x.live ? `<span class="px-sugg-on">Gauges: live only</span>` : `<button type="button" class="tx-fb tx-done" data-sugg="${x.id}" data-sugg-day="${x.day || ""}">${esc(x.label)}</button><button type="button" class="tx-fb" data-sugg-hide="${x.id}${x.day || ""}" aria-label="Not now">Not now</button>`)
      + `</div></div>`).join("") + `</div>`;
  }
  function venueActive() {
    if (avOnly()) return venueHead() + avSummaryCard() + notices() + avControls() + airportsSection() + enrouteSection() + avOnlyNote();
    const list = T.sort(active()), covers = venueCovers(), near = venueNear(), unknown = list.filter((p) => rel(p).kind === "unknown");
    let h = venueHead() + statusHTML(true) + notices() + mapListEntry() + suggHTML();
    { const other = covers.filter((p) => !["warning", "watch", "advisory", "md"].includes(p.kind)); if (other.length) h += other.map((p) => item(p)).join(""); } // statements and other products at the venue
    h += siteSection() + venueFcSection();
    if (!covers.length && !near.length && activeKnown()) h += `<p class="lg-note">${esc(SCOPE_NOTE)}</p>`;
    h += (S.layers.aviation ? avControls() : "") + airportsSection() + enrouteSection() + smokeSection(true) + tropicsSection();
    h += `<div class="px-h">Later at the venue</div>` + laterButtons([venue.lon, venue.lat]);
    /* nearby: at the bottom, behind a disclosure (open when nothing is in effect at the venue) */
    const nearHtml = [near.length ? near.map((p) => item(p)).join("") : "", reportsSection(true)];
    if (S.layers.flood) { const g = data.products.filter((p) => p.kind === "gauge" && p.rank >= 1 && T.miles(T.pointDistance([venue.lon, venue.lat], p.point).km) <= 25); if (g.length) nearHtml.push(`<div class="px-h" data-gauges="venue"><span>River gauges within 25 mi · at or above action stage</span><span>${g.length}</span></div>` + g.sort((a, b) => b.rank - a.rank).slice(0, 6).map(spotItem).join("")); }
    if (S.layers.fire) { const f = nearbyIncidents(); if (f.length) nearHtml.push(`<div class="px-h"><span>Wildfires near the venue · NIFC</span><span>within ${Math.round(T.miles(T.NEAR_KM))} mi</span></div>` + f.map((x) => incItem(x.p, x.r)).join("")); }
    const nearBody = nearHtml.filter(Boolean).join("");
    if (nearBody) h += `<details class="px-near" id="pxNear" data-sec="nearby"${!covers.some((p) => p.kind !== "md") ? " open" : ""}><summary class="px-h"><span>Nearby · the venue is outside these</span><span>${near.length ? near.length + " within " + Math.round(T.miles(T.NEAR_KM)) + " mi" : "reports and gauges"}</span></summary>${nearBody}</details>`;
    if (unknown.length) h += `<div class="px-h">Area not drawn</div>` + unknown.map((p) => item(p)).join("");
    const elsewhere = list.filter((p) => !["covers", "near"].includes(rel(p).kind)).length;
    if (elsewhere) h += `<button type="button" class="px-link px-back" data-scope-go="national">See ${elsewhere} more active elsewhere →</button>`;
    return h;
  }
  /* outlook categories nest: the venue's headline is its highest category; lower ones sit in the details */
  const nestedBelow = (ol, at) => at ? ol.filter((o) => T.OUTLOOK.indexOf(o.category) < T.OUTLOOK.indexOf(at.category) && T.contains(o.geometry, [venue.lon, venue.lat])) : [];
  /* an SPC day with no confirmed answer: never "no risk" (null when the outlook is confirmed) */
  const olUnknown = (day) => { const st = data.state["day" + day]; if (!st || ["current", "empty", "na"].includes(st.kind) || (st.kind === "stale" && outlooks(day).length)) return null;
    return st.expired ? "Risk unknown · SPC Day " + day + " outlook valid time ended " + t(st.expired) : st.kind === "loading" ? "Loading the SPC Day " + day + " outlook…" : st.kind === "stale" ? "Risk unknown · SPC Day " + day + " outlook last confirmed " + t(data.sources["day" + day].lastOk) : "Risk unknown · SPC Day " + day + " outlook not responding"; };
  function dayPanel(day) {
    const ol = outlooks(day), top = T.highestOutlook(ol), st = data.state["day" + day], unk = olUnknown(day);
    const at = T.outlookAt(ol, [venue.lon, venue.lat]), lower = nestedBelow(ol, at);
    let h = "";
    const sev = S.layers.severe;
    h += suggHTML();
    if (S.scope === "venue" && sev) {
      h += `<div class="px-brief"><div class="px-where">Day ${day} at ${esc(venue.name)} · highest SPC category</div><div class="px-big">${at ? esc(lastKnownArea("day" + day, T.outlookLabel(at.category))) : unk ? esc(unk) : esc(sayNone("day" + day, "No severe risk area", "Severe risk"))}</div>`
        + `<div class="px-sub">${top ? "Valid " + esc(t(top.validStart, true)) + " → " + esc(t(top.validEnd, true)) : ""}</div>`;
      if (lower.length) h += `<div class="px-also">The venue is also inside the surrounding lower areas (${lower.map((o) => esc(T.OUTLOOK_NAME[o.category].toLowerCase())).join(", ")}). Details below.</div>`;
      if (S.model) {
        const m = modelAtVenue(day), hz = S.hazard === "wind" ? "severe wind" : S.hazard === "hail" ? "severe hail" : "tornado";
        h += m.reason ? `<div class="px-also">Our research model: ${esc(m.reason)}</div>`
          : `<div class="px-also">Our research model, ${esc(hz)} within 25 mi: <b style="color:var(--text)">${m.none ? "no guidance here (outside its coverage)" : m.p < 0.001 ? "below 0.1%" : (m.p * 100).toFixed(m.p < 0.1 ? 1 : 0) + "%"}</b> · experimental${m.f.demo ? ", demo values" : ""}${m.f.run ? `<br>Model window ${esc(t(m.f.run.valid_start, true))} → ${esc(t(m.f.run.valid_end, true))} · run ${esc(T.fmtZ(m.f.run.model_init_time))} · ${esc(m.f.version || "")}` : ""}</div>`;
      }
      h += `</div>`;
    } else if (S.scope !== "venue") {
      h += venueStrip();
      if (sev) h += `<div class="px-brief"><div class="px-where">Day ${day} · national</div><div class="px-big">${top ? "Highest: " + esc(T.OUTLOOK_NAME[top.category]) : unk ? esc(unk) : "No severe risk"}</div><div class="px-sub">${top && T.OUTLOOK_LEVEL[top.category] ? esc(T.outlookLabel(top.category)) + " · " + esc(T.placeName(top.label, PLACES)) : top ? "General thunderstorms only" : ""}</div></div>`;
    }
    if (sev) h += outlookNotice("day" + day);
    const sorted = ol.slice().sort((a, b) => T.OUTLOOK.indexOf(b.category) - T.OUTLOOK.indexOf(a.category));
    if (S.layers.flood) {
      const eo = eroOut(day), eat = T.outlookAt(eo, [venue.lon, venue.lat]), es = data.state["ero" + day];
      h += `<div class="px-h"><span>Excessive rainfall · WPC</span><span>${eo[0] ? "issued " + esc(T.fmtZ(eo[0].issued)) : ""}</span></div>`;
      if (S.scope === "venue") h += `<p class="px-empty" style="padding-top:0">${eat ? `At the venue: <b style="color:var(--text)">${esc(olabel(eat))}</b> for the period ${esc(t(eat.validStart, true))} → ${esc(t(eat.validEnd, true))}. A risk for the whole period, not timing within it.` : es && ["current", "empty"].includes(es.kind) ? "No excessive rainfall area at the venue." : "Not confirmed: the WPC source is unavailable or its answer could not be confirmed."}</p>`;
      h += eo.length ? eo.slice().sort((a, b) => FX.ERO_CATS.indexOf(b.category) - FX.ERO_CATS.indexOf(a.category)).map((p) => item(p, { tag: S.scope === "venue" && eat && p.id === eat.id ? "Highest category at the venue" : "" })).join("") : `<p class="px-empty">${es && es.kind === "empty" ? "No excessive rainfall areas." : es && es.kind === "current" ? "" : "WPC outlook not confirmed (see sources below)."}</p>`;
      if (sev) h += `<div class="px-h">Severe storms · SPC</div>`;
    }
    if (sev) h += `<div class="px-h">Outlook areas</div>` + (sorted.length ? sorted.map((p) => item(p, { tag: S.scope === "venue" && at && p.id === at.id ? "Highest category at the venue" : "" })).join("") : `<p class="px-empty">${unk ? esc(unk) + "." : "No outlook areas."}</p>`);
    const actW = active().filter((p) => p.kind === "warning");
    if (actW.length) h += `<div class="px-h">Active now</div><button type="button" class="tx-item" data-view-go="active" style="--tx-c:${colorOf(actW[0])}">${swatch(actW[0])}<span><b>${actW.length} active warning${actW.length > 1 ? "s" : ""}</b><span class="tx-meta">${day === 1 ? "Shown as dashed outlines, labelled Active now · " : `Not drawn on the Day ${day} map · `}open Active now →</span></span></button>`;
    h += `<a class="px-link" href="severe.html#severe-daily">Open the regional Severe viewer →</a>`;
    return h;
  }
  /* At this spot: a row for each kind, with the facts that kind has (not an expiration it doesn't have) */
  function spotItem(p) {
    if (["sigmet", "gairmet", "cwa"].includes(p.kind)) return advItem(p);
    if (p.kind === "pirep") return pirepItem(p);
    const row = (kind, title, meta) => `<button type="button" class="tx-item" data-id="${esc(p.id)}" style="--tx-c:${colorOf(p)}">${swatch(p)}<span><span class="tx-kind">${esc(kind)}</span><b>${esc(title)}</b><span class="tx-meta">${esc(meta)}</span></span></button>`;
    if (p.kind === "incident") return row(p.category === "RX" ? "PRESCRIBED FIRE" : "WILDFIRE", p.name || p.title, incFacts(p));
    if (p.kind === "gauge") return row("RIVER GAUGE", p.name, (FX.GAUGE_WORD[p.category] || p.category) + (p.obs && p.obs.value != null ? " · " + p.obs.value + " " + p.obs.unit + " now" : ""));
    if (p.kind === "lsr") return row("STORM REPORT", p.title, t(p.observed, true) + (p.comments ? " · " + p.comments.slice(0, 80) + (p.comments.length > 80 ? "…" : "") : ""));
    if (p.kind === "smoke") return row("SATELLITE SMOKE", (p.category || "") + " smoke detected", "Observed " + t(p.obsStart) + " → " + t(p.obsEnd) + (p.satellite ? " · " + p.satellite : ""));
    if (p.kind === "aqobs") return row("AIR QUALITY", p.site || "AirNow monitor", "AQI " + p.aqi + " · " + (p.category || "") + " · observed " + t(p.observed) + " · preliminary");
    if (p.kind === "metar" || p.kind === "taf") return row(p.kind === "metar" ? "METAR" : "TAF", (p.airport || "") + (p.category ? " · " + p.category : ""), (p.kind === "metar" ? "Observed " : "Issued ") + t(p.observed || p.issued));
    return item(p, { rel: false });
  }
  function spotAreas(pt) {
    const day = viewDay();
    // SPC severe-weather outlooks nest (each category inside the lower ones): only the highest covering the spot, once per day shown
    const spcTop = (d) => { const o = S.layers.severe ? T.outlookAt(outlooks(d), pt) : null; return o ? [o] : []; };
    const areas = day === 2 || day === 3 ? [] : [...(S.layers.smoke ? hmsShown() : []), ...incidents().filter((p) => p.geometry)];
    return T.sort([...(day ? [...spcTop(day), ...(S.layers.flood ? eroOut(day) : [])] : [...active(), ...spcTop(1)]), ...areas].filter((p) => p.geometry && T.contains(p.geometry, pt)));
  }

  /* ---------- Alerts on this map (heads-up#76 7662492329): the NWS warnings, watches, advisories and statements drawn in the
     current view, by full name, with the outline's own swatch, the areas and the expiration. Built from what drawMap drew
     (hazards on in Layers, current only), kept to outlines that reach into the view, one row per alert ID, and recomputed on
     pan/zoom, resize and every redraw. Selecting a row outlines that alert above every other one; a tap on the map still
     lists everything at that spot. A source that is stale or not responding never reads as an empty map. ---------- */
  const WWA = ["warning", "watch", "advisory", "statement"], WWA_ORDER = { warning: 0, watch: 1, advisory: 2, statement: 3 };
  const geoBox = new WeakMap();
  function boxOf(g) {
    let b = geoBox.get(g); if (b) return b; b = [180, 90, -180, -90];
    const walk = (c) => { if (typeof c[0] === "number") { if (c[0] < b[0]) b[0] = c[0]; if (c[1] < b[1]) b[1] = c[1]; if (c[0] > b[2]) b[2] = c[0]; if (c[1] > b[3]) b[3] = c[1]; } else c.forEach(walk); };
    walk(g.coordinates); geoBox.set(g, b); return b;
  }
  /* does an outline reach into the view box [w, s, e, n]? a vertex inside it, an edge crossing it, or the view inside the outline */
  function inView(g, v) {
    const b = boxOf(g);
    if (b[2] < v[0] || b[0] > v[2] || b[3] < v[1] || b[1] > v[3]) return false;
    if (b[0] >= v[0] && b[2] <= v[2] && b[1] >= v[1] && b[3] <= v[3]) return true;
    const rings = g.type === "Polygon" ? g.coordinates : g.type === "MultiPolygon" ? g.coordinates.flat() : [];
    const cross = (a, c) => { // segment against the box (Liang–Barsky)
      let t0 = 0, t1 = 1; const dx = c[0] - a[0], dy = c[1] - a[1];
      for (const [p, q] of [[-dx, a[0] - v[0]], [dx, v[2] - a[0]], [-dy, a[1] - v[1]], [dy, v[3] - a[1]]]) {
        if (p === 0) { if (q < 0) return false; continue; }
        const r = q / p; if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
      }
      return true; };
    for (const r of rings) for (let i = 0; i < r.length; i++) {
      if (r[i][0] >= v[0] && r[i][0] <= v[2] && r[i][1] >= v[1] && r[i][1] <= v[3]) return true;
      if (i && cross(r[i - 1], r[i])) return true;
    }
    return T.contains(g, [(v[0] + v[2]) / 2, (v[1] + v[3]) / 2]);
  }
  /* the part of the map people can see: on a phone, not what sits under the sheet's handle */
  function viewBox() {
    const c = map.getCanvas(), w = c.clientWidth, hh = c.clientHeight, bottom = phone() ? Math.max(40, hh - (($("txHandle") || {}).offsetHeight || 0)) : hh;
    const q = [[0, 0], [w, 0], [0, bottom], [w, bottom]].map((x) => map.unproject(x)), lng = q.map((x) => x.lng), lat = q.map((x) => x.lat);
    return [Math.min(...lng), Math.min(...lat), Math.max(...lng), Math.max(...lat)];
  }
  /* null until the map has drawn; otherwise the alerts in view (deduplicated by ID). Remembers what it showed, for syncMapList. */
  function mapAlerts() {
    if (!map || !ready) return null;
    const v = viewBox(), seen = new Set(), list = drawnAct.filter((p) => WWA.includes(p.kind) && p.geometry && !seen.has(p.id) && seen.add(p.id) && inView(p.geometry, v));
    mapListSig = list.map((p) => p.id).join(",") + "|" + ((data.state.alerts || {}).kind || "") + "|" + S.view + "|" + S.scope;
    return list;
  }
  /* one group per alert type (full name): warnings, then watches, then advisories and statements; within each, the most urgent
     type first (tornado, severe thunderstorm, flash flood…), then types that cover the venue; in a group, the venue's alert first */
  function mapGroups(list) {
    const by = new Map(), covers = (p) => (rel(p).kind === "covers" ? 1 : 0);
    for (const p of list) { const k = p.event || p.title; if (!by.has(k)) by.set(k, []); by.get(k).push(p); }
    return [...by].map(([event, items]) => ({ event, items: items.sort((a, b) => covers(b) - covers(a) || (Date.parse(a.expires) || 0) - (Date.parse(b.expires) || 0)) }))
      .sort((a, b) => WWA_ORDER[a.items[0].kind] - WWA_ORDER[b.items[0].kind] || labelRank(a.items[0]) - labelRank(b.items[0]) || b.items.some(covers) - a.items.some(covers) || a.event.localeCompare(b.event));
  }
  function mapRow(p, named) {
    const u = unconfirmed(p), r = rel(p), area = String(p.area || "").trim();
    const when = p.expires == null ? "Valid time unavailable" : (u ? "Published expiration " : "Until ") + tEnd(p.expires) + (u ? "" : " · " + T.untilText(p.expires, now));
    return `<button type="button" class="tx-item px-maprow${S.hover === p.id ? " hl" : ""}" data-id="${esc(p.id)}" data-maprow style="--tx-c:${colorOf(p)}">${swatch(p)}<span>`
      + (named ? `<b>${esc(p.event || p.title)}</b>` : "")
      + (area ? `<span class="tx-meta px-area">${esc(area.length > 160 ? area.slice(0, 157) + "…" : area)}</span>` : p.geometrySource === "counties" ? `<span class="tx-meta">${esc(countyText(p))}</span>` : "")
      + `<span class="tx-meta">${esc(when)}</span>`
      + (r.kind === "covers" ? `<span class="tx-tag" data-at-venue>${u ? "Last known: covers the venue" : "Covers the venue"}</span>` : "")
      + (u ? lastKnown(u) : "") + `</span></button>`;
  }
  const WWA_WORD = { warning: ["warning", "warnings"], watch: ["watch", "watches"], advisory: ["advisory", "advisories"], statement: ["statement", "statements"] };
  const countWords = (list) => WWA.map((k) => [k, list.filter((p) => p.kind === k).length]).filter(([, n]) => n).map(([k, n]) => n + " " + WWA_WORD[k][n === 1 ? 0 : 1]).join(" · ");
  /* how the alerts source stands, for the list and its chip: never "none" unless NWS answered */
  function mapListState() {
    const s = data.state.alerts || {};
    if (!srcOn("alerts")) return "off";
    if (data.loading || s.kind === "loading") return "loading";
    return ["current", "empty"].includes(s.kind) || (isArchive() && s.kind !== "unavailable" && s.kind !== "stale") ? "ok" : s.kind === "stale" ? "stale" : "unknown";
  }
  function mapListChip() {
    const list = mapAlerts(), st = mapListState();
    if (!list || st === "off" || st === "loading") return "";
    const n = list.length, top = list.slice().sort((a, b) => WWA_ORDER[a.kind] - WWA_ORDER[b.kind] || labelRank(a) - labelRank(b))[0];
    const text = st === "unknown" ? "Alerts on this map: not confirmed" : n ? n + " alert" + (n === 1 ? "" : "s") + " on this map" + (st === "stale" ? " (last known)" : "") : st === "stale" ? "Alerts on this map: last known none" : "No alerts drawn in this view";
    return `<button type="button" class="tx-chip tx-maplist${st === "ok" ? "" : " warn"}" data-maplist data-maplist-chip="${n}" aria-label="${esc(text)}. Open the list">${top ? `<span class="k" style="color:${colorOf(top)}">●</span>` : ""}${esc(text)}</button>`;
  }
  /* the entry row in the Active now panels (national and venue) */
  function mapListEntry() {
    const list = mapAlerts(), st = mapListState();
    if (!list || st === "off" || st === "loading" || viewDay() > 1) return "";
    const sub = st === "unknown" ? "Not confirmed: NWS alerts are not responding" : list.length ? countWords(list) + (st === "stale" ? " · last known" : "") : st === "stale" ? "Last known: none drawn in this view" : "None drawn in this view";
    return `<button type="button" class="px-mapentry" data-maplist data-maplist-entry="${list.length}"><span><b>Alerts on this map</b><span class="tx-meta">${esc(sub)}</span></span><span aria-hidden="true">→</span></button>`;
  }
  function mapListPanel() {
    const list = mapAlerts() || [], st = mapListState(), src = data.sources.alerts || {};
    let h = `<button type="button" class="px-back" data-back>← ${outlookView() ? "Next 7 days" : S.scope === "venue" ? "Venue" : "All threats"}</button>` + venueStrip() + notices();
    h += `<div class="px-h" data-maplist-h><span>Alerts on this map</span><span>${st === "ok" || list.length ? list.length : "?"}</span></div>`;
    if (st === "off") h += `<p class="px-empty" data-maplist-empty="off">NWS warnings, watches and advisories are not on the map: no hazard layer that shows them is on in Layers.</p>`;
    else if (st === "loading") h += `<p class="px-empty" data-maplist-empty="loading">Loading NWS warnings, watches and advisories…</p>`;
    else if (!list.length) h += st === "ok" ? `<p class="px-empty" data-maplist-empty="fresh">No NWS warnings, watches or advisories are drawn in this map view${src.lastOk && !isArchive() ? " (NWS checked " + esc(t(src.lastOk)) + ")" : ""}. Pan or zoom out to see others; only the hazards on in Layers are drawn.</p>`
      : `<p class="px-empty" data-maplist-empty="${st}">${st === "stale" ? "None were drawn here at the last good check (" + esc(t(src.lastOk)) + ")." : "Can't say what is in effect here."} The NWS alerts source is not responding, so this is not an all-clear.</p>`;
    else for (const g of mapGroups(list)) {
      if (g.items.length === 1) { h += mapRow(g.items[0], true); continue; }
      const open = g.items.length <= 4 || g.items.some((p) => rel(p).kind === "covers");
      h += `<details class="px-mapgrp" data-group="${esc(g.event)}"${open ? " open" : ""}><summary style="--tx-c:${colorOf(g.items[0])}">${swatch(g.items[0])}<b>${esc(g.event)}</b><span>${g.items.length}</span></summary>${g.items.map((p) => mapRow(p, false)).join("")}</details>`;
    }
    const off = active().filter((p) => WWA.includes(p.kind) && !shown(p)).length, noGeo = mapActive().filter((p) => WWA.includes(p.kind) && !p.geometry).length;
    h += `<p class="lg-note" data-maplist-note>Outlines that reach into this view, most urgent first: warnings, then watches, then advisories and statements. Select one to outline it on the map (above any area on top of it) and read the NWS text. Tap the map to list everything at one spot.`
      + (viewDay() === 1 ? " In Day 1, only current warnings are drawn." : "")
      + (!S.warn ? " NWS warnings, watches and advisories are hidden on the map for this visit (Warnings hidden chip, or Layers, to show them)." : "")
      + (off ? ` ${off} more active alert${off === 1 ? " is" : "s are"} for hazards that are off in Layers (listed in the panel, not drawn).` : "")
      + (noGeo ? ` ${noGeo} alert${noGeo === 1 ? " has" : "s have"} no outline yet (zone shapes loading).` : "") + `</p>`;
    return h;
  }
  /* after a pan, zoom or resize: refresh the chip, and the panel when what is in view changed */
  function syncMapList() {
    if (!ready) return;
    const before = mapListSig, chip = document.querySelector("[data-maplist-chip]"), html = mapListChip();
    if (chip) { if (html) chip.outerHTML = html; else chip.remove(); } else if (html) $("txChips").insertAdjacentHTML("afterbegin", html);
    if (mapListSig !== before && !S.sel && !S.point && (S.list === "map" || !outlookView())) renderPanel();
    renderLegend(); // the Legend follows the view too
  }
  function pointPanel() {
    const pt = S.point, day = viewDay();
    // SPC severe-weather outlooks nest (each category inside the lower ones): only the highest covering the spot, once per day shown
    const list = spotAreas(pt);
    let h = `<button type="button" class="px-back" data-back>← ${S.scope === "venue" ? "Venue" : "All threats"}</button>`;
    h += `<div class="px-h"><span>At this spot</span><span>${pt[1].toFixed(2)}°, ${pt[0].toFixed(2)}°</span></div>`;
    if (S.ifi.on && ifi.state === "ok") { const a = ifiAt(pt); h += `<p class="lg-note" data-ifi-point>IFI model guidance at ${esc(IF.levelLabel(S.gtg.ft))}, valid ${esc(t(ifi.dec.validTime))}: ${esc(!a || !a.inside ? "outside the IFI grid" : a.text)}.</p>`; }
    if (S.gtg.on && gtg.state === "ok") h += `<p class="lg-note" data-gtg-point>GTG model guidance at ${esc(GT.levelLabel(gtgHeight().ft))}, valid ${esc(t(gtg.dec.validTime))}: ${esc(gtgWord(gtgAt(pt)))}.</p>`;
    const under = (S.pointHits || []).map(byId).filter(Boolean), seen = new Set(under.map((p) => p.id)), rest = list.filter((p) => !seen.has(p.id));
    if (under.length) h += `<div class="px-h" data-spot="under"><span>Under your ${phone() ? "tap" : "click"}</span><span>${under.length}</span></div>` + under.map(spotItem).join("");
    if (under.length && rest.length) h += `<div class="px-h"><span>Areas covering this spot</span><span>${rest.length}</span></div>`;
    h += rest.length ? rest.map(spotItem).join("") : under.length ? "" : `<p class="px-empty">No ${day ? "Day " + day + " outlook area" : "active product or Day 1 outlook area"} covers this spot.</p>`;
    return h;
  }
  function outlookVenueText(p) {
    if (/^spcfire-/.test(p.program || "")) { const a = fireAt(p.day)[p.part]; return !T.contains(p.geometry, [venue.lon, venue.lat]) ? relText(p) : a && a.id === p.id ? "The venue is in this area; it is the highest category there" : "The venue is in a higher category of the same outlook (" + olabel(a) + ")"; }
    const ol = (p.program === "ero" ? eroOut : outlooks)(p.day), at = T.outlookAt(ol, [venue.lon, venue.lat]);
    if (!T.contains(p.geometry, [venue.lon, venue.lat])) return relText(p);
    if (at && at.id === p.id) return "The venue is in this area; it is the highest category there";
    return "The venue is in a higher category of the same outlook (" + olabel(at) + ")";
  }
  const prevAsked = new Set();
  function detail(p) {
    // "what changed" needs the message this update replaced: fetched once, now that someone is reading this alert
    if (isLive() && Live.previousFor && !p.previous && (p.references || []).length && !prevAsked.has(p.id)) { prevAsked.add(p.id); Live.previousFor(p.id); }
    const ch = T.changes(p, (iso) => t(iso)), u = unconfirmed(p);
    const rows = [];
    if (p.hazard) rows.push(["Hazard", esc(p.hazard)]);
    rows.push(["Area", esc(p.kind === "outlook" ? olabel(p) + " area" : p.area)]);
    if (p.geometrySource === "counties") rows.push(["Area shape", esc(countyText(p)) + (p.geometryIncomplete ? "<br>Venue relationship is unknown where counties are missing." : "")]);
    rows.push(["Issued", esc(t(p.issued, true)) + ` <span class="mono" style="color:var(--muted)">${esc(T.fmtZ(p.issued))}</span>`]);
    if (p.updated && p.updated !== p.issued) rows.push(["Updated", esc(t(p.updated, true))]);
    if (p.detailsUnavailable) rows.push(["Details", "Unavailable: SPC's text page could not be reached, so this MD comes from the NOAA map service, which gives its outline" + (p.number ? " and number" : "") + " only. Use the SPC link below for the full discussion."]);
    if (p.kind === "md" && p.expires == null) rows.push(["Valid", "Unavailable"]);
    else if (p.kind === "outlook" || p.kind === "md") rows.push(["Valid", esc(t(p.validStart, true)) + " → " + esc(t(endOf(p), true)) + ` <span class="mono" style="color:var(--muted)">${esc(T.fmtZ(p.validStart))}–${esc(T.fmtZ(endOf(p)))}</span>`]);
    else rows.push([u ? "Published expiration" : "Expires", `<b>${esc(t(p.expires, true))}</b>${u ? "" : " · " + esc(T.untilText(p.expires, now))}`]);
    rows.push(["Venue", `<b>${esc(p.kind === "outlook" ? outlookVenueText(p) : relText(p))}</b> <span style="color:var(--muted)">(${esc(venue.name)})</span>`]);
    if (ch) rows.push(["What changed", `<span style="color:var(--muted)">Since ${esc(t(ch.since))}:</span><ul>${ch.lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`]);
    if (p.viaService) rows.push(["Official bulletin", `<a href="${esc(p.source.url)}" target="_blank" rel="noopener">${p.number ? "SPC Mesoscale Discussion " + p.number : "SPC Mesoscale Discussions page"}</a>`]);
    if (u) rows.push(["Status", `${lastKnown(u)}<br>Shown as last known until its published expiration or a successful refresh.`]);
    rows.push(["Issued by", esc(p.office)]);
    rows.push(["Source", official() ? `<a href="${esc(p.source.url)}" target="_blank" rel="noopener">${esc(p.source.name)}</a>` : esc(p.source.name) + ` <span style="color:var(--muted)">· demo product, no live link</span>`]);
    const bulletin = p.bulletin || (/^spcfire-/.test(p.program || "") ? "SPC Day " + p.day + " Fire Weather Outlook\nNWS Storm Prediction Center" + (p.forecaster ? " · " + p.forecaster : "") + "\nIssued " + T.fmtZ(p.issued) + " · valid " + T.fmtZ(p.validStart) + "–" + T.fmtZ(p.validEnd) + "\n\n" + olabel(p) + ". " + (FX.FIRE_MEANING[p.category] || "") + "\n\nRead SPC's discussion: " + p.source.url : p.program === "ero" ? "WPC Day " + p.day + " Excessive Rainfall Outlook\nNWS Weather Prediction Center\nIssued " + T.fmtZ(p.issued) + " · valid " + T.fmtZ(p.validStart) + "–" + T.fmtZ(p.validEnd) + "\n\n" + olabel(p) + ": " + (p.headline || "") + "\n\nRead WPC's discussion: " + p.source.url : isLive() && p.kind === "outlook" ? "SPC Day " + p.day + " Convective Outlook\nIssued " + T.fmtZ(p.issued) + " · valid " + T.fmtZ(p.validStart) + "–" + T.fmtZ(p.validEnd) + "\n\nRead the forecaster discussion: " + p.source.url : p.kind === "outlook" ? "Day " + p.day + " Convective Outlook\nNWS Storm Prediction Center Norman OK\n\n(DEMO: the outlook discussion text appears here in the beta.)" : p.event + "\n" + p.office + "\n\n(DEMO: the full bulletin text appears here in the beta.)");
    return `<button type="button" class="px-back" data-back>← Back</button>`
      + `<div style="--tx-c:${colorOf(p)}">${swatch(p, 40)} <span class="tx-kind k-${p.kind}">${KIND_WORD[p.kind]}</span></div>`
      + `<div class="px-title">${esc(p.kind === "outlook" ? (p.program === "ero" ? "WPC Day " : "SPC Day ") + p.day + " · " + olabel(p) : p.title)}</div>`
      + (p.headline ? `<p class="px-headline">${esc(p.headline)}</p>` : "")
      + `<dl class="px-rows">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>`
      + (p.viaService ? "" : `<details class="px-bulletin"><summary>${p.kind === "outlook" ? "Read the outlook discussion" : "Read the official bulletin"}</summary><pre>${esc(bulletin)}</pre><div class="lg-note">${official() ? (p.kind === "outlook" ? "Full discussion on the " + (p.program === "ero" ? "WPC" : "SPC") + " page linked above." : "Official text as received from " + (p.kind === "md" ? "SPC" : "NWS") + ".") : esc(Demo.BULLETIN_NOTE)}</div></details>`);
  }
  /* collapsed phone sheet: two lines so a warning's expiration always survives */
  function peek() {
    if (avOnly() && !S.sel && !S.point) { const a = avSummary(); return [a.head, a.sub]; }
    if (!S.pin && !S.sel && !S.point && !viewDay() && !winterView() && !fireView() && !rainView()) { const n = active().length; return ["National map", n ? n + " active · tap for the list" : srcOn("alerts") ? "Nothing active for the layers on" : "Open Layers to add warnings"]; }
    if (S.sel) { const p = byId(S.sel); return p ? [p.kind === "outlook" ? "Day " + p.day + " · " + olabel(p) : p.title, "Tap for details"] : ["", ""]; }
    if (rainView()) { const at = T.outlookAt(eroOut(S.rday), [venue.lon, venue.lat]); return ["Excessive rainfall at " + venue.name + " · WPC Day " + S.rday, at ? lastKnownArea("ero" + S.rday, FX.ERO_NAME[at.category] + " risk (" + (FX.ERO_CATS.indexOf(at.category) + 1) + " of 4)") : eroOut(S.rday).length ? "Below Marginal (no area at the venue)" : eroDayWord(S.rday)]; }
    if (fireView()) { const a = fireAt(S.fday), top = a.windrh || a.dryt; return ["Fire weather at " + venue.name + " · " + FDAY_NAME(S.fday), top ? lastKnownArea("fire" + S.fday, fireCatText(top)) : sayNone("fire" + S.fday, "No fire weather area at the venue", "Fire weather")]; }
    if (winterView()) { const w = curWin(), o = w ? venueWssi().get(w.start) || {} : {}, lv = topLevel(o); return ["Winter outlook at " + venue.name, w ? winShort(w) + " · " + (lv ? pctTxt(o[lv]) + " at least " + (lv === "WWA" ? "winter weather" : WLEVEL_LABEL[lv]) : "under 30% for any level") : "Loading"]; }
    if (viewDay()) { const o = T.outlookAt(outlooks(viewDay()), [venue.lon, venue.lat]); return ["Day " + viewDay() + " at " + venue.name, o ? lastKnownArea("day" + viewDay(), "Highest: " + T.outlookLabel(o.category)) : olUnknown(viewDay()) || sayNone("day" + viewDay(), "No severe risk area", "Severe risk")]; }
    const L = statusLines();
    if (!L.length) { const q = quietText(); return [q.big.replace("at the venue", "at " + venue.name), lapsed().length ? "A warning reached its expiration · NWS status unknown" : !srcOn("alerts") ? "Open Layers to add warnings" : activeKnown() ? "NWS checked " + t(data.sources.alerts.lastOk) : known("alerts") ? "NWS checked " + t(data.sources.alerts.lastOk) + " · MD status unknown" : "NWS warnings not confirmed"]; }
    // line 1: what applies at the venue; line 2: its expiration (always kept); line 3: a nearby warning, if any
    const a = L[0], b = L.find((l, i) => i > 0 && l.p.kind === "warning");
    return [a.head.replace("at the venue", "at " + venue.name), a.sub, b ? b.head + (b.at ? "" : " · venue outside it") : ""];
  }
  function renderPanel() {
    const body = $("txPanelBody"), p = S.sel && byId(S.sel), keep = body.scrollTop, focusId = document.activeElement && body.contains(document.activeElement) && document.activeElement.dataset ? document.activeElement.dataset.id : null;
    if (data.loadError) { body.innerHTML = `<p class="px-empty">Could not load this archived sample (${esc(data.loadError)}).</p>`; return; }
    if (outlookView() && !p && !S.point && S.list !== "map") {
      body.innerHTML = outlookPanel(); document.querySelectorAll("[data-scope]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.scope === S.scope)));
      $("scopeVenue").textContent = "Venue"; $("scopeVenue").title = "Venue: " + venue.name; renderStatus();
      const r = vo.data && OL ? OL.build({ ...vo.data, now: Date.now(), tz: tz(), venue, days: 7 }).headline : null;
      $("txPeek1").textContent = r ? (r.level ? r.text : "Next 7 days: " + r.text.charAt(0).toLowerCase() + r.text.slice(1)) : "Next 7 days at " + venue.name; $("txPeek2").textContent = r && r.level ? r.when + " · " + r.source : vo.state === "loading" ? "Loading…" : "Tap for the day-by-day outlook";
      $("txPeek3").textContent = ""; $("txPeek3").hidden = true; $("txPeek").style.setProperty("--peek-c", r && r.level ? LEVEL_COLOR[r.level] : "transparent"); return;
    }
    if (!anyLayer() && !p && !isLive()) { // nothing selected: the basemap and venue only, and nothing downloaded
      body.innerHTML = `<div class="px-nolayer" data-kind="no-layers"><p class="px-empty"><b>No threat layers selected.</b> Select a layer to see official warnings, outlooks and reports. Nothing is downloaded until you do.</p>`
        + `<div class="px-presets"><button type="button" class="tx-fb tx-done" data-preset="venue">Warnings at my venue</button><button type="button" class="tx-fb" data-preset="all">Everything</button><button type="button" class="tx-fb" data-open-layers>Choose layers</button></div>`
        + `<p class="lg-note">Warnings at my venue: severe storms, flooding, winter, heat and cold, wind and visibility, and coastal warnings and outlooks, centred on ${esc(venue.name)}. Everything: all ${LAYER_KEYS.length} hazards (more to download).</p></div>` + venueFcSection() + (S.radar && isLive() ? `<div class="px-sources">${radarRow()}</div>` : "");
      $("scopeVenue").textContent = "Venue"; $("scopeVenue").setAttribute("aria-label", "Venue: " + venue.name); $("scopeVenue").title = "Venue: " + venue.name;
      document.querySelectorAll("[data-scope]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.scope === S.scope)));
      $("txPeek1").textContent = "No threat layers selected"; $("txPeek2").textContent = "Tap for Warnings at my venue, Everything, or Layers"; $("txPeek3").textContent = ""; $("txPeek3").hidden = true; $("txPeek").style.setProperty("--peek-c", "transparent"); return;
    }
    if (data.loading) { body.innerHTML = `<p class="px-empty">Loading official feeds for the selected layers…</p>`; renderStatus(); $("txPeek1").textContent = "Loading official feeds…"; $("txPeek2").textContent = ""; return; }
    body.innerHTML = (p ? (p.kind === "gauge" ? gaugeDetail(p) : p.kind === "lsr" ? lsrDetail(p) : p.kind === "incident" ? incidentDetail(p) : p.kind === "smoke" || p.kind === "aqobs" ? smokeDetail(p) : p.kind === "tcoutlook" || p.kind === "tctrack" ? nhcDetail(p) : p.kind === "metar" || p.kind === "taf" ? avDetail(p) : ["pirep", "sigmet", "gairmet", "cwa", "faa"].includes(p.kind) ? enDetail(p) : detail(p)) : S.point && !winterView() && !fireView() ? pointPanel() : S.list === "map" ? mapListPanel() : winterView() ? winterPanel() : rainView() ? rainPanel() : fireView() ? firePanel() : viewDay() ? dayPanel(viewDay()) : S.scope === "venue" ? venueActive() : nationalActive());
    if (isLive() && !anyLayer() && !p) body.insertAdjacentHTML("afterbegin", `<div class="px-nolayer" data-kind="no-layers"><p class="px-empty"><b>No hazards on the map.</b> The panel still lists what applies at the venue.</p><div class="px-presets"><button type="button" class="tx-fb tx-done" data-preset="venue">Warnings at my venue</button><button type="button" class="tx-fb" data-preset="all">Everything</button><button type="button" class="tx-fb" data-open-layers>Choose layers</button></div></div>`);
    renderStatus();
    document.querySelectorAll("[data-scope]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.scope === S.scope)));
    $("scopeVenue").textContent = "Venue"; $("scopeVenue").setAttribute("aria-label", "Venue: " + venue.name); $("scopeVenue").title = "Venue: " + venue.name;
    body.scrollTop = keep; if (focusId) { const el = body.querySelector(`[data-id="${CSS.escape(focusId)}"]`); if (el) el.focus({ preventScroll: true }); }
    const [a, b, c] = peek(), L = !S.sel && !viewDay() ? statusLines() : [];
    $("txPeek1").textContent = a; $("txPeek2").textContent = b; $("txPeek3").textContent = c || ""; $("txPeek3").hidden = !c; { const nw = L.find((l, i) => i > 0 && l.p.kind === "warning"); $("txPeek3").style.setProperty("--tx-near", nw ? colorOf(nw.p) : "transparent"); }
    if (rainView()) { const at = T.outlookAt(eroOut(S.rday), [venue.lon, venue.lat]); $("txPeek").style.setProperty("--peek-c", at ? ERO_COLOR[at.category] : "transparent"); return; } // the outlook's own colour, never a warning's
    $("txPeek").style.setProperty("--peek-c", L[0] && L[0].p.kind === "warning" ? colorOf(L[0].p) : L[0] ? colorOf(L[0].p) : "transparent");
  }

  /* ---------- top-of-map: valid time, model control, chips; legend ---------- */
  function renderTop() {
    document.querySelectorAll(".tx-tb").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === S.view)));
    $("txWhenSum").textContent = viewName(); $("txWhenBtn").setAttribute("aria-label", "Time: " + viewName() + ". Open to change");
    syncLayers();
    const day = viewDay();
    document.querySelectorAll('.tx-tb[data-view="winter"]').forEach((b) => { b.hidden = !S.layers.winter; });
    document.querySelectorAll('.tx-tb[data-view="outlook"]').forEach((b) => { b.hidden = !isLive(); }); // the 7-day dashboard is live only
    document.querySelectorAll('.tx-tb[data-view="fire"]').forEach((b) => { b.hidden = !S.layers.fire; });
    if (rainView()) { const o = eroOut(S.rday)[0], src = data.sources["ero" + S.rday] || {}; $("txValid").innerHTML = `<b>Rainfall · WPC Day ${S.rday}</b> · ` + (o ? `${esc(t(o.validStart, true))} → ${esc(t(o.validEnd, true))}<span class="z">${esc(T.fmtZ(o.validStart))}–${esc(T.fmtZ(o.validEnd))} · issued ${esc(T.fmtZ(o.issued))}</span>` : esc(eroDayWord(S.rday))); }
    else if (fireView()) { const o = fireOut(S.fday)[0], src = data.sources["fire" + S.fday]; $("txValid").innerHTML = `<b>Fire · SPC Day ${S.fday}</b> · ${o ? esc(t(o.validStart, true)) + " → " + esc(t(o.validEnd, true)) + `<span class="z">${esc(T.fmtZ(o.validStart))}–${esc(T.fmtZ(o.validEnd))} · issued ${esc(T.fmtZ(o.issued))}</span>` : src && src.validEnd ? "no areas" + (src.phrase ? " (" + esc(src.phrase) + ")" : "") : "no outlook loaded"}`; }
    else if (winterView()) { const w = curWin(); $("txValid").innerHTML = w ? `<b>Winter · WPC WSSI-P</b> · ${esc(winSpan(w))}<span class="z">${esc(T.fmtZ(w.start))}–${esc(T.fmtZ(w.end))}${w.issued ? " · issued " + esc(T.fmtZ(w.issued)) : ""}</span>` : `<b>Winter · WPC WSSI-P</b> · no outlook loaded`; }
    else if (outlookView()) $("txValid").innerHTML = `<b>Next 7 days</b> · at ${esc(venue.name)}${vo.data ? " · updated " + esc(t(vo.data.at, true)) : ""}`;
    else if (!day) $("txValid").innerHTML = ""; // Active now: the time the data was updated is in the status spot
    else {
      const o = outlooks(day)[0] || eroOut(day)[0];
      $("txValid").innerHTML = o ? `<b>Day ${day}</b> · ${esc(t(o.validStart, true))} → ${esc(t(o.validEnd, true))}<span class="z">${esc(T.fmtZ(o.validStart))}–${esc(T.fmtZ(o.validEnd))} · issued ${esc(T.fmtZ(o.issued))}</span>` : `<b>Day ${day}</b> · no outlook loaded`;
    }
    $("txValid").hidden = !$("txValid").innerHTML; $("txModel").hidden = !day || winterView() || fireView() || rainView(); $("modelChk").checked = S.model; $("modelHz").hidden = !S.model;
    document.querySelectorAll(".tx-hb").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.hz === S.hazard)));
    const chips = [];
    const actW = active().filter((p) => p.kind === "warning");
    if (day && actW.length) chips.push(`<button type="button" class="tx-chip" data-view-go="active"><span class="k" style="color:${colorOf(actW[0])}">●</span>${actW.length} active warning${actW.length > 1 ? "s" : ""} · back to Active now</button>`);
    if (!winterView() && !fireView() && !rainView() && !(viewDay() > 1)) { const mc = mapListChip(); if (mc) chips.unshift(mc); }
    if (!S.warn) chips.unshift(`<button type="button" class="tx-chip tx-chip-warn" data-warn-show aria-label="NWS warnings are hidden on the map. Show them">Warnings hidden · <b>Show</b></button>`);
    $("txChips").innerHTML = chips.join("");
    renderLegend();
  }
  function lgLine(p, text, attrs = "") { return `<div class="lg-row"${attrs}>${swatch(p, 28)}<span>${text}</span></div>`; }
  /* does a drawn feature reach into the view box? outlines and areas (partial or enclosing), lines by a vertex, dots by position */
  function lgVis(p, v) {
    const g = p.geometry, inBox = (c) => c && c[0] >= v[0] && c[0] <= v[2] && c[1] >= v[1] && c[1] <= v[3];
    if (g && (g.type === "Polygon" || g.type === "MultiPolygon")) return inView(g, v);
    if (g && g.type === "Point") return inBox(g.coordinates);
    if (g && /LineString/.test(g.type)) { const pts = g.type === "LineString" ? g.coordinates : g.coordinates.flat(); return pts.some(inBox) || inView(g, v); }
    return inBox(p.point);
  }
  /* the swatch exactly as the map draws an alert: Day 1 shows current warnings as dashed outlines without fill */
  function lgAlertSwatch(p, day) {
    if (day !== 1) return swatch(p, 28);
    const c = colorOf(p); return `<svg class="tx-sw" width="28" height="16" aria-hidden="true"><rect x="2" y="2" width="24" height="12" rx="2" fill="none" stroke="${c}" stroke-width="3" stroke-dasharray="5 3"/></svg>`;
  }
  const lgBand = (color, text, title, outline) => `<span class="lg-band"${title ? ` title="${esc(title)}"` : ""}><i style="${outline ? `background:transparent;border:2px solid ${color}` : `background:${color}`}"></i>${text}</span>`;
  /* The Legend keys what is drawn in this view and nothing else (heads-up#76 7678033459): each NWS alert type with its full name
     and its swatch as drawn, once however many counties; then the other layers' keys only for what they draw inside the view. */
  function legendBody() {
    if (!map || !ready) return `<p class="lg-note" data-lg-empty="loading">The legend lists what the map draws once it has loaded.</p>`;
    const v = viewBox(), D = drawnSets, day = D.day || 0, wv = winterView(), fv = fireView(), vis = (list) => (list || []).filter((p) => lgVis(p, v));
    const parts = [];
    /* NWS warnings, watches and advisories in view */
    const st = mapListState(), list = st === "off" ? [] : mapAlerts() || [], src = data.sources.alerts || {};
    let a = "";
    if (list.length) {
      const kinds = WWA.filter((k) => list.some((p) => p.kind === k)), how = { warning: day === 1 ? "dashed outline: current warning" : "solid, filled: warning", watch: "dashed: watch", advisory: "thin outline: advisory", statement: "thin outline: statement" };
      a += mapGroups(list).map((g) => { const p = g.items[0], n = g.items.length, at = g.items.some((x) => rel(x).kind === "covers"), code = S.show.labels && alertCode(p) ? `<b class="lg-code1" style="background:${colorOf(p)};color:${NC.ink(colorOf(p))}">${esc(alertCode(p))}</b>` : "";
        return `<button type="button" class="lg-row lg-alert${S.pickEvent === g.event ? " lg-on" : ""}" data-lg-event="${esc(g.event)}"${S.pickEvent === g.event ? ' aria-pressed="true"' : ""}${n === 1 ? ` data-id="${esc(p.id)}"` : ""} style="--tx-c:${colorOf(p)}" aria-label="${esc(g.event + (n > 1 ? ", " + n + " areas" : "") + (at ? ", covers the venue" : "") + ". Open")}">${lgAlertSwatch(p, day)}${code}<span>${esc(g.event)}${n > 1 ? ` <small>×${n}</small>` : ""}${at ? ` <small class="lg-at">· venue</small>` : ""}${unconfirmed(p) ? ` <small>· last known</small>` : ""}</span></button>`; }).join("");
      if (kinds.length > 1 || day === 1) a += `<div class="lg-note">${kinds.map((k) => how[k]).join(" · ")}</div>`;
    }
    const status = st === "loading" ? "Loading NWS alerts…" : st === "unknown" ? "NWS alerts not confirmed: not responding, so this is not an all-clear." : st === "stale" ? "NWS alerts: last known" + (src.lastOk ? " (" + t(src.lastOk) + ")" : "") + "." : "";
    if (a || status) parts.push(`<div data-lg-group="alerts"><div class="lg-h">NWS alerts in view</div>${a}${status ? `<div class="lg-note" data-lg-status="${st}">${esc(status)}</div>` : ""}</div>`);
    /* SPC Mesoscale Discussions drawn in view */
    const md = drawnAct.filter((p) => p.kind === "md" && p.geometry && inView(p.geometry, v));
    if (md.length) parts.push(`<div data-lg-group="md">${lgLine(md[0], `SPC Mesoscale Discussion${md.length > 1 ? ` <small>×${md.length}</small>` : ""} · dotted`)}</div>`);
    /* SPC outlook categories present in view */
    const ol = vis(D.ol), olCats = T.OUTLOOK.filter((c) => ol.some((p) => p.category === c));
    if (olCats.length) parts.push(`<div data-lg-group="spc"><div class="lg-h">SPC Day ${day || 1} outlook${day ? "" : " · outlines"}</div><div class="lg-bands">${olCats.map((c) => lgBand(OUTLOOK_COLOR[c], c + (T.OUTLOOK_LEVEL[c] ? `<small>${T.OUTLOOK_LEVEL[c]}</small>` : ""), T.outlookLabel(c), !D.olFilled)).join("")}</div>${olCats.includes("TSTM") ? `<div class="lg-note">TSTM: thunderstorms, no severe risk</div>` : ""}</div>`);
    const el = vis(D.el), eroCats = FX.ERO_CATS.filter((c) => el.some((p) => p.category === c));
    if (eroCats.length) parts.push(`<div data-lg-group="ero"><div class="lg-h">WPC excessive rainfall · Day ${D.eroDay || day}</div><div class="lg-bands">${eroCats.map((c) => lgBand(ERO_COLOR[c], c + `<small>${FX.ERO_CATS.indexOf(c) + 1}</small>`, FX.ERO_NAME[c])).join("")}</div></div>`);
    /* fire: outlook categories, incidents in view, and the two fire filters while the layer is on */
    const fo = vis(D.fo), foCats = (S.fday >= 3 ? ["P40", "P70"] : ["ELEV", "CRIT", "EXTM", "IDRT", "SDRT"]).filter((c) => fo.some((p) => p.category === c)), inc = vis(D.inc);
    if (S.layers.fire && !wv) parts.push(`<div data-lg-group="fire">${fv || inc.length ? `<div class="lg-h">Fire</div>` : ""}${foCats.length ? `<div class="lg-bands">${foCats.map((c) => lgBand(FIRE_COLOR[c], c === "P40" ? "40%" : c === "P70" ? "70%" : c, FX.FIRE_NAME[c])).join("")}</div>` : ""}${inc.some((p) => p.category !== "RX") ? lgLine(inc.find((p) => p.category !== "RX"), "Wildfire (NIFC): perimeter or dot sized by acres") : ""}${inc.some((p) => p.category === "RX") ? lgLine(inc.find((p) => p.category === "RX"), "Prescribed fire") : ""}<label class="lg-toggle"><input type="checkbox" id="rxChk"${S.rx ? " checked" : ""}> Prescribed fires</label><label class="lg-toggle"><input type="checkbox" id="ctnChk"${S.ctn ? " checked" : ""}> Fully contained fires</label></div>`);
    /* winter outlook probabilities present in view */
    const wa = vis(D.wa), wp = WSSI_PROBS.filter((x) => wa.some((p) => wssiColor(p.prob) === WSSI_COLOR[x]));
    if (wv && wp.length) parts.push(`<div data-lg-group="wssi"><div class="lg-h">WPC WSSI-P · chance of at least ${esc(S.wlevel === "WWA" ? "winter weather" : WLEVEL_LABEL[S.wlevel])}</div><div class="lg-bands">${wp.map((x) => lgBand(WSSI_COLOR[x], x + "%")).join("")}</div></div>`);
    /* tropical: NHC cone, track, outlook areas in view */
    const ns = vis(D.ns), two = ns.filter((p) => p.kind === "tcoutlook"), twoCats = Object.keys(TWO_COLOR).filter((k) => two.some((p) => colorOf(p) === TWO_COLOR[k]));
    const tr = (ns.some((p) => p.part === "cone") ? `<div class="lg-row"><svg width="28" height="16" aria-hidden="true"><rect x="2" y="2" width="24" height="12" fill="#f2f2f2" fill-opacity=".2" stroke="${light() ? "#333" : "#f2f2f2"}"/></svg><span>NHC forecast cone: likely path of the center, not the impact area</span></div>` : "")
      + (ns.some((p) => p.part === "track") ? `<div class="lg-row"><svg width="28" height="10" aria-hidden="true"><line x1="1" y1="5" x2="27" y2="5" stroke="currentColor" stroke-width="2"/></svg><span>NHC forecast track</span></div>` : "")
      + (twoCats.length ? `<div class="lg-bands">${twoCats.map((k) => lgBand(TWO_COLOR[k], k)).join("")}</div><div class="lg-note">NHC chance of formation (7 days)</div>` : "");
    if (tr) parts.push(`<div data-lg-group="tropical"><div class="lg-h">Tropical (NHC)</div>${tr}</div>`);
    /* smoke and air quality present in view */
    const hs = vis(D.hs), dens = FX.HMS_DENSITY.filter((d) => hs.some((p) => p.density === d)), ms = vis(D.ms), aq = Object.keys(AQI_COLOR).filter((k) => ms.some((p) => p.category === k));
    if (dens.length || aq.length) parts.push(`<div data-lg-group="smoke"><div class="lg-h">Smoke and air quality</div>${dens.length ? `<div class="lg-bands">${dens.map((d) => `<span class="lg-band"><i style="background:${HMS_FILL[d][0]};opacity:${0.4 + HMS_FILL[d][1]}"></i>${d} smoke</span>`).join("")}</div>` : ""}${aq.length ? `<div class="lg-bands">${aq.map((k) => lgBand(AQI_COLOR[k], esc(k === "Unhealthy for Sensitive Groups" ? "USG" : k), k)).join("")}</div><div class="lg-note">AirNow AQI (preliminary)</div>` : ""}</div>`);
    /* river gauges and storm reports present in view */
    const gs = vis(D.gs), gcat = ["no_flooding", "action", "minor", "moderate", "major"].filter((c) => gs.some((p) => p.category === c)), gnd = gs.some((p) => !GAUGE_COLOR[p.category]);
    if (gcat.length || gnd) parts.push(`<div data-lg-group="gauges"><div class="lg-h">River gauges · NOAA</div>${gcat.map((c) => lgLine({ kind: "gauge", category: c }, FX.GAUGE_WORD[c])).join("")}${gnd ? lgLine({ kind: "gauge", category: "not_defined" }, "No stages defined / no current data") : ""}</div>`);
    const ls = vis(D.ls), lt = ["tornado", "wind", "hail"].filter((k) => ls.some((p) => p.type === k));
    if (lt.length) parts.push(`<div data-lg-group="reports"><div class="lg-h">Storm reports · last 24 h</div>${lt.map((k) => lgLine({ kind: "lsr", type: k }, { tornado: "Tornado", wind: "Wind damage", hail: "Hail" }[k])).join("")}</div>`);
    /* fields that cover the whole view while they are drawn */
    if (S.radar && isLive() && radar.valid) parts.push(`<div data-lg-group="radar"><div class="lg-h">Radar · NOAA MRMS${radar.valid ? " · " + esc(t(radar.valid)) : ""}</div><div class="lg-radar" aria-hidden="true"></div><div class="lg-note">Light → heavy rain and hail, under the hazards</div><div class="lg-note">${esc(RADAR_CREDIT)}</div></div>`);
    if (day && S.model && !wv && !fv && !rainView()) parts.push(`<div data-lg-group="model"><div class="lg-h">Our research model · ${esc(S.hazard)} within 25 mi</div><div class="lg-bands">${G.BANDS.map(([, c, l]) => `<span class="lg-band"><i style="background:${c}"></i>${l}</span>`).join("")}</div><div class="lg-note">Experimental, not an official forecast${isLive() ? "" : ". Demo values"}. Hatching: no model guidance.</div>${(() => { const f = modelField(day); return f.values ? "" : `<div class="lg-note"><b>${esc(f.reason)}</b></div>`; })()}</div>`);
    if (S.layers.aviation) {
      const ap = avProducts().filter((p) => lgVis(p, v)).length, en = enShown().filter((x) => lgVis(x, v)), rp = en.some((x) => x.kind === "pirep"), ad = en.some((x) => x.kind !== "pirep"), gt = S.gtg.on && gtg.state === "ok", ic = S.ifi.on && ifi.state === "ok";
      const dotc = (c, ringed) => `<svg width="18" height="14" aria-hidden="true"><circle cx="9" cy="7" r="5" fill="${ringed ? "none" : c}" stroke="${ringed ? c : "#111"}" stroke-width="${ringed ? 2.5 : 1}"/></svg>`;
      const sw = (c) => `<span class="gtg-sw" style="background:rgba(${c.slice(0, 3).join(",")},${(c[3] / 255).toFixed(2)})"></span>`;
      const rows = [ap ? `<div class="lg-row lg-tight">${["VFR", "MVFR", "IFR", "LIFR"].map((k) => dotc(FLT_COLOR[k]) + `<span>${k}</span>`).join("")}</div>` : "", rp ? `<div class="lg-row lg-tight">${dotc("#E5484D")}<span>pilot report, turbulence</span>${dotc("#E5484D", true)}<span>icing</span></div>` : "",
        ad ? `<div class="lg-row lg-tight"><svg width="24" height="12" aria-hidden="true"><rect x="2" y="2" width="20" height="8" fill="none" stroke="currentColor" stroke-width="2"/></svg><span>SIGMET, CWA</span><svg width="24" height="12" aria-hidden="true"><rect x="2" y="2" width="20" height="8" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="4 2"/></svg><span>G-AIRMET</span></div>` : "",
        gt ? `<div class="lg-row lg-tight">${[1, 2, 3, 4].map((c) => sw(GT.PALETTE[c])).join("")}<span>turbulence guidance (GTG), light to extreme</span></div>` : "", ic ? `<div class="lg-row lg-tight">${(S.ifi.field === "prob" ? IF.PROB_COLORS : [1, 2, 3, 4].map((c) => IF.SEV_COLORS[c])).map(sw).join("")}<span>icing guidance (IFI), ${S.ifi.field === "prob" ? "probability 5% to 60%+" : "trace to severe"}</span></div>` : ""].filter(Boolean).join("");
      if (rows) parts.push(`<div data-lg-group="aviation"><div class="lg-h">Aviation</div>${rows}</div>`);
    }
    if (S.scope === "venue" && S.pin && lgVis({ point: [venue.lon, venue.lat] }, v)) parts.push(`<div class="lg-row" data-lg-group="ring"><svg width="28" height="10" aria-hidden="true"><line x1="1" y1="5" x2="27" y2="5" stroke="currentColor" stroke-width="1.5" stroke-dasharray="3 3"/></svg><span>${Math.round(T.miles(T.NEAR_KM))}-mile "nearby" ring</span></div>`);
    const real = parts.filter((x) => !/data-lg-group="fire"><label/.test(x));
    if (!real.length) parts.unshift(`<p class="lg-note" data-lg-empty="view">Nothing drawn in this view.</p>`);
    return parts.join("");
  }
  function renderLegend() {
    $("txLegend").style.setProperty("--chips-h", ($("txChips").offsetHeight || 0) + "px"); // phone: an open Legend sits above the chips
    const h = legendBody(); if (h === legendHtml) return; // unchanged: leave the rows (and keyboard focus) alone
    legendHtml = h; $("txLegendBody").innerHTML = h;
    const rx = $("rxChk"); if (rx) rx.addEventListener("change", () => { S.rx = rx.checked; drawAll(); });
    const ctn = $("ctnChk"); if (ctn) ctn.addEventListener("change", () => { S.ctn = ctn.checked; drawAll(); });
  }

  const aqAsked = new Set();
  function ensureAq() { if (!isLive() || !S.layers.smoke || !Live.aqFor || !venue) return; const k = venue.lat.toFixed(3) + "," + venue.lon.toFixed(3); if (aqAsked.has(k)) return; aqAsked.add(k); Live.aqFor(venue.lat, venue.lon).then(() => { load(); drawAll(); }); }
  let avAsked = "";
  const EN_BOXES = [[24, -126, 50, -104], [24, -104, 50, -87], [24, -87, 50, -66]]; // CONUS in three boxes (AWC returns at most 400 reports per box)
  function ensureEn() { if (!isLive() || !enOn()) return; if (Live.enrouteFor) Live.enrouteFor(EN_BOXES); if (Live.faaFor && (S.air.length || S.route)) Live.faaFor(); }
  function ensureAv() { if (!isLive() || !S.layers.aviation || !Live.airportsFor || !S.air.length) return; const k = S.air.join(","), st = (Live.snapshot().sources || {}).awc; if (avAsked === k && !(st && st.state === "failed")) return; /* a failed answer is asked again on the next redraw (about every 30 s) */ avAsked = k; Live.airportsFor(S.air).then(() => { load(); drawAll(); }); }
  function ensureTc() { if (isLive() && S.layers.tropical && Live.tropicalFor && venue && data.sources.nhc && data.sources.nhc.state === "ok") Live.tropicalFor(venue.lat, venue.lon); }
  /* each stage on its own: a record one stage can't handle is reported (window.__threats.errors, console) and the other
     stages, layers and controls keep working, instead of one exception freezing the whole page */
  const drawErrors = [];
  function stage(name, fn) { try { fn(); } catch (e) { drawErrors.push({ stage: name, message: e.message, stack: e.stack, at: new Date().toISOString() }); if (drawErrors.length > 50) drawErrors.shift(); console.error("Weather threats: " + name + " failed", e); } }
  /* each layer's official feeds: loaded when the layer is turned on, no longer refreshed when it is off (nothing loads with none) */
  const LAYER_FEEDS = { heat: ["alerts"], wind: ["alerts"], severe: ["alerts", "md", "spc", "reports"], flood: ["alerts", "ero"], winter: ["alerts"], fire: ["alerts", "fire", "nifc"], smoke: ["hms", "monitors"], tropical: ["alerts", "nhc"], coastal: ["alerts"], aviation: [] };
  let feedKey = null, zoneFamKey = null;
  const anyLayer = () => Object.keys(LAYER_FEEDS).some((k) => S.layers[k]);
  /* Automatic layers (a fresh visit, until the layer picker is used): radar and the NWS warnings, watches and advisories always;
     everything else only when conditions at the venue call for it. */
  const AUTO_KM = 250, kmTo = (p, v) => { const b = p.geometry && T.bbox(p.geometry); if (!b) return Infinity; const lon = Math.min(Math.max(v.lon, b[0]), b[2]), lat = Math.min(Math.max(v.lat, b[1]), b[3]), R = 6371, t = (x) => (x * Math.PI) / 180;
    const h = Math.sin(t(lat - v.lat) / 2) ** 2 + Math.cos(t(v.lat)) * Math.cos(t(lat)) * Math.sin(t(lon - v.lon) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
  const alertsNear = (fam, km, test) => !!venue && (data.products || []).some((p) => p.kind !== "outlook" && p.sourceId === "nws-alerts" && (p.family || "severe") === fam && Date.parse(p.expires) > now && (!test || test(p)) && kmTo(p, venue) <= km);
  const outlookHas = (key, days = 3, min = 1) => !!(vo.data && vo.key && vo.data.days && vo.data.days.slice(0, days).some((d) => (d.items || []).some((i) => i.key === key && i.level >= min)));
  function autoNeed() {
    return {
      severe: alertsNear("severe", AUTO_KM) || outlookHas("severe"), // SPC outlooks, MDs and storm reports
      flood: alertsNear("flood", AUTO_KM) || outlookHas("rain"),       // WPC excessive rainfall
      tropical: alertsNear("tropical", 800) || outlookHas("tropical", 7, 0),
      fire: alertsNear("fire", 150) || outlookHas("fire"),             // the Fire layer: SPC fire outlooks, incidents
      smoke: outlookHas("air", 2),                                     // Smoke & air: HMS smoke, AirNow monitors
    };
  }
  const autoWhy = { severe: "a severe storm warning, watch or SPC risk near the venue", flood: "a flood alert or excessive-rainfall risk near the venue", tropical: "a tropical alert or NHC area near the venue", fire: "a fire weather alert or SPC fire risk at the venue", smoke: "an air quality alert in the AirNow forecast for the venue" };
  function autoLayers() {
    if (!S.auto || !isLive() || !S.warn) return; // warnings hidden: automatic mode switches no hazard layer back on
    const n = autoNeed(); S.autoNeed = n;
    for (const k of ["fire", "smoke"]) { if (n[k] && !S.layers[k]) { S.layers[k] = true; S.autoAdded[k] = true; } else if (!n[k] && S.autoAdded[k]) { S.layers[k] = false; delete S.autoAdded[k]; } }
  }
  /* outlines of zone-listed alerts are downloaded for the area in view only (before the map is up: the venue's region, or the
     country at national zoom) */
  let zoneAreaKey = null;
  function syncZoneArea() {
    if (!Live.setZoneArea || !isLive()) return;
    let box, zoom;
    if (map && mapLoaded) { const b = map.getBounds(); box = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]; zoom = map.getZoom(); }
    else if (S.scope === "venue" && venue) { box = [venue.lon - 1.5, venue.lat - 1, venue.lon + 1.5, venue.lat + 1]; zoom = 8; }
    else { box = [-125, 24, -66, 50]; zoom = 3.5; }
    const k = box.map((v) => v.toFixed(1)).join(",") + "|" + (zoom >= 5 ? 1 : 0); if (k === zoneAreaKey) return; zoneAreaKey = k; Live.setZoneArea(box, zoom);
  }
  function syncFeeds() {
    autoLayers();
    const extra = { severe: ["md", "spc", "reports"], flood: ["ero"], tropical: ["nhc"] }, need = S.auto && isLive() ? S.autoNeed || {} : null;
    const feedsOf = (k) => (need && extra[k] ? LAYER_FEEDS[k].filter((f) => !extra[k].includes(f) || need[k]) : LAYER_FEEDS[k]);
    const keys = isLive() ? [...new Set(["alerts", ...Object.keys(LAYER_FEEDS).filter((k) => S.layers[k]).flatMap(feedsOf), ...(S.show.ero ? ["ero"] : [])])].sort() : [], k = keys.join(",");
    syncZoneArea();
    if (Live.setZoneFamilies) { const zf = isLive() ? Object.keys(LAYER_FEEDS).filter((x) => LAYER_FEEDS[x].includes("alerts")).join(",") : ""; if (zf !== zoneFamKey) { zoneFamKey = zf; Live.setZoneFamilies(zf ? zf.split(",") : []); } } // zone outlines for the hazards shown only
    if (k === feedKey || !Live.setFeeds) return; feedKey = k;
    const p = Live.setFeeds(keys); if (isLive()) load();
    p.then(() => { if (feedKey === k && isLive()) { liveReady = true; load(); drawAll(); } });
  }
  /* ---------- radar (live only, off by default): NOAA MRMS base reflectivity under the hazards; the image time is read from the
     service every 5 minutes while radar is on, and the tiles are re-requested only when a newer image is listed ---------- */
  const radar = { state: "off", valid: null, lastOk: null, error: null, timer: null, tiles: null };
  /* radar fades at street zoom, so streets and buildings under a storm stay readable (it keeps its national-scale strength to zoom 9) */
  const RADAR_OPACITY = ["interpolate", ["linear"], ["zoom"], 9, 0.6, 12, 0.45, 15, 0.32];
  const radarAgeMin = () => (radar.valid ? Math.round((Date.now() - Date.parse(radar.valid)) / 60e3) : null);
  /* the credit wherever MRMS imagery is shown (ws11's licence register r9: the mosaics include Canadian radars under ECCC's
     end-use licence). Text only: no logos, nothing implying endorsement */
  const RADAR_CREDIT = "Radar data: NOAA/NSSL MRMS. Data Source: Environment and Climate Change Canada.";
  const radarText = () => "NOAA MRMS radar image " + t(radar.valid) + " (" + radarAgeMin() + " min old" + (radarAgeMin() > 20 ? ", delayed" : "") + ")";
  function radarTick() {
    if (document.hidden && radar.lastOk) return;
    Live.radarTime().then((v) => { radar.valid = v; radar.lastOk = new Date().toISOString(); radar.state = "ok"; radar.error = null; })
      .catch((e) => { radar.state = radar.lastOk ? "stale" : "failed"; radar.error = e.message; })
      .finally(() => { if (S.radar) drawAll(); });
  }
  function ensureRadar() {
    if (!map || !mapLoaded) return;
    const on = S.radar && isLive() && !!Live.radarTime && !rainView(); // Rainfall · 5 days: no current radar under a future outlook
    if (!on) { if (radar.timer) { clearInterval(radar.timer); radar.timer = null; } radar.state = "off"; if (map.getLayer("radar")) map.setLayoutProperty("radar", "visibility", "none"); return; }
    if (!radar.timer) { radar.state = radar.lastOk ? radar.state : "loading"; radarTick(); radar.timer = setInterval(radarTick, 5 * 60e3); }
    if (!radar.valid) return;
    const url = Live.RADAR_TILE_URL + "&t=" + Date.parse(radar.valid); // a new image time is a new URL; the same one is reused from the cache
    if (!map.getSource("radar")) { map.addSource("radar", { type: "raster", tiles: [url], tileSize: 256, attribution: RADAR_CREDIT }); map.addLayer({ id: "radar", type: "raster", source: "radar", paint: { "raster-opacity": RADAR_OPACITY, "raster-fade-duration": 0 } }, window.PB && map.getLayer(window.PB.SLOTS.radar) ? window.PB.SLOTS.radar : map.getLayer("outlook-fill") ? "outlook-fill" : undefined); }
    else if (radar.tiles !== url) map.getSource("radar").setTiles([url]);
    radar.tiles = url; map.setLayoutProperty("radar", "visibility", "visible");
  }
  const radarRow = () => !(S.radar && isLive()) ? "" : `<div class="px-src ${radar.state === "ok" ? (radarAgeMin() > 20 ? "stale" : "current") : radar.state === "stale" ? "stale" : radar.state === "failed" ? "unavailable" : "loading"}" data-src="radar"><span><b><a href="https://mrms.nssl.noaa.gov/" target="_blank" rel="noopener">NOAA MRMS radar</a></b></span><span>${radar.state === "ok" ? esc("Image " + t(radar.valid) + " · " + radarAgeMin() + " min old" + (radarAgeMin() > 20 ? " (delayed)" : "")) : radar.state === "stale" ? esc("Last image " + t(radar.valid) + " · not responding") : radar.state === "failed" ? "Not responding" : "Loading…"}</span></div>`;

  /* ---------- the venue's next 12 hours (NWS forecast grid), on request: gusts, heat index or feels-like, rain chance ---------- */
  let vfc = { key: null, state: "idle" };
  function venueFcSection() {
    if (!isLive() || !venue) return "";
    const k = (+venue.lat).toFixed(4) + "," + (+venue.lon).toFixed(4); if (vfc.key !== k) vfc = { key: k, state: "idle" };
    let h = `<div class="px-h" data-vfc-sec><span>Next 12 hours</span><span>NWS forecast</span></div>`;
    if (vfc.state === "idle" && S.scope === "venue" && !viewDay()) { setTimeout(() => { if (vfc.state === "idle") loadVfc(); }, 0); return h + `<p class="px-empty">Loading the NWS hourly forecast…</p>`; }
    if (vfc.state === "idle") return h + `<button type="button" class="tx-fb" data-vfc>Show wind gusts, heat and rain chance</button>`;
    if (vfc.state === "loading") return h + `<p class="px-empty">Loading the NWS hourly forecast…</p>`;
    if (vfc.state === "failed") return h + `<p class="px-empty" data-vfc-state="failed">The NWS forecast didn't answer (${esc(vfc.err)}). <button type="button" class="tx-fb" data-vfc>Try again</button></p>`;
    const d = vfc.data, hr = (r) => T.fmtTime(r.t, tz()).replace(/:00(?= )/, "").replace(/ [A-Z]{2,4}T$/, "");
    const lines = [d.peakGust ? "Peak gust " + d.peakGust.gust + " mph around " + hr(d.peakGust) : null,
      d.peakPop ? (d.peakPop.pop ? "Highest rain chance " + d.peakPop.pop + "% around " + hr(d.peakPop) : "No rain chance above 0%") : null,
      d.peakHeat ? "Heat index up to " + d.peakHeat.heat + "°F around " + hr(d.peakHeat) : d.lowFeels && d.lowFeels.feels <= 40 ? "Feels like as low as " + d.lowFeels.feels + "°F around " + hr(d.lowFeels) : null].filter(Boolean);
    /* wind and visibility: peak gust, with neutral "Breezy" (25 mph or more) and "Fog" cues; precipitation by type: rain green, snow blue */
    const types = (r) => (r.wx || []).map((w) => w.type), fogAt = d.rows.find((r) => types(r).some((x) => /fog/.test(x)));
    const wet = d.rows.filter((r) => (r.pop || 0) >= 15), ty = new Set(wet.flatMap(types));
    const snowy = [...ty].some((x) => /snow|blizzard|sleet|ice_pellets/.test(x)), rainy = [...ty].some((x) => /rain|drizzle|showers|thunder/.test(x)) || (wet.length && !snowy);
    const kind = snowy && rainy ? "mix" : snowy ? "snow" : rainy ? "rain" : null, KW = { rain: "Rain", snow: "Snow", mix: "Rain and snow" };
    const g = d.peakGust, breezy = g && g.gust >= 25;
    h += `<div class="px-wx" data-sec="gusts"><span class="px-wx-k">Gusts</span><span class="px-wx-v">${g ? "up to " + g.gust + " mph around " + esc(hr(g)) : "not in the forecast grid"}</span>${breezy ? `<span class="px-cue" data-cue="breezy">${g.gust >= 40 ? "Windy" : "Breezy"}</span>` : ""}${fogAt ? `<span class="px-cue" data-cue="fog">Fog around ${esc(hr(fogAt))}</span>` : ""}</div>`;
    h += `<div class="px-wx${kind ? " p-" + kind : ""}" data-sec="precip"><span class="px-wx-k">Precipitation</span><span class="px-wx-v">${d.peakPop && d.peakPop.pop ? (kind ? `<b class="px-pt">${KW[kind]}</b> · ` : "") + "up to " + d.peakPop.pop + "% chance around " + esc(hr(d.peakPop)) : "No chance above 0%"}</span></div>`;
    h += `<details class="px-vfc" data-vfc-state="ok"><summary>Hourly: gusts, ${d.peakHeat ? "heat index" : "feels like"}, rain chance</summary><p class="px-vfcsum">${lines.map(esc).join(" · ")}</p><div class="px-vfcgrid" role="table" aria-label="Hourly forecast at the venue"><div role="row" class="px-vfch"><span role="columnheader">Time</span><span role="columnheader">Gust</span><span role="columnheader">${d.peakHeat ? "Heat index" : "Feels like"}</span><span role="columnheader">Rain</span></div>`
      + d.rows.map((r) => `<div role="row"><span role="cell">${esc(hr(r))}</span><span role="cell">${r.gust == null ? "–" : r.gust + " mph"}</span><span role="cell">${(d.peakHeat ? r.heat : r.feels) == null ? "–" : (d.peakHeat ? r.heat : r.feels) + "°F"}</span><span role="cell">${r.pop == null ? "–" : r.pop + "%"}</span></div>`).join("") + `</div>`;
    h += `<p class="lg-note">NWS forecast grid ${esc(d.office)} ${esc(d.grid)} (grid time ${esc(t(d.updated))})${d.covered < d.rows.length ? "; " + (d.rows.length - d.covered) + " hours not in the grid" : ""}. A forecast, not an observation; a gust is the highest expected in that hour.</p></details>`;
    return h;
  }
  function loadVfc() {
    if (!Live.venueForecast || vfc.state === "loading") return; vfc.state = "loading"; renderPanel(); const k = vfc.key;
    Live.venueForecast(venue.lat, venue.lon).then((d) => { if (vfc.key === k) { vfc.state = "ok"; vfc.data = d; } }).catch((e) => { if (vfc.key === k) { vfc.state = "failed"; vfc.err = e.message; } }).finally(() => renderPanel());
  }
  /* ---------- the venue's next 7 days: a dashboard of approaching threats (ThreatsOutlook), loaded when shown ---------- */
  const OL = window.ThreatsOutlook, LEVEL_WORD = ["", "Low", "Moderate", "High", "Extreme"], LEVEL_COLOR = ["var(--muted)", "#d9a400", "#e8742a", "#d7263d", "#a3159c"];
  let vo = { key: null, state: "idle", data: null, err: null };
  function loadOutlook(force) {
    if (!OL || !Live.outlookFor || !venue) return; const k = (+venue.lat).toFixed(4) + "," + (+venue.lon).toFixed(4);
    if (!force && vo.key === k && (vo.state === "loading" || (vo.state === "ok" && Date.now() - Date.parse(vo.data.at) < 10 * 60e3) || (vo.state === "failed" && Date.now() - vo.failedAt < 60e3))) return; // a failure is retried after a minute, not on every redraw
    vo = { key: k, state: "loading", data: vo.key === k ? vo.data : null, err: null };
    Live.outlookFor(venue.lat, venue.lon).then((d) => { if (vo.key === k) { vo.state = "ok"; vo.data = d; } }).catch((e) => { if (vo.key === k) { vo.state = "failed"; vo.err = e.message; vo.failedAt = Date.now(); setTimeout(() => { if (vo.key === k && vo.state === "failed") drawAll(); }, 61e3); } }).finally(() => drawAll());
  }
  /* Brad (heads-up#76): no emoji on the day cards except a basic alert marker. One marker, U+26A0 with the text-style selector
     U+FE0E so it draws as a glyph in the text colour, on NWS alert lines only, with its own label for screen readers. */
  const ALERT_MARK = `<span class="px-olrow-i" role="img" aria-label="NWS alert">\u26A0\uFE0E</span>`;
  /* accents on the day cards: a quiet colour cue next to words that already say what it is (rain green, snow blue, mixed or
     changing types purple, freezing rain pink, thunder amber, flooding teal, gusts slate). Information only: the official
     NWS/SPC/WPC level colours on the chips stay as they are, and an accent never raises a level. Type unknown: no accent. */
  const PT_ACC = { rain: "rain", snow: "snow", sleet: "mix", mix: "mix", change: "change", frz: "ice", unknown: "" };
  const accOf = (x) => x.key === "precip" ? PT_ACC[x.ptype] || "" : x.key === "severe" && x.level === 0 && !x.near ? "thunder" : ["hl-rain", "river"].includes(x.key) || (x.key === "rain" && x.level === 0) ? "flood" : x.key === "wind" && x.level === 0 ? "gust" : "";
  const accSpan = (text, acc, note) => acc ? `<span class="px-acc" data-acc="${acc}">${esc(text)}${note ? ` <span class="px-olnote">(${esc(note)})</span>` : ""}</span>` : esc(text) + (note ? ` <span class="px-olnote">(${esc(note)})</span>` : "");
  /* "Not confirmed: NOAA river gauges", not "Not confirmed: NOAA river gauges not confirmed" (the outlook's reasons end with it) */
  const unconf = (x) => String(x).replace(/\s+not confirmed$/i, "");
  function dayLead(d) {
    const it = d.items, ev = [], pop = it.find((x) => x.key === "precip"), tstm = it.find((x) => x.key === "severe" && !x.near && x.level === 0);
    if (pop) ev.push({ text: OL.precipLead(pop), acc: PT_ACC[pop.ptype] || "" });
    if (tstm) ev.push({ text: "Thunderstorms possible", acc: "thunder" });
    if (it.some((x) => x.key === "hl-rain")) ev.push({ text: "Locally heavy rain possible", acc: "flood" });
    for (const x of it) if (x.level === 0 && !x.highlight && x !== pop && x !== tstm) ev.push({ text: x.text, acc: accOf(x) }); // a nearby outlook risk, winter possible, gusts, humidity
    const parts = ev.filter((x, i) => ev.findIndex((y) => y.text === x.text) === i).slice(0, 3);
    if (parts.length) return { kind: "evidence", text: parts.map((x) => x.text).join(" · "), parts };
    if (it.some((x) => x.highlight)) return { kind: "evidence", text: "" }; // the highlight chips already lead the card
    return d.unknown.length ? { kind: "unknown", text: "" } : { kind: "quiet", text: "No alerts or outlook risks shown at this venue" };
  }
  /* One day at the venue (Brad's feedback, heads-up#76 7925575941). It reads in order: the top concern at the venue; how the day
     goes, when the NWS hourly forecast supports it; then a few separate threat rows, each with its official source and valid
     period. Nearby risks (the venue is outside them), gust and amount details and technical probabilities go in a closed "More".
     An NWS alert in effect at the venue leads its day and is marked. No generic level word where an official category already
     says it (the word stays only for NWS-forecast lines such as gusts, which carry no category of their own). Levels, ordering
     (threats-outlook.js) and the official wording are unchanged. */
  const iso = (ms) => new Date(ms).toISOString();
  const hourOf = (ms) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz() }).replace(":00", "").replace(/^12 AM$/, "midnight");
  /* compact times for a card line: "Fri 7 AM", the zone once at the end ("Sat 7 AM EST"); the same day as today drops the weekday */
  const wk = (ms, zone) => { const sameDay = OL.localDate(ms, tz()) === OL.localDate(Date.now(), tz());
    return new Intl.DateTimeFormat("en-US", { ...(sameDay ? {} : { weekday: "short" }), hour: "numeric", minute: "2-digit", timeZone: tz(), ...(zone ? { timeZoneName: "short" } : {}) }).format(ms).replace(/:00(?= )/, "").replace(",", ""); };
  const validText = (x) => !x.valid ? "" : x.key === "alert" ? (x.inEffect ? "in effect until " : "from " + wk(x.valid[0]) + " until ") + wk(x.valid[1], true)
    : "Valid " + wk(x.valid[0]) + " → " + wk(x.valid[1], true);
  const srcLine = (x) => [x.source + (x.office ? " " + x.office : ""), validText(x)].filter(Boolean).join(" · ");
  const FORECAST_ONLY = ["wind", "heat", "cold", "precip"];
  /* the hours come from the NWS hourly grid (its own chances and weather types), never from an outlook's valid period */
  function dayHow(d, bare) {
    const p = d.items.find((x) => x.key === "precip"); if (!p || !p.hours) return "";
    const when = p.hours.most ? "through much of the day" : "mainly " + hourOf(p.hours.start) + "–" + hourOf(p.hours.end);
    const th = p.thunderHours ? (p.thunderHours.end - p.thunderHours.start >= 12 * 3600e3 ? "; thunder possible at times" : "; thunder possible " + hourOf(p.thunderHours.start) + "–" + hourOf(p.thunderHours.end)) : "";
    return bare ? when.charAt(0).toUpperCase() + when.slice(1) + th : OL.precipLead(p) + ", " + when + th;
  }
  function dayCard(d) {
    const lvOf = (x) => Math.min(x.impact > 10 ? x.impact - 10 : x.impact != null ? x.impact : x.level, 4);
    const here = d.items.filter((x) => !x.near), near = d.items.filter((x) => x.near);
    const sig = here.filter((x) => lvOf(x) >= 1 && (x.key !== "wind" || x === d.lead)), top = sig[0] || null;
    const lead = top ? null : dayLead({ ...d, items: here }), how = dayHow(d, top && top.key === "precip"), pop = here.find((x) => x.key === "precip");
    /* threat rows: the other at-site official lines (level 1+, or an outlook's own level-0 line such as general thunderstorms) */
    const official = (x) => x.key !== "precip" && x.key !== "wind" && x.key !== "heat" && x.key !== "cold" && x.key !== "air";
    const rows = (top ? [...sig.slice(1), ...here.filter((x) => lvOf(x) < 1 && official(x))] : sig.slice(1)).filter((x) => !(x.key === "precip" && how)); // the precipitation reads in "how the day goes"
    const shown = new Set([top, ...rows].filter(Boolean)), inLead = new Set(lead && lead.kind === "evidence" ? lead.text.split(" · ") : []);
    const more = [...near, ...here.filter((x) => !shown.has(x) && !inLead.has(x.text))];
    if (pop && !more.includes(pop)) more.push(pop); // the amounts and the peak chance: technical detail
    const alertNow = top && top.key === "alert" && top.inEffect;
    const badge = top && FORECAST_ONLY.includes(top.key) && lvOf(top) >= 2 ? LEVEL_WORD[lvOf(top)] : ""; // never a generic "Low"
    const col = top ? LEVEL_COLOR[lvOf(top)] : LEVEL_COLOR[0];
    const line = (x, cls) => { const go = x.link || "", words = x.key === "precip" && x.typeText !== undefined ? OL.precipLead(x) : x.leadText || x.text; // a precipitation line leads with its words; the chance is in More
      const inner = `${x.key === "alert" ? ALERT_MARK : ""}<span class="px-olrow-b"><span class="px-olrow-t">${esc(words)}</span><span class="px-olsrc">${esc(srcLine(x))}</span></span>`;
      return go ? `<button type="button" class="${cls}" data-ol-go="${esc(go)}" data-ol-key="${x.key}" style="--ol-c:${LEVEL_COLOR[lvOf(x)]}">${inner}</button>` : `<div class="${cls}" data-ol-key="${x.key}" style="--ol-c:${LEVEL_COLOR[lvOf(x)]}">${inner}</div>`; };
    let h = `<div class="px-olday${alertNow ? " px-olday-alert" : ""}" data-ol-day="${d.date}" style="--ol-c:${col}"><div class="px-olday-h"><b>${esc(d.label)}</b>`
      + (alertNow ? `<span class="px-olnow" data-ol-now>In effect at the venue</span>` : badge ? `<span class="px-ollv">${badge}</span>` : "") + `</div>`;
    if (top) h += `<div class="px-oltop" data-ol-top>${line(top, "px-olrow px-olrow-top")}</div>`;
    else h += `<div class="px-oltop" data-ol-top>${lead.text ? `<div class="${lead.kind === "quiet" ? "px-olquiet" : "px-oldlead"}" data-ol-lead>${lead.parts ? lead.parts.map((x) => accSpan(x.text, x.acc)).join(" · ") : esc(lead.text)}</div>` : `<div class="px-olquiet">Not confirmed for this day</div>`}</div>`;
    if (how) h += `<div class="px-olhow" data-ol-how>${esc(how)}<span class="px-olsrc">NWS hourly forecast${vo.data && vo.data.gridInfo ? " " + esc(vo.data.gridInfo.office) : ""}</span></div>`;
    if (rows.length) h += `<div class="px-olrows">${rows.map((x) => line(x, "px-olrow")).join("")}</div>`;
    if (d.unknown.length) h += `<div class="px-olunk">Not confirmed: ${d.unknown.map((x) => esc(unconf(x))).join("; ")}</div>`;
    if (more.length || d.limits.length) h += `<details class="px-olmore"><summary>More for ${esc(d.label)}</summary>`
      + more.map((x) => `<div class="px-olinfo">${accSpan(x.text, accOf(x), x.key === "precip" ? x.typeNote : null)}<span class="px-olsrc">${esc(srcLine(x))}</span></div>`).join("")
      + d.limits.map((x) => `<div class="px-olinfo">${esc(x)}</div>`).join("") + `</details>`;
    return h + `</div>`;
  }
  function outlookPanel() {
    loadOutlook(false);
    if (!vo.data) return vo.state === "failed" ? `<p class="px-empty">The 7-day outlook didn't load (${esc(vo.err)}). <button type="button" class="tx-fb" data-ol-refresh>Try again</button></p>` : `<p class="px-empty" data-ol-state="loading">Loading the next 7 days at ${esc(venue.name)}: NWS alerts and forecast, SPC, WPC, NHC and AirNow outlooks…</p>`;
    const r = OL.build({ ...vo.data, now: Date.now(), tz: tz(), venue, days: 7 });
    const firstEvidence = r.days.map((d) => ({ day: d, lead: dayLead(d) })).find(({ lead }) => lead.kind === "evidence" && lead.text);
    const hl = r.headline.level ? r.headline : { ...r.headline, text: firstEvidence ? firstEvidence.lead.text + " · " + firstEvidence.day.label : r.unknown.length ? "Outlook not fully confirmed" : "No alerts or outlook risks shown at this venue in the next 7 days" };
    let h = `<div class="px-olhead" data-ol-state="ok" style="--ol-c:${LEVEL_COLOR[hl.level]}"><div class="px-where">Next 7 days at ${esc(venue.name)}${venue.city ? " · " + esc(venue.city) : ""}</div>`
      + `<div class="px-big">${hl.level ? esc(hl.text) : esc(hl.text)}</div><div class="px-sub">${hl.level ? esc(hl.when + " · " + hl.source + " · " + LEVEL_WORD[hl.level] + " concern") : r.unknown.length ? "Not confirmed: " + esc(r.unknown.map(unconf).join("; ")) : "From NWS, SPC, WPC, NHC and AirNow"}</div></div>`;
    if (r.alerts.length) h += `<div class="px-h"><span>NWS alerts at the venue</span><span>${r.alerts.length}</span></div>` + r.alerts.map((a) => `<div class="px-olalert" style="--ol-c:${LEVEL_COLOR[Math.max(a.level, 1)]}"><b>${esc(a.event)}</b><span>${esc(a.start > Date.now() ? "from " + t(new Date(a.start).toISOString(), true) + " " : "now ")}until ${esc(t(new Date(a.end).toISOString(), true))}</span></div>`).join("");
    h += suggHTML();
    h += `<div class="px-h"><span>Day by day</span><span>${esc(tzName(tz(), 7))}</span></div><div class="px-oldays">`;
    for (const d of r.days) h += dayCard(d);
    h += `</div>`;
    const gi = vo.data.gridInfo;
    h += `<p class="lg-note">Official sources for the venue's point: NWS alerts and forecast grid${gi ? " (" + esc(gi.office + " " + gi.cell) + ", updated " + esc(t(gi.updated)) + ")" : ""}, SPC severe Days 1–8 and fire Days 1–8, WPC excessive rainfall Days 1–5 and winter WSSI-P, NHC, AirNow. Levels order what is shown; each line keeps the source's own wording. Updated ${esc(t(vo.data.at))} · <button type="button" class="px-link" data-ol-refresh>Refresh</button></p>`;
    h += `<div class="px-h">Map layers</div><div class="px-presets"><button type="button" class="tx-fb tx-done" data-preset="venue">Warnings at my venue</button><button type="button" class="tx-fb" data-preset="all">Everything</button><button type="button" class="tx-fb" data-open-layers>Choose layers</button></div>`;
    return h + venueFcSection();
  }
  /* a dashboard line opens the map where its source is: the view and the layer it needs */
  function outlookGo(link, key) {
    const layer = { severe: "severe", rain: "flood", winter: "winter", fire: "fire", tropical: "tropical", alert: null }[key];
    S.auto = false; if (layer) S.layers[layer] = true; else if (key === "alert") ["severe", "flood", "winter", "heat", "wind", "fire", "tropical", "coastal"].forEach((k) => (S.layers[k] = true));
    S.scope = "venue"; setView(link === "winter" ? "winter" : link === "fire" ? "fire" : /^day\d$/.test(link) ? link : "active");
  }

  /* one-tap starting points in the no-layers prompt */
  const PRESETS = { venue: { layers: ["severe", "flood", "winter", "heat", "wind", "coastal"], scope: "venue" }, all: { layers: Object.keys(LAYER_FEEDS) } };
  function applyPreset(k) {
    const pr = PRESETS[k]; if (!pr) return; S.auto = false; Object.keys(S.layers).forEach((x) => (S.layers[x] = pr.layers.includes(x)));
    S.sel = null; S.point = null; if (pr.scope) setScope(pr.scope, true); drawAll();
  }

  function drawAll() { stage("layer feeds", syncFeeds); stage("radar", ensureRadar); stage("counties", ensureCounties); stage("gauges", ensureGauges); stage("feeds", ensureWssi); stage("air quality", ensureAq); stage("tropical", ensureTc); stage("aviation", ensureAv); stage("en route", ensureEn); stage("gtg", ensureGtg); stage("ifi", ensureIfi); stage("top bar", renderTop); stage("panel", renderPanel); stage("map", drawMap); stage("alerts on this map", syncMapList); stage("sheet", sheetVar); if ((S.ap || S.fit === "route") && !framedAp && map && mapLoaded) stage("airport view", () => frameAirport(0)); if (S.sel && !framedSel && map && mapLoaded) stage("selection view", frameSelection); }
  /* a Planner "View on map" for an advisory or a pilot report: frame it once its data has loaded */
  function frameSelection() {
    const p = byId(S.sel); if (!p || !["pirep", "sigmet", "gairmet", "cwa"].includes(p.kind)) return;
    if (p.geometry) { const b = T.bbox(p.geometry); map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: pad(), maxZoom: 8, duration: 0 }); } else if (p.point) map.jumpTo({ center: p.point, zoom: 7.5 });
    framedSel = true; framedAp = true; S.fitted = S.scenario;
  }

  /* ---------- actions ---------- */
  function fitProduct(p) {
    if (!map || !p.geometry) return;
    const b = T.bbox(p.geometry); map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: pad(), maxZoom: 9, duration: 500 });
  }
  const venueCamera = () => ({ center: [venue.lon, venue.lat], zoom: phone() ? 7.4 : 8, padding: pad() });
  function setScope(scope, move) {
    S.scope = scope; S.sel = null; S.point = null; S.list = null; S.pickEvent = null; if (scope === "venue") S.pin = true; // the venue view is about the venue: show it
    drawAll();
    if (move && map) {
      if (scope === "venue") map.flyTo({ ...venueCamera(), duration: 600 });
      else map.fitBounds(CONUS, { padding: pad(), duration: 600 });
    }
  }
  function startModel() {
    if (!S.model || !viewDay()) return;
    if (isLive()) Live.startModel().then(() => { load(); drawAll(); });
    else loadGrid().then(drawAll).catch(() => { $("txValid").insertAdjacentHTML("beforeend", " · research model unavailable"); });
  }
  function setView(v) { S.view = v; if (v === "rain") S.show.ero = true; S.sel = null; S.point = null; S.pickEvent = null; if (v !== "active" && v !== "outlook") S.list = null; startModel(); drawAll(); }
  function setSheet(state) {
    S.sheet = state; $("txPanel").dataset.sheet = state;
    $("txSheetBtn").setAttribute("aria-expanded", String(state === "open")); $("txSheetBtn").textContent = state === "open" ? "Close" : "Details";
    sheetVar();
    // keep the venue pin above the sheet
    if (map && S.scope === "venue" && phone()) requestAnimationFrame(() => map.easeTo({ center: [venue.lon, venue.lat], padding: pad(), duration: 300 }));
  }
  function openMapList() { S.list = "map"; S.sel = null; S.point = null; S.hover = null; openSheet(); drawAll(); $("txPanelBody").scrollTop = 0; const h = document.querySelector("[data-maplist-h]"); if (h) $("txPanelBody").focus({ preventScroll: true }); }
  function openSheet() { if (phone() && S.sheet !== "open") setSheet("open"); }
  function sheetVar() { const h = phone() ? $("txPanel").getBoundingClientRect().height : 0; $("tx").style.setProperty("--sheet-h", h + "px"); }

  $("txPanel").addEventListener("click", (e) => {
    const wl = e.target.closest("[data-wlevel]"), ww = e.target.closest("[data-wwin]");
    if (wl) { S.wlevel = wl.dataset.wlevel; drawAll(); return; }
    const fd = e.target.closest("[data-fday]"); if (fd) { S.fday = +fd.dataset.fday; S.sel = null; drawAll(); return; }
    const rd = e.target.closest("[data-rday]"); if (rd) { S.rday = +rd.dataset.rday; S.sel = null; drawAll(); return; }
    if (ww) { S.wwin = ww.dataset.wwin; drawAll(); return; }
    const ea = e.target.closest("[data-en-at]"), el = e.target.closest("[data-en-alt]"), eg = e.target.closest("[data-en-age]"), eo = e.target.closest("[data-en-on]");
    if (ea) { S.en.at = +ea.dataset.enAt; S.en.atFixed = true; drawAll(); return; }
    if (el) { const v = el.dataset.enAlt; S.en.alt = v === "all" ? null : v.split("-").map(Number); drawAll(); return; }
    if (eg) { S.en.age = +eg.dataset.enAge; drawAll(); return; }
    if (eo) { S.en.on = true; drawAll(); return; }
    const avt = e.target.closest("[data-avt]");
    if (avt) { const k = avt.dataset.avt, v = avt.getAttribute("aria-pressed") !== "true";
      if (k === "gtg") S.gtg.on = v; else if (k === "ifi") { S.ifi.on = v; renderBar(); } else S.av[k] = v;
      if (v && k !== "apt") S.en.on = true; S.sel = null; drawAll(); const nb = document.querySelector(`[data-avt="${k}"]`); if (nb) nb.focus(); return; }
    const go = e.target.closest("[data-gtg-on]"), gc = e.target.closest("[data-gtg-cls]");
    if (go) { S.gtg.on = true; drawAll(); return; }
    const io = e.target.closest("[data-ifi-on]"), ifd = e.target.closest("[data-ifi-field]");
    if (io) { S.ifi.on = true; renderBar(); drawAll(); return; }
    if (ifd) { S.ifi.field = ifd.dataset.ifiField; drawAll(); return; }
    if (gc) { S.gtg.cls = gc.dataset.gtgCls; drawAll(); return; }
    if (e.target.closest("[data-maplist]")) { openMapList(); return; }
    const it = e.target.closest("[data-id]"), sg = e.target.closest("[data-scope-go]"), vg = e.target.closest("[data-view-go]"), back = e.target.closest("[data-back]");
    if (it) { S.sel = it.dataset.id; S.hover = null; openSheet(); drawAll(); fitProduct(byId(S.sel)); $("txPanelBody").scrollTop = 0; $("txPanelBody").focus({ preventScroll: true }); return; }
    if (sg) { openSheet(); return setScope(sg.dataset.scopeGo, true); }
    if (vg) return setView(vg.dataset.viewGo);
    if (back) { S.pickEvent = null; if (S.sel) S.sel = null; else if (S.point) S.point = null; else S.list = null; drawAll(); }
  });
  const hoverOn = (e) => { const it = e.target.closest("[data-id]"); const id = it ? it.dataset.id : null; if (id !== S.hover) { S.hover = id; stage("map", drawMap); } };
  $("txPanel").addEventListener("change", (e) => { if (e.target.id === "wssiWin") { S.wwin = e.target.value; drawAll(); } if (e.target.matches("[data-gtg-ft]")) { S.gtg.ft = +e.target.value; drawAll(); } if (e.target.matches("[data-gtg-fh]")) { S.gtg.fh = +e.target.value; drawAll(); } });
  $("txPanel").addEventListener("mouseover", hoverOn); $("txPanel").addEventListener("focusin", hoverOn);
  $("txPanel").addEventListener("mouseleave", () => { if (S.hover) { S.hover = null; stage("map", drawMap); } });
  /* Legend rows: hover or focus outlines that type on the map (above anything on top of it); select one to read it, or a
     type with several areas to open it in "Alerts on this map" */
  const lgHover = (e) => { const r = e.target.closest("[data-lg-event]"), ev = r ? r.dataset.lgEvent : null; if (ev !== S.hoverEvent) { S.hoverEvent = ev; stage("map", drawMap); } };
  const canHover = matchMedia("(hover: hover)"); // a touch screen's emulated hover would stick on the row under the finger
  $("txLegendBody").addEventListener("mouseover", (e) => { if (canHover.matches) lgHover(e); });
  $("txLegendBody").addEventListener("focusin", (e) => { if (e.target.matches(":focus-visible")) lgHover(e); });
  $("txLegendBody").addEventListener("mouseleave", () => { if (S.hoverEvent) { S.hoverEvent = null; stage("map", drawMap); } });
  $("txLegendBody").addEventListener("focusout", (e) => { if (S.hoverEvent && !$("txLegendBody").contains(e.relatedTarget)) { S.hoverEvent = null; stage("map", drawMap); } });
  $("txLegendBody").addEventListener("click", (e) => {
    const r = e.target.closest("[data-lg-event]"); if (!r) return;
    S.hoverEvent = null;
    if (S.pickEvent === r.dataset.lgEvent) { S.pickEvent = null; if (S.sel && r.dataset.id === S.sel) S.sel = null; drawAll(); return; } // tapped again: clear
    S.pickEvent = r.dataset.lgEvent; // this type stays in focus (others dimmed) until tapped again, Back, or a map tap
    if (r.dataset.id) { S.sel = r.dataset.id; S.hover = null; openSheet(); drawAll(); fitProduct(byId(S.sel)); $("txPanelBody").scrollTop = 0; $("txPanelBody").focus({ preventScroll: true }); return; }
    openMapList(); const g = [...document.querySelectorAll("details[data-group]")].find((d) => d.dataset.group === r.dataset.lgEvent);
    if (g) { g.open = true; g.scrollIntoView({ block: "start" }); g.querySelector("summary").focus({ preventScroll: true }); }
  });
  document.querySelectorAll("[data-scope]").forEach((b) => b.addEventListener("click", () => setScope(b.dataset.scope, true)));
  document.querySelectorAll(".tx-tb").forEach((b) => b.addEventListener("click", () => setView(b.dataset.view)));
  /* ---------- Layers picker: hazards (several at once) and what Aviation shows; opening it downloads nothing ---------- */
  const LAYER_NAME = { severe: "Severe storms", flood: "Flooding", winter: "Winter", heat: "Heat & cold", wind: "Wind & visibility", fire: "Fire", smoke: "Smoke & air", tropical: "Tropical", coastal: "Coastal", aviation: "Aviation" };
  const LAYER_KEYS = Object.keys(LAYER_NAME);
  /* why a layer isn't drawn at the selected time (null: it is) */
  function layerNote(k) {
    const d = viewDay(), wv = winterView(), fv = fireView();
    if (wv && k !== "winter") return "not in the Winter view (winter only)";
    if (fv && k !== "fire") return "not in the Fire view (fire only)";
    if (rainView()) return "not in Rainfall · 5 days (the WPC outlook only)";
    if (d === 2 || d === 3) {
      if (["smoke", "tropical", "coastal", "heat", "wind"].includes(k)) return "current conditions only: shown on Active now and Day 1";
      if (k === "winter") return "Day " + d + " has no winter layer: use Winter · 7 days";
      if (k === "fire") return "Day " + d + " has no fire layer: use Fire · 8 days";
      if (k === "aviation") return "reports and advisories show on Active now and Day 1; airport weather and model guidance stay";
    }
    return null;
  }
  const layersSummary = () => { const r = S.radar && isLive(), h = hazardSummary(); return (h === "None" ? (r ? "Radar only" : "None") : h + (r ? " + radar" : "")) + (S.warn ? "" : " · warnings hidden"); };
  const DEFAULT_LAYERS = ["severe", "flood", "winter", "heat", "wind", "tropical", "coastal"]; // a fresh live visit: the NWS warnings, watches and advisories
  const hazardSummary = () => { const on = LAYER_KEYS.filter((k) => S.layers[k]); return !on.length ? "None" : on.length === LAYER_KEYS.length ? "All hazards" : DEFAULT_LAYERS.every((k) => S.layers[k]) ? "NWS alerts" + (on.length > DEFAULT_LAYERS.length ? " +" + (on.length - DEFAULT_LAYERS.length) : "") : on.length === 1 ? LAYER_NAME[on[0]] : on.length + " hazards"; };
  const viewName = () => (outlookView() ? "Next 7 days" : winterView() ? "Winter · 7 days" : fireView() ? "Fire · 8 days" : rainView() ? "Rainfall · 5 days" : viewDay() ? "Day " + viewDay() : "Active now");
  function syncLayers() {
    const pop = $("txLayersPop"); if (!pop) return;
    { const n = $("txAutoNote"), w = S.autoNeed || {}, on = Object.keys(autoWhy).filter((k) => w[k]);
      if (n) { n.hidden = !(S.auto && isLive()); n.textContent = "Automatic: radar and the NWS warnings, watches and advisories, plus what conditions near the venue call for" + (on.length ? " (" + on.map((k) => autoWhy[k]).join("; ") + ")" : " (nothing else right now)") + ". River gauges appear where a flood warning is in effect. Changing a layer switches to your own choice."; } }
    pop.querySelectorAll("input[data-layer]").forEach((i) => { i.checked = !!S.layers[i.dataset.layer]; const n = pop.querySelector(`[data-note="${i.dataset.layer}"]`), why = S.layers[i.dataset.layer] && layerNote(i.dataset.layer); n.textContent = why ? "Not drawn now: " + why : ""; n.hidden = !why; });
    const av = { apt: S.av.apt, pireps: S.av.pireps && enOn(), adv: S.av.adv && enOn(), gtg: S.gtg.on, ifi: S.ifi.on };
    pop.querySelectorAll("input[data-av]").forEach((i) => { i.checked = !!av[i.dataset.av]; i.disabled = !S.layers.aviation; });
    $("txAvSub").classList.toggle("off", !S.layers.aviation);
    { const pi = pop.querySelector("input[data-pin]"); if (pi) pi.checked = !!S.pin; const ci = pop.querySelector("input[data-counties]"); if (ci) ci.checked = !!S.counties; }
    { const ni = pop.querySelector("input[data-nws]"); if (ni) { const n = DEFAULT_LAYERS.filter((k) => S.layers[k]).length; ni.checked = S.warn && n === DEFAULT_LAYERS.length; ni.indeterminate = S.warn && n > 0 && n < DEFAULT_LAYERS.length; $("txNwsNote").textContent = !S.warn ? "hidden on the map for this visit; outlooks stay, and the venue's alerts stay in the side panel" : ni.indeterminate ? "some hazards only (see More layers): tick to show all" : "all hazards; full names in the side panel"; } }
    pop.querySelectorAll("input[data-quick]").forEach((i) => { const k = i.dataset.quick; i.checked = !!QUICK[k].on(); const n = pop.querySelector(`[data-quick-note="${k}"]`); if (n) { if (!n.dataset.base) n.dataset.base = n.textContent; const q = quickNote(k); n.textContent = q ? q + " · " + n.dataset.base : n.dataset.base; } });
    { const adv = [...LAYER_KEYS.filter((k) => !DEFAULT_LAYERS.includes(k) && S.layers[k]), ...["spc", "nhc", "reports", "points"].filter((k) => S.show[k]), S.gauges === "all" ? "gauges" : null].filter(Boolean); // what is on beyond the defaults (county lines are a default)
      $("txLyrAdvN").textContent = adv.length ? adv.length + " on" : ""; }
    pop.querySelectorAll("input[data-show]").forEach((i) => { i.checked = !!S.show[i.dataset.show]; }); pop.querySelectorAll("input[data-gauges]").forEach((i) => { i.checked = i.value === S.gauges; });
    { const ri = pop.querySelector("input[data-radar]"); ri.checked = !!S.radar && isLive(); ri.disabled = !isLive();
      $("txRadarNote").textContent = !isLive() ? "Live only: current radar doesn't belong on a demo or a replay" : S.radar && radar.valid ? radarText() + " · " + RADAR_CREDIT : "NOAA MRMS base reflectivity · refreshed every 5 minutes while on · about 0.3 MB per view"; }
    $("txLayersSum").textContent = layersSummary(); $("txLayersBtn").setAttribute("aria-label", "Layers: " + layersSummary() + " on. Open to change");
    // the panel's state line: time and layers stay in view while the details scroll; layers not drawn now, briefly why
    const missing = LAYER_KEYS.filter((k) => S.layers[k] && layerNote(k) && !(k === "aviation" && viewDay())) /* aviation is partly drawn in Day 2/3: the picker says which part */, cur = missing.filter((k) => ["smoke", "tropical", "coastal", "heat", "wind"].includes(k)), own = missing.filter((k) => !["smoke", "tropical", "coastal", "heat", "wind"].includes(k));
    const why = missing.length ? `<span class="tx-psnote">Not drawn in ${esc(viewName())}: ${[cur.length ? cur.map((k) => LAYER_NAME[k]).join(", ") + " (current only)" : "", own.length ? own.map((k) => LAYER_NAME[k]).join(", ") + (winterView() || fireView() ? " (this view shows " + (winterView() ? "winter" : "fire") + " only)" : " (see Layers)") : ""].filter(Boolean).map(esc).join("; ")}</span>` : "";
    void why; // the per-layer "Not drawn now" notes are in the picker
  }
  /* the picker scrolls on small screens: show "More below" until its end is in view */
  const popMore = () => { const pop = $("txLayersPop"); if (!pop || pop.hidden) return; pop.classList.toggle("more", pop.scrollTop + pop.clientHeight < pop.scrollHeight - 8); };
  $("txLayersPop").addEventListener("scroll", popMore, { passive: true });
  /* a press on a row focuses it, and the browser then scrolls it clear of the pinned buttons (scroll-padding): the row moved
     between press and release and the click was lost (the last rows: Radar, Icing guidance). Hold the position while pressed;
     a touch drag cancels the press, so scrolling by finger still works */
  { const pop = $("txLayersPop"); let pressTop = null;
    pop.addEventListener("mousedown", (e) => { if (e.target.closest(".tx-lt")) e.preventDefault(); }); // no focus scroll from a press; the click still toggles
    pop.addEventListener("pointerdown", () => { pressTop = pop.scrollTop; }, true);
    pop.addEventListener("scroll", () => { if (pressTop != null && pop.scrollTop !== pressTop) pop.scrollTop = pressTop; });
    for (const ev of ["pointerup", "pointercancel"]) document.addEventListener(ev, () => { setTimeout(() => { pressTop = null; }, 0); }, true); } window.addEventListener("resize", popMore);
  // keyboard: a focused control is scrolled clear of the pinned actions
  $("txLayersPop").addEventListener("focusin", (e) => { const l = e.target.closest(".tx-lt"); if (l && e.target.matches(":focus-visible")) l.scrollIntoView({ block: "nearest" }); popMore(); }); // keyboard only: a pointer press must not move the row it is pressing
  const popOpen = (open) => { const pop = $("txLayersPop"), btn = $("txLayersBtn"); if (!open && pop.hidden) return; pop.hidden = !open; btn.setAttribute("aria-expanded", String(open)); if (open) { syncLayers(); pop.scrollTop = 0; const f = pop.querySelector("input:not([disabled])"); if (f) f.focus(); requestAnimationFrame(popMore); } };
  $("txLayersBtn").addEventListener("click", () => { whenOpen(false); popOpen($("txLayersPop").hidden); });
  /* Time: the views in a short list under one button, so time, layers and map area share one toolbar row */
  const whenOpen = (open) => { const pop = $("txWhenPop"), btn = $("txWhenBtn"); if (!pop) return; pop.hidden = !open; btn.setAttribute("aria-expanded", String(open)); if (open) { const f = pop.querySelector('.tx-tb[aria-pressed="true"]') || pop.querySelector(".tx-tb:not([hidden])"); if (f) f.focus(); } };
  $("txWhenBtn").addEventListener("click", () => { popOpen(false); whenOpen($("txWhenPop").hidden); });
  $("txWhenPop").addEventListener("click", (e) => { if (e.target.closest(".tx-tb")) { whenOpen(false); $("txWhenBtn").focus(); } });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("txWhenPop").hidden) { whenOpen(false); $("txWhenBtn").focus(); e.preventDefault(); } }, true);
  document.addEventListener("pointerdown", (e) => { if (!$("txWhenPop").hidden && !$("txWhen").contains(e.target)) whenOpen(false); });
  $("txPanelBody").addEventListener("click", (e) => { if (e.target.closest("[data-open-layers]")) { e.stopPropagation(); popOpen(true); }
    const pr = e.target.closest("[data-preset]"); if (pr) applyPreset(pr.dataset.preset);
    { const sg = e.target.closest("[data-sugg]"), so = e.target.closest("[data-sugg-off]"), sh = e.target.closest("[data-sugg-hide]");
      if (sg && QUICK[sg.dataset.sugg]) { S.auto = false; QUICK[sg.dataset.sugg].set(true, +sg.dataset.suggDay || null, true); S.sel = null; S.point = null; startModel(); drawAll(); }
      if (so && QUICK[so.dataset.suggOff]) { QUICK[so.dataset.suggOff].set(false); drawAll(); }
      if (sh) { S.suggHide = { ...(S.suggHide || {}), [sh.dataset.suggHide]: true }; renderPanel(); } }
    if (e.target.closest("[data-vfc]")) loadVfc();
    if (e.target.closest("[data-ol-refresh]")) loadOutlook(true);
    const og = e.target.closest("[data-ol-go]"); if (og && og.dataset.olGo) outlookGo(og.dataset.olGo, og.dataset.olKey); });
  $("txLayersPop").addEventListener("change", (e) => {
    const i = e.target; if (!i.matches("input")) return;
    if (i.dataset.layer) { S.auto = false; S.layers[i.dataset.layer] = i.checked; if ((!S.layers.winter && winterView()) || (!S.layers.fire && fireView())) S.view = "active"; }
    else if (i.hasAttribute("data-radar")) S.radar = i.checked;
    else if (i.hasAttribute("data-nws")) { S.warn = i.checked; if (!i.checked) S.auto = false; if (i.checked && !DEFAULT_LAYERS.some((k) => S.layers[k])) { S.auto = false; DEFAULT_LAYERS.forEach((k) => (S.layers[k] = true)); } }
    else if (i.dataset.quick && QUICK[i.dataset.quick]) { S.auto = false; QUICK[i.dataset.quick].set(i.checked); startModel(); }
    else if (i.hasAttribute("data-gauges")) { if (i.checked) S.gauges = i.value; }
    else if (i.dataset.show) S.show[i.dataset.show] = i.checked; // map only: the side panel keeps its forecast
    else if (i.hasAttribute("data-counties")) { S.counties = i.checked; try { localStorage.setItem("threats_counties_v2", S.counties ? "1" : "0"); } catch (e) { /* not remembered */ } }
    else if (i.hasAttribute("data-pin")) { S.pin = i.checked; try { localStorage.setItem("threats_pin", S.pin ? "1" : "0"); } catch (e) { /* not remembered */ } }
    else if (i.dataset.av === "apt") S.av.apt = i.checked;
    else if (i.dataset.av === "pireps" || i.dataset.av === "adv") { S.av[i.dataset.av] = i.checked; if (i.checked) S.en.on = true; }
    else if (i.dataset.av === "gtg") { S.gtg.on = i.checked; if (i.checked) S.en.on = true; }
    else if (i.dataset.av === "ifi") { S.ifi.on = i.checked; if (i.checked) S.en.on = true; renderBar(); }
    S.sel = null; drawAll();
  });
  $("txLayersPop").addEventListener("click", (e) => {
    if (e.target.closest("[data-layers-close]")) { popOpen(false); $("txLayersBtn").focus(); return; }
    const showAll = (v) => Object.keys(S.show).forEach((k) => (S.show[k] = v));
    if (e.target.closest("[data-layers-all]")) { S.auto = false; LAYER_KEYS.forEach((k) => (S.layers[k] = true)); Object.assign(S.av, { apt: true, pireps: true, adv: true }); showAll(true); S.gauges = "all"; S.radar = isLive(); S.pin = true; S.counties = true; S.sel = null; drawAll(); return; }
    if (e.target.closest("[data-layers-reset]")) { S.auto = false; S.warn = true; LAYER_KEYS.forEach((k) => (S.layers[k] = false)); S.radar = false; Object.assign(S.av, { apt: true, pireps: true, adv: true }); S.gtg.on = false; S.ifi.on = false; showAll(false); S.gauges = "off"; S.pin = false; /* county lines are basemap context, not a hazard: Clear leaves them */ if (winterView() || fireView()) S.view = "active"; renderBar(); S.sel = null; drawAll(); return; }
    if (e.target.closest("[data-layers-defaults]")) { S.warn = true; LAYER_KEYS.forEach((k) => (S.layers[k] = isLive() ? DEFAULT_LAYERS.includes(k) : true)); S.radar = isLive(); S.auto = false; S.autoAdded = {}; Object.assign(S.av, { apt: true, pireps: true, adv: true }); S.gtg.on = false; S.ifi.on = false; S.suggHide = {}; // Reset to defaults: radar and the NWS warnings, watches and advisories only (heads-up#76 7462378511); the aviation guidance overlays off
      Object.assign(S.show, { labels: false, spc: false, ero: false, reports: false, points: false, nhc: false }); S.gauges = "off"; S.pin = true; S.counties = true; try { localStorage.removeItem("threats_counties_v2"); localStorage.removeItem("threats_counties"); } catch (e) { /* none */ } if (winterView() || fireView()) S.view = "active"; renderBar(); S.sel = null; drawAll(); }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("txLayersPop").hidden) { popOpen(false); $("txLayersBtn").focus(); e.preventDefault(); } }, true);
  document.addEventListener("pointerdown", (e) => { if (!$("txLayersPop").hidden && !$("txLyr").contains(e.target)) popOpen(false); });
  $("modelChk").addEventListener("change", () => { S.model = $("modelChk").checked; startModel(); drawAll(); });
  document.querySelectorAll(".tx-hb").forEach((b) => b.addEventListener("click", () => { S.hazard = b.dataset.hz; drawAll(); }));
  $("txChips").addEventListener("click", (e) => { if (e.target.closest("[data-warn-show]")) { S.warn = true; drawAll(); const c = document.querySelector("[data-maplist-chip], #txLayersBtn"); if (c) c.focus(); return; } if (e.target.closest("[data-maplist]")) return openMapList(); const v = e.target.closest("[data-view-go]"); if (v) setView(v.dataset.viewGo); if (e.target.closest("[data-sources]")) { S.sel = null; S.point = null; openSheet(); drawAll(); const s = document.querySelector(".px-sources"); if (s) s.scrollIntoView({ block: "nearest" }); } });
  $("txSheetBtn").addEventListener("click", () => setSheet(S.sheet === "open" ? "peek" : "open"));
  $("txPeek").addEventListener("click", () => setSheet("open"));
  /* top bar: live preview vs fictional demo, and the matching venue choices */
  function renderBar() {
    const live = isLive(), arc = isArchive();
    { const ctl = document.querySelector(".tx-demo-ctl"), home = live ? $("txDataHome") : $("txDemo"); if (ctl && home && ctl.parentNode !== home) home.appendChild(ctl); $("txDemo").hidden = live; } // LIVE PREVIEW: the page header's chip says it once
    $("txBadge").textContent = live ? "LIVE PREVIEW" : arc ? "ARCHIVED SAMPLE" : "DEMO DATA"; $("txBadge").classList.toggle("live", live); $("txBadge").classList.toggle("arc", arc);
    $("txDemo").classList.toggle("live", live); $("txDemo").classList.toggle("arc", arc);
    // the icing overlay's saved records are official NOAA guidance even on a demo page: say so in the banner
    const saved = [S.gtg.on && S.gtg.src === "fixture" ? "turbulence" : null, S.ifi.on && S.ifi.src === "fixture" ? "icing" : null].filter(Boolean);
    const ifiNote = saved.length ? " The " + saved.join(" and ") + " overlay" + (saved.length > 1 ? "s are" : " is") + " different: saved official NOAA guidance (" + saved.map((x) => (x === "turbulence" ? "GTG" : "IFI")).join(", ") + "; the cycle is on the status line), not demo data." : "";
    $("txBarText").textContent = (live ? "Branch preview of official NWS and SPC feeds. Not for operational decisions." : arc ? "Real official messages replayed through the live adapter, at their own time. Not a live observation." : "Fictional products for layout review. Nothing here was issued by NWS or SPC.") + ifiNote;
    $("stepField").hidden = !arc || !(data && data.archive && data.archive.messages.length);
    if (arc && data && data.archive) { $("demoStep").innerHTML = data.archive.messages.map((m, i) => `<option value="${i + 1}">Msg ${i + 1}/${data.archive.steps} · ${esc(m.action || "")} · ${esc(T.fmtTime(m.sent, venue.tz))}</option>`).join(""); $("demoStep").value = String(data.archive.step); }
    const opts = arc ? ARCHIVE_VENUES[S.scenario].map((v) => ({ id: v.id, label: v.label })) : live ? [...(S.entryVenue ? [{ id: "entry", label: "Linked venue: " + S.entryVenue.name }] : []), ...liveVenues()] : [{ id: "inside", label: "Inside the warning" }, { id: "edge", label: "Near the warning edge" }, { id: "outside", label: "Outside the warning" }];
    $("demoVenue").innerHTML = opts.map((o) => `<option value="${esc(o.id)}">${esc(o.label)}</option>`).join("");
    $("demoVenue").value = arc ? (S.archiveVenue || (venue && ARCHIVE_VENUES[S.scenario].some((x) => x.id === venue.id) ? venue.id : ARCHIVE_VENUES[S.scenario][0].id)) : live ? (S.entryVenue ? "entry" : S.liveVenue) : S.venueKey;
    $("demoScenario").value = S.scenario;
    const sub = document.querySelector(".statusbar .page-sub"); if (sub) sub.textContent = live ? "Preview · weather threats · live official feeds" : arc ? "Preview · weather threats · archived official sample" : "Preview · weather threats · demo data";
    O.setChip(live ? "LIVE PREVIEW" : arc ? "ARCHIVED SAMPLE" : "DEMO DATA", live ? "live" : "warn", live ? "Official feeds, branch preview" : "Fictional products for layout review");
  }
  $("demoScenario").addEventListener("change", () => {
    S.scenario = $("demoScenario").value; S.sel = null; S.point = null; S.step = null; S.archiveVenue = null;
    renderBar(); load(); startModel(); drawAll();
  });
  $("demoVenue").addEventListener("change", () => {
    const v = $("demoVenue").value;
    if (isArchive()) S.archiveVenue = v; else if (isLive()) { if (v !== "entry") { S.entryVenue = null; S.liveVenue = v; } } else { S.venueKey = v; S.entryVenue = null; }
    S.sel = null; S.point = null; load(); renderBar(); drawAll(); if (S.scope === "venue" && map) map.easeTo({ center: [venue.lon, venue.lat], padding: pad(), duration: 400 });
  });
  $("demoStep").addEventListener("change", () => { S.step = +$("demoStep").value; S.sel = null; S.point = null; load(); renderBar(); drawAll(); });
  function fitArchive() {
    if (!map || !ready || !isArchive() || S.fitted === S.scenario) return; S.fitted = S.scenario;
    if (S.scope === "venue") { map.jumpTo(venueCamera()); return; }
    const p = data.products.find((x) => x.geometry); if (p) { const b = T.bbox(p.geometry); map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: pad(), maxZoom: 8.5, duration: 0 }); }
  }
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented) return; // the Layers picker handled it
    if (S.sel || S.point) { S.sel = null; S.point = null; drawAll(); $("txPanelBody").focus({ preventScroll: true }); }
    else if (phone() && S.sheet === "open") setSheet("peek");
  });
  /* our own lines and dots follow the page theme (both basemaps) */
  function themePaints(c) {
    const set = (id, k, v) => { if (map.getLayer(id)) map.setPaintProperty(id, k, v); };
    set("ring", "line-color", c.text); set("hl", "line-color", c.text); set("hl-top-case", "line-color", c.halo); set("m-hull", "line-color", c.muted); set("pt", "circle-stroke-color", c.text);
    set("cnty-lines", "line-color", c.muted); set("cnty-labels", "text-color", c.muted); set("cnty-labels", "text-halo-color", c.halo);
    if (map.hasImage("hatch")) map.removeImage("hatch"); map.addImage("hatch", hatch(), { pixelRatio: 2 });
  }
  window.addEventListener("ops:theme", async () => {
    if (!ready) return; const c = pal();
    if (street) { // swap the street map's light/dark style, keeping our sources and layers
      const next = await streetStyle(light() ? "light" : "dark"); if (!next) { themePaints(c); drawAll(); return; }
      glyphsDown = false; FONT = fontNow(); // the new style brings the street map's own glyphs back; re-tested once it loads
      const prev = map.getStyle(), keepSrc = Object.fromEntries(Object.entries(prev.sources).filter(([k]) => !next.sources[k]));
      const ours = prev.layers.filter((l) => OUR.includes(l.id) || l.id === "radar").map((l) => (l.type === "symbol" && l.layout && l.layout["text-font"] ? { ...l, layout: { ...l.layout, "text-font": FONT } } : l));
      map.once("style.load", () => { outlineUnderStreets(); orderOverBase(); themePaints(pal()); radar.tiles = null; drawAll(); checkGlyphs(); healthSoon(); }); // hatch is re-added in themePaints
      map.setStyle(next, { diff: false, transformStyle: () => ({ ...next, sources: { ...next.sources, ...keepSrc }, layers: [...next.layers, ...ours] }) }); // a full reload, so style.load runs
      return; }
    map.setPaintProperty("bg", "background-color", c.land); map.setPaintProperty("lakes", "fill-color", c.water); map.setPaintProperty("states", "line-color", c.line);
    map.setPaintProperty("cities", "text-color", c.muted); map.setPaintProperty("cities", "text-halo-color", c.halo);
    themePaints(c); drawAll();
  });

  /* phone: this page only gets a compact header; the tool navigation sits behind a Menu button */
  (function compactHeader() {
    const util = document.querySelector(".statusbar .utility"), nav = document.querySelector(".navbar");
    if (!util || !nav) return;
    nav.id = nav.id || "txNav";
    const b = document.createElement("button"); b.type = "button"; b.className = "chip noprint tx-menu"; b.id = "txMenuBtn"; b.textContent = "MENU";
    b.setAttribute("aria-expanded", "false"); b.setAttribute("aria-controls", nav.id);
    b.addEventListener("click", () => { const open = !document.body.classList.contains("tx-nav-open"); document.body.classList.toggle("tx-nav-open", open); b.setAttribute("aria-expanded", String(open)); measure(); });
    util.prepend(b);
  })();
  function measure() { const top = $("tx").getBoundingClientRect().top + window.scrollY; document.body.style.setProperty("--tx-top", Math.round(top) + "px"); if (map) map.resize(); sheetVar(); }
  window.addEventListener("resize", measure);

  /* Entry context. Direct entry opens National. A link that names a venue (a future Event Manager link:
     ?lat=..&lon=..&name=..[&tz=..]) opens Venue centred there. Review links: ?scenario= ?venue= ?view= ?scope= ?model=1 ?sel= ?sheet= */
  try {
    const q = new URLSearchParams(location.search);
    if (["live", "overlap", "multi", "quiet", "unavailable", "outage-expired", "archive-lox", "archive-reports-delaware", "archive-mtr", "archive-ww705", "archive-flood-day", "archive-flood-afternoon", "archive-flood-outage", "archive-flood-night", "archive-winter-advisory", "archive-winter-warning", "archive-winter-outlook", "archive-fire-day4", "archive-fire-day2", "archive-fire-day1", "archive-fire-watch", "archive-fire-warning", "archive-fire-incidents", "archive-smoke-chicago", "archive-smoke-metlife", "archive-smoke-forecast-0714", "archive-smoke-forecast-0715", "archive-tropical-watch", "archive-tropical-warning", "archive-coastal-flagler", "archive-aviation-chicago", "archive-aviation-enroute"].includes(q.get("scenario"))) S.scenario = q.get("scenario");
    if (["inside", "edge", "outside"].includes(q.get("venue"))) S.venueKey = q.get("venue");
    if (q.get("labelv")) S.labelv = q.get("labelv"); // the label test page's variants (see LABEL_VARIANTS)
    const lat = parseFloat(q.get("lat")), lon = parseFloat(q.get("lon"));
    if (isFinite(lat) && isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      const full = (q.get("name") || "Event venue").trim(), cut = full.indexOf(", "); // "Huntington Bank Field, 100 Alfred Lerner Way, Cleveland, OH": the name is the part before the address
      S.entryVenue = { id: "entry", name: ((n) => n.length <= 80 ? n : n.slice(0, 79).replace(/\s+\S*$/, "") + "…")(cut > 0 ? full.slice(0, cut) : full), city: q.get("city") || (cut > 0 ? full.slice(cut + 2) : ""), lat, lon, tz: q.get("tz") || null /* no tz= in the link: looked up from the venue's position (withTz) */ };
      S.scope = "venue";
    }
    if (["outlook", "active", "day1", "day2", "day3", "winter", "fire", "rain"].includes(q.get("view"))) S.view = q.get("view");
    // a fresh live visit (no view, layers, selection or aviation in the link) opens on the venue's next 7 days
    else if (S.scenario === "live" && !q.get("layers") && !q.get("sel") && !q.get("air") && !q.get("rt") && !q.get("gtg") && !q.get("ifi") && !q.get("focus")) S.view = "outlook";
    if (q.get("air")) S.air = q.get("air").toUpperCase().split(",").filter((x) => /^[A-Z][A-Z0-9]{3}$/.test(x)).slice(0, 4);
    if (/^[A-Z][A-Z0-9]{3}$/i.test(q.get("ap") || "")) S.ap = q.get("ap").toUpperCase();
    try { const r = JSON.parse(q.get("rt") || "null"); if (r && /^[A-Z][A-Z0-9]{3}$/i.test(r.o || "") && /^[A-Z][A-Z0-9]{3}$/i.test(r.d || "") && Number.isInteger(r.lo) && Number.isInteger(r.hi) && r.hi > r.lo) S.route = { o: r.o.toUpperCase(), d: r.d.toUpperCase(), lo: r.lo, hi: r.hi }; } catch (x) { /* ignored */ }
    { const m = /^(\d{1,5})-(\d{1,5})$/.exec(q.get("alt") || ""); if (m && +m[2] > +m[1]) S.en.alt = [+m[1], +m[2]]; }
    if (q.get("at") && !isNaN(Date.parse(q.get("at")))) S.en.atIso = new Date(q.get("at")).toISOString();
    if (["1", "2", "3"].includes(q.get("age"))) S.en.age = +q.get("age");
    if (q.get("fit") === "route") S.fit = "route";
    if (q.get("gtg") === "1") { S.gtg.on = true; S.en.on = true; }
    if (/^\d{1,2}$/.test(q.get("gfh") || "") && +q.get("gfh") <= 18) S.gtg.fh = +q.get("gfh");
    if (/^\d{3,5}$/.test(q.get("gft") || "") && window.ThreatsGTG && window.ThreatsGTG.HEIGHTS.some((h) => h.ft === +q.get("gft"))) S.gtg.ft = +q.get("gft");
    if (["light", "medium", "heavy"].includes(q.get("gcls"))) S.gtg.cls = q.get("gcls");
    if (q.get("ifi") === "1") { S.ifi.on = true; S.en.on = true; }
    if (["prob", "sev"].includes(q.get("ifield"))) S.ifi.field = q.get("ifield");
    if (q.get("ifisrc") === "fixture") S.ifi.src = "fixture"; // the official records saved in tests/fixtures/threats/ifi (labelled replay)
    if (/^\d{10}$/.test(q.get("icyc") || "")) S.ifi.cyc = q.get("icyc");
    if (/^\d{10}$/.test(q.get("gcyc") || "")) S.gtg.cyc = q.get("gcyc");
    if (q.get("gtgsrc") === "fixture") S.gtg.src = "fixture"; // the saved official GTG records (tests/fixtures/threats/gtg) // a pinned cycle (Planner findings link to the cycle they used)
    { const f = (q.get("focus") || "").split(",").map(Number); if (f.length === 2 && f.every(Number.isFinite) && Math.abs(f[0]) <= 180 && Math.abs(f[1]) <= 90) S.focus = f; }
    if (S.route) S.air = [...new Set([...S.air, S.route.o, S.route.d])].slice(0, 4);
    if (+q.get("fday") >= 1 && +q.get("fday") <= 8) S.fday = +q.get("fday");
    if (+q.get("rday") >= 1 && +q.get("rday") <= 5) S.rday = +q.get("rday");
    if (q.get("rx") === "1") S.rx = true;
    if (q.get("ctn") === "1") S.ctn = true;
    if (q.get("radar") === "1") S.radar = true;
    for (const k of ["labels", "spc", "ero", "reports", "points", "nhc"]) if (q.get(k) === "0" || q.get(k) === "1") S.show[k] = q.get(k) === "1"; // map-only toggles: ?labels=0, ?reports=1 …
    if (["off", "flood", "all"].includes(q.get("gauges"))) S.gauges = q.get("gauges"); // river gauges: ?gauges=flood
    try { if (localStorage.getItem("threats_pin") === "0") S.pin = false; } catch (e) { /* no storage: marker shown */ }
    S.counties = true; // county lines are on by default (owner, heads-up#76); a choice to turn them off is remembered
    /* a versioned key: an "off" stored before county lines became the default (threats_counties) no longer hides them; a choice made
       since (threats_counties_v2) is remembered */
    try { localStorage.removeItem("threats_counties"); if (localStorage.getItem("threats_counties_v2") === "0") S.counties = false; } catch (e) { /* no storage: on */ }
    if (q.get("counties") === "0") S.counties = false; else if (q.get("counties") === "1") S.counties = true;
    if (q.get("pin") === "0") S.pin = false; else if (q.get("pin") === "1" || q.get("scope") === "venue") S.pin = true;
    if (q.get("layers")) { const L = q.get("layers").split(","); if (L.includes("aviation")) S.en.on = true; Object.keys(S.layers).forEach((k) => (S.layers[k] = L.includes(k))); } // keeps the picker's order
    else if (S.scenario !== "live") Object.keys(S.layers).forEach((k) => (S.layers[k] = true)); // demo and archived samples: their shared selection is every layer
    else if (S.gtg.on || S.ifi.on || q.get("air") || q.get("rt") || q.get("alt")) S.layers.aviation = true; // a live link naming aviation content and no layers
    /* a fresh live visit: radar and the current NWS warnings, watches and advisories (with storm reports and MDs); fire, smoke and
       aviation stay off until chosen. ?layers=none opens with nothing, ?radar=0 without radar */
    else { ["severe", "flood", "winter", "heat", "wind", "tropical", "coastal"].forEach((k) => (S.layers[k] = true)); if (q.get("radar") !== "0") S.radar = true; S.auto = false; } // no automatic overlays until the dynamic-layer rules are reworked and reviewed (heads-up#76 7462378511)
    if (S.view === "winter") S.layers.winter = true;
    if (S.view === "fire") S.layers.fire = true;
    if (S.view === "rain") S.show.ero = true;
    if (FX.WSSI_LEVELS.includes(q.get("wlevel"))) S.wlevel = q.get("wlevel");
    if (q.get("wwin") && !isNaN(Date.parse(q.get("wwin")))) S.wwin = new Date(q.get("wwin")).toISOString();
    if (["national", "venue"].includes(q.get("scope"))) S.scope = q.get("scope");
    if (q.get("model") === "1") S.model = true;
    if (["tornado", "wind", "hail"].includes(q.get("hazard"))) S.hazard = q.get("hazard");
    if (q.get("sel")) S.sel = q.get("sel");
    if (q.get("step")) S.step = +q.get("step") || null;
    if (q.get("avenue")) S.archiveVenue = q.get("avenue");
    S.sheet = q.get("sheet") === "open" ? "open" : q.get("sheet") === "peek" ? "peek" : null;
  } catch (e) { /* no URL state */ }
  renderBar();
  if (!phone()) $("txLegend").open = false; // desktop: legend starts collapsed so it never covers the map
  $("txLegend").addEventListener("toggle", () => $("txLegend").style.setProperty("--chips-h", ($("txChips").offsetHeight || 0) + "px"));
  load(); measure(); stage("top bar", renderTop); stage("panel", renderPanel);
  stage("layer feeds", syncFeeds); // live: only the selected layers' feeds (none on a fresh visit)
  // live: redraw on every feed update, and every 30 s so countdowns, expirations and staleness stay true
  Live.onUpdate(() => { if (isLive() && liveReady) { load(); drawAll(); } });
  setInterval(() => { if (isLive() && liveReady) { load(); drawAll(); } }, 30e3);
  startModel();
  setSheet(phone() ? (S.sheet || "peek") : "open");
  /* Planner's airport "View on map": frame the selected airport together with the venue (both stay in view) */

  function frameAirport(duration) {
    if (map && S.fit === "route") { const rr = routeEnds(); if (!rr) return false; const xs = [rr.o[0], rr.d[0]], ys = [rr.o[1], rr.d[1]]; map.fitBounds([[Math.min(...xs) - 0.3, Math.min(...ys) - 0.3], [Math.max(...xs) + 0.3, Math.max(...ys) + 0.3]], { padding: pad(), maxZoom: 9, duration }); framedAp = true; return true; }
    if (!map || !S.ap) return false;
    const p = (data.products || []).find((x) => x.family === "aviation" && x.airport === S.ap && Array.isArray(x.point)); if (!p) return false;
    const pts = [p.point]; if (S.scope === "venue" && venue && Number.isFinite(+venue.lon)) pts.push([+venue.lon, +venue.lat]);
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]), m = 0.05;
    map.fitBounds([[Math.min(...xs) - m, Math.min(...ys) - m], [Math.max(...xs) + m, Math.max(...ys) + m]], { padding: pad(), maxZoom: 10, duration });
    framedAp = true; return true;
  }
  createMap().then(() => {
    map.once("load", () => {
      mapLoaded = true;
      if (S.focus) { map.jumpTo({ center: S.focus, zoom: 6.5 }); framedAp = true; framedSel = true; S.fitted = S.scenario; return; } // a Planner GTG finding: its spot
      if ((S.ap || S.fit === "route") && frameAirport(0)) return; // otherwise drawAll frames it once the airport's report has loaded
      if (S.sel && byId(S.sel) && byId(S.sel).geometry) { const b = T.bbox(byId(S.sel).geometry); map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: pad(), maxZoom: 9, duration: 0 }); }
      else if (isArchive()) fitArchive();
      else if (S.scope === "venue") map.jumpTo(venueCamera());
      else map.fitBounds(CONUS, { padding: pad(), duration: 0 });
    });
  }).catch((e) => { $("txMap").innerHTML = `<p class="msg" style="padding:20px">The map could not load (${esc(e.message)}). The threat list still works.</p>`; });
  /* the host page (the Overview card) moves the venue without reloading the map: layers, view and time stay */
  function setVenue(v) {
    if (!v || !isFinite(+v.lat) || !isFinite(+v.lon) || !isLive()) return false;
    const n = String(v.name || "Venue").trim(), i = n.indexOf(", ");
    S.entryVenue = { id: "entry", name: i > 0 ? n.slice(0, i) : n, city: v.city || (i > 0 ? n.slice(i + 2) : ""), lat: +v.lat, lon: +v.lon, tz: v.tz || null };
    S.sel = null; S.point = null; S.autoNeed = null; load(); renderBar();
    if (S.scope === "venue" && map) map.jumpTo({ center: [venue.lon, venue.lat], padding: pad() }); // no animation: tiles load for the new spot at once
    drawAll();
    return true;
  }
  window.__threats = { S, drawAll, inView: (g, v) => inView(g, v), mapAlerts: () => mapAlerts(), labelTier: () => labelTier(), labelVariant: () => labelVariant(), LABEL_TIERS: { WIDE_KM, CLOSE_Z }, FIT_CODES, radar, setVenue, setLabels: (on) => { S.show.labels = !!on; drawAll(); }, get outlook() { return vo; }, get basemap() { return street ? "street" : "fallback"; }, retryStreet, base: { src: STREET_SRC, get down() { return baseDown; }, get glyphsDown() { return glyphsDown; }, get outline() { const v = map && map.getLayer("states") ? map.getLayoutProperty("states", "visibility") : "none"; return v !== "none"; }, recheck: () => recheckBase(), health: () => baseHealth() }, get venue() { return venue; }, get vfc() { return vfc; }, ifi: { get state() { return ifi.state; }, get reason() { return ifi.reason; }, get key() { return ifi.key; }, get latest() { return ifi.latest; }, get dec() { return ifi.dec; }, at: (lon, lat) => ifiAt([lon, lat]) }, gtg: { get state() { return gtg.state; }, get error() { return gtg.error; }, get key() { return gtg.key; }, get latest() { return gtg.latest; }, get dec() { return gtg.dec; }, at: (lon, lat) => gtgAt([lon, lat]) }, frameAirport, get map() { return map; }, get ready() { return ready; }, get liveReady() { return liveReady; }, get data() { return data; }, errors: drawErrors, diag: Live.diag };
})();
