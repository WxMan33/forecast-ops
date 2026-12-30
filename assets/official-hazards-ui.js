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
  const host = document.getElementById("officialHazards"), spcHost = document.getElementById("officialSpc"), stHost = document.getElementById("ohStatus");
  if (!host && !spcHost) return;
  const LV = (x) => "lv" + Math.max(0, Math.min(4, x.level | 0));
  /* SPC convective categories take the official SPC palette as a flat accent (assets/spc-palette.js); text stays neutral */
  const spcColor = (x) => (x && x.key === "severe" && window.SpcPalette ? window.SpcPalette.color(x.category) : null);
  const spcAttr = (x) => { const c = spcColor(x); return c ? ` spc" style="--spc:${c}` : ""; };
  const swatch = (x) => (spcColor(x) ? '<i class="spc-sw" aria-hidden="true"></i>' : "");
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
    return `<li class="oh-item ${LV(x)}${x.near ? " near" : ""}${x.kind === "alert" ? " alert" : ""}${spcAttr(x)}" data-date="${esc(x.date)}">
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

  /* Blend leads with SPC's severe line at this location (heads-up#76 7995874514): the first SPC day, in order, that either
     carries a risk area over the site or did not answer (never skipped as quiet). Days 1-3 are always checked; Days 4-8 count
     only while current. */
  function severeLead(s) {
    for (const r of s.spcDays) {
      if (r.state === "stale") continue;
      if (r.state !== "ok") return { state: "unknown", r };
      if (r.site && r.site.category !== "TSTM") return { state: "site", r };   // general thunder is not a severe risk
    }
    const ok = s.spcDays.filter((r) => r.state === "ok");
    return { state: "none", r: s.spcDays[0] || null, stale48: s.spcDays.some((r) => r.state === "stale"),
      thunder: ok.filter((r) => r.site && r.site.category === "TSTM"), near: ok.filter((r) => r.near && r.near.category !== "TSTM") };
  }
  const dayWord = (r) => r.dayLabel || (r.day === "4-8" ? "Days 4-8" : "Day " + r.day);
  function leadHtml(L) {
    if (L.state === "site") {
      const x = L.r.site, thunder = x.category === "TSTM";
      return `<p class="oh-lead ${LV(x)}${spcAttr(x)}"><span class="oh-lead-day">${esc(dayWord(L.r))}</span> · <span class="oh-lead-what">${thunder ? "Thunderstorms" : "Severe storms"}</span> · ${swatch(x)}<b class="oh-lead-cat">${esc(x.categoryName)}</b></p>
        <p class="oh-lead-sub">NWS Storm Prediction Center, Day ${esc(L.r.day)} outlook. It covers the forecast day, not when storms arrive.</p>`;
    }
    if (L.state === "unknown") return `<p class="oh-lead unk"><span class="oh-lead-day">${esc(dayWord(L.r))}</span> · <span class="oh-unk">SPC severe outlook not confirmed</span></p>
        <p class="oh-lead-sub">SPC did not answer for this day. This is not an all-clear.</p>`;
    const extra = [...L.near.map((r) => `Nearby ${esc(dayWord(r).toLowerCase() === "today" ? "today" : dayWord(r))}: SPC ${esc(r.near.categoryName)}${r.near.nearText ? ", " + esc(r.near.nearText) : ""} (not over this location)`),
      ...(L.thunder.length ? [`General thunderstorms possible: ${L.thunder.map((r) => esc(dayWord(r))).join(", ")}`] : [])];
    return `<p class="oh-lead none">No SPC severe risk area at this location <span class="oh-kind">(${L.stale48 ? "Days 1-3; Days 4-8 not current" : "next 8 days"})</span></p>
      ${extra.length ? `<p class="oh-lead-sub">${extra.join(" · ")}</p>` : ""}`;
  }
  /* Blend's Sources & freshness line for the official feeds: when they were checked, what was found, what is stale or did
     not answer. Always written, so a hidden card never hides a source problem. */
  function blendStatus(s, near) {
    if (!stHost) return;
    const checked = s.at ? time(s.at, s.tz) + " " + zone(s.at, s.tz) : "unknown";
    const L = severeLead(s), parts = [s.stale ? `Official hazards: not refreshed recently (last checked ${checked}); refreshing` : `Official hazards (NWS, SPC, WPC): checked ${checked}`];
    const found = s.items.filter((x) => x.kind === "alert" || (!x.near && x.key !== "winter")).length;
    if (!found && !s.unknown.length) parts.push("nothing in effect at this location");
    if (near && near.length) parts.push(`${near.length} nearby outlook${near.length > 1 ? "s" : ""}, not over this location`);
    if (L.stale48) parts.push("SPC Days 4-8 not current");
    if (s.unknown.length) parts.push(`not confirmed: ${s.unknown.join("; ")} (not an all-clear)`);
    stHost.textContent = parts.join(" · ") + ".";
  }
  function renderBlend(s) {
    if (!host) return;
    const all = distinct(s.items), notWinter = (x) => x.key !== "winter"; // WPC winter chances live on the daily table's day flags
    const alerts = all.filter((x) => x.kind === "alert"), site = all.filter((x) => x.kind !== "alert" && !x.near && notWinter(x)), near = all.filter((x) => x.near && notWinter(x));
    const winter = all.filter((x) => x.key === "winter" && !x.near), L = severeLead(s);
    const others = site.filter((x) => x.key !== "severe" || !(L.state === "site" && x === L.r.site)); // full lines in Details
    const brief = site.filter((x) => x.key !== "severe"); // rain, fire, tropical at the site: one compact visible line
    const quiet = !alerts.length && !site.length && !near.length && !s.unknown.length;
    const alertUnk = s.unknown.filter((u) => /alert/i.test(u));
    blendStatus(s, near);
    /* Blend shows the card only when something official applies at this location: an alert in effect, an SPC severe risk
       area over it, or another official outlook over it (rain, fire, tropical). WPC winter chances (day flags), nearby-only
       outlooks, quiet lines and stale or unconfirmed sources never summon it; those live in Sources & freshness (#ohStatus).
       If alerts could not be checked, one compact line says so (not an all-clear). (heads-up#76 8035701264) */
    const applies = alerts.length > 0 || site.some((x) => !(x.key === "severe" && x.category === "TSTM")); // general thunder alone is not a risk

    if (!applies) {
      if (alertUnk.length) { host.innerHTML = `<p class="oh-unknown oh-compact" id="ohTitle"><b>NWS alerts not confirmed</b> for this location. Not an all-clear.</p>`; host.hidden = false; }
      else { host.innerHTML = ""; host.hidden = true; }
      host.setAttribute("aria-busy", "false"); decorate(); return;
    }
    host.innerHTML = `<div class="oh-head"><h2 class="section-title" id="ohTitle">Official hazards</h2>${s.stale ? statusLine(s) : ""}</div>
      ${leadHtml(L)}
      ${alerts.length ? `<h3 class="oh-sub">Warnings, watches and advisories in effect</h3><ul class="oh-list">${alerts.map((x) => itemLine(x, s.tz)).join("")}</ul>`
        : quiet || (!s.unknown.some((u) => /alert/i.test(u))) ? `<p class="oh-quiet">No NWS warnings, watches or advisories at this location.</p>` : ""}
      ${brief.length ? `<p class="oh-also">Also at this location: ${brief.map((x) => `${esc(shortLabel(x))} <span class="oh-kind">(${esc(x.dayLabel)})</span>`).join(" · ")}</p>` : ""}
      ${winter.length ? `<p class="oh-also">WPC winter outlook chances are on their days in the <a href="#daily">daily table</a>.</p>` : ""}
      ${unknownLine(s)}
      <details class="oh-details"><summary>Details<span class="sr-only"> of the official outlooks: sources, valid periods and issue times</span></summary>
        ${!s.stale ? statusLine(s) : ""}
        ${L.state === "site" ? `<ul class="oh-list">${itemLine(L.r.site, s.tz)}</ul>` : `<p class="oh-note">SPC convective outlooks checked: <a href="${esc((L.r || {}).url || "https://www.spc.noaa.gov/products/outlook/")}" target="_blank" rel="noopener">SPC source<span class="sr-only"> (opens in a new tab)</span></a></p>`}
        ${others.length ? `<h3 class="oh-sub">Other outlooks at this location</h3><ul class="oh-list">${others.map((x) => itemLine(x, s.tz)).join("")}</ul>` : ""}
        ${near.length ? `<h3 class="oh-sub">Nearby outlooks (${near.length}), not over this location</h3><ul class="oh-list">${near.map((x) => itemLine(x, s.tz)).join("")}</ul>` : ""}
        <p class="oh-note">An outlook's period is the forecast day it covers, not when storms or rain arrive. Warnings, watches and advisories show their own start and end times.</p>
      </details>`;
    host.hidden = false; host.setAttribute("aria-busy", "false");
    decorate();
  }
  /* WPC WSSI-P lines for one local day as Daily blend day flags (heads-up#76 7995874514): the same item the Threat Map places on
     that day, with the exact 24-hour window it came from (PR 208). Only for the location being shown. */
  function winterFlags(date) {
    const l = O.location; if (!cur || !l || keyOf(cur.venue) !== keyOf(l)) return [];
    const d = cur.days.find((x) => x.date === date); if (!d) return [];
    return distinct(d.items).filter((x) => x.key === "winter" && !x.near).map((x) => {
      const pct = (/(\d+)%/.exec(x.text) || [])[1], worse = (/% chance of (\w+) or worse/.exec(x.text) || [])[1];
      const per = x.validStart && x.validEnd ? H.period(x.validStart, x.validEnd, cur.tz) : null;
      const label = worse ? `${worse} winter impacts possible (${pct}%)` : `Winter weather possible (${pct}%)`;
      return { kind: "winter", origin: "wpc", agency: "WPC", label, sources: [], checked: 0, url: x.url, period: per, issuer: x.issuer, product: x.product,
        criteria: `${x.issuer}, ${x.product}: ${x.text}${per ? ", for the 24-hour window " + per : ""}. The window is WPC's outlook period, not when snow or ice arrives. Official outlook for this location, not model guidance.` };
    });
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
    if (host) { host.innerHTML = `<p class="oh-unknown oh-compact" id="ohTitle"><b>Official hazards not confirmed</b> for this location: NWS, SPC and WPC could not be checked (${esc(msg)}). Not an all-clear. Retrying.</p>`;
      host.hidden = false; host.setAttribute("aria-busy", "false"); }
    if (stHost) stHost.textContent = `Official hazards: could not be checked (${msg}). Not an all-clear. Retrying.`;
    for (const [h, title] of [[spcHost, "Official SPC outlook at this location"]]) if (h) {
      h.innerHTML = `<div class="oh-head"><h2 class="section-title">${title}</h2></div><p class="oh-unknown"><b>Not confirmed:</b> official hazards could not be checked (${esc(msg)}). This is not an all-clear. Retrying.</p>`;
      h.hidden = false; h.setAttribute("aria-busy", "false"); }
    cur = null; decorate(); window.dispatchEvent(new CustomEvent("ops:official-hazards", { detail: null }));
  }

  /* ---------- Blend: daily rows and hourly columns ---------- */
  function decorate() {
    const t = document.getElementById("daily");
    if (t) for (const tr of t.querySelectorAll("tr[data-k]")) {
      const old = tr.querySelector(".oh-badges"); if (old) old.remove();
      if (!cur) continue;
      const d = cur.days.find((x) => x.date === tr.dataset.k); if (!d) continue;
      const show = distinct(d.items).filter((x) => x.catLevel >= 1 && x.key !== "winter"); // restrained: general thunder stays in the strip; WPC winter lines are day flags
      const site = show.filter((x) => !x.near), near = show.filter((x) => x.near);
      const top = site[0] || near[0]; if (!top) continue;
      const rest = show.length - 1, label = (top.near ? "Nearby " : "") + shortLabel(top);
      const td = tr.querySelector("td"); if (!td) continue;
      td.insertAdjacentHTML("beforeend", `<span class="oh-badges"><span class="oh-badge ${LV({ level: top.catLevel })}${top.near ? " near" : ""}${spcAttr(top)}" title="${esc(show.map((x) => (x.near ? "Nearby: " : "") + x.source + ": " + (x.categoryName || x.text)).join("\n"))}">${swatch(top)}${esc(label)}${rest > 0 ? ` +${rest}` : ""}</span></span>`);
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
    if (host && (!cur || keyOf(cur.venue) !== key)) { host.setAttribute("aria-busy", "true"); host.hidden = true; host.innerHTML = ""; if (stHost) stHost.textContent = "Official hazards: checking NWS, SPC and WPC for this location…"; }
    for (const h of [spcHost]) if (h && (!cur || keyOf(cur.venue) !== key)) { h.setAttribute("aria-busy", "true"); if (h.hidden || !cur) { h.hidden = false; h.innerHTML = `<div class="oh-head"><h2 class="section-title">${h === host ? "Official hazards" : "Official SPC outlook at this location"}</h2></div><p class="msg">Checking NWS, SPC and WPC for this location…</p>`; } }
    if (cur && keyOf(cur.venue) !== key) { cur = null; decorate(); } // a new location never shows the old one's hazards
    try {
      const fx = window.__OFFICIAL_HAZARDS_FIXTURE;
      const pick = (list) => (list.find((x) => Math.abs(x.lat - l.lat) < 0.05 && Math.abs(x.lon - l.lon) < 0.05) || {}).data;
      const data = fx ? (Array.isArray(fx.data) ? pick(fx.data) : fx.data) : await window.ThreatsLive.outlookFor(l.lat, l.lon, { air: false }); // this panel never shows air quality: no AirNow request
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
  window.OfficialHazardsUI = { reload: load, winterFlags, get current() { return cur; } };
})();
