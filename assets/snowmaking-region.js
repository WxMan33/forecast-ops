/* Snowmaking Outlook, Region tab (prototype, forecast-ops #223; owner decision on heads-up#76 8037694422, Option A):
   tonight's best run on a 1° grid across Indiana, Ohio, Kentucky and Michigan's south, plus the two public demo points.
   No other resort is named. One Open-Meteo multi-point request (GFS seamless) for every cell and both demo points.
   Forecast suitability against the demo profile only. */
(function () {
  "use strict";
  const C = window.SnowmakingCore, D = window.OpsData, K = window.SnowmakingCases;
  const BOX = { south: 37, north: 46, west: -88, east: -80, step: 1 };
  const VARS = ["temperature_2m", "relative_humidity_2m", "surface_pressure", "wind_speed_10m", "wind_gusts_10m", "precipitation", "rain", "showers", "snowfall", "weather_code"];
  const COLORS = { favorable: "#16A34A", marginal: "#EAB308", tooWarm: "#EF4444", unavailable: "#6B7280" };
  const STATUS = { favorable: "Favorable", marginal: "Marginal", tooWarm: "Too warm", unavailable: "Data unavailable" };
  let map = null, mapReady = null, markers = [];

  async function load({ sites, caseId }) {
    const cells = C.grid(BOX), points = [...cells, ...sites.map((s) => ({ lat: s.lat, lon: s.lon, site: s }))];
    if (caseId) return { points, cells: cells.length, answers: K.region(points), now: K.NOW, live: false, caseTitle: "Regional sample (" + (K.CASES[caseId] ? K.CASES[caseId].title : caseId) + ")" };
    const url = "https://api.open-meteo.com/v1/forecast?" + new URLSearchParams({ latitude: points.map((p) => p.lat).join(","), longitude: points.map((p) => p.lon).join(","),
      hourly: VARS.join(","), models: "gfs_seamless", temperature_unit: "fahrenheit", wind_speed_unit: "mph", precipitation_unit: "inch", timezone: "GMT", timeformat: "unixtime", forecast_days: 2 });
    const [j, meta] = await Promise.all([D.getJSON(url, 30), D.loadModelMeta({ hrrr: "ncep_hrrr_conus", gfs: "ncep_gfs013" }).catch(() => ({}))]);
    const answers = Array.isArray(j) ? j : j && j.hourly ? [j] : null;
    if (!answers || answers.length !== points.length) throw new Error((j && j.reason) || "no regional data");
    return { points, cells: cells.length, answers, now: Math.floor(Date.now() / C.H) * C.H, live: true, meta, retrievedAt: (j.__retrievedAt) || new Date().toISOString() };
  }

  function score(data, profile, tz) {
    const r = C.regionTonight(data.points, data.answers, profile, { tz, now: data.now, hourEnding: !!data.live });
    return { cells: r.slice(0, data.cells), sites: r.slice(data.cells) };
  }
  const square = (c, h = BOX.step / 2) => ({ type: "Feature", properties: { status: c.status, longest: c.longest },
    geometry: { type: "Polygon", coordinates: [[[c.lon - h, c.lat - h], [c.lon + h, c.lat - h], [c.lon + h, c.lat + h], [c.lon - h, c.lat + h], [c.lon - h, c.lat - h]]] } });

  function ensureMap(el) {
    if (map) return mapReady;
    const theme = document.documentElement.dataset.theme === "light" ? "light" : "dark";
    map = new maplibregl.Map({ container: el, style: window.PB.style({ theme }), bounds: [[BOX.west - 0.6, BOX.south - 0.6], [BOX.east + 0.6, BOX.north + 0.6]],
      fitBoundsOptions: { padding: 8 }, minZoom: 4, maxZoom: 9, dragRotate: false, pitchWithRotate: false, attributionControl: false, cooperativeGestures: true });
    map.addControl(new maplibregl.AttributionControl({ compact: true }));
    map.touchZoomRotate.disableRotation();
    try { window.PB.attachShields(map); } catch (e) { /* badges are optional */ }
    const fit = () => { map.resize(); // credit starts collapsed (the (i) button opens it), so it never hides the southern cells
      el.querySelectorAll(".maplibregl-ctrl-attrib.maplibregl-compact-show").forEach((a) => { a.classList.remove("maplibregl-compact-show"); a.removeAttribute("open"); }); map.fitBounds([[BOX.west - 0.6, BOX.south - 0.6], [BOX.east + 0.6, BOX.north + 0.6]], { padding: 8, animate: false }); };
    if (window.ResizeObserver) new ResizeObserver(() => map && map.resize()).observe(el);
    mapReady = new Promise((res) => { if (map.loaded()) res(); else map.once("load", res); setTimeout(res, 8000); }).then(fit);
    return mapReady;
  }

  async function render({ data, profile, tz, sites }) {
    const out = score(data, profile, tz), counts = { favorable: 0, marginal: 0, tooWarm: 0, unavailable: 0 };
    out.cells.forEach((c) => counts[c.status]++);
    const n = out.cells.length, pct = (k) => Math.round((counts[k] / n) * 100);
    const lead = counts.unavailable === n ? "Forecast unavailable for the region"
      : `Favorable in ${pct("favorable")}% of the region · Marginal ${pct("marginal")}% · Too warm ${pct("tooWarm")}%`;
    const box = document.getElementById("smRegion");
    if (!box.querySelector("#smMap")) box.innerHTML = `<div data-top></div><div class="sm-map" id="smMap" role="img"></div><div data-bottom></div>`;
    box.querySelector("#smMap").setAttribute("aria-label", `Map of tonight's snowmaking status by 1-degree cell across Indiana, Ohio, Kentucky and southern Michigan. ${lead}.`);
    box.querySelector("[data-top]").innerHTML = `<h2 class="sm-h">Tonight across the region <span class="sm-sub">6 PM – 9 AM, best run per 1° cell</span></h2>
      <p class="sm-facts" data-region-lead>${lead}</p>
      <ul class="sm-rsites">${out.sites.map((s) => `<li data-site="${s.site.id}"><a href="?site=${s.site.id}">${s.site.short}</a> <span class="sm-pill sm-${s.status}">${STATUS[s.status]}</span>
        <span class="sm-sub">${s.status === "favorable" ? s.longest + " h run" : s.minWbF != null ? "min wet bulb " + C.wbText(s.minWbF, profile) + "°F" : ""}</span></li>`).join("")}</ul>
`;
    box.querySelector("[data-bottom]").innerHTML = `<p class="sm-legend">${Object.keys(STATUS).map((s) => `<span><span class="sm-cell sm-${s}">&nbsp;</span> ${STATUS[s]}</span>`).join("")}</p>
      <p class="sm-note">Grid cells are about 50 miles wide: a regional picture, not a resort forecast. Open a demo location for its hours.</p>`;
    await ensureMap(document.getElementById("smMap"));
    const fc = { type: "FeatureCollection", features: out.cells.map((c) => square(c)) };
    markers.forEach((m) => m.remove()); markers = [];
    if (map.getSource("sm-grid")) { map.getSource("sm-grid").setData(fc); addPins(out.sites); window.__sm = { map, cells: out.cells, sites: out.sites, counts }; return out; }
    const before = map.getLayer(window.PB.SLOTS.radar) ? window.PB.SLOTS.radar : undefined;
    map.addSource("sm-grid", { type: "geojson", data: fc });
    map.addLayer({ id: "sm-grid-fill", type: "fill", source: "sm-grid", paint: { "fill-color": ["match", ["get", "status"], "favorable", COLORS.favorable, "marginal", COLORS.marginal, "tooWarm", COLORS.tooWarm, COLORS.unavailable], "fill-opacity": 0.42 } }, before);
    map.addLayer({ id: "sm-grid-line", type: "line", source: "sm-grid", paint: { "line-color": "#0A0D12", "line-opacity": 0.35, "line-width": 0.5 } }, before);
    addPins(out.sites);
    window.__sm = { map, cells: out.cells, sites: out.sites, counts };
    return out;
  }
  function addPins(sites) {
    sites.forEach((s) => {
      const a = document.createElement("a"); a.href = `?site=${s.site.id}`; a.className = `sm-pin sm-${s.status}`; a.dataset.site = s.site.id;
      a.textContent = s.site.short; a.title = `${s.site.short}: ${STATUS[s.status]}`;
      markers.push(new maplibregl.Marker({ element: a, anchor: "left", offset: [-6, 0] }).setLngLat([s.lon, s.lat]).addTo(map));
    });
  }
  window.SnowmakingRegion = { BOX, load, render, score };
})();
