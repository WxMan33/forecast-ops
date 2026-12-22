/* Official hazards on Model Blend and Severe (heads-up#76 7925575941). Browser only.
   Blend: a strip near the summary (#officialHazards), a small badge on each affected day of the daily table, and a tint on
   hourly columns only where an NWS alert gives real start and end times. Outlooks never tint hours: their valid period is a
   forecast day, not a storm arrival time.
   Severe: the official SPC outlook at the location (#officialSpc), above and apart from the experimental probabilities.
   Data: ThreatsLive.outlookFor (the Threat Map's own venue feeds) through OfficialHazards.summarize, refreshed every 10 minutes
   while the page is visible and on every location change.
   Test hook: window.__OFFICIAL_HAZARDS_FIXTURE = { data, now, tz } replaces the live feeds (browser regression checks only;
   fixtures there are SYNTHETIC and labelled so). `data` is one answer, or a list of { lat, lon, data } picked by location. */
(function () {
  "use strict";
  const H = window.OfficialHazards, O = window.Ops;
  if (!H || !O) return;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const host = document.getElementById("officialHazards"), spcHost = document.getElementById("officialSpc");
  if (!host && !spcHost) return;
  const LV = (x) => "lv" + Math.max(0, Math.min(4, x.level | 0));
  let gen = 0, cur = null, timer = null;

  const keyOf = (l) => (+l.lat).toFixed(4) + "," + (+l.lon).toFixed(4);
  const time = (iso, tz, withDay) => { const ms = Date.parse(iso); if (!isFinite(ms)) return null;
    return new Date(ms).toLocaleString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz, ...(withDay ? { weekday: "short" } : {}) }).replace(":00", "").replace(/^(\w+),? (.+)$/, "$2 $1"); };
  const zone = (iso, tz) => new Date(Date.parse(iso) || Date.now()).toLocaleString("en-US", { timeZoneName: "short", timeZone: tz }).split(" ").pop();
  /* a short badge word for the daily table: the official category, kept recognisable */
  function shortLabel(x) {
    if (x.kind === "alert") return x.event;
    if (x.key === "severe") return x.category && /%$/.test(x.category) ? "SPC " + x.category + " severe" : "SPC " + String(x.categoryName || "").replace(/ risk.*$/, "").replace(/^General thunderstorms$/, "Thunder");
    if (x.key === "rain") return "WPC rain: " + String(x.category || "").replace(/ \(.*$/, "");
    if (x.key === "fire") return "SPC fire: " + String(x.categoryName || "").replace(/ \(.*$/, "");
    if (x.key === "winter") return "WPC winter";
    return x.source;
  }
  function itemLine(x, tz, s) {
    const what = x.kind === "alert" ? `<b>${esc(x.event)}</b> <span class="oh-kind">${esc(x.alertKind)} in effect</span>`
      : x.near ? `<b>Nearby: ${esc(x.source)} ${esc(x.categoryName || x.text)}</b>${x.nearText ? ` <span class="oh-kind">${esc(x.nearText)} of this location, not over it</span>` : ""}`
      : `<b>${esc(x.source)}: ${esc(x.categoryName || x.text)}</b> <span class="oh-kind">at this location</span>`;
    const per = x.validStart && x.validEnd ? H.period(x.validStart, x.validEnd, tz) : null;
    const when = x.kind === "alert" ? (per ? "In effect " + per : "") : per ? "Outlook period " + per : "";
    const meta = [when, x.issued ? "issued " + time(x.issued, tz, true) : null, esc(x.issuer)].filter(Boolean).join(" · ");
    return `<li class="oh-item ${LV(x)}${x.near ? " near" : ""}${x.kind === "alert" ? " alert" : ""}" data-date="${esc(x.date)}">
      <span class="oh-day">${esc(x.dayLabel)}</span><span class="oh-what">${what}</span>
      <span class="oh-meta">${meta}${x.url ? ` · <a href="${esc(x.url)}" target="_blank" rel="noopener">source<span class="sr-only"> (${esc(x.product)}, opens in a new tab)</span></a>` : ""}</span></li>`;
  }
  /* one item per product: an alert spanning several days is listed once, on its first day */
  function distinct(items) { const seen = new Set(); return items.filter((x) => { const k = x.kind === "alert" ? "a|" + x.event + "|" + x.validStart : x.source + "|" + x.date + "|" + x.near; if (seen.has(k)) return false; seen.add(k); return true; }); }
  function statusLine(s) {
    const checked = s.at ? time(s.at, s.tz) : null;
    return `<p class="oh-asof${s.stale ? " stale" : ""}">${s.stale ? "Not refreshed recently: last checked " + esc(checked || "unknown") + ". Refreshing." : "NWS, SPC and WPC · checked " + esc(checked ? checked + " " + zone(s.at, s.tz) : "")}</p>`;
  }
  function unknownLine(s) { return s.unknown.length ? `<p class="oh-unknown"><b>Not confirmed:</b> ${esc(s.unknown.join("; "))}. A source that did not answer is not an all-clear.</p>` : ""; }

  function renderBlend(s) {
    if (!host) return;
    const all = distinct(s.items), alerts = all.filter((x) => x.kind === "alert"), site = all.filter((x) => x.kind !== "alert" && !x.near), near = all.filter((x) => x.near);
    const body = s.quiet ? `<p class="oh-quiet">No official warnings, watches, advisories or outlooks at this location for the next 7 days.</p>`
      : (alerts.length ? `<h3 class="oh-sub">Warnings, watches and advisories in effect</h3><ul class="oh-list">${alerts.map((x) => itemLine(x, s.tz)).join("")}</ul>` : "")
        + (site.length ? `<h3 class="oh-sub">Outlooks at this location</h3><ul class="oh-list">${site.map((x) => itemLine(x, s.tz)).join("")}</ul>` : "")
        + (near.length ? `<details class="oh-near"><summary>Nearby outlooks (${near.length}), not over this location</summary><ul class="oh-list">${near.map((x) => itemLine(x, s.tz)).join("")}</ul></details>` : "")
        + (!alerts.length && !site.length && !near.length ? `<p class="oh-quiet">No official hazards found in the sources that answered.</p>` : "");
    host.innerHTML = `<div class="oh-head"><h2 class="section-title" id="ohTitle">Official hazards</h2>${statusLine(s)}</div>${body}${unknownLine(s)}
      ${site.length || near.length ? `<p class="oh-note">An outlook's period is the forecast day it covers, not when storms or rain arrive.</p>` : ""}`;
    host.hidden = false; host.setAttribute("aria-busy", "false");
    decorate();
  }
  function renderSpc(s) {
    if (!spcHost) return;
    const tz = s.tz, conv = distinct(s.alerts.filter((x) => x.convective).map((x) => ({ ...x, dayLabel: "Now" })));
    const row = (r) => {
      const site = r.site, near = r.near, per = r.validStart && r.validEnd ? H.period(r.validStart, r.validEnd, tz) : null;
      const cat = r.state === "stale" ? `<span class="oh-unk">Not current</span><div class="oh-nearline">SPC's Day 4-8 file is past its valid period${r.issued ? " (last issued " + esc(new Date(r.issued).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: tz })) + ")" : ""}. No Day 4-8 outlook is shown.</div>`
        : r.state !== "ok" ? `<span class="oh-unk">Not confirmed</span>` : site ? `<b class="oh-cat ${LV(site)}">${esc(site.categoryName)}</b>`
        : r.limit ? `<span class="oh-kind">${esc(r.limit)}</span>` : `<span class="oh-kind">No risk area at this location</span>`;
      const meta = [per ? "Outlook period " + esc(per) : null, r.issued && r.state !== "stale" ? "issued " + esc(time(r.issued, tz, true)) : null,
        `<a href="${esc(r.url)}" target="_blank" rel="noopener">SPC source<span class="sr-only"> for Day ${esc(r.day)}, opens in a new tab</span></a>`].filter(Boolean).join(" · ");
      return `<tr class="${site ? LV(site) : ""}"><th scope="row">${r.day === "4-8" ? "Days 4-8" : "Day " + r.day}<span class="oh-dl">${esc(r.dayLabel || "")}</span></th><td>${cat}${near ? `<div class="oh-nearline">Nearby: ${esc(near.categoryName || near.text)}${near.nearText ? ", " + esc(near.nearText) : ""} (not over this location)</div>` : ""}
        <div class="oh-meta">${meta}</div></td></tr>`;
    };
    spcHost.innerHTML = `<div class="oh-head"><h2 class="section-title" id="ospcTitle">Official SPC outlook at this location</h2>${statusLine(s)}</div>
      ${conv.length ? `<ul class="oh-list">${conv.map((x) => itemLine(x, tz)).join("")}</ul>` : ""}
      <div class="oh-tabwrap"><table class="oh-spc-tab"><caption class="sr-only">NWS Storm Prediction Center convective outlooks at this location</caption>
      <thead><tr><th scope="col">Day</th><th scope="col">At this location</th></tr></thead>
      <tbody>${s.spcDays.map(row).join("")}</tbody></table></div>
      ${s.unknown.filter((u) => /^SPC/.test(u)).length ? `<p class="oh-unknown"><b>Not confirmed:</b> ${esc(s.unknown.filter((u) => /^SPC/.test(u)).join("; "))}. Not an all-clear.</p>` : ""}
      <p class="oh-note">Official NWS Storm Prediction Center outlooks. The outlook period is SPC's forecast day (12Z to 12Z), not a storm arrival time. The model and research probabilities below are experimental and separate from these.</p>`;
    spcHost.hidden = false; spcHost.setAttribute("aria-busy", "false");
  }
  function renderFail(msg) {
    for (const [h, title] of [[host, "Official hazards"], [spcHost, "Official SPC outlook at this location"]]) if (h) {
      h.innerHTML = `<div class="oh-head"><h2 class="section-title">${title}</h2></div><p class="oh-unknown"><b>Not confirmed:</b> official hazards could not be checked (${esc(msg)}). This is not an all-clear. Retrying.</p>`;
      h.hidden = false; h.setAttribute("aria-busy", "false"); }
    cur = null; decorate();
  }

  /* ---------- Blend: daily rows and hourly columns ---------- */
  function decorate() {
    const t = document.getElementById("daily");
    if (t) for (const tr of t.querySelectorAll("tr[data-k]")) {
      const old = tr.querySelector(".oh-badges"); if (old) old.remove();
      if (!cur) continue;
      const d = cur.days.find((x) => x.date === tr.dataset.k); if (!d) continue;
      const show = distinct(d.items).filter((x) => x.catLevel >= 1); // restrained: general thunder and "possible" winter lines stay in the strip only
      const site = show.filter((x) => !x.near), near = show.filter((x) => x.near);
      const top = site[0] || near[0]; if (!top) continue;
      const rest = show.length - 1, label = (top.near ? "Nearby " : "") + shortLabel(top);
      const td = tr.querySelector("td"); if (!td) continue;
      td.insertAdjacentHTML("beforeend", `<span class="oh-badges"><span class="oh-badge ${LV({ level: top.catLevel })}${top.near ? " near" : ""}" title="${esc(show.map((x) => (x.near ? "Nearby: " : "") + x.source + ": " + (x.categoryName || x.text)).join("\n"))}">${esc(label)}${rest > 0 ? ` +${rest}` : ""}</span></span>`);
    }
    const g = document.getElementById("hgGrid");
    if (g) for (const th of g.querySelectorAll("th[data-ms]")) {
      th.classList.remove("oh-hr", "lv1", "lv2", "lv3", "lv4"); const old = th.querySelector(".oh-hr-note"); if (old) old.remove();
      if (!cur) continue;
      const ms = +th.dataset.ms, on = cur.alerts.filter((a) => a.level >= 1 && a.timing && ms >= Date.parse(a.timing.start) && ms < Date.parse(a.timing.end)); // the hour's own time inside the alert
      if (!on.length) continue;
      const top = on.slice().sort((a, b) => b.level - a.level)[0];
      th.classList.add("oh-hr", LV(top)); th.insertAdjacentHTML("beforeend", `<span class="oh-hr-note sr-only">${esc(on.map((a) => a.event).join(", "))} in effect</span>`);
      th.title = on.map((a) => a.event + " in effect").join("\n");
    }
  }
  function watch(id) { const el = document.getElementById(id); if (el) new MutationObserver(() => decorate()).observe(el, { childList: true }); }
  watch("daily"); watch("hgGrid");

  /* ---------- loading ---------- */
  async function tzFor(l) { try { return await window.ThreatsLive.pointTz(l.lat, l.lon); } catch (e) { return Intl.DateTimeFormat().resolvedOptions().timeZone; } }
  async function load() {
    const l = O.location; if (!l || !isFinite(+l.lat)) return;
    const my = ++gen, key = keyOf(l);
    for (const h of [host, spcHost]) if (h && (!cur || keyOf(cur.venue) !== key)) { h.setAttribute("aria-busy", "true"); if (h.hidden || !cur) { h.hidden = false; h.innerHTML = `<div class="oh-head"><h2 class="section-title">${h === host ? "Official hazards" : "Official SPC outlook at this location"}</h2></div><p class="msg">Checking NWS, SPC and WPC for this location…</p>`; } }
    if (cur && keyOf(cur.venue) !== key) { cur = null; decorate(); } // a new location never shows the old one's hazards
    try {
      const fx = window.__OFFICIAL_HAZARDS_FIXTURE;
      const pick = (list) => (list.find((x) => Math.abs(x.lat - l.lat) < 0.05 && Math.abs(x.lon - l.lon) < 0.05) || {}).data;
      const data = fx ? (Array.isArray(fx.data) ? pick(fx.data) : fx.data) : await window.ThreatsLive.outlookFor(l.lat, l.lon);
      if (!data) throw Error("no answer for this location");
      const tz = fx ? fx.tz : await tzFor(l);
      if (my !== gen) return;
      const s = H.summarize(data, { venue: { lat: l.lat, lon: l.lon }, tz, now: fx && fx.now ? fx.now : Date.now() });
      cur = s; renderBlend(s); renderSpc(s);
      window.dispatchEvent(new CustomEvent("ops:official-hazards", { detail: s }));
    } catch (e) { if (my === gen) renderFail(e.message || "error"); }
  }
  function schedule() { clearInterval(timer); timer = setInterval(() => { if (!document.hidden) load(); }, 10 * 60e3); }
  O.onLocation(() => load());
  document.addEventListener("visibilitychange", () => { if (!document.hidden && cur && cur.stale) load(); });
  load(); schedule();
  window.OfficialHazardsUI = { reload: load, get current() { return cur; } };
})();
