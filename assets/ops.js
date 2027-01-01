/* Forecast Ops — shared page shell: header, nav, location, alerts, fetching and UI helpers.
   Forecast math lives in ops-core.js (window.OpsCore), which every page loads first. */
(function () {
  "use strict";
  const Core = window.OpsCore, Data = window.OpsData;

  /* ======================= EDIT ME ======================= */
  const BRAND = {
    name: "FORECAST OPS",          // shown in the tab title and footer
    owner: "WxMan33",              // shown in the footer
    contact: "",                   // optional, e.g. "mailto:you@example.com"
  };
  /* Built-in quick picks: [name, lat, lon]. Locations you save with ★ are added on top of these. */
  const PRESETS = [
    ["CVG airport, Cincinnati/Northern Kentucky", 39.04456, -84.67229],
    ["TQL Stadium, Cincinnati, OH", 39.11113, -84.52229],
    ["Dayton, OH", 39.7589, -84.1916],
    ["Columbus, OH", 39.9612, -82.9988],
    ["Indianapolis, IN", 39.7684, -86.1581],
    ["Louisville, KY", 38.2527, -85.7585],
    ["Lexington, KY", 38.0406, -84.5037],
  ];
  /* ======================================================= */

  const $ = (id) => document.getElementById(id);
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage blocked */ } },
  };
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* ---------- icons (lucide-style strokes, same family as the app) ---------- */
  const ICON = {
    pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    layers: '<path d="m12 2 10 5-10 5L2 7l10-5Z"/><path d="m2 17 10 5 10-5"/><path d="m2 12 10 5 10-5"/>',
    zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8Z"/>',
    tornado: '<path d="M21 4H3"/><path d="M18 8H6"/><path d="M19 12H9"/><path d="M16 16h-6"/><path d="M11 20H9"/>',
    snow: '<path d="M12 2v20M4.9 4.9l14.2 14.2M2 12h20M4.9 19.1 19.1 4.9"/><path d="m9 4 3 2 3-2M9 20l3-2 3 2M4 9l2 3-2 3M20 9l-2 3 2 3"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    map: '<path d="M9 3 3 5v16l6-2 6 2 6-2V3l-6 2-6-2Z"/><path d="M9 3v16M15 5v16"/>',
    crosshair: '<circle cx="12" cy="12" r="9"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
    star: '<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8-6.2-3.2-6.2 3.2 1.2-6.8-5-4.9 6.9-1Z"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
    print: '<path d="M6 9V2h12v7"/><rect x="6" y="14" width="12" height="8"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    alert: '<path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3Z"/><path d="M12 9v4M12 17h.01"/>',
  };
  const icon = (name, size = 15) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;

  /* ---------- theme ---------- */
  function applyTheme(t) {
    document.documentElement.setAttribute("data-theme", t);
    const b = $("themeBtn");
    if (b) b.innerHTML = t === "dark" ? `${icon("sun", 13)} LIGHT` : `${icon("moon", 13)} DARK`;
    window.dispatchEvent(new CustomEvent("ops:theme"));
  }
  const theme = () => document.documentElement.getAttribute("data-theme") || "dark";
  document.documentElement.setAttribute("data-theme", store.get("ops_theme", "dark"));

  /* ---------- signal tiers: fixed Heads-Up colors, guidance wording ---------- */
  const COLOR = { nodata: "var(--nodata)", normal: "var(--normal)", monitor: "var(--monitor)", prepare: "var(--prepare)", action: "var(--action)" };
  const TIER = {};
  Object.keys(Core.TIERS).forEach((k) => (TIER[k] = { ...Core.TIERS[k], color: COLOR[k] }));
  const maxTier = Core.maxTier;
  /* Signal badge. a: tier key or an assessment {tier, limited, missing}. Limited data adds a hatched tag. */
  const badge = (a, text) => {
    const t = typeof a === "string" ? a : a.tier, lim = typeof a === "object" && a.limited && t !== "nodata";
    return `<span class="badge" style="--b:${TIER[t].color}">${esc(text || TIER[t].word)}</span>` +
      (lim ? ` <span class="ltd" title="Limited data${a.missing && a.missing.length ? ": missing " + esc(a.missing.join(", ")) : ""}">LTD</span>` : "");
  };

  /* ---------- shell ---------- */
  const PAGES = [
    /* the four core tools after Overview, then Maps (supporting analysis), then Events (a separate workflow). Thunder lives
       under Severe: its page keeps its own address and the Severe tab is marked current there. */
    { href: "index.html", id: "home", label: "HOME", icon: "grid" }, // Brad looked for "Home" (#261 preview); same page as before
    { href: "threats.html", id: "threats", label: "THREATS", icon: "alert" },
    { href: "blend.html", id: "blend", label: "MODEL BLEND", icon: "layers" },
    { href: "severe.html", id: "severe", label: "SEVERE", icon: "tornado", also: ["thunder"] },
    { href: "winter.html", id: "winter", label: "WINTER", icon: "snow" },
    { href: "almanac.html", id: "almanac", label: "ALMANAC", icon: "sun" },
    { href: "maps.html", id: "maps", label: "MAPS", icon: "map" },
    { href: "event-beta.html#upcoming", id: "events", label: "EVENTS", icon: "calendar" },
  ];

  /* opts: { subtitle, forecastPoint (default true): show the forecast point and its NWS alerts } */
  const SUBTITLES = { betamenu: "Meteorologist beta · choose a tool", home: "Start of shift: what needs attention, and where to work", blend: "Weighted guidance from models, ensembles and NWS", thunder: "Severe · when storms might happen: thunder signal hour by hour", severe: "Severe · what could make storms severe: shear, helicity, soundings", winter: "Snow odds, precipitation type and profiles", almanac: "Sun, moon and daily climate for the selected point", maps: "In development · HRRR 3 km, Cincinnati Tri-State only" };
  /* Location and run settings fold away on a phone, as Blend's do; the run status (models loaded, a provider limiting
     requests) stays visible in the summary line, so folding never hides a problem (heads-up#76 7960829537). */
  function foldSide() {
    const d = $("sideFold"); if (!d) return;
    const mq = matchMedia("(max-width: 900px)");
    d.open = !mq.matches;
    mq.addEventListener("change", (e) => { d.open = !e.matches; });
    const msg = $("runMsg"), st = $("sideFoldStatus");
    if (msg && st) { const sync = () => { const c = msg.cloneNode(true); c.querySelectorAll("details").forEach((x) => x.remove()); const t = c.textContent.replace(/\s+/g, " ").trim(); if (st.textContent !== t) st.textContent = t; }; new MutationObserver(sync).observe(msg, { childList: true, characterData: true, subtree: true }); sync(); }
    /* a link to something inside (a shared location card, say) opens it */
    const openFor = () => { const h = decodeURIComponent(location.hash.slice(1)); const t = h && document.getElementById(h); if (t && d.contains(t)) d.open = true; };
    window.addEventListener("hashchange", openFor); openFor();
  }

  function shell(pageId, title, opts = {}) {
    const fp = opts.forecastPoint !== false, sub = opts.subtitle || SUBTITLES[pageId] || "";
    keepProfile = opts.keepProfile !== false;
    document.title = `${title} · ${BRAND.name}`;
    /* embed=1 (a page shown inside another page, e.g. the map in the beta briefings): no header,
       navigation, alerts or footer; the theme follows the host page through shared storage */
    if (EMBED) {
      document.body.classList.add("embed");
      applyTheme(theme());
      window.addEventListener("storage", (e) => { if (e.key === "ops_theme") applyTheme(store.get("ops_theme", "dark")); });
      return;
    }
    const header = document.createElement("header");
    header.className = "statusbar";
    header.innerHTML = `
      ${fp ? `<div class="site-id">${icon("pin", 18)}
        <div style="min-width:0"><div class="kicker">Forecast point</div><div class="site-name" id="siteName">—</div><div class="site-sub" id="siteSub"></div></div>
      </div>
      <div class="vsep"></div>` : ""}
      <div class="headline" id="headline"><div><span class="hl-word" style="color:var(--muted)">${esc(title.toUpperCase())}</span>${sub ? `<div class="page-sub">${esc(sub)}</div>` : ""}</div></div>
      <div class="utility">
        <span class="chip" id="dataChip">IDLE</span>
        <button class="chip noprint" id="printBtn" type="button" style="cursor:pointer" aria-label="Print or save as PDF">${icon("print", 13)}</button>
        <button class="chip noprint" id="themeBtn" type="button" style="cursor:pointer" aria-label="Toggle dark/light mode"></button>
      </div>`;
    const nav = document.createElement("nav");
    nav.className = "navbar";
    nav.setAttribute("aria-label", "Tools");
    let betaMenu = pageId === "betamenu"; try { betaMenu = betaMenu || sessionStorage.getItem("fo_beta_aud") === "met"; } catch (e) { /* no storage */ }
    const menuLink = () => shareUrl("meteorologist-beta.html");
    const navHref = (p) => (p.id === "maps" || p.id === "events" ? p.href : shareUrl(p.href)); // the HRRR map is Tri-State only and events carry their own venue: no point to carry
    nav.innerHTML = (betaMenu ? `<a href="${esc(menuLink())}" id="betaMenuLink"${pageId === "betamenu" ? ' aria-current="page"' : ""}>${icon("grid")}MENU</a>` : "") + PAGES.filter((p) => !betaMenu || p.id !== "home").map((p) =>
      `<a href="${esc(navHref(p))}" data-nav="${p.id}"${p.id === pageId || (p.also || []).includes(pageId) ? ' aria-current="page"' : ""}>${icon(p.icon)}${p.label}</a>`).join("");
    /* every way into a tool carries the selected point, so a copied nav link opens the same place for anyone */
    locListeners.push(() => {
      const a = document.getElementById("betaMenuLink"); if (a) a.href = menuLink();
      PAGES.forEach((p) => { const el = nav.querySelector(`[data-nav="${p.id}"]`); if (el) el.href = navHref(p); });
    });
    const alerts = document.createElement("div");
    alerts.id = "alerts";
    alerts.className = "alerts";
    alerts.hidden = true;
    document.body.prepend(header, nav, alerts);
    { const h = $("headline"); shellHeadline = h ? h.innerHTML : null; }
    foldSide();

    /* a page that uses other sources names them in <body data-credit>; otherwise the Open-Meteo + NWS credit. <body
       data-credit-extra> adds a credit for something the page embeds (Home's Threat Map card names EPA AirNow), whichever
       credit is shown (tools/airnow-credit-check.js) */
    const foot = document.createElement("footer");
    foot.className = "foot";
    /* beta preview builds (served from the preview host) carry no verification links */
    const preview = /(^|\.)githack\.com$|(^|\.)forecast-ops-beta\.pages\.dev$/.test(location.hostname); // beta preview hosts: no private verification links
    foot.innerHTML = `<div class="foot-top"><span class="foot-brand">${esc(BRAND.name)}${preview ? " · beta preview" : ""}</span><div class="foot-links">${preview ? '<a href="meteorologist-beta.html">Meteorologist beta</a><a href="event-beta.html">Event Manager</a>' : '<a href="verify.html">CVG verification</a><a href="#" id="verifyExport">Export forecast &amp; observation logs</a>'}</div></div>
      <p class="foot-attribution">Built by ${BRAND.contact ? `<a href="${esc(BRAND.contact)}">${esc(BRAND.owner)}</a>` : esc(BRAND.owner)} · ${document.body.dataset.credit ? esc(document.body.dataset.credit) : Data && Data.commercial ? 'Weather data: <a href="https://www.weather.gov/" target="_blank" rel="noopener">National Weather Service</a> forecasts and alerts and NOAA model data (NBM, GFS, GEFS, HRRR, RRFS)<span class="foot-ecmwf" hidden> · ' + Data.ecmwfCreditHtml() + '</span>' : 'Weather data by <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com</a> (CC BY 4.0) · Alerts from <a href="https://www.weather.gov/" target="_blank" rel="noopener">NWS</a>'}${document.body.dataset.credit && Data && Data.ecmwfCreditHtml ? (document.body.dataset.creditEcmwf != null ? ` · ${Data.ecmwfCreditHtml()}` : `<span class="foot-ecmwf" hidden> · ${Data.ecmwfCreditHtml()}</span>`) : ""}${document.body.dataset.creditExtra ? ` · <span class="foot-extra">${esc(document.body.dataset.creditExtra)}</span>` : ""}</p>
      ${!(Data && Data.ecmwfTermsHtml) ? "" : document.body.dataset.credit && document.body.dataset.creditEcmwf != null ? Data.ecmwfTermsHtml("foot-terms") : document.body.dataset.credit || Data.commercial ? Data.ecmwfTermsHtml("foot-terms foot-ecmwf").replace("<details ", "<details hidden ") : ""}
      <p class="foot-disclaimer">Model guidance only. Not an official forecast or warning. NWS is one weighted source in Model Blend; elsewhere NWS values are labelled NWS and shown alongside.</p>`;
    document.body.append(foot);

    $("themeBtn").addEventListener("click", () => { const t = theme() === "dark" ? "light" : "dark"; store.set("ops_theme", t); applyTheme(t); });
    $("printBtn").addEventListener("click", () => window.print());
    if ($("verifyExport")) $("verifyExport").addEventListener("click", (e) => { e.preventDefault(); exportVerify(); });
    applyTheme(theme());
    if (fp) { showLocation(); loadAlerts(); locListeners.push(() => loadAlerts()); if(alertRefresh)clearInterval(alertRefresh);alertRefresh=setInterval(()=>{if(!document.hidden)loadAlerts();},300000); }
    /* event slots on every page: editor under Location, results at the top of the main column */
    const side = document.querySelector(".side"), main = document.querySelector(".main");
    /* the event slot stays hidden until a page actually uses it (eventCard), so no empty panel shows */
    if (side) { const c = document.createElement("section"); c.className = "card tight"; c.id = "evCard"; c.hidden = true; const lc = $("locCard"); lc && lc.parentNode ? lc.parentNode.insertBefore(c, lc.nextSibling) : side.appendChild(c); }
    if (main) { const c = document.createElement("section"); c.className = "card"; c.id = "eventCard"; c.hidden = true; main.prepend(c); }
  }

  /* Data chip: what loaded, and whether anything is missing. */
  function setChip(text, kind, title) {
    const c = $("dataChip"); if (!c) return;
    c.className = "chip" + (kind ? " " + kind : "");
    c.textContent = text;
    if (title) c.title = title; else c.removeAttribute("title");
  }
  /* Standard chip after a fetch: "GUIDANCE · 2:15P" or "PARTIAL · 2:15P" with the reasons on hover. */
  /* Secondary detail for a status line: per-source reasons behind a small Details control. */
  const msgDetails = (notes) => (notes && notes.length ? `<details class="msg-more"><summary>Details</summary><ul>${notes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></details>` : "");
  /* tz: the page's stated zone (data.tz), so the chip's time matches "times in EST" elsewhere on the page */
  function dataStatus(problems, tz) {
    const t = Core.time.clockStamp(Date.now(), tz);
    if (problems.length) setChip(`PARTIAL DATA · ${t}`, "warn", problems.join("\n"));
    else setChip(`GUIDANCE LOADED · ${t}`, "live", "All requested models returned data.");
  }

  /* Headline in the status bar: a tier word with its color, an optional note, plus big stats. */
  /* A new load (another point or setting) starts from the page's opening state: the previous point's headline,
     status and model availability never stay on screen while the new answers are pending or after they fail. */
  let shellHeadline = null;
  function beginLoad(picker, ids = []) {
    const h = $("headline"); if (h && shellHeadline != null) { h.className = "headline"; h.style.removeProperty("--tier"); h.innerHTML = shellHeadline; }
    setChip("FETCHING…");
    if (picker) { ids.forEach((id) => picker.setStatus(id, undefined)); picker.redraw(); }
  }
  /* the opening contents of a page's data panels, captured before the first load and put back at the start of each
     new load, so a loading or failed page shows exactly what a freshly opened page shows (and nothing of the last point) */
  function pristine(ids) {
    const saved = ids.map((id) => [id, $(id) ? $(id).innerHTML : null]);
    return () => saved.forEach(([id, html]) => { const el = $(id); if (el && html != null && el.innerHTML !== html) el.innerHTML = html; });
  }
  function headline({ tier, word, note, stats = [] }) {
    const h = $("headline"); if (!h) return;
    const t = TIER[tier] || null;
    h.className = "headline" + (t ? " tier" : "");
    h.style.setProperty("--tier", t ? t.color : "");
    h.innerHTML =
      `<div class="hl-label">${t ? '<span class="dot"></span>' : ""}<div><span class="hl-word">${esc(word || (t ? t.word : ""))}</span>${note ? `<div class="hl-note">${esc(note)}</div>` : ""}</div></div>` +
      stats.map((s) => `<div class="vsep" style="height:30px"></div><div class="hl-stat"${s.title ? ` title="${esc(s.title)}"` : ""}><span class="hl-num"${s.color ? ` style="color:${s.color}"` : ""}>${esc(s.num)}</span><span class="hl-unit">${esc(s.unit || "")}</span></div>`).join("");
  }

  if (!store.get("ops_near48_default_v1", false)) {
    if (["preferred", "custom", null].includes(store.get("ops_blend_preset", null))) store.set("ops_blend_preset", "near48");
    store.set("ops_near48_default_v1", true);
  }
  /* User-requested scoped defaults, installed once without rewriting old recipes. */
  if (store.get("ops_scoped_default_version", null)!==Core.blend.CUSTOM_DEFAULTS.id) {
    const old=store.get("ops_blend_period_weights_v1",null);
    if(old)store.set("ops_blend_period_weights_before_"+Core.blend.CUSTOM_DEFAULTS.id,old);
    const spec=Core.config.blend;
    const next=Core.blend.defaultProfiles([...spec.extra,...spec.models]);
    if(old?.near&&old?.far){next.near=old.near;next.far=old.far;next.nearTemp=JSON.parse(JSON.stringify(old.near));
      for(const id of ["gfs_hrrr","ncep_rrfs_conus","rrfs_ens","ecmwf_ens","ecmwf_aifs025_single"]){if(next.nearTemp[id])next.nearTemp[id]={...next.nearTemp[id],w:Core.blend.CUSTOM_DEFAULTS.nearTemp[id]};}}
    store.set("ops_blend_period_weights_v1",next);
    store.set("ops_blend_preset","custom");
    store.set("ops_blend_weight_scope","nearTemp");
    store.set("ops_scoped_default_version",Core.blend.CUSTOM_DEFAULTS.id);
  }
  const EMBED = (() => { try { return new URLSearchParams(location.search).get("embed") === "1"; } catch (e) { return false; } })();
  /* ---------- location (URL first, so a shared link opens the same point) ---------- */
  const DEFAULT_LOC = { name: PRESETS[0][0], lat: PRESETS[0][1], lon: PRESETS[0][2] };
  function fromUrl() {
    try {
      /* the place can also come in the fragment (#lat=…), which is never sent to a server: the Event Manager's map uses it */
      const s = new URLSearchParams(location.search), h = new URLSearchParams(/=/.test(location.hash) ? location.hash.slice(1) : ""), q = s.has("lat") ? s : h;
      const lat = parseFloat(q.get("lat")), lon = parseFloat(q.get("lon"));
      if (isFinite(lat) && isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { name: q.get("name") || `${lat.toFixed(3)}, ${lon.toFixed(3)}`, lat, lon };
    } catch (e) { /* ignore */ }
    return null;
  }
  let startupLocation = fromUrl();
  if (!store.get("ops_cvg_default_v1", false)) {
    const oldDefault = startupLocation && Math.abs(startupLocation.lat-39.11113)<0.00001 && Math.abs(startupLocation.lon+84.52229)<0.00001;
    if (!startupLocation || oldDefault) { startupLocation = DEFAULT_LOC; store.set("ops_loc", DEFAULT_LOC); }
    store.set("ops_cvg_default_v1", true);
  }
  let loc = startupLocation || store.get("ops_loc", DEFAULT_LOC);
  /* a link to the saved point (pages link with ?lat=&lon=) keeps that point's own zone (saved, or the venue picked there); any other point has none */
  { const kept = store.get("ops_loc", null), r4 = (x) => +(+x).toFixed(4);
    if (startupLocation && kept && typeof kept.tz === "string" && r4(startupLocation.lat) === r4(kept.lat) && r4(startupLocation.lon) === r4(kept.lon)) loc = { ...loc, tz: kept.tz }; }
  if (!EMBED) store.set("ops_loc", loc); // an embedded page (the Overview's threats map) shows its own venue without moving the saved point
  const locListeners = [];
  let keepProfile = true; // O.shell(…, {keepProfile: false}): this page's own address never carries ?data= (Severe, #257)
  const shareUrl = (page) => { const u = new URL(page || location.href, location.href); u.search = new URLSearchParams({ lat: loc.lat, lon: loc.lon, name: loc.name }).toString(); return u.toString(); };
  function showLocation() {
    const n = $("siteName"); if (!n) return;
    const parts = loc.name.split(", "), head = parts[0], rest = parts.slice(1).join(", ");
    n.textContent = head.toUpperCase();
    $("siteSub").textContent = rest || `${loc.lat.toFixed(3)}, ${loc.lon.toFixed(3)}`;
    n.parentElement.title = `${loc.name} (${loc.lat.toFixed(4)}, ${loc.lon.toFixed(4)})`;
    /* the page's own address keeps a chosen data profile, so a reload stays on it (Model Blend and Winter now default to
       commercial); links built for sharing or other pages never carry it, so Brad's personal view is never handed on */
    try { const u = new URL(shareUrl()), d = new URLSearchParams(location.search).get("data");
      if (keepProfile && (d === "personal" || d === "commercial")) u.searchParams.set("data", d);
      history.replaceState(null, "", u.toString()); } catch (e) { /* file:// may refuse */ }
  }
  function setLocation(next) {
    loc = { name: next.name, lat: +(+next.lat).toFixed(4), lon: +(+next.lon).toFixed(4) };
    /* tz: the point's own zone, kept with that point only: a saved location's, or a venue picked from search (venue-search.js,
       by its state); coordinates, GPS or a city have none. Pages read it only where no NWS zone came back (Model Blend and the
       Overview through nwsAxis; Winter, P12), and only an IANA zone (OpsData.validZone). */
    if (typeof next.tz === "string" && next.tz) loc.tz = next.tz;
    if (!EMBED) store.set("ops_loc", loc);
    showLocation();
    locListeners.forEach((f) => f(loc));
  }
  const saved = () => store.get("ops_saved", []);
  /* venues saved in Event Manager (beta), offered in Quick pick */
  const emv = () => { try { return (JSON.parse(localStorage.getItem("beta_venues_v1") || "[]") || []).filter((v) => v && v.lat !== null && v.lon !== null && isFinite(+v.lat) && isFinite(+v.lon)); } catch (e) { return []; } };
  const isSaved = () => saved().some((s) => s.lat === loc.lat && s.lon === loc.lon);

  /* Location card. onChange fires whenever the point changes. */
  function locationCard(container, onChange) {
    if (onChange) locListeners.push(onChange);
    container.innerHTML = `
      <div class="section-title">Location</div>
      <div class="stack">
        <div>
          <label class="field-label" for="locSearch">Search a place or venue</label>
          <input class="input" id="locSearch" type="search" placeholder="City, ZIP, venue or address" autocomplete="off" enterkeyhint="search">
          <div class="results" id="locResults"></div>
        </div>
        <div>
          <label class="field-label" for="locPreset">Quick pick</label>
          <select class="input" id="locPreset"></select>
        </div>
        <div class="row">
          <button class="btn ghost sm icon" id="locSave" type="button"></button>
          <button class="btn ghost sm icon" id="locShare" type="button">${icon("link", 13)} COPY LINK</button>
        </div>
        <details class="fold-inline">
          <summary>Coordinates &amp; GPS</summary>
          <div class="stack" style="margin-top:8px">
            <div class="row">
              <div><label class="field-label" for="locLat">Lat</label><input class="input mono" id="locLat" type="number" step="0.0001"></div>
              <div><label class="field-label" for="locLon">Lon</label><input class="input mono" id="locLon" type="number" step="0.0001"></div>
            </div>
            <div class="row">
              <button class="btn ghost sm icon" id="locGo" type="button">${icon("crosshair", 13)} USE LAT/LON</button>
              <button class="btn ghost sm icon" id="locMe" type="button">${icon("pin", 13)} MY LOCATION</button>
            </div>
          </div>
        </details>
        <p class="msg" id="locMsg"></p>
      </div>`;
    const fill = () => {
      $("locLat").value = loc.lat; $("locLon").value = loc.lon;
      const sv = saved();
      $("locPreset").innerHTML = `<option value="">Choose…</option>` +
        (sv.length ? `<optgroup label="Saved">${sv.map((p, i) => `<option value="s${i}">${esc(p.name)}</option>`).join("")}</optgroup>` : "") +
        (emv().length ? `<optgroup label="Event Manager venues">${emv().map((v, i) => `<option value="m${i}">${esc(v.name + (v.city ? ", " + v.city : ""))}</option>`).join("")}</optgroup>` : "") +
        `<optgroup label="Built in">${PRESETS.map((p, i) => `<option value="p${i}">${esc(p[0])}</option>`).join("")}</optgroup>`;
      $("locSave").innerHTML = isSaved() ? `${icon("star", 13)} SAVED · REMOVE` : `${icon("star", 13)} SAVE`;
    };
    fill();
    locListeners.push(fill);
    $("locPreset").addEventListener("change", (e) => {
      const v = e.target.value; if (!v) return;
      const m = v[0] === "m" ? emv()[+v.slice(1)] : null;
      const p = m ? { name: m.name + (m.city ? ", " + m.city : ""), lat: +m.lat, lon: +m.lon } : v[0] === "s" ? saved()[+v.slice(1)] : (() => { const x = PRESETS[+v.slice(1)]; return { name: x[0], lat: x[1], lon: x[2] }; })();
      if (p) setLocation(p);
    });
    $("locSave").addEventListener("click", () => {
      const sv = saved();
      if (isSaved()) store.set("ops_saved", sv.filter((s) => !(s.lat === loc.lat && s.lon === loc.lon)));
      else {
        const name = prompt("Name this location", loc.name);
        if (name === null) return;
        sv.unshift({ name: name.trim() || loc.name, lat: loc.lat, lon: loc.lon });
        store.set("ops_saved", sv.slice(0, 30));
        if (name.trim() && name.trim() !== loc.name) { setLocation({ ...loc, name: name.trim() }); return; }
      }
      fill();
    });
    $("locShare").addEventListener("click", async () => {
      const url = shareUrl();
      try { await navigator.clipboard.writeText(url); $("locMsg").textContent = "Link copied. It opens this page at this location."; }
      catch (e) { $("locMsg").innerHTML = `Copy this link: <span class="mono" style="word-break:break-all">${esc(url)}</span>`; }
    });
    $("locGo").addEventListener("click", () => {
      const lat = +$("locLat").value, lon = +$("locLon").value;
      if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) { $("locMsg").textContent = "Enter a valid latitude and longitude."; return; }
      setLocation({ name: `${lat.toFixed(3)}, ${lon.toFixed(3)}`, lat, lon });
    });
    $("locMe").addEventListener("click", () => {
      if (!navigator.geolocation) { $("locMsg").textContent = "This browser can't share its location."; return; }
      $("locMsg").textContent = "Asking the browser for your location…";
      navigator.geolocation.getCurrentPosition(
        (p) => { $("locMsg").textContent = ""; setLocation({ name: "My location", lat: p.coords.latitude, lon: p.coords.longitude }); },
        () => { $("locMsg").textContent = "Location permission was declined or unavailable."; },
        { timeout: 10000 });
    });
    let timer = null, gen = 0;
    /* venues, landmarks and street addresses: OpenStreetMap search (the module Event Manager uses), run only when asked
       (Enter or the button) — that service allows user-started searches, not as-you-type */
    let vsLoad = null;
    const venueModule = () => window.VenueSearch ? Promise.resolve(window.VenueSearch) : (vsLoad || (vsLoad = new Promise((ok, no) => {
      const sc = document.createElement("script"); sc.src = "assets/venue-search.js"; sc.onload = () => window.VenueSearch ? ok(window.VenueSearch) : no(new Error("no module"));
      sc.onerror = () => { vsLoad = null; no(new Error("The venue search didn't load.")); }; document.head.append(sc); })));
    const placeName = (p) => { const parts = String(p.address || "").split(", "), st = parts.length >= 2 ? parts[parts.length - 1].split(" ")[0] : "", city = parts.length >= 2 ? parts[parts.length - 2] : "";
      return [p.name, city && city !== p.name ? city : "", /^[A-Z]{2}$/.test(st) ? st : ""].filter(Boolean).join(", "); };
    const venueBtn = (q) => `<button type="button" class="loc-venue" data-venue>${icon("pin", 13)} Search venues &amp; addresses for “${esc(q)}”</button>`;
    const drawCities = (q, r, note) => {
      $("locResults").innerHTML = (r.length ? r.map((x, i) => `<button type="button" data-i="${i}">${esc(x.name)} <small>${esc([x.admin1, x.country_code].filter(Boolean).join(", "))}</small></button>`).join("")
        : `<p class="msg">${note || (/^\d{5}$/.test(q.trim()) ? "Press Enter to search this ZIP code." : "No cities or towns match.")}</p>`) + (r.length ? '<p class="msg loc-attr">Places: U.S. Census Bureau</p>' : "") + venueBtn(q);
      $("locResults").querySelectorAll("[data-i]").forEach((b) => b.addEventListener("click", () => {
        const x = r[b.dataset.i];
        setLocation({ name: [x.name, x.admin1 && x.country_code === "US" ? stateAbbr(x.admin1) : x.country_code].filter(Boolean).join(", "), lat: x.latitude, lon: x.longitude });
        $("locResults").innerHTML = ""; $("locSearch").value = "";
      }));
      $("locResults").querySelector("[data-venue]").addEventListener("click", () => venueSearch(q));
    };
    async function venueSearch(q) {
      q = (q || $("locSearch").value).trim(); if (q.length < 2) return;
      clearTimeout(timer); const g = ++gen;
      $("locResults").innerHTML = '<p class="msg">Searching venues and addresses…</p>';
      try {
        const V = await venueModule(), places = (await V.search(q)).filter((p) => isFinite(+p.lat) && isFinite(+p.lon)).slice(0, 6); if (g !== gen) return;
        const attr = `<p class="msg loc-attr">${V.attribution()}</p>`;
        $("locResults").innerHTML = (places.length ? places.map((p, i) => `<button type="button" data-v="${i}">${esc(p.name)} <small>${esc(p.address || p.label || "")}</small></button>`).join("")
          : `<p class="msg">No venue or address matches “${esc(q)}”. Try the full venue name with its city, or a street address.</p>`) + attr;
        $("locResults").querySelectorAll("[data-v]").forEach((b) => b.addEventListener("click", () => {
          const p = places[+b.dataset.v];
          setLocation(V.asLocation(p, placeName(p)));
          $("locResults").innerHTML = ""; $("locSearch").value = "";
        }));
      } catch (err) { if (g === gen) $("locResults").innerHTML = '<p class="msg err">Venue search is unavailable right now. Search a city, or enter coordinates under Coordinates &amp; GPS.</p>'; }
    }
    $("locSearch").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); venueSearch(); } });
    $("locSearch").addEventListener("input", (e) => {
      clearTimeout(timer); gen++;
      const q = e.target.value.trim();
      if (q.length < 2) { $("locResults").innerHTML = ""; return; }
      timer = setTimeout(async () => {
        const g = gen;
        try { const r = await searchPlaces(q, { raw: true }); if (g === gen) drawCities(q, r); }
        catch (err) { if (g === gen) drawCities(q, [], "City search is unavailable right now."); }
      }, 300);
    });
  }
  /* Place search, shared by the location card and the betas: U.S. Census places (public domain), loaded once on the
     first search. raw: { name, admin1, country_code, latitude, longitude, population } as the location card draws them;
     otherwise { name: "City, ST", city, state, country, county, lat, lon, tz, pop }. tz is null: callers that need it
     look it up from the point (Event Manager uses zoneFor). Venues and addresses go through venue-search.js. */
  const PLACES_URL = new URL("../data/census/us-places.json", (document.currentScript && document.currentScript.src) || location.href).href;
  let placesList = null;
  const loadPlaces = () => (placesList = placesList || fetch(PLACES_URL).then((r) => { if (!r.ok) throw Error("places " + r.status); return r.json(); }).catch((e) => { placesList = null; throw e; }));
  async function searchPlaces(q, { raw = false, count = 6 } = {}) {
    const r = Core.places.match(await loadPlaces(), q, { count, states: STATES });
    if (raw) return r.map((x) => ({ name: x.name, admin1: STATE_NAME[x.st] || x.st, country_code: "US", latitude: x.lat, longitude: x.lon, population: x.pop || null }));
    return r.map((x) => ({ name: `${x.name}, ${x.st}`, city: x.name, state: x.st, country: "US", county: "", lat: x.lat, lon: x.lon, tz: null, pop: x.pop || null }));
  }
  const STATES = { Alabama: "AL", Alaska: "AK", Arizona: "AZ", Arkansas: "AR", California: "CA", Colorado: "CO", Connecticut: "CT", Delaware: "DE", Florida: "FL", Georgia: "GA", Hawaii: "HI", Idaho: "ID", Illinois: "IL", Indiana: "IN", Iowa: "IA", Kansas: "KS", Kentucky: "KY", Louisiana: "LA", Maine: "ME", Maryland: "MD", Massachusetts: "MA", Michigan: "MI", Minnesota: "MN", Mississippi: "MS", Missouri: "MO", Montana: "MT", Nebraska: "NE", Nevada: "NV", "New Hampshire": "NH", "New Jersey": "NJ", "New Mexico": "NM", "New York": "NY", "North Carolina": "NC", "North Dakota": "ND", Ohio: "OH", Oklahoma: "OK", Oregon: "OR", Pennsylvania: "PA", "Rhode Island": "RI", "South Carolina": "SC", "South Dakota": "SD", Tennessee: "TN", Texas: "TX", Utah: "UT", Vermont: "VT", Virginia: "VA", Washington: "WA", "West Virginia": "WV", Wisconsin: "WI", Wyoming: "WY", "District of Columbia": "DC" };
  const stateAbbr = (s) => STATES[s] || s;
  const STATE_NAME = Object.fromEntries(Object.entries(STATES).map(([n, a]) => [a, n]));

  /* NWS point alerts are shared with the forecast heads-up, separate from model screens. */
  let alertState={status:"loading",items:[],locationKey:null,tz:"UTC",retrievedAt:null}, alertGeneration=0,alertRefresh=null;
  const alertListeners=[];
  const alertKey=p=>`${Number(p.lat).toFixed(4)},${Number(p.lon).toFixed(4)}`;
  function onAlerts(fn){alertListeners.push(fn);return()=>{const i=alertListeners.indexOf(fn);if(i>=0)alertListeners.splice(i,1);};}
  function publishAlerts(next){alertState=next;alertListeners.forEach(fn=>fn(next));}
  async function loadAlerts() {
    const box=$("alerts");if(!box)return;
    const where={...loc},key=alertKey(where),generation=++alertGeneration;
    publishAlerts({status:"loading",items:[],locationKey:key,tz:alertState.locationKey===key?alertState.tz:"UTC",retrievedAt:null});
    box.hidden=true;box.innerHTML="";
    try {
      const [j,pt]=await Promise.all([getJSON(`https://api.weather.gov/alerts/active?point=${where.lat},${where.lon}`,5),getJSON(`https://api.weather.gov/points/${Number(where.lat).toFixed(4)},${Number(where.lon).toFixed(4)}`,7*24*60).catch(()=>null)]);
      if(generation!==alertGeneration||key!==alertKey(loc))return;
      if(j.error||!Array.isArray(j.features))throw Error("NWS alerts unavailable");
      const now=Date.now(),f=j.features.map(x=>({...x.properties,id:x.id||x.properties?.id})).filter(p=>p.event&&(!p.status||p.status==="Actual")&&!["Cancel","Ack","Error"].includes(p.messageType)&&(!p.ends||Date.parse(p.ends)>now)&&(!p.expires||Date.parse(p.expires)>now));
      const zone=pt?.properties?.timeZone||"UTC";
      const rank=p=>(/Warning/.test(p.event)?3:/Watch/.test(p.event)?2:/Advisory/.test(p.event)?1:0);
      f.sort((a,b)=>rank(b)-rank(a));
      publishAlerts({status:"ready",items:f,locationKey:key,tz:zone,retrievedAt:j.__retrievedAt||new Date().toISOString()});
      if(!f.length)return;
      const col=p=>["var(--muted)","var(--monitor)","var(--prepare)","var(--action)"][rank(p)];
      const until=p=>{const e=p.ends||p.expires;return e?` until ${new Date(e).toLocaleString([], {timeZone:zone,weekday:"short"})} ${new Date(e).toLocaleString([], {timeZone:zone,hour:"numeric",minute:"2-digit",timeZoneName:"short"})}`:"";}; /* weekday and time apart: older ICU joins them with a comma */
      box.innerHTML=`<div class="alerts-inner">${icon("alert",15)}<span class="kicker" style="color:var(--text)">NWS ACTIVE</span>`+f.map((p,i)=>`<button type="button" class="alert-pill" data-i="${i}" style="--a:${col(p)}">${esc(p.event)}<span class="msg">${esc(until(p))}</span></button>`).join("")+`</div><div class="alert-detail" id="alertDetail" hidden></div>`;
      box.hidden=false;
      box.querySelectorAll(".alert-pill").forEach(b=>b.addEventListener("click",()=>{const p=f[b.dataset.i],d=$("alertDetail"),same=d.dataset.i===b.dataset.i&&!d.hidden;d.hidden=same;d.dataset.i=b.dataset.i;d.innerHTML=`<b>${esc(p.headline||p.event)}</b><p>${esc((p.description||"").slice(0,1200))}</p>${p.instruction?`<p><b>Instructions:</b> ${esc(p.instruction.slice(0,600))}</p>`:""}<p class="msg">${esc(p.senderName||"")} · <a href="https://alerts.weather.gov/" target="_blank" rel="noopener">alerts.weather.gov</a></p>`;}));
    }catch(e){if(generation===alertGeneration&&key===alertKey(loc)){box.hidden=true;publishAlerts({status:"unavailable",items:[],locationKey:key,tz:alertState.tz,retrievedAt:null});}}
  }

  /* ---------- fetching: shared loader in ops-data.js ---------- */
  const getJSON = Data.getJSON;
  const hasData = Core.stats.hasData;

  /* The weights a tool page is using, read from its saved picker state (or the defaults).
     The overview uses this so its numbers match each tool exactly. */
  function savedWeights(spec) {
    const st = store.get(`ops_${spec.id}_models`, {}), w = {};
    spec.models.forEach((m) => { const x = st[m.id]; const on = x ? x.on : m.on !== false, wt = x ? x.w : m.w; if (on && wt > 0) w[m.id] = wt; });
    return w;
  }
  /* The blend recipe exactly as MODEL BLEND uses it: chosen preset, its weights over every source
     (models, ensembles, NWS) and its per-variable rules. Shared so the overview matches the tool page. */
  function blendRecipe() {
    const spec = Core.config.blend, preset = Core.blend.PRESETS[store.get("ops_blend_preset", "preferred")] ? store.get("ops_blend_preset", "preferred") : "preferred";
    const custom = savedWeights({ id: spec.id, models: [...spec.extra, ...spec.models] });
    const profiles=store.get("ops_blend_period_weights_v1",null);
    if(preset==="custom"&&profiles?.near&&profiles?.far)return {preset,...Core.blend.scopedWeights(profiles)};
    return { preset, ws: Core.blend.presetWeights(preset, spec, custom), rules: Core.blend.presetRules(preset) };
  }
  const savedDays = (spec) => store.get(`ops_${spec.id}_days`, spec.days);

  /* ---------- time ---------- */
  function nowLocalString(tz) {
    try {
      const o = {};
      new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
        .formatToParts(new Date()).forEach((x) => (o[x.type] = x.value));
      return `${o.year}-${o.month}-${o.day}T${o.hour}:${o.minute}`;
    } catch (e) { return new Date().toISOString().slice(0, 16); }
  }
  const nowIndex = (times, tz) => { const n = nowLocalString(tz); let idx = -1; times.forEach((t, i) => { if (t <= n) idx = i; }); return idx; };
  const hourOf = (t) => +t.slice(11, 13);
  const dayOf = (t) => t.slice(0, 10);
  const WD = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
  const MO = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  const dayDate = (k) => new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10));
  const fmtDay = (k) => { const d = dayDate(k); return `${WD[d.getDay()]} ${MO[d.getMonth()]} ${d.getDate()}`; };
  const fmtHour = (h) => (h === 0 ? "12a" : h < 12 ? h + "a" : h === 12 ? "12p" : h - 12 + "p");
  const fmtWhen = (t) => `${WD[dayDate(dayOf(t)).getDay()]} ${fmtHour(hourOf(t))}`;
  const tzShort = (tz) => { try { return new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName").value; } catch (e) { return tz || ""; } };
  /* Labels from true local times. A repeated fall-back hour gets its zone abbreviation ("1a EDT", "1a EST"). */
  const hourLabels = (times, ms, tz) => {
    const seen = {}; times.forEach((t) => (seen[t] = (seen[t] || 0) + 1));
    return times.map((t, i) => `${WD[dayDate(dayOf(t)).getDay()]} ${fmtHour(hourOf(t))}${seen[t] > 1 && ms && tz ? " " + Core.time.abbr(ms[i], tz) : ""}`);
  };
  /* Index of the current hour on a loaded axis, from real instants. */
  const nowIdx = (d) => { const now = Date.now(), m = (d && d.ms) || []; let idx = -1; m.forEach((x, i) => { if (x <= now) idx = i; }); return idx; };
  const dayGroups = Core.time.dayGroups;

  /* ---------- model colors: distinct from the status palette ---------- */
  const MODEL_COLORS = ["#60A5FA", "#F472B6", "#34D399", "#C084FC", "#FBBF24", "#22D3EE", "#FB7185", "#A3E635", "#F59E0B", "#818CF8", "#2DD4BF", "#E879F9"];
  const MODEL_COLORS_LIGHT = ["#2563EB", "#DB2777", "#059669", "#7C3AED", "#B45309", "#0891B2", "#E11D48", "#4D7C0F", "#C2410C", "#4F46E5", "#0F766E", "#A21CAF"];
  const modelColor = (i) => (theme() === "light" ? MODEL_COLORS_LIGHT : MODEL_COLORS)[i % MODEL_COLORS.length];

  /* Model checklist with weight sliders, folded away by default. */
  function modelPicker(container, key, models, onChange, opts = {}) {
    const savedW = opts.initial || store.get(key, {});
    const st = {};
    models.forEach((m) => (st[m.id] = { on: savedW[m.id] ? savedW[m.id].on : m.on !== false, w: savedW[m.id] ? savedW[m.id].w : m.w }));
    const status = {};
    container.innerHTML = `<details class="fold" id="fold_${key}"${store.get("ops_fold_" + key, false) ? " open" : ""}>
      <summary><span class="section-title" style="margin:0">${esc(opts.title || "Models & weights")}</span><span class="msg" id="sum_${key}"></span></summary>
      <div class="models" id="list_${key}" style="margin-top:10px"></div>
      <div class="row" style="margin-top:10px"><button class="btn ghost sm" type="button" id="reset_${key}">RESET WEIGHTS</button></div></details>`;
    $(`fold_${key}`).addEventListener("toggle", (e) => store.set("ops_fold_" + key, e.target.open));
    const list = $(`list_${key}`);
    function summary() {
      const on = models.filter((m) => st[m.id].on && st[m.id].w > 0 && status[m.id] !== "none").length;
      const nod = models.filter((m) => status[m.id] === "none").length;
      $(`sum_${key}`).textContent = `${on} in use${nod ? ` · ${nod} no data` : ""}`;
    }
    function draw() {
      list.innerHTML = models.map((m, i) => {
        const s = st[m.id], nod = status[m.id] === "none";
        return `<div class="model${s.on ? "" : " off"}${nod ? " nodata" : ""}" title="${nod ? "No data for this point" : esc(m.note || "")}">
          <input type="checkbox" id="mp_${key}_${m.id}" ${s.on ? "checked" : ""} ${nod ? "disabled" : ""}>
          <label for="mp_${key}_${m.id}"><span class="sw" style="background:${modelColor(i)}"></span>${esc(m.name)}${nod ? ' <span class="msg">· no data</span>' : ""}</label>
          <span class="w">×${s.w.toFixed(2)}</span>
          <input type="range" min="0" max="${opts.max || 3}" step="0.25" value="${s.w}" aria-label="${esc(m.name)} weight" ${nod ? "disabled" : ""}>
        </div>`;
      }).join("");
      list.querySelectorAll(".model").forEach((el, i) => {
        const id = models[i].id;
        el.querySelector("input[type=checkbox]").addEventListener("change", (e) => { st[id].on = e.target.checked; el.classList.toggle("off", !e.target.checked); save(id); });
        el.querySelector("input[type=range]").addEventListener("input", (e) => { st[id].w = +e.target.value; el.querySelector(".w").textContent = "×" + st[id].w.toFixed(2); save(id); });
      });
      summary();
    }
    function save(id) { if(opts.persist!==false) store.set(key, st); summary(); onChange && onChange(id); }
    draw();
    $(`reset_${key}`).addEventListener("click", () => { if(opts.onReset){opts.onReset();return;} models.forEach((m) => (st[m.id] = { on: m.on !== false, w: m.w })); if(opts.persist!==false) store.set(key, st); draw(); onChange && onChange(null); });
    return {
      /* {id: weight} for models in use that returned data */
      weights() { const w = {}; models.forEach((m) => { if (st[m.id].on && st[m.id].w > 0 && status[m.id] !== "none") w[m.id] = st[m.id].w; }); return w; },
      on: (id) => st[id] && st[id].on && st[id].w > 0 && status[id] !== "none",
      w: (id) => (st[id] ? st[id].w : 0),
      setStatus(id, s) { status[id] = s; },
      state() { return JSON.parse(JSON.stringify(st)); },
      setState(values) { models.forEach(m=>{if(values[m.id])st[m.id]={...values[m.id]};});draw(); },
      redraw: draw,
    };
  }

  /* Show/hide individual model lines on charts (the blend and spread always show). */
  function linesToggle(el, key, onChange) {
    let on = store.get(key, true);
    const draw = () => { el.innerHTML = `<button type="button" class="tab" aria-pressed="${on}">${on ? "MODEL LINES: ON" : "MODEL LINES: OFF"}</button>`; el.firstChild.addEventListener("click", () => { on = !on; store.set(key, on); draw(); onChange(); }); };
    draw();
    return () => on;
  }

  /* ---------- Chart.js helpers ---------- */
  const pct5 = v => { const p=Core.stats.roundProbability(v);return p==null?"—":p+"%"; };
  function chartBase({ labels, hours, nowIdx, probability = false, unit, dec = 0, yTitle, y2Title, beginAtZero, yMin, yMax, selIdx, bands = [] }) {
    const muted = css("--muted"), line = css("--line"), mono = css("--font-mono");
    const marks = {
      id: "marks",
      afterDatasetsDraw(c) {
        const { top, bottom } = c.chartArea, g = c.ctx;
        const vline = (i, color, dash, text) => {
          if (i == null || i < 0 || i > labels.length - 1) return;
          const x = c.scales.x.getPixelForValue(i);
          g.save(); g.strokeStyle = color; g.setLineDash(dash); g.lineWidth = 1.5;
          g.beginPath(); g.moveTo(x, top); g.lineTo(x, bottom); g.stroke(); g.setLineDash([]);
          if (text) { g.fillStyle = color; g.font = "800 10px " + mono; g.fillText(text, x + 4, top + 11); }
          g.restore();
        };
        /* event phases: shaded spans with their names along the top */
        bands.forEach((b, k) => {
          const x0 = c.scales.x.getPixelForValue(Math.max(0, b.i0)) - 2, x1 = c.scales.x.getPixelForValue(Math.min(labels.length - 1, b.i1)) + 2;
          if (x1 < c.chartArea.left || x0 > c.chartArea.right) return;
          g.save(); g.fillStyle = k % 2 ? "rgba(253,230,138,.10)" : "rgba(253,230,138,.17)"; g.fillRect(x0, top, x1 - x0, bottom - top);
          g.font = "800 9.5px " + mono; const lab = b.label.toUpperCase();
          if (g.measureText(lab).width + 6 <= x1 - x0) { g.fillStyle = css("--muted"); g.fillText(lab, x0 + 3, bottom - 4); } g.restore();
        });
        vline(nowIdx, css("--accent"), [4, 4], "NOW");
        if (selIdx != null && selIdx !== nowIdx) vline(selIdx, css("--text"), [2, 3], "");
      },
    };
    const sfx = unit === "°F" ? "°" : unit === "in" ? '"' : unit === "%" ? "%" : unit ? " " + unit : "";
    const options = {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: css("--raised"), titleColor: css("--text"), bodyColor: css("--text"), borderColor: line, borderWidth: 1,
          titleFont: { family: mono }, bodyFont: { family: mono, size: 11.5 },
          filter: (it) => !it.dataset.hideTip,
          itemSort: (a, b) => (b.parsed.y ?? -1e9) - (a.parsed.y ?? -1e9),
          callbacks: { label: (it) => `${it.dataset.label}: ${probability ? pct5(it.parsed.y) : (it.parsed.y == null ? "—" : it.parsed.y.toFixed(it.dataset.dec ?? dec))+(it.dataset.sfx ?? sfx)}` },
        },
      },
      scales: {
        x: {
          ticks: {
            color: muted, autoSkip: false, maxRotation: 0, font: { family: mono, size: 11 },
            callback(v, i) {
              const days = Math.max(1, Math.round(hours.length / 24)), every = Math.max(1, Math.ceil((days * 48) / (this.chart.width || 800)));
              if (hours[i] === 0) { const di = hours.slice(0, i).filter((h) => h === 0).length; return di % every === 0 ? labels[i].split(" ")[0] : ""; }
              return hours[i] === 12 && every === 1 && days <= 7 ? "12p" : "";
            },
          },
          grid: { color: (ctx) => (hours[ctx.index] === 0 ? line : "transparent"), drawTicks: false },
        },
        y: {
          /* precision keeps tick steps at the displayed resolution, so a flat 0-1 axis never repeats "1, 1, 1" */
          ticks: { color: muted, font: { family: mono, size: 11 }, precision: dec, callback: (v) => (+v).toFixed(dec && Math.abs(v) < 10 ? dec : 0) + sfx },
          grid: { color: line }, beginAtZero: !!beginAtZero, min: yMin, max: yMax,
          title: { display: !!yTitle, text: yTitle, color: muted, font: { size: 11.5 } },
        },
      },
    };
    if (y2Title) options.scales.y2 = { position: "right", beginAtZero: true, grid: { display: false }, ticks: { color: muted, font: { family: mono, size: 10.5 } }, title: { display: true, text: y2Title, color: muted, font: { size: 11.5 } } };
    return { options, plugins: [marks] };
  }
  /* Individual model line: faded so the blend stays dominant. */
  const modelLine = (label, data, color, extra = {}) => ({ label, data, borderColor: color + "B3", borderWidth: 1.25, pointRadius: 0, tension: 0.25, spanGaps: true, order: 3, ...extra });

  /* A pager button that disables itself on the first or last page would drop keyboard focus to the page: hand it to the
     other button, or to the strip when both are off. */
  function keepPagerFocus(nav, had, sc) {
    if (!had || !had.disabled) return;
    const other = nav.querySelector(had.hasAttribute('data-strip-prev') ? '[data-strip-next]' : '[data-strip-prev]');
    (other && !other.disabled && !nav.hidden ? other : sc).focus();
  }

  /* ---------- hourly tier strip: labelled, with NOW and a selectable hour ---------- */
  /* dense: an opt-in for a page that wants about two days at once (Severe). With a fine pointer and at least 700 px of
     strip it shows up to 48 hours at 16 px a column, and names the day over the first column of each page; a phone or touch screen keeps the default 24-hour, 28 px paging.
     A dense strip also takes the shared 48-hour layout it has in common with Winter's precipitation type: a 150 px name
     gutter, hour labels centred on their hour, and room at the right edge for the selected hour's outline (the .strip.dense rules in ops.css). */
  function tierStrip(el, times, rows, { nowIdx = -1, sel = null, onPick, bands = [], dense = false } = {}) {
    if(el._stripDispose)el._stripDispose();
    const n = times.length, labMax = dense ? 150 : 140;
    const tpl = `grid-template-columns:${labMax}px repeat(${n},minmax(5px,1fr))`;
    const dayRow = `<div class="strip-row" style="${tpl}"><div></div>${times.map((t, i) => `<div class="strip-lab day">${hourOf(t) === 0 || i === 0 ? fmtDay(dayOf(t)).slice(0, 3) : ""}</div>`).join("")}</div>`;
    const hrRow = `<div class="strip-row" style="${tpl}"><div></div>${times.map((t, i) => `<div class="strip-lab${i === nowIdx ? " now" : ""}">${i === nowIdx ? "NOW" : hourOf(t) % 6 === 0 && hourOf(t) !== 0 ? fmtHour(hourOf(t)) : ""}</div>`).join("")}</div>`;
    const body = rows.map((r) => `<div class="strip-row" style="${tpl}"><div class="strip-name${r.bold ? " bold" : ""}"><span class="sw" style="background:${r.color}"></span>${esc(r.name)}</div>` +
      times.map((t, i) => { const a = r.tiers[i] || { tier: "nodata" }, tr = typeof a === "string" ? a : a.tier, lim = typeof a === "object" && a.limited && tr !== "nodata";
        const base = tr === "nodata" ? "var(--raised)" : tr === "normal" ? "color-mix(in srgb, var(--normal) 30%, transparent)" : TIER[tr].color;
        const bg = lim ? `repeating-linear-gradient(45deg, var(--bg) 0 1.5px, transparent 1.5px 5px), ${base}` : base;
        return `<div class="strip-cell${hourOf(t) === 0 ? " d0" : ""}${i === nowIdx ? " now" : ""}${i === sel ? " sel" : ""}" data-i="${i}" style="background:${bg}" title="${esc(r.name)} · ${fmtWhen(t)} · ${TIER[tr].word}${lim ? ` · limited data (missing ${esc(a.missing.join(", "))})` : ""}"></div>`; }).join("") + `</div>`).join("");
    const ph = times.map((_, i) => { const b = bands.find((x) => i >= x.i0 && i <= x.i1); return b ? b.label : ""; });
    const evRow = bands.length ? `<div class="strip-row" style="${tpl}"><div class="strip-name bold" style="color:var(--ev)">EVENT</div>${times.map((_, i) => `<div class="strip-ev${ph[i] ? " on" : ""}" title="${esc(ph[i])}">${ph[i] && ph[i] !== ph[i - 1] ? esc(ph[i].toUpperCase()) : ""}</div>`).join("")}</div>` : "";
    el.innerHTML = `<div class="tablewrap strip-scroll" tabindex="0" aria-label="Hourly signal. Click an hour, or use the arrow keys, for details."><div class="strip${dense ? " dense" : ""}">${dayRow}${hrRow}${evRow}${body}</div></div>`;
    const sc = el.firstChild;
    let pageStart=Number(el.dataset.stripPage)||0,perPage=12;
    const nav=document.createElement('div');nav.className='table-pager';nav.innerHTML='<button class="btn ghost sm" type="button" data-strip-prev>← Earlier hours</button><span aria-live="polite"></span><button class="btn ghost sm" type="button" data-strip-next>Later hours →</button>';el.prepend(nav);
    function page(initial=false){
      const label=Math.min(labMax,sc.clientWidth*.4),wide=dense&&sc.clientWidth>=700&&matchMedia('(pointer: fine)').matches;perPage=Math.max(1,Math.min(wide?48:24,Math.floor((sc.clientWidth-label)/(wide?16:28))));
      const picked=sel??Math.max(0,nowIdx);if(initial&&(picked<pageStart||picked>=pageStart+perPage))pageStart=Math.floor(picked/perPage)*perPage;
      pageStart=Math.max(0,Math.min(pageStart,Math.max(0,n-perPage)));const end=Math.min(n,pageStart+perPage);
      sc.querySelectorAll('.strip-row').forEach(row=>{row.style.gridTemplateColumns=label+'px repeat('+Math.max(1,end-pageStart)+',minmax(0,1fr))';Array.from(row.children).forEach((c,i)=>{c.hidden=i>0&&(i-1<pageStart||i-1>=end)})});
      if(dense)sc.querySelectorAll('.strip-lab.day').forEach((c,i)=>{c.textContent=hourOf(times[i])===0||i===0||i===pageStart?fmtDay(dayOf(times[i])).slice(0,3):''});
      nav.querySelector('span').textContent=n?`${fmtWhen(times[pageStart])} – ${fmtWhen(times[end-1])} · ${pageStart+1}–${end} of ${n} hours`:'No hours';
      const had=nav.contains(document.activeElement)?document.activeElement:null;
      nav.querySelector('[data-strip-prev]').disabled=pageStart===0;nav.querySelector('[data-strip-next]').disabled=end===n;nav.hidden=n<=perPage;el.dataset.stripPage=String(pageStart);
      keepPagerFocus(nav,had,sc);
    }
    nav.querySelector('[data-strip-prev]').onclick=()=>{pageStart-=perPage;page()};nav.querySelector('[data-strip-next]').onclick=()=>{pageStart+=perPage;page()};
    const ro=new ResizeObserver(()=>page(true));ro.observe(sc);el._stripDispose=()=>ro.disconnect();page(true);
    if (onPick) {
      sc.addEventListener("click", (e) => { const c = e.target.closest("[data-i]"); if (c) onPick(+c.dataset.i); });
      sc.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault(); onPick(Math.min(n - 1, Math.max(0, (sel == null ? Math.max(0, nowIdx) : sel) + (e.key === "ArrowRight" ? 1 : -1))));
      });
    }

  }

  /* A pager button that disables itself on the first or last page would drop keyboard focus to the page: hand it to the
     other button, or to the strip when both are off. */
  function keepPagerFocus(nav, had, sc) {
    if (!had || !had.disabled) return;
    const other = nav.querySelector(had.hasAttribute('data-strip-prev') ? '[data-strip-next]' : '[data-strip-prev]');
    (other && !other.disabled && !nav.hidden ? other : sc).focus();
  }

  /* Hour pages for a strip a page draws itself (Winter's precipitation type): the same paging as tierStrip, so a
     phone never needs a sideways drag. Single-cell rows (group headings) span the whole width and are left alone.
     dense: an opt-in for a strip that wants about two days at once (Winter's precipitation type). With a fine pointer and
     at least 700 px of strip it shows up to 48 hours at 16 px a column and names the day over the first column of each
     page; a phone or touch screen keeps the default 24-hour, 28 px paging. */
  function stripPager(sc, times, { sel = null, nowIdx = -1, labelMax = 150, dense = false, start = null } = {}) {
    const host = sc.parentElement; if (!host) return;
    if (host._pagerDispose) host._pagerDispose();
    const fresh = host.dataset.stripPage == null; // first paint for this card: no page chosen yet
    const n = times.length; let pageStart = Number(host.dataset.stripPage) || 0, perPage = 12;
    if (dense) { const st = sc.querySelector('.strip'); if (st) st.classList.add('dense'); }
    const nav = document.createElement('div'); nav.className = 'table-pager'; nav.innerHTML = '<button class="btn ghost sm" type="button" data-strip-prev>← Earlier hours</button><span aria-live="polite"></span><button class="btn ghost sm" type="button" data-strip-next>Later hours →</button>'; sc.before(nav);
    function page(initial = false) {
      const label = Math.min(labelMax, sc.clientWidth * .4), wide = dense && sc.clientWidth >= 700 && matchMedia('(pointer: fine)').matches; perPage = Math.max(1, Math.min(wide ? 48 : 24, Math.floor((sc.clientWidth - label) / (wide ? 16 : 28))));
      const picked = sel ?? Math.max(0, nowIdx); if (initial && (picked < pageStart || picked >= pageStart + perPage)) pageStart = Math.floor(picked / perPage) * perPage;
      /* start: the hour worth opening on (e.g. one before the first precipitation). Used on the first paint only, and only
         when the default page would leave it in its last two columns or off the page, as on a phone's short pages. */
      if (initial && fresh && start != null && start >= pageStart + perPage - 2) pageStart = start;
      pageStart = Math.max(0, Math.min(pageStart, Math.max(0, n - perPage))); const end = Math.min(n, pageStart + perPage);
      sc.querySelectorAll('.strip-row').forEach((row) => { if (row.children.length < 2) return; row.style.gridTemplateColumns = label + 'px repeat(' + Math.max(1, end - pageStart) + ',minmax(0,1fr))'; Array.from(row.children).forEach((c, i) => { c.hidden = i > 0 && (i - 1 < pageStart || i - 1 >= end); }); });
      if (dense) sc.querySelectorAll('.strip-lab.day').forEach((c, i) => { c.textContent = hourOf(times[i]) === 0 || i === 0 || i === pageStart ? fmtDay(dayOf(times[i])).slice(0, 3) : ''; });
      nav.querySelector('span').textContent = n ? `${fmtWhen(times[pageStart])} – ${fmtWhen(times[end - 1])} · ${pageStart + 1}–${end} of ${n} hours` : 'No hours';
      const had = nav.contains(document.activeElement) ? document.activeElement : null;
      nav.querySelector('[data-strip-prev]').disabled = pageStart === 0; nav.querySelector('[data-strip-next]').disabled = end === n; nav.hidden = n <= perPage; host.dataset.stripPage = String(pageStart);
      keepPagerFocus(nav, had, sc);
    }
    nav.querySelector('[data-strip-prev]').onclick = () => { pageStart -= perPage; page(); }; nav.querySelector('[data-strip-next]').onclick = () => { pageStart += perPage; page(); };
    const ro = new ResizeObserver(() => page(true)); ro.observe(sc); host._pagerDispose = () => ro.disconnect(); page(true);
  }

  /* ---------- "since your last check" ----------
     Keeps two snapshots per page+location: the latest and the one before it. A new load only
     pushes the old one back once it's at least 30 minutes old, so refreshing doesn't wipe out
     the comparison. snap: {cfg, rows: {key: {label, win, contrib[], ...fields}}} */
  function trackChanges(page, snap) {
    const k = `ops_snap2_${page}_${loc.lat},${loc.lon}`, s = store.get(k, {}), now = Date.now();
    if (s.cur && now - s.cur.at >= 30 * 60e3) s.prev = s.cur;
    s.cur = { at: now, ...snap };
    store.set(k, s);
    return { prev: s.prev || null, cur: s.cur };
  }
  /* spec: [{k, label, fmt(v), min (numeric threshold), tier: true}] */
  function renderChanges(el, pair, spec, names = {}) {
    if (!el) return;
    if (!pair || !pair.prev) { el.hidden = true; return; }
    const res = Core.changes.diff(pair.prev, pair.cur, spec), nm = (id) => names[id] || id;
    const when = `${new Date(pair.prev.at).toLocaleString([], { weekday: "short" })} ${new Date(pair.prev.at).toLocaleString([], { hour: "numeric", minute: "2-digit" })}`; // apart: older ICU adds a comma
    const notes = [];
    if (res.cfgChanged) notes.push("Your model selection or weights changed since then, so some differences come from that.");
    res.contribChanged.forEach((c) => notes.push(`${c.label}: ${[c.added.length ? "now includes " + c.added.map(nm).join(", ") : "", c.removed.length ? "no longer includes " + c.removed.map(nm).join(", ") : ""].filter(Boolean).join("; ")}.`));
    if (res.skipped.length) notes.push(`Not compared because the valid window differs: ${res.skipped.join(", ")}.`);
    const line = (it) => `<span class="change ${it.up ? "up" : "down"}">${it.up ? "▲" : "▼"} ${esc(`${it.label} · ${it.field} ${it.from} → ${it.to}`)}</span>`;
    el.hidden = false;
    el.innerHTML = `<div class="section-title">Since your last check <span class="msg" style="text-transform:none;letter-spacing:0">(${esc(when)} · same valid windows only)</span></div>` +
      (res.items.length ? `<div class="changes">${res.items.slice(0, 16).map(line).join("")}</div>` : `<p class="msg">${res.affected.length ? "No forecast changes on rows with the same settings and models." : "No meaningful changes."}</p>`) +
      (res.affected.length ? `<div class="affected"><div class="kicker" style="margin:10px 0 6px">Recipe changed: settings or contributing models differ, so these are not forecast changes</div><div class="changes">${res.affected.slice(0, 12).map(line).join("")}</div></div>` : "") +
      (notes.length ? `<ul class="change-notes">${notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : "");
  }

  /* ======================= events ======================= */
  const EV = Core.event;
  const evListeners = [];
  const events = () => store.get("ops_events", []);
  const activeEvent = () => { const id = store.get("ops_event_active", null); return events().find((e) => e.id === id) || null; };
  function setActiveEvent(id, moveLocation = true) {
    store.set("ops_event_active", id);
    const ev = activeEvent();
    if (ev && moveLocation && (Math.abs(ev.loc.lat - loc.lat) > 0.005 || Math.abs(ev.loc.lon - loc.lon) > 0.005)) setLocation(ev.loc); // reloads the page's data
    evListeners.forEach((f) => f(ev));
  }
  const onEvent = (f) => evListeners.push(f);
  /* "SAT NOV 7 6:30p" from a local wall-clock string */
  const fmtLocal = (l, withDay = true) => { const h = +l.slice(11, 13), m = l.slice(14, 16); const t = `${h % 12 === 0 ? 12 : h % 12}${m !== "00" ? ":" + m : ""}${h < 12 ? "a" : "p"}`; return withDay ? `${fmtDay(l.slice(0, 10))} ${t}` : t; };
  const fmtSpan = (w) => `${fmtLocal(w.startLocal)} – ${fmtLocal(w.endLocal, w.endLocal.slice(0, 10) !== w.startLocal.slice(0, 10))}`;
  const zoneAbbr = (ms, tz) => { try { return new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(new Date(ms)).find((p) => p.type === "timeZoneName").value; } catch (e) { return tz; } };

  /* The location's IANA time zone, from NWS's own record of the point (api.weather.gov/points, cached for a week: the same
     request and cache as the alerts card). US points only; anywhere else it throws, and callers already handle that. */
  async function zoneFor(lat, lon) {
    const j = await getJSON(`https://api.weather.gov/points/${Number(lat).toFixed(4)},${Number(lon).toFixed(4)}`, 7 * 24 * 60);
    const tz = j && j.properties && j.properties.timeZone;
    if (!tz) throw new Error("Couldn't look up the time zone.");
    return tz;
  }

  /* Event card: pick, create, edit, delete. Saved events keep their ID across edits. */
  function eventCard(container) {
    if (!container) return;
    container.hidden = false;
    let editing = null;
    const draw = () => {
      const list = events(), ev = activeEvent();
      if (editing) { drawEditor(); return; }
      container.innerHTML = `<div class="section-title">Event</div>
        <div class="stack">
          <select class="input" id="evSel" aria-label="Event"><option value="">No event (general forecast)</option>${list.map((e) => `<option value="${e.id}"${ev && ev.id === e.id ? " selected" : ""}>${esc(e.name)}</option>`).join("")}</select>
          ${ev ? `<div class="msg">${esc(ev.loc.name)} · times in ${esc(zoneAbbr(EV.windows(ev)[0] ? EV.windows(ev)[0].startMs : Date.now(), ev.tz))}<br>${EV.windows(ev).filter((w) => w.key !== "all").map((w) => `<b style="color:var(--text)">${esc(w.label)}</b> ${esc(fmtSpan(w))}`).join("<br>")}</div>` : '<p class="msg">Save an event to see setup, gates, the event itself and teardown on every page.</p>'}
          <div class="row">
            <button class="btn ghost sm" id="evNew" type="button">+ NEW</button>
            ${ev ? '<button class="btn ghost sm" id="evEdit" type="button">EDIT</button><button class="btn ghost sm" id="evDel" type="button">DELETE</button>' : ""}
          </div>
        </div>`;
      $("evSel").addEventListener("change", (e) => setActiveEvent(e.target.value || null));
      $("evNew").addEventListener("click", () => {
        const d = new Date(Date.now() + 86400e3), day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        editing = { id: null, name: "", loc: { ...loc }, times: { setup: `${day}T15:00`, gates: `${day}T17:30`, start: `${day}T19:00`, end: `${day}T21:30`, teardown: `${day}T23:00` } };
        draw();
      });
      if (ev) {
        $("evEdit").addEventListener("click", () => { editing = JSON.parse(JSON.stringify(ev)); draw(); });
        $("evDel").addEventListener("click", () => { if (!confirm(`Delete "${ev.name}"?`)) return; store.set("ops_events", events().filter((e) => e.id !== ev.id)); setActiveEvent(null, false); draw(); });
      }
    };
    const drawEditor = () => {
      const e = editing, f = (k, label, req) => `<div><label class="field-label" for="ev_${k}">${label}${req ? "" : ' <span style="font-weight:400;text-transform:none">(optional)</span>'}</label><input class="input mono" type="datetime-local" id="ev_${k}" value="${esc(e.times[k] || "")}"></div>`;
      container.innerHTML = `<div class="section-title">${e.id ? "Edit event" : "New event"}</div>
        <div class="stack">
          <div><label class="field-label" for="ev_name">Name</label><input class="input" id="ev_name" value="${esc(e.name)}" placeholder="e.g. FC Cincinnati vs. Columbus"></div>
          <div class="msg">Location: <b style="color:var(--text)">${esc(e.loc.name)}</b>. Times are local to the location.${e.id ? "" : " To use another place, pick it above first."}</div>
          ${f("setup", "Setup starts")}${f("gates", "Gates open")}${f("start", "Event starts", true)}${f("end", "Event ends", true)}${f("teardown", "Teardown ends")}
          <p class="msg err" id="evErr"></p>
          <div class="row"><button class="btn sm" id="evSave" type="button">SAVE EVENT</button><button class="btn ghost sm" id="evCancel" type="button">CANCEL</button></div>
        </div>`;
      $("evCancel").addEventListener("click", () => { editing = null; draw(); });
      $("evSave").addEventListener("click", async () => {
        const times = {}; ["setup", "gates", "start", "end", "teardown"].forEach((k) => { const v = $("ev_" + k).value; if (v) times[k] = v.slice(0, 16); });
        const next = { ...e, name: $("ev_name").value.trim() || "Untitled event", times, fold: {} };
        document.querySelectorAll("[data-fold]").forEach((el) => { if (el.value !== "") next.fold[el.dataset.fold] = +el.value; });
        $("evErr").textContent = "Looking up the location's time zone…";
        try { next.tz = await zoneFor(next.loc.lat, next.loc.lon); } catch (err) { $("evErr").textContent = err.message; return; }
        /* a repeated fall-back time needs an explicit choice: offer both occurrences with their zone */
        Object.keys(times).forEach((k) => {
          const c = Core.time.classify(times[k], next.tz);
          const box = $("ev_" + k).parentElement; let sel = box.querySelector("[data-fold]");
          if (c.kind === "ambiguous" && !sel) {
            box.insertAdjacentHTML("beforeend", `<select class="input" data-fold="${k}" style="margin-top:4px"><option value="">This time happens twice. Which one?</option>${c.options.map((m, i) => `<option value="${i}">${esc(times[k].slice(11))} ${esc(Core.time.abbr(m, next.tz))} (${i ? "second" : "first"})</option>`).join("")}</select>`);
          } else if (c.kind !== "ambiguous" && sel) { sel.remove(); delete next.fold[k]; }
        });
        const errs = EV.validate(next);
        if (errs.length) { $("evErr").textContent = errs.join(" "); return; }
        if (!next.id) next.id = EV.newId();
        store.set("ops_events", [next, ...events().filter((x) => x.id !== next.id)].slice(0, 50));
        editing = null;
        setActiveEvent(next.id);
        draw();
      });
    };
    onEvent(() => draw());
    draw();
  }

  /* Phase windows of the active event on a page's data axis. null without an event. */
  function eventContext(data) {
    const ev = activeEvent();
    if (!ev) return null;
    if (Math.abs(ev.loc.lat - loc.lat) > 0.02 || Math.abs(ev.loc.lon - loc.lon) > 0.02) return { ev, mismatch: true };
    if (!data || !data.times || !data.times.length) return { ev, wins: [], inst: { ms: [] } };
    const inst = { ms: data.ms || [], consistent: data.consistent }, now = Date.now();
    const wins = EV.windows(ev).map((w) => ({ ...w, L: EV.locate(w, inst), cov: EV.coverage(w, inst, now) }));
    return { ev, inst, wins };
  }
  /* Shaded phase spans for charts/strips, in index space starting at s. */
  const eventBands = (ctx, s = 0) => (!ctx || !ctx.wins ? [] : ctx.wins.filter((w) => w.key !== "all" && w.L.idx.length).map((w) => ({ i0: w.L.idx[0] - s, i1: w.L.idx[w.L.idx.length - 1] - s, label: w.label })));
  const covBadge = (c) => c.status === "full" ? '<span class="cov full">FULL</span>' : c.status === "partial" ? `<span class="cov part" title="Data covers ${c.have} of ${c.need} hours">PARTIAL ${c.have}/${c.need} h</span>` : c.status === "past" ? '<span class="cov past">PAST</span>' : '<span class="cov none">NOT IN RANGE YET</span>';

  /* Standard event table: Phase, local time, coverage, then the page's own columns.
     cols: [{label, cell(win) -> html}]. A cell only renders for fully covered windows. */
  function eventTable(el, ctx, cols, { title = "Event windows", note = "" } = {}) {
    if (!el) return;
    if (!ctx) { el.hidden = true; return; }
    el.hidden = false;
    if (ctx.mismatch) {
      el.innerHTML = `<div class="section-title">${esc(title)}</div><p class="msg">The active event, <b>${esc(ctx.ev.name)}</b>, is at ${esc(ctx.ev.loc.name)}. <button class="btn ghost sm" id="evGo" type="button">GO TO EVENT LOCATION</button></p>`;
      $("evGo").addEventListener("click", () => setLocation(ctx.ev.loc));
      return;
    }
    const first = ctx.wins[0], zone = first ? zoneAbbr(first.startMs, ctx.ev.tz) : "";
    el.innerHTML = `<div class="row" style="justify-content:space-between;align-items:baseline;margin-bottom:6px"><div class="section-title" style="margin:0">${esc(title)} · ${esc(ctx.ev.name)}</div><span class="msg">times ${esc(zone)} · hourly model resolution</span></div>` +
      (note ? `<p class="section-sub">${note}</p>` : "") +
      (ctx.inst && ctx.inst.ms.length && !ctx.inst.consistent ? '<p class="msg" style="margin-bottom:8px">A daylight-saving change falls inside this forecast. All times shown are true local time; the provider labelled its data with a single offset, which is converted here.</p>' : "") +
      `<div class="tablewrap"><table class="evtable"><thead><tr><th>Phase</th><th>Local time</th><th>Coverage</th>${cols.map((c) => `<th>${esc(c.label)}</th>`).join("")}</tr></thead><tbody>` +
      ctx.wins.map((w) => { const a1 = zoneAbbr(w.startMs, ctx.ev.tz), a2 = zoneAbbr(w.endMs, ctx.ev.tz); return `<tr class="${w.key === "all" ? "evall" : ""}"><td class="display" style="font-size:12px">${esc(w.label)}</td><td class="num">${esc(fmtSpan(w))}${a1 !== a2 ? ` <span class="msg">(${esc(a1)} → ${esc(a2)})</span>` : ""}</td><td>${covBadge(w.cov)}</td>` +
        cols.map((c) => `<td class="num">${w.cov.status === "full" ? c.cell(w) : '<span class="msg">—</span>'}</td>`).join("") + "</tr>"; }).join("") + "</tbody></table></div>";
  }

  /* ======================= verification log ======================= */
  /* Forecast records kept in this browser (newest 1500) so sources and blends can later be scored
     against observations. Export from the footer. */
  function logVerify(records) {
    if (!records || !records.length) return;
    const all = store.get("ops_verify", []);
    const key = (r) => `${r.source}|${r.kind}|${r.window && r.window.key}|${r.retrievedAt && r.retrievedAt.slice(0, 13)}`;
    const have = new Set(all.map(key));
    records.forEach((r) => { if (!have.has(key(r))) all.push(r); });
    store.set("ops_verify", all.slice(-1500));
  }
  /* Append to a capped log without ever dropping data silently: if browser storage is full, the oldest
     records are trimmed and the caller is told how many, so the page can say "export soon". */
  function appendLog(key, records, cap, keyOf) {
    if (!records || !records.length) return { ok: true, added: 0, dropped: 0 };
    let all = store.get(key, []);
    const have = new Set(all.map(keyOf)); let added = 0;
    records.forEach((r) => { if (!have.has(keyOf(r))) { all.push(r); added++; } });
    let dropped = Math.max(0, all.length - cap); all = all.slice(-cap);
    for (let tries = 0; tries < 6; tries++) {
      try { localStorage.setItem(key, JSON.stringify(all)); return { ok: true, added, dropped, size: all.length }; }
      catch (e) { const cut = Math.max(1, Math.ceil(all.length * 0.2)); all = all.slice(cut); dropped += cut; }
    }
    return { ok: false, added: 0, dropped, size: all.length };
  }
  const LOG_KEYS = { forecasts: "ops_verify", ptype: "ops_verify_ptype", observations: "ops_obs" };
  /* One export with every log, kept as separate arrays: forecasts and observations never mix. */
  function exportVerify() {
    const out = { exportedAt: new Date().toISOString(), note: "Forecast records and observations are separate. Agreement between sources (including NWS) is a comparison, not verification.",
      methods: { [Core.winter.METHOD_ID]: Core.winter.METHOD }, forecastRecords: store.get(LOG_KEYS.forecasts, []), ptypeRecords: store.get(LOG_KEYS.ptype, []), observations: store.get(LOG_KEYS.observations, []) };
    const blob = new Blob([JSON.stringify(out, null, 1)], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `forecast-ops-log-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  }

  /* Observation log: what actually happened, recorded separately from every forecast. */
  const OBS_TYPES = [["snow", "Snow"], ["rain", "Rain"], ["sleet", "Sleet / ice pellets"], ["freezing_rain", "Freezing rain"], ["freezing_drizzle", "Freezing drizzle"], ["drizzle", "Drizzle"], ["graupel", "Graupel"], ["none", "No precipitation"]];
  const OBS_SOURCES = ["My own observation", "Trained spotter", "ASOS / METAR", "mPING", "Social media / other", "Unknown"];
  /* opts.collapsed: the log sits closed under its own heading (Winter, P1 restore: lower down, not lost). It says how many
     observations are saved here, opens on click, and stays as the user left it when it redraws (a save, a new location) */
  function obsCard(container, opts = {}) {
    if (!container) return;
    let open = !opts.collapsed;
    const draw = () => {
      const fold = container.querySelector("details.obs-fold"); if (fold) open = fold.open;
      const list = store.get(LOG_KEYS.observations, []).filter((o) => Math.abs(o.location.lat - loc.lat) < 0.3 && Math.abs(o.location.lon - loc.lon) < 0.3).slice(-8).reverse();
      const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60e3).toISOString().slice(0, 16);
      const n = list.length, head = `<span class="section-title" style="margin:0">Observation log</span> <span class="msg" data-obs-count>${n ? `${n} saved here` : "none saved here yet"}</span>`;
      container.innerHTML = `${opts.collapsed ? `<details class="fold obs-fold"${open ? " open" : ""}><summary>${head}</summary>` : '<div class="section-title">Observation log</div>'}
        <p class="section-sub">Record what actually fell, including mixes and uncertain reports. Stored separately from forecasts and exported with them. NWS wording is a forecast, not an observation.</p>
        <div class="stack">
          <div class="row"><div><label class="field-label" for="obsTime">Observed at (your clock)</label><input class="input mono" type="datetime-local" id="obsTime" value="${now}"></div>
          <div><label class="field-label" for="obsSrc">Source</label><select class="input" id="obsSrc">${OBS_SOURCES.map((x) => `<option>${esc(x)}</option>`).join("")}</select></div></div>
          <div><span class="field-label">Types seen (choose every one that applies)</span><div class="row" style="gap:6px;flex-wrap:wrap">${OBS_TYPES.map(([k, l]) => `<label class="chk"><input type="checkbox" value="${k}"> ${esc(l)}</label>`).join("")}</div></div>
          <div class="row"><div><label class="field-label" for="obsCert">Certainty</label><select class="input" id="obsCert"><option value="certain">Certain</option><option value="probable">Probable</option><option value="uncertain">Uncertain</option></select></div>
          <div><label class="field-label" for="obsInt">Intensity (optional)</label><select class="input" id="obsInt"><option value="">—</option><option>light</option><option>moderate</option><option>heavy</option></select></div></div>
          <div><label class="field-label" for="obsNote">Notes (accumulation, road state, timing…)</label><input class="input" id="obsNote" placeholder="e.g. sleet mixing in at 7:40, 0.5&quot; on grass"></div>
          <div class="row"><button class="btn sm" id="obsSave" type="button">SAVE OBSERVATION</button><button class="btn ghost sm" id="obsExport" type="button">EXPORT ALL LOGS</button></div>
          <p class="msg" id="obsMsg"></p>
          ${list.length ? `<div class="tablewrap"><table><thead><tr><th>Observed</th><th style="text-align:left">Types</th><th>Certainty</th><th style="text-align:left">Source</th><th></th></tr></thead><tbody>${list.map((o) => `<tr><td class="num">${esc(`${new Date(o.validUtc).toLocaleString([], { weekday: "short" })} ${new Date(o.validUtc).toLocaleString([], { hour: "numeric", minute: "2-digit" })}`)}</td><td style="text-align:left">${esc(o.types.join(", ").replace(/_/g, " "))}${o.intensity ? ` <span class="msg">(${esc(o.intensity)})</span>` : ""}</td><td>${esc(o.certainty)}</td><td style="text-align:left">${esc(o.source)}</td><td><button class="btn ghost sm" data-del="${esc(o.id)}" type="button">×</button></td></tr>`).join("")}</tbody></table></div>` : '<p class="msg">No observations saved for this location yet.</p>'}
        </div>${opts.collapsed ? "</details>" : ""}`;
      $("obsExport").addEventListener("click", exportVerify);
      $("obsSave").addEventListener("click", () => {
        const types = [...container.querySelectorAll(".chk input:checked")].map((x) => x.value);
        if (!types.length) { $("obsMsg").textContent = "Choose at least one type (or 'No precipitation')."; return; }
        const t = $("obsTime").value; if (!t) { $("obsMsg").textContent = "Enter when it was observed."; return; }
        const rec = { schema: 1, kind: "observation", id: "ob_" + Date.now().toString(36), validUtc: new Date(t).toISOString(), recordedAt: new Date().toISOString(),
          location: { lat: loc.lat, lon: loc.lon, name: loc.name }, types, mixed: types.filter((x) => x !== "none").length > 1, certainty: $("obsCert").value,
          intensity: $("obsInt").value || null, source: $("obsSrc").value, notes: $("obsNote").value.trim() };
        const r = appendLog(LOG_KEYS.observations, [rec], 5000, (x) => x.id);
        $("obsMsg").textContent = r.ok ? "Saved." : "Browser storage is full: export your logs, then clear old forecast records.";
        if (r.ok) draw();
      });
      container.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () => { if (!confirm("Delete this observation?")) return; store.set(LOG_KEYS.observations, store.get(LOG_KEYS.observations, []).filter((o) => o.id !== b.dataset.del)); draw(); }));
    };
    locListeners.push(draw);
    draw();
  }

  /* Severe tab: two views of one question each, plus the experimental products. Storm timing is the thunder page (its own
     address, location and settings unchanged); severe ingredients is the severe page. Links carry the forecast point. */
  function severeViews(host, active) {
    if (!host) return;
    const V = [
      { id: "thunder", href: "thunder.html", q: "When might storms happen?", label: "Storm timing", sub: "Thunder signal hour by hour, instability, NWS thunder chance" },
      { id: "severe", href: "severe.html", q: "What could make them severe?", label: "Severe ingredients", sub: "Shear, helicity, composite parameters, soundings" },
    ];
    const draw = () => {
      host.innerHTML = `<nav class="viewtabs-nav" aria-label="Severe views"><div class="viewtabs">${V.map((v) => `<a class="viewtab" href="${esc(shareUrl(v.href))}"${v.id === active ? ' aria-current="page"' : ""}><span class="vt-q">${esc(v.q)}</span><span class="vt-l">${esc(v.label)}</span><span class="vt-s">${esc(v.sub)}</span></a>`).join("")}</div>
        <p class="viewtabs-x"><span class="flag">EXPERIMENTAL</span> <a href="${esc(shareUrl("severe.html#severe-daily"))}">Daily severe probability research and historical replays</a> sit under Severe ingredients.</p></nav>`;
    };
    draw(); locListeners.push(draw);
  }
  /* when no model answered: say what happened. Provider rate limiting or errors are not a problem with the reader's
     connection. limited: every model answered HTTP 429; wait: the longest Retry-After any model sent (seconds). */
  function loadFailText(res, unreachable = "Couldn't reach Open-Meteo. Check your connection and try again.") {
    const fails = Object.values((res && res.failures) || {}), statuses = [...new Set(fails.map((f) => f.status).filter(Boolean))];
    const waits = fails.map((f) => f.retryAfter).filter((x) => Number.isFinite(x) && x > 0);
    const ra = res && Number.isFinite(res.retryAfter) && res.retryAfter > 0 ? res.retryAfter : waits.length ? Math.max(...waits) : null;
    const wait = ra ? ` Open-Meteo asked to wait ${ra < 120 ? `${ra} s` : `about ${Math.ceil(ra / 60)} min`}.` : "";
    const limited = !!fails.length && statuses.length === 1 && statuses[0] === 429 && fails.every((f) => f.status === 429);
    const text = limited ? `Open-Meteo is limiting requests right now (HTTP 429 for every model).${wait}`
      : fails.length && statuses.length && fails.every((f) => f.status) ? `Open-Meteo answered with an error for every model (HTTP ${statuses.join(", ")}).${wait} Try again in a minute.` : unreachable;
    return { limited, wait: ra, text };
  }
  /* one automatic retry per page after a rate limit (every model HTTP 429): after the wait Open-Meteo asked for,
     kept between 15 s and 2 min (30 s when it named none). Returns the seconds, or null when no retry was scheduled. */
  let autoRetries = 0;
  function retryWhenLimited(info, again) {
    if (!info || !info.limited || autoRetries >= 1) return null;
    autoRetries++; const s = Math.min(120, Math.max(15, info.wait || 30)); setTimeout(again, s * 1000); return s;
  }
  /* commercial footer: the ECMWF credit (short line and the Details with ECMWF's terms) shows only while the forecast on screen
     uses an ECMWF open-data file */
  function creditEcmwf(on) { document.querySelectorAll(".foot-ecmwf").forEach((e) => { e.hidden = !on; }); }
  window.Ops = {
    creditEcmwf,
    pct5, Core, BRAND, PRESETS, TIER, maxTier, badge, $, esc, store, css, icon,
    shell, severeViews, msgDetails, loadFailText, retryWhenLimited, beginLoad, pristine, onAlerts, searchPlaces, zoneFor, stateAbbr, onLocation: (f) => locListeners.push(f), get alertState(){return alertState;}, setChip, dataStatus, headline, locationCard, get location() { return loc; }, setLocation, shareUrl,
    Data, getJSON, hasData, savedWeights, savedDays, align: Core.stats.align,
    nowIndex, hourOf, dayOf, fmtDay, fmtHour, fmtWhen, tzShort, hourLabels, dayGroups,
    blendSeries: Core.stats.blendSeries, weightedQuantile: Core.stats.weightedQuantile,
    modelColor, modelPicker, linesToggle, chartBase, modelLine, tierStrip, stripPager, trackChanges, renderChanges,
    events, activeEvent, setActiveEvent, onEvent, eventCard, eventContext, eventBands, eventTable, fmtLocal, fmtSpan,
    nowIdx, logVerify, exportVerify, blendRecipe, appendLog, LOG_KEYS, obsCard,
  };
})();
