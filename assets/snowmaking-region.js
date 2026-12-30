/* Snowmaking Outlook, Region tab (prototype, forecast-ops #223; owner decision on heads-up#76 8037694422, Option A):
   tonight's best run on a 1° grid across Indiana, Ohio, Kentucky and Michigan's south, plus the two public demo points.
   No other resort is named. Native NOAA first: HRRR at every cell and both demo points from the shared point layer
   (tools/noaa-points.py, fo-point/1), read from this site. Only when that file is missing or stale, and only on the personal
   profile, one Open-Meteo multi-point request (GFS seamless) as before; on the commercial profile, no Open-Meteo request.
   Forecast suitability against the demo profile only. */
(function () {
  "use strict";
  const C = window.SnowmakingCore, D = window.OpsData, K = window.SnowmakingCases;
  const BOX = { south: 37, north: 46, west: -88, east: -80, step: 1 };
  const VARS = ["temperature_2m", "relative_humidity_2m", "surface_pressure", "wind_speed_10m", "wind_gusts_10m", "precipitation", "rain", "showers", "snowfall", "weather_code"];
  const COLORS = { favorable: "#16A34A", marginal: "#EAB308", tooWarm: "#EF4444", unavailable: "#6B7280" };
  const STATUS = { favorable: "Favorable", marginal: "Marginal", tooWarm: "Too warm", unavailable: "Data unavailable" };
  let map = null, mapReady = null, markers = [];
  /* the shared point layer's HRRR file for this grid (schema 2, one entry per cell and demo point) */
  const NATIVE = "feeds/points/hrrr-snowmaking-region.json";
  const FRESH_H = 12; // an HRRR cycle older than this is not used (synoptic runs every 6 h, f048 lands about 2 h after the cycle)
  /* schema-2 units -> canonical fo-point/1 (the subset this tab reads) */
  const UNIT = { "°C": ["degC", (v) => v], kn: ["m/s", (v) => v / 1.943844], "m/s": ["m/s", (v) => v], mm: ["mm", (v) => v], Pa: ["hPa", (v) => v / 100], hPa: ["hPa", (v) => v] };
  const WANT = { temperature_2m: "degC", dew_point_2m: "degC", wind_speed_10m: "m/s", wind_gusts_10m: "m/s", precipitation: "mm", surface_pressure: "hPa" };
  const PTYPES = new Set(["rain", "snow", "sleet", "freezing_rain", "mix"]);
  /* the collector's field names behind what this tab reads (wind speed comes from u and v) */
  const USED_RAW = new Set(["temperature_2m", "dew_point_2m", "surface_pressure", "precipitation", "wind_u_10m", "wind_v_10m", "wind_gusts_10m",
    "rain_flag", "snow_flag", "freezing_rain_flag", "ice_pellets_flag"]);
  /* one point of the file as a fo-point/1 payload (window.OpsPoint.fromNoaaPoints does the same once it is on this page) */
  function payload(file, pt) {
    const d = pt.members && pt.members.deterministic, hr = (d && d.hourly) || {}, fields = {};
    Object.entries(WANT).forEach(([k, unit]) => { const u = UNIT[(file.units || {})[k]]; if (!u || u[0] !== unit || !Array.isArray(hr[k])) return;
      fields[k] = { units: unit, values: hr[k].map((v) => (Number.isFinite(v) ? u[1](v) : null)) }; });
    if (Array.isArray(hr.ptype)) fields.ptype = { units: "category", values: hr.ptype.map((v) => (PTYPES.has(v) ? v : null)) };
    return { schema: "fo-point/1", point: { lat: pt.lat, lon: pt.lon }, source: { id: file.model, provider: "NOAA/NCEP", product: String(file.model).toUpperCase(), license: file.license || null },
      run: file.cycle, step: 3600, times: file.times, fields };
  }
  /* licences a customer-facing page may use (the same two fo-point/1 allows commercially) */
  const COMMERCIAL_OK = new Set(["public-domain", "CC-BY-4.0"]);
  /* the file's entry for each wanted point (nearest within 0.01°), or the reason the whole file is not used. The licence is
     never assumed: on the commercial profile a file without one we can use is refused. */
  function nativeAnswers(file, points, now, { commercial = false } = {}) {
    if (!file || file.schema !== 2 || !Array.isArray(file.times) || !Array.isArray(file.points)) return { why: "not a point-layer file" };
    if (file.model !== "hrrr") return { why: `the file is ${file.model ? String(file.model).toUpperCase() : "an unnamed model"}, not HRRR` };
    if (commercial && !COMMERCIAL_OK.has(file.license)) return { why: file.license ? `its licence (${file.license}) isn't cleared for commercial use` : "it states no licence" };
    const age = (now - Date.parse(file.cycle)) / 36e5;
    if (!(age >= 0 && age <= FRESH_H)) return { why: `HRRR run ${Number.isFinite(age) ? Math.round(age) + " h old" : "time unknown"}` };
    /* a run NOAA throttled in part is written with gaps: not used, whatever the publishing job did. Only gaps in the
       fields this tab reads count (the collector's own names); a by-design gap elsewhere (visibility out of range) doesn't */
    const errs = file.stats && Number.isFinite(file.stats.errorCount) ? file.stats.errorCount : 0;
    const gaps = Object.keys(file.unavailableHours || {}).filter((k) => USED_RAW.has(k.split("@")[0])).length;
    if (errs || gaps) return { why: `part of the HRRR run failed to download (${errs ? errs + " file errors" : gaps + (gaps === 1 ? " field" : " fields") + " with missing hours"})` };
    const out = points.map((p) => { const m = file.points.find((x) => Math.abs(x.lat - p.lat) < 0.01 && Math.abs(x.lon - p.lon) < 0.01); return m ? payload(file, m) : null; });
    if (out.some((x) => !x)) return { why: "the file does not cover every cell" };
    /* parity S7: wind gaps live in each point's quality (SnowmakingCore.windGaps, the resort screen's rule) */
    const wg = points.reduce((n, p) => { const m = file.points.find((x) => Math.abs(x.lat - p.lat) < 0.01 && Math.abs(x.lon - p.lon) < 0.01);
      return n + C.windGaps(m.members && m.members.deterministic); }, 0);
    if (wg) return { why: `part of the HRRR run failed to download (wind missing at ${wg} point-${wg === 1 ? "hour" : "hours"})` };
    const need = ["temperature_2m", "dew_point_2m", "surface_pressure", "ptype"].filter((k) => !out[0].fields[k]);
    return need.length ? { why: `the file lacks ${need.join(", ")}` } : { answers: out };
  }

  /* the explicit private, non-commercial opt-in: only this lets the page ask Open-Meteo when NOAA's files can't be used */
  const personalOptIn = () => { try { return /[?&]data=personal(&|$)/.test(location.search); } catch (e) { return false; } };
  async function load({ sites, caseId }) {
    const cells = C.grid(BOX), points = [...cells, ...sites.map((s) => ({ lat: s.lat, lon: s.lon, site: s }))];
    if (caseId) return { points, cells: cells.length, answers: K.region(points), now: K.NOW, live: false, caseTitle: "Regional sample (" + (K.CASES[caseId] ? K.CASES[caseId].title : caseId) + ")" };
    const now = Date.now();
    const file = await D.getJSON(window.SnowmakingNoaa ? window.SnowmakingNoaa.feedUrl(D, NATIVE) : NATIVE, 15).catch(() => null), nat = nativeAnswers(file, points, now, { commercial: D.commercial === true });
    if (nat.answers) return { points, cells: cells.length, answers: nat.answers, now: Math.floor(now / C.H) * C.H, live: true, native: true, cycle: file.cycle,
      retrievedAt: (file && file.__retrievedAt) || new Date().toISOString(), generatedAt: file.generatedAt || null };
    /* no Open-Meteo request unless the URL explicitly opts in to the private profile (?data=personal); the commercial
       profile never does, and a shared link never carries the opt-in */
    if (D.commercial === true || !personalOptIn()) throw new Error(`Native NOAA data unavailable (${nat.why})`);
    const url = "https://api.open-meteo.com/v1/forecast?" + new URLSearchParams({ latitude: points.map((p) => p.lat).join(","), longitude: points.map((p) => p.lon).join(","),
      hourly: VARS.join(","), models: "gfs_seamless", temperature_unit: "fahrenheit", wind_speed_unit: "mph", precipitation_unit: "inch", timezone: "GMT", timeformat: "unixtime", forecast_days: 2 });
    const [j, meta] = await Promise.all([D.getJSON(url, 30), D.loadModelMeta({ hrrr: "ncep_hrrr_conus", gfs: "ncep_gfs013" }).catch(() => ({}))]);
    const answers = Array.isArray(j) ? j : j && j.hourly ? [j] : null;
    if (!answers || answers.length !== points.length) throw new Error((j && j.reason) || "no regional data");
    return { points, cells: cells.length, answers, now: Math.floor(Date.now() / C.H) * C.H, live: true, native: false, nativeWhy: nat.why, meta, retrievedAt: (j.__retrievedAt) || new Date().toISOString() };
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
  window.SnowmakingRegion = { BOX, load, render, score, NATIVE, nativeAnswers, payload, personalOptIn };
})();
