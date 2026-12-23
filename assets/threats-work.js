/* Work outlook PROTOTYPE on the Threat Map (contractor pilot). Opens only with ?work=snow|freeze|quiet|rain and uses the
   SAMPLE cases in assets/threats-work-cases.js. It adds its own section to the side panel and one small layer of site
   pins; it does not change the Threat Map's own layers, panel or rules (assets/threats.js). */
(function () {
  "use strict";
  const params = new URLSearchParams(location.search), first = params.get("work");
  if (!first || !window.ThreatsWork || !window.ThreatsWorkCases) return;
  const W = window.ThreatsWork, C = window.ThreatsWorkCases;
  const $ = (id) => document.getElementById(id), esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const COLOR = { staff: "#c2410c", watch: "#a16207", work: "#15803d", quiet: "#64748b", unknown: "#64748b" };
  const ICON = { staff: "▲", watch: "●", work: "✓", quiet: "–", unknown: "?" };
  const st = { key: C.CASES[first] ? first : "snow", day: null, tab: "work" };
  let res = null, mapReady = false;

  const panel = $("txPanel"), body = $("txPanelBody");
  const sec = document.createElement("section");
  sec.className = "wo"; sec.id = "txWork"; sec.setAttribute("aria-label", "Work outlook");
  const tabs = document.createElement("div");
  tabs.className = "wo-tabs"; tabs.setAttribute("role", "group"); tabs.setAttribute("aria-label", "Side panel shows");
  tabs.innerHTML = '<button type="button" class="wo-tab" data-wo-tab="work" aria-pressed="true">Work outlook</button><button type="button" class="wo-tab" data-wo-tab="wx" aria-pressed="false">Weather details</button>';
  // phones: the tabs sit in the sheet handle beside Details/Close (the live one-line summary is hidden in work mode)
  const phoneMq = matchMedia("(max-width: 760px)");
  const placeTabs = () => { if (phoneMq.matches && $("txHandle") && $("txSheetBtn")) $("txHandle").insertBefore(tabs, $("txSheetBtn")); else panel.insertBefore(tabs, $("txStatus")); };
  placeTabs(); if (phoneMq.addEventListener) phoneMq.addEventListener("change", placeTabs);
  panel.insertBefore(sec, body);
  document.documentElement.dataset.work = "on";

  function compute() {
    const c = C.CASES[st.key];
    res = W.outlook({ sites: C.SITES, crew: c.crew || C.WINTER_CREW, days: c.days, trend: c.trend, observed: c.observed, start: c.start });
    if (st.day == null || !res.days.some((d) => d.date === st.day)) st.day = (res.top[0] || res.days[0]).date;
  }
  const chip = (s, label) => `<span class="wo-chip" data-s="${s}"><span aria-hidden="true">${ICON[s]}</span> ${esc(label || W.LABEL[s])}</span>`;
  const conf = (c) => (c === "higher" ? "Higher" : c === "medium" ? "Medium" : "Lower") + " confidence";
  /* each site's number, the same on its map pin and in the list (the list order of the sample sites) */
  const siteNo = (id) => C.SITES.findIndex((s) => s.id === id) + 1;

  function render() {
    compute();
    const c = C.CASES[st.key], day = res.days.find((d) => d.date === st.day);
    const opts = Object.entries(C.CASES).map(([k, v]) => `<option value="${k}"${k === st.key ? " selected" : ""}>${esc(v.title)}</option>`).join("");
    const staffDays = res.top.filter((d) => d.status === "staff"), watchDays = res.top.filter((d) => d.status === "watch");
    const headline = staffDays.length ? "Plan crews for " + staffDays.map((d) => d.name).join(" and ")
      : watchDays.length ? (c.season === "warm" ? "Rain or soft ground: " : "Watch: ") + watchDays.map((d) => d.name).join(", ") : "No disruption days for your triggers";
    const first = res.watchFirst[0], fc = res.firstCall;
    const sub = first ? "Watch first: " + first.site.name + " (" + first.site.note + "), " + first.day.name.toLowerCase().replace(/^(mon|tue|wed|thu|fri|sat|sun)/, (m) => m[0].toUpperCase() + m.slice(1))
      : res.windows.length ? "Work windows: " + res.windows.join(", ") : "Next 7 days look quiet for snow, ice and rain triggers.";
    sec.innerHTML = `
      <header class="wo-head">
        <h2 class="wo-h">Work outlook <span class="wo-span">· next 7 days</span></h2>
        <label class="wo-case"><span>Sample case</span><select class="input inline" data-wo-case>${opts}</select></label>
        <p class="wo-sample">SAMPLE · not a forecast</p>
      </header>
      <div class="wo-sum" data-wo-summary>
        <p class="wo-big">${esc(headline)}</p>
        ${fc ? `<p class="wo-call" data-wo-first><span class="wo-k">Needs attention</span> ${esc(fc.day.long)}</p>
        <p class="wo-call" data-wo-site><span class="wo-k">Start with</span> ${fc.site ? esc(fc.site.name) + " <span class=\"wo-dim\">(" + esc(fc.site.note) + ")</span>" : "all sites <span class=\"wo-dim\">(the same at every site)</span>"}</p>
        <p class="wo-call" data-wo-why><span class="wo-k">Why</span> ${esc(fc.why)}</p>` : `<p class="wo-sub">${esc(sub)}</p>`}
        ${res.gaps.length ? `<p class="wo-call" data-wo-gaps><span class="wo-k">Rain gaps</span> ${esc(res.gaps.map((g) => g.text).join("; "))}</p>` : ""}
      </div>
      <ol class="wo-days" aria-label="Days: pick one to see each site">
        ${res.days.map((d) => `<li><button type="button" class="wo-day" data-wo-day="${d.date}" data-s="${d.status}" aria-pressed="${d.date === st.day}">
          <span class="wo-dn">${esc(d.name)}</span>${chip(d.status)}${d.summary && d.summary !== W.LABEL[d.status] ? `<span class="wo-ds">${esc(d.summary)}</span>` : ""}</button></li>`).join("")}
      </ol>
      <section class="wo-detail" aria-live="polite" data-wo-detail>
        <h3 class="wo-h3">${esc(day.long)}</h3>
        <ul class="wo-sites">${day.sites.map((p) => `<li data-site="${p.site.id}" data-s="${p.status}"><span class="wo-n" aria-hidden="true">${siteNo(p.site.id)}</span>${chip(p.status)}<span class="wo-sn">${esc(p.site.name)} <span class="wo-tag">${esc(p.site.note)}</span></span>${p.status === "staff" || p.status === "watch" || p.status === "unknown" ? `<span class="wo-why">${esc(p.reason)}</span>` : ""}</li>`).join("")}</ul>
      </section>
      <details class="wo-about"><summary>Details</summary>
        <ul>
          <li data-wo-daynote>${esc(day.long)}: ${esc(conf(day.confidence))}${day.timing ? `; timing ${esc(day.timing)}` : ""}. ${esc(guidanceLine(day.guidance))}.</li>
          ${res.windows.length ? `<li>Work windows: ${esc(res.windows.join(", "))}.</li>` : ""}
          ${res.trend ? `<li data-wo-trend>${esc(res.trend.days)} (planning trend, low confidence): ${esc(res.trend.text)}</li>` : ""}
          ${res.notes.map((n) => `<li>${esc(n)}</li>`).join("")}
          <li>Your triggers: plow at ${C.WINTER_CREW.plowIn} in${c.season === "warm" ? `; rain stops work at ${(c.crew || C.WINTER_CREW).rainStopIn} in; mow after ${(c.crew || C.WINTER_CREW).mowDryHours} h dry` : ""}. Official NWS warnings stay on the map as their own layer.</li>
          <li>Synthetic sample guidance for the pilot demo (Tri-State sites, ${esc(new Date(c.start + "T12:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }))}). No treatment advice or billing.</li>
        </ul>
      </details>`;
    drawSites();
  }
  function guidanceLine(g) {
    const parts = [];
    if (g.snowIn && g.snowIn[1] > 0) parts.push("Snow " + W.fmtIn(g.snowIn));
    if (g.rainIn) parts.push("Rain " + g.rainIn + " in");
    if (g.popPct != null) parts.push(g.popPct + "% chance of precipitation");
    if (g.minF != null) parts.push("Low " + g.minF + "°F, high " + g.maxF + "°F (air)");
    return "Area guidance: " + parts.join(", ");
  }

  function drawSites() {
    const t = window.__threats, map = t && t.map;
    if (!map || !mapReady) return;
    const day = res.days.find((d) => d.date === st.day);
    const fc = { type: "FeatureCollection", features: day.sites.map((p) => ({ type: "Feature", properties: { id: p.site.id, name: p.site.name, s: p.status, n: siteNo(p.site.id) }, geometry: { type: "Point", coordinates: [p.site.lon, p.site.lat] } })) };
    const src = map.getSource("wo-sites");
    if (src) { src.setData(fc); return; }
    map.addSource("wo-sites", { type: "geojson", data: fc });
    pinImages(map);
    /* pins: a numbered circle per site, matching the list. A symbol layer, so it takes part in label placement: basemap
       labels under a pin are dropped instead of drawn through it. Names sit beside the pins on wider screens only; on a
       phone the numbers and the list carry them (heads-up#76 8009518035). */
    map.addLayer({ id: "wo-sites-c", type: "symbol", source: "wo-sites", layout: { "icon-image": ["concat", "wo-pin-", ["get", "s"]], "icon-size": ["case", ["==", ["get", "s"], "staff"], 1.15, 1],
      "icon-allow-overlap": true, "text-allow-overlap": true, "text-field": ["to-string", ["get", "n"]], "text-font": ["Noto Sans Bold"], "text-size": 11.5, "symbol-sort-key": ["-", 0, ["get", "n"]] } /* site 1 drawn on top where pins touch */,
      paint: { "text-color": "#ffffff" } });
    map.addLayer({ id: "wo-sites-l", type: "symbol", source: "wo-sites", layout: { visibility: phoneMq.matches ? "none" : "visible", "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": 12,
      "text-variable-anchor": ["left", "right", "top", "bottom"], "text-radial-offset": 1.1, "text-justify": "auto", "text-allow-overlap": false, "text-padding": 4 },
      paint: { "text-color": light() ? "#1f2933" : "#e7ecf3", "text-halo-color": light() ? "#ffffff" : "#12161d", "text-halo-width": 1.6 } });
    if (phoneMq.addEventListener) phoneMq.addEventListener("change", () => map.getLayer("wo-sites-l") && map.setLayoutProperty("wo-sites-l", "visibility", phoneMq.matches ? "none" : "visible"));
    frame();
    // the live map may re-frame itself once its feeds land, and the phone sheet changes height: keep the sites in view
    const w = window.__threats; if (w.liveReady && w.liveReady.then) w.liveReady.then(() => { if (st.tab === "work") frame(); }, () => {});
    new MutationObserver(() => { if (st.tab === "work") setTimeout(frame, 50); }).observe(panel, { attributes: true, attributeFilter: ["data-sheet"] });
  }
  const light = () => document.documentElement.getAttribute("data-theme") === "light";
  /* one flat circle per status, white ring, drawn once (the number is the layer's text) */
  function pinImages(map) {
    const r = devicePixelRatio || 1, d = Math.round(18 * r);
    Object.entries(COLOR).forEach(([k, col]) => { if (map.hasImage("wo-pin-" + k)) return;
      const cv = document.createElement("canvas"); cv.width = cv.height = d; const x = cv.getContext("2d");
      x.beginPath(); x.arc(d / 2, d / 2, d / 2 - 1.5 * r, 0, 2 * Math.PI); x.fillStyle = col; x.fill(); x.lineWidth = 2 * r; x.strokeStyle = "#ffffff"; x.stroke();
      map.addImage("wo-pin-" + k, x.getImageData(0, 0, d, d), { pixelRatio: r }); });
  }
  function frame() {
    const map = window.__threats.map, xs = C.SITES.map((s) => s.lon), ys = C.SITES.map((s) => s.lat);
    const ph = matchMedia("(max-width: 760px)").matches, sh = panel.getBoundingClientRect().height || 120, top = ($("txTop") ? $("txTop").getBoundingClientRect().height : 70) + 24;
    map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: ph ? { top, bottom: Math.min(sh + 50, 480), left: 30, right: 30 } : { top: top + 20, bottom: 60, left: 80, right: 80 }, maxZoom: 11, duration: 0 });
  }

  sec.addEventListener("change", (e) => { if (e.target.matches("[data-wo-case]")) { st.key = e.target.value; st.day = null; const u = new URL(location.href); u.searchParams.set("work", st.key); history.replaceState(null, "", u); render(); } });
  sec.addEventListener("click", (e) => { const b = e.target.closest("[data-wo-day]"); if (b) { st.day = b.dataset.woDay; render(); const d = sec.querySelector("[data-wo-detail]"); if (d && matchMedia("(max-width: 760px)").matches) d.scrollIntoView({ block: "nearest" }); } });
  tabs.addEventListener("click", (e) => { const b = e.target.closest("[data-wo-tab]"); if (!b) return; st.tab = b.dataset.woTab;
    tabs.querySelectorAll("[data-wo-tab]").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); document.documentElement.dataset.work = st.tab === "work" ? "on" : "wx"; });
  render();
  (function wait(n) {
    const t = window.__threats;
    if (t && t.ready && t.map && t.map.isStyleLoaded()) { mapReady = true; drawSites(); setTimeout(frame, 400); return; }
    if (n < 600) setTimeout(() => wait(n + 1), 100);
  })(0);
  window.__work = { get state() { return Object.assign({}, st); }, get result() { return res; }, render };
})();
