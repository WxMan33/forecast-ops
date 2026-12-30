/* Resort map and lift inventory view (prototype, forecast-ops #223, spec 8048921647): the "Resort map" mode of the Snowmaking
   page (?mode=resort&resort=<id>). An original operations map on the shared Predictable basemap with a paired list: a resort
   picker, filters by lift type and zone, public lift lines against the resort's published counts, and one bottom-to-top card for
   the selected lift (terminal ground elevations, rise, length, zones, the forecast cells its terminals fall in, nearby station
   age). Public data only (OpenStreetMap lift lines, USGS 3DEP terrain estimates), no affiliation; the resort's own trail map is
   linked, never reproduced. No operating status, availability or lift-specific wind. */
(function () {
  "use strict";
  const q = new URLSearchParams(location.search);
  if (q.get("mode") !== "resort") return;
  const R = window.ResortCore, $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  /* resorts with a public layout from ws2's data (assets/resort-data: served copies of tests/fixtures/resort) */
  const RESORTS = {
    "perfect-north": { tab: "Perfect North", name: "Perfect North Slopes", state: "IN", countSource: "perfectnorth.com", officialMap: { url: "https://perfectnorth.com/", label: "Perfect North's own site and trail map" } },
    breckenridge: { tab: "Breckenridge", name: "Breckenridge", state: "CO", countSource: "breckenridge.com (total only)", officialMap: { url: "https://www.breckenridge.com/the-mountain/about-the-mountain/mountain-info.aspx", label: "Breckenridge's own mountain info and trail map" } } };
  const resortId = RESORTS[q.get("resort")] ? q.get("resort") : "perfect-north";
  const COLORS = { chair: "#4FA3FF", gondola: "#C58BFF", carpet: "#F2B84B", tow: "#5FD3A8", surface: "#FF8A65" };
  const NA = (t) => `<span class="mt-na" data-na>${esc(t)}</span>`;
  const ft = (x) => `${Math.round(x).toLocaleString("en-US")} ft`;
  const st = { type: q.get("type") || null, zone: q.get("zone") || null, sel: q.get("lift") || null };
  let res = null, map = null, mapReady = null;

  const typeLabel = (t) => ({ chair: "Chair", gondola: "Gondola", carpet: "Carpet", tow: "Rope tow", surface: "Surface lift" })[t] || "Lift";
  const zoneName = (id) => (res.zones.find((z) => z.id === id) || {}).name || id;
  const locOf = (id) => res.forecast && (res.forecast.locations || []).find((l) => l.id === id);
  const exposedOf = (l) => l && res.forecast && (res.forecast.exposed || []).find((x) => x.id === l.id);
  const locName = (id) => { const l = locOf(id); return (l && l.name) || id; };
  const planAsset = (id) => res.forecast && (res.forecast.assets || []).find((a) => a.id === id);
  const elevText = (t) => { const e = R.bestElevation(t); if (!e) return NA("unknown");
    return `${esc(ft(e.m * R.M_FT))} <span class="sm-kn">${e.kind === "dem" ? "ground, terrain estimate" : e.kind === "resort" ? "resort figure" : "surveyed"}</span>`; };

  function syncUrl() {
    const u = new URLSearchParams({ mode: "resort", resort: resortId }); if (st.type) u.set("type", st.type); if (st.zone) u.set("zone", st.zone); if (st.sel) u.set("lift", st.sel);
    history.replaceState(null, "", "?" + u.toString());
  }
  function render() {
    renderHead(); renderList(); renderCard(); paintMap(); renderDetails(); syncUrl();
    document.body.dataset.ready = "1";
  }
  function renderHead() {
    const cov = R.coverage(res), zones = res.zones;
    $("rmHead").innerHTML = `<p class="sm-kicker">Lift inventory</p>
      <div class="sm-lead"><p class="sm-big"><b data-mapped>${cov.mapped}</b> <span>public lift line${cov.mapped === 1 ? "" : "s"}${cov.official != null ? ` · the resort lists ${cov.official}` : ""}</span></p>
        <div><p class="sm-facts">${cov.official != null ? `Published count: ${esc(RESORTS[resortId].countSource)}` : "No published count to check against"}${res.officialMap ? ` · <a href="${esc(res.officialMap.url)}" target="_blank" rel="noopener" data-official>${esc(res.officialMap.label || "Resort trail map")}</a>` : ""}</p></div></div>
      <div class="rm-filters" role="group" aria-label="Lift type"><button type="button" class="sm-tab" data-type=""${!st.type ? ' aria-pressed="true"' : ' aria-pressed="false"'}>All</button>${cov.rows.map((r) =>
        `<button type="button" class="sm-tab" data-type="${r.type}" aria-pressed="${st.type === r.type}"${r.mapped ? "" : " data-none"}><i class="rm-dot" style="background:${COLORS[r.type]}"></i>${esc(r.label)} <span class="sm-kn" data-count>${r.mapped}</span></button>`).join("")}</div>
      ${zones.length > 1 ? `<label class="rm-zone">Zone <select id="rmZone"><option value="">All zones</option>${zones.map((z) => `<option value="${esc(z.id)}"${st.zone === z.id ? " selected" : ""}>${esc(z.name)}</option>`).join("")}</select></label>` : ""}
      ${cov.missing.length ? `<p class="sm-note" data-missing>Fewer public lines than listed: ${esc(cov.missing.map((m) => `${m.missing} ${m.missing === 1 ? m.one : m.label.toLowerCase()} (${m.mapped} line${m.mapped === 1 ? "" : "s"}, the resort lists ${m.official})`).join(", "))}. Names aren't cross-checked against the resort, and lines marked "check" may be duplicates.</p>` : ""}`;
    $("rmHead").querySelectorAll("[data-type]").forEach((b) => b.addEventListener("click", () => { st.type = b.dataset.type || null; if (st.sel && !visible().some((a) => a.id === st.sel)) st.sel = null; render(); }));
    const zs = $("rmZone"); if (zs) zs.addEventListener("change", () => { st.zone = zs.value || null; if (st.sel && !visible().some((a) => a.id === st.sel)) st.sel = null; render(); });
  }
  const visible = () => R.filter(res, { type: st.type, zone: st.zone });
  function renderList() {
    const v = visible(), byType = R.TYPES.map((t) => ({ t, items: v.filter((a) => a.type === t.id) })).filter((g) => g.items.length);
    $("rmList").innerHTML = v.length ? byType.map((g) => `<h3 class="rm-gh">${esc(g.t.label)}</h3><ul class="rm-items">${g.items.map((a) => { const r = R.rise(a);
      return `<li><button type="button" class="rm-item" data-lift="${esc(a.id)}" aria-pressed="${st.sel === a.id}"><i class="rm-dot" style="background:${COLORS[a.type]}"></i><b>${esc(a.name || "Unnamed lift")}${a.flags.length ? ' <span class="mt-inc" data-flagged>check</span>' : ""}</b>
        <span class="sm-kn">${r ? `${r.ft >= 0 ? "+" : ""}${esc(r.ft.toLocaleString("en-US"))} ft rise${r.estimate ? " (est.)" : ""}` : "rise unknown"}</span></button></li>`; }).join("")}</ul>`).join("")
      : `<p class="sm-note">No mapped lifts match these filters.</p>`;
    $("rmList").querySelectorAll("[data-lift]").forEach((b) => b.addEventListener("click", () => select(b.dataset.lift, true)));
  }
  function select(id, fromList) {
    st.sel = st.sel === id && !fromList ? null : id; renderList(); renderCard(); paintMap(); syncUrl();
    if (st.sel && map && fromList) { const a = res.assets.find((x) => x.id === st.sel); if (a && a.line) map.fitBounds(lineBounds(a.line), { padding: 60, maxZoom: 16, duration: 0 }); }
    if (st.sel && window.matchMedia("(max-width: 720px)").matches) $("rmCard").scrollIntoView({ block: "nearest" });
  }
  const lineBounds = (L) => [[Math.min(...L.map((c) => c[0])), Math.min(...L.map((c) => c[1]))], [Math.max(...L.map((c) => c[0])), Math.max(...L.map((c) => c[1]))]];

  function weatherLines(a, e) {
    if (!res.forecast) return `<p class="sm-note" data-wx>${NA("Weather points not matched yet")}</p>`;
    const lb = e.bottom && locOf(e.bottom.id), lt = e.top && locOf(e.top.id), pa = planAsset(a.id);
    if (!lb && !lt) return `<p class="sm-note" data-wx>${NA("This lift's terminals aren't matched to forecast cells yet")}</p>`;
    /* terminal vs the cell's model ground, from the terminal's own target elevation (so the sign can't flip) */
    const cell = (l) => { if (!l || !l.hrrr) return NA("no cell"); const tf = l.target && Number.isFinite(l.target.ft) ? l.target.ft : null, d = tf != null ? Math.round(tf - l.hrrr.gridElevFt) : null;
      return `HRRR cell ${esc(l.hrrr.key.replace("hrrr:", ""))}, model ground ${esc(ft(l.hrrr.gridElevFt))}${d != null && Math.abs(d) >= 50 ? ` (terminal ${esc(ft(Math.abs(d)))} ${d > 0 ? "above" : "below"})` : ""}`; };
    const same = lb && lt && lb.hrrr && lt.hrrr && lb.hrrr.key === lt.hrrr.key;
    const stn = (res.forecast.stations || []).map((s) => ({ s, k: Math.min(...(s.nearest || []).filter((n) => n.id === (lb && lb.id) || n.id === (lt && lt.id)).map((n) => n.km), Infinity) })).filter((x) => x.k < Infinity).sort((x, y) => x.k - y.k)[0];
    return `<ul class="mt-lines" data-wx>
      ${same ? `<li data-wx-shared>Bottom and top share one forecast cell, so their model weather is the same: ${cell(lb).replace("(terminal", "(bottom")}</li>` : `<li>Bottom: ${cell(lb)}</li><li>Top: ${cell(lt)}</li>`}
      ${pa && pa.crossesZones ? `<li>Crosses zones: ${esc(pa.zones.map(zoneName).join(", "))}</li>` : ""}
      ${exposedOf(lt) ? `<li data-exposed>The top is an exposed upper point${exposedOf(lt).sharesCellWith && exposedOf(lt).sharesCellWith.length ? ` (its cell also covers ${esc(exposedOf(lt).sharesCellWith.map(locName).join(", "))})` : ""}. Its forecast is a weather input at a terrain point, not a lift-specific wind.</li>` : ""}
      ${stn ? `<li data-station>Nearest station: ${esc(stn.s.name)}, ${esc(stn.k.toFixed(1))} km away, last report ${stn.s.ageH != null ? esc(stn.s.ageH.toFixed(1)) + " h old" : NA("unknown")} (observed, not a forecast)</li>` : `<li>${NA("No station nearby")}</li>`}</ul>`;
  }
  function renderCard() {
    const a = st.sel && res.assets.find((x) => x.id === st.sel);
    if (!a) { $("rmCard").innerHTML = `<p class="sm-note" data-card="none">Pick a lift on the map or in the list to see its bottom and top.</p>`; return; }
    const e = R.ends(a), r = R.rise(a), L = R.lengthFt(a), dis = [e.bottom, e.top].filter(Boolean).flatMap(R.discrepancies);
    $("rmCard").innerHTML = `<div class="rm-card" data-card="${esc(a.id)}"><p class="sm-kicker">${esc(typeLabel(a.type))}${a.zoneIds.length ? ` · ${esc(a.zoneIds.map(zoneName).join(", "))}` : ""}</p>
      <h2 class="rm-name">${esc(a.name || "Unnamed lift")}</h2>
      ${e.bottom ? `<dl class="rm-bt"><div data-top><dt>Top</dt><dd>${elevText(e.top)}</dd></div><div data-rise><dt>Rise</dt><dd>${r ? `${esc(r.ft.toLocaleString("en-US"))} ft${r.estimate ? ' <span class="sm-kn">estimate from terrain, not a surveyed terminal height</span>' : ""}` : NA("unknown")}</dd></div><div data-bottom><dt>Bottom</dt><dd>${elevText(e.bottom)}</dd></div></dl>`
        : `<p class="sm-note" data-ends="unknown">${NA("Bottom and top unknown")}: no ground elevation at both ends yet, so the line isn't oriented.</p>`}
      <p class="sm-facts">${L != null ? `About ${esc(L.toLocaleString("en-US"))} ft long (map length)` : NA("No line geometry")}${a.capacity ? ` · ${esc(a.capacity.toLocaleString("en-US"))} per hour (source tag)` : ""}${a.occupancy ? ` · ${a.occupancy} per chair` : ""}</p>
      ${a.flags.length ? `<p class="sm-note" data-flags>${esc(a.flags.join(" "))}</p>` : ""}
      ${dis.length ? `<p class="sm-note" data-discrepancy>Sources disagree: ${esc(dis.map((d) => `${d.a} vs ${d.b} by ${d.diffFt} ft`).join("; "))}. Not resolved here.</p>` : ""}
      <h3 class="rm-gh">Weather points</h3>${weatherLines(a, e)}
      <p class="sm-note" data-asset-source>${a.verified ? "Verified" : "Unverified public data"}: ${esc((a.source && a.source.name) || "unknown source")}${a.source && a.source.asOf ? `, as of ${esc(a.source.asOf)}` : ""}. Operating status isn't shown here.</p></div>`;
  }
  let stations = [];
  const KIND_WORD = { snotel: "snow sensor", anemometer: "airport or road weather station" };
  function stationLine(s) {
    const what = `${s.public === true ? "public " : ""}${KIND_WORD[s.kind] || "weather station"}${s.public == null ? ", source not stated" : s.public === false ? ", not public" : ""}`;
    const off = s.flags.find((f) => /^station not on the mountain/.test(f)), km = off && /\(([\d.]+) km/.exec(off);
    const gap = s.elevGapFt == null ? "" : `${Math.abs(s.elevGapFt).toLocaleString("en-US")} ft ${s.elevGapFt >= 0 ? "above" : "below"} the model ground it's compared with`;
    /* the other flags as given; "different forecast cell" only matters for a station on the mountain, and the gap
       flag repeats the gap already shown */
    const other = s.flags.filter((f) => f !== off && !/^elevation gap over/.test(f) && !(off && /^different forecast cell/.test(f)));
    return [`<b>${esc(s.name)}</b>`, esc(what), km ? `not on the mountain (${esc(km[1])} km from the nearest mapped point)` : "", esc(gap), ...other.map(esc)].filter(Boolean).join(" · ");
  }
  function renderDetails() {
    $("rmDetails").innerHTML = `<details><summary>Details</summary>
      <p><b>Sources.</b> ${esc(res.note || "")} Published lift count: ${esc(RESORTS[resortId].countSource)}.</p>
      ${res.inventory && res.inventory.note ? `<p data-inv-note><b>Coverage.</b> ${esc(res.inventory.note)}</p>` : ""}
      <p><b>Missing and unknown.</b> When there are fewer public lines than the resort lists, the shortfall is shown by type; names aren't matched one to one. An end with no elevation stays unknown, and then bottom and top aren't assigned.</p>
      <p><b>Forecast cells.</b> Each terminal is matched to the model grid cell it falls in; terminals in one cell share one forecast. A cell's forecast is a weather input at a terrain point, not a lift-specific wind, status or availability.</p>
      ${stations.length ? `<p><b>Nearby observing stations.</b> They describe the area, not a lift or a zone.</p><ul class="rm-stations" data-stations="${stations.length}">${stations.map((s) => `<li data-station="${esc(s.stationId)}">${stationLine(s)}</li>`).join("")}</ul>` : ""}
      <p><b>Limits.</b> No affiliation with ${esc(res.name)}. No operating status, availability, lift-specific wind or clearance; the resort's trail map is linked, not reproduced.</p></details>`;
  }

  /* map: lines by type, the selected lift wide, its terminals as dots */
  function ensureMap() {
    if (map || !window.maplibregl || !window.PB) return mapReady || Promise.resolve();
    const el = $("rmMap"), b = R.bounds(res);
    const theme = document.documentElement.dataset.theme === "light" ? "light" : "dark";
    map = new maplibregl.Map({ container: el, style: window.PB.style({ theme }), bounds: b, fitBoundsOptions: { padding: 40, maxZoom: 16 }, maxZoom: 18, dragRotate: false, pitchWithRotate: false, attributionControl: false, cooperativeGestures: true });
    map.addControl(new maplibregl.AttributionControl({ compact: true }));
    map.touchZoomRotate.disableRotation();
    /* if the basemap's tiles can't load (blocked or offline), its style never finishes loading and nothing draws: after the
       wait, swap to a plain background so the lift lines still draw, and say the basemap is unavailable */
    const plain = () => new Promise((ok) => {
      const st = window.PB.style({ theme });
      map.setStyle({ version: 8, glyphs: st.glyphs, sources: {}, layers: [{ id: "rm-bg", type: "background", paint: { "background-color": theme === "light" ? "#EEF1F4" : "#10151C" } }] }, { diff: false });
      const wait = () => (map.isStyleLoaded() ? ok() : setTimeout(wait, 50)); wait();
      el.dataset.basemap = "off";
      const note = document.createElement("p"); note.className = "rm-mapnote"; note.dataset.basemapOff = ""; note.textContent = "Basemap unavailable: lift lines only"; el.appendChild(note);
    });
    mapReady = new Promise((ok) => { if (map.loaded()) ok(); else map.once("load", ok); setTimeout(ok, 8000); }).then(() => (map.isStyleLoaded() ? null : plain())).then(() => {
      if (map.getSource("rm-lines")) return;
      const g = R.geojson(res);
      map.addSource("rm-lines", { type: "geojson", data: g.lines, promoteId: "id" });
      map.addSource("rm-terms", { type: "geojson", data: g.terminals });
      /* names have their own copy of the lines: if the label font can't load, only the names are lost, not the lines */
      map.addSource("rm-names", { type: "geojson", data: g.lines });
      const color = ["match", ["get", "type"], ...Object.entries(COLORS).flat(), "#B0B8C4"];
      map.addLayer({ id: "rm-lines-hit", type: "line", source: "rm-lines", paint: { "line-color": "#000", "line-opacity": 0.01, "line-width": 18 } });
      map.addLayer({ id: "rm-lines-casing", type: "line", source: "rm-lines", layout: { "line-cap": "round" }, paint: { "line-color": "#0A0D12", "line-width": ["case", ["boolean", ["feature-state", "sel"], false], 9, 5], "line-opacity": ["case", ["boolean", ["feature-state", "dim"], false], 0.2, 0.9] } });
      map.addLayer({ id: "rm-lines", type: "line", source: "rm-lines", layout: { "line-cap": "round" }, paint: { "line-color": color, "line-width": ["case", ["boolean", ["feature-state", "sel"], false], 6, 3], "line-opacity": ["case", ["boolean", ["feature-state", "dim"], false], 0.25, ["boolean", ["feature-state", "faint"], false], 0.55, 1] } });
      map.addLayer({ id: "rm-terms", type: "circle", source: "rm-terms", paint: { "circle-radius": 5, "circle-color": ["match", ["get", "role"], "top", "#FFFFFF", "#0A0D12"], "circle-stroke-color": "#FFFFFF", "circle-stroke-width": 1.5 }, filter: ["==", ["get", "id"], ""] });
      const ex = (res.forecast && res.forecast.exposed || []).map((x) => locOf(x.id)).filter(Boolean);
      map.addSource("rm-exposed", { type: "geojson", data: { type: "FeatureCollection", features: ex.map((l) => ({ type: "Feature", properties: { id: l.id, name: "Exposed point" }, geometry: { type: "Point", coordinates: [l.lon, l.lat] } })) } });
      map.addLayer({ id: "rm-exposed", type: "circle", source: "rm-exposed", paint: { "circle-radius": 7, "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": "#FFD166", "circle-stroke-width": 2 } });
      map.addLayer({ id: "rm-labels", type: "symbol", source: "rm-names", layout: { "symbol-placement": "line-center", "text-field": ["get", "name"], "text-size": 12, "text-font": ["Noto Sans Regular"] }, paint: { "text-color": "#E8EDF3", "text-halo-color": "#0A0D12", "text-halo-width": 1.4 } });
      /* our own hit test in screen pixels (nearest visible line within 14 px), so a tap works whether or not the basemap has
         finished loading, and a finger doesn't need to land on a 3 px line */
      map.on("click", (ev) => { const id = nearest(ev.point); if (id) select(id, false); });
      map.on("mousemove", (ev) => { map.getCanvas().style.cursor = nearest(ev.point) ? "pointer" : ""; });
      /* the credit starts collapsed (its (i) button opens it), so it never covers the lifts */
      el.querySelectorAll(".maplibregl-ctrl-attrib.maplibregl-compact-show").forEach((x) => { x.classList.remove("maplibregl-compact-show"); x.removeAttribute("open"); });
      el.dataset.ready = "1"; paintMap();
    });
    if (window.ResizeObserver) new ResizeObserver(() => map && map.resize()).observe(el);
    return mapReady;
  }
  function nearest(p, tol = 14) {
    const vis = new Set(visible().map((a) => a.id)); let best = null;
    for (const a of res.assets) { if (!a.line || !vis.has(a.id)) continue;
      const xy = a.line.map((c) => map.project(c));
      for (let i = 1; i < xy.length; i++) { const A = xy[i - 1], B = xy[i], dx = B.x - A.x, dy = B.y - A.y, L2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((p.x - A.x) * dx + (p.y - A.y) * dy) / L2)), d = Math.hypot(p.x - (A.x + t * dx), p.y - (A.y + t * dy));
        if (d <= tol && (!best || d < best.d)) best = { id: a.id, d }; } }
    return best && best.id;
  }
  function paintMap() {
    if (!map || !map.getSource || !map.getSource("rm-lines")) return;
    const vis = new Set(visible().map((a) => a.id));
    for (const a of res.assets) if (a.line) map.setFeatureState({ source: "rm-lines", id: a.id }, { sel: a.id === st.sel, dim: !vis.has(a.id), faint: !!st.sel && a.id !== st.sel });
    map.setFilter("rm-terms", ["==", ["get", "id"], st.sel || ""]);
    $("rmMap").dataset.sel = st.sel || "";
  }

  /* for the browser check: the map instance */
  window.ResortView = { map: () => map };
  async function start() {
    document.querySelectorAll(".sm-page:not(#rmPage)").forEach((m) => { m.hidden = true; });
    const page = $("rmPage"); page.hidden = false;
    page.prepend(document.querySelector(".sm-top"), document.querySelector("#smSource"));
    document.querySelector(".sm-title").firstChild.textContent = "Resort map ";
    document.title = "Resort map (prototype)";
    $("smAddEv").hidden = true; $("smCopy").hidden = true;
    $("smSites").innerHTML = Object.entries(RESORTS).map(([id, n]) => `<a class="sm-tab" href="?mode=resort&resort=${id}"${id === resortId ? ' aria-current="page"' : ""} data-resort="${id}">${esc(n.tab)}</a>`).join("");
    $("smSites").setAttribute("aria-label", "Resort");
    const modes = $("smMode"); modes.hidden = false;
    modes.querySelectorAll("a").forEach((a) => { const m = a.dataset.mode; a.href = m === "snowmaking" ? "?" : `?mode=${m}`; if (m === "resort") a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    try {
      const r = await fetch(`assets/resort-data/${resortId}.json`); if (!r.ok) throw new Error(`HTTP ${r.status}`);
      if (!/json/.test(r.headers.get("content-type") || "")) throw new Error("not served as JSON");
      const j = await r.json(), meta = RESORTS[resortId];
      const FP = window.ResortForecastPoints, pl = FP.plan(j.layout, j.lookups);
      res = R.fromPlan(j.layout, pl, { id: resortId, name: meta.name, state: meta.state, officialMap: meta.officialMap });
      /* nearby observing stations and the forecast point each is compared with (ws2's matchStations) */
      const raw = (j.layout && j.layout.stations) || [];
      stations = FP.matchStations ? FP.matchStations(raw, pl).map((m, i) => ({ ...m, name: raw[i].name || m.stationId })) : [];
    } catch (e) {
      $("smSource").textContent = `The resort data couldn't be loaded (${e.message}).`; document.body.dataset.ready = "1"; return;
    }
    if (st.sel && !res.assets.some((a) => a.id === st.sel)) st.sel = null;
    $("smSite").textContent = `${res.name}${res.state ? ", " + res.state : ""}`;
    const note = document.querySelector(".sm-site .sm-sub"); if (note) note.textContent = "public data, no affiliation";
    $("smSource").textContent = `Public data: lift lines © OpenStreetMap contributors (ODbL), USGS 3DEP ground estimates. Not resort data, unverified.`;
    render(); ensureMap();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
