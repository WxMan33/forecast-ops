/* Weather threats, map-first layout prototype (heads-up#76). Loaded only with ?ui=compact; threats.js sets html.tx-ux2 and
   the CSS in threats.css (scoped to .tx-ux2) does most of the work. This file only moves existing controls (their own
   handlers keep working) and adds a few buttons:
   - top bar: one row on phone and desktop: page title, the tool links (behind Menu on a phone), one "venue · Live/Demo" chip
     that opens the data/venue choices, and the theme switch (icon only on a phone, with its name and state);
   - the Time choices in date order (Active now, Next 7 days, Day 1-3 with their dates, Winter, Fire); on a phone they are a
     bottom tab bar that scrolls sideways (with a cue) and never wraps; the selected one is kept in view;
   - one Map controls button opens the Layers sheet, which now also holds the Legend and the research model;
   - always on the map: the valid-time line, source/warning chips (an outage is always in view) and, while the research model
     is on, its name and "experimental";
   - one sheet at a time: Menu, the venue choices, Map controls and the details sheet close each other. They are nonmodal:
     Escape or the opener closes them and focus goes back to the opener; the tabs stay reachable below them. */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id), root = document.documentElement;
  if (!root.classList.contains("tx-ux2")) return;
  const bar = document.querySelector(".statusbar"), nav = document.querySelector(".navbar"), demo = $("txDemo");
  const body = document.querySelector(".tx-body"), wrap = document.querySelector(".tx-mapwrap"), time = document.querySelector(".tx-time");
  const lyrBtn = $("txLayersBtn"), pop = $("txLayersPop"), legend = $("txLegend"), model = $("txModel"), panel = $("txPanel"), sheetBtn = $("txSheetBtn");
  if (!bar || !demo || !body || !wrap || !time || !lyrBtn || !pop) return;
  const T = () => window.__threats || {};
  const phone = () => matchMedia("(max-width: 760px)").matches;
  const el = (tag, attrs, html) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); if (html != null) e.innerHTML = html; return e; };

  /* 1. top bar: tool links inline on desktop, behind Menu on a phone */
  const util = bar.querySelector(".utility") || bar;
  const menuBtn = el("button", { type: "button", class: "chip tx-ux2-menu", id: "txUxMenu", "aria-expanded": "false", "aria-label": "Menu: other Forecast Ops pages" }, "Menu");
  if (nav) { nav.id = nav.id || "txUxNav"; menuBtn.setAttribute("aria-controls", nav.id); const hl = bar.querySelector(".headline"); bar.insertBefore(nav, hl ? hl.nextSibling : bar.firstChild); }
  /* the data source and venue: one chip; the choices open under the bar */
  const srcBtn = el("button", { type: "button", class: "chip tx-ux2-src", id: "txUxSrc", "aria-expanded": "false", "aria-controls": "txDemo" });
  util.insertBefore(srcBtn, util.firstChild); util.insertBefore(menuBtn, util.firstChild);
  const optText = (sel) => (sel && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent.trim() : "");
  function srcLabel() {
    const ds = $("demoScenario"), live = !ds || ds.value === "live", v = optText($("demoVenue")).replace(/^Linked venue:\s*/, "") || "Venue";
    srcBtn.innerHTML = `<span class="tx-ux2-v">${v.replace(/[<&]/g, "")}</span><span class="tx-ux2-d${live ? "" : " demo"}">${live ? "Live" : "Demo"}</span><span aria-hidden="true">▾</span>`;
    srcBtn.setAttribute("aria-label", `Venue ${v}, ${live ? "live official feeds" : "demo or archived data: " + optText(ds)}. Change venue or data`);
  }
  /* the theme switch: a phone shows its icon only, so it carries its name and state */
  const themeBtn = $("themeBtn");
  function themeState() { if (!themeBtn) return; themeBtn.setAttribute("aria-label", "Dark theme"); themeBtn.setAttribute("aria-pressed", String((root.getAttribute("data-theme") || "dark") === "dark")); }
  addEventListener("ops:theme", themeState); themeState();

  /* 2. one sheet at a time (all nonmodal): Menu, the venue choices, Map controls, the details sheet */
  const ctl = el("button", { type: "button", class: "tx-ux2-ctl", id: "txUxCtl", "aria-controls": "txLayersPop", "aria-expanded": "false", "aria-label": "Map controls: layers, legend and research model" },
    '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 3 2 8l10 5 10-5-10-5Zm-8.2 9L12 16.1 20.2 12 22 13l-10 5-10-5 1.8-1Zm0 4L12 20.1 20.2 16 22 17l-10 5-10-5 1.8-1Z" fill="currentColor"/></svg><span>Layers</span>');
  wrap.appendChild(ctl);
  let opener = null;
  const layersOpen = () => !pop.hidden;
  function closeAll(except) {
    if (except !== "src" && root.classList.contains("tx-ux2-src-open")) { root.classList.remove("tx-ux2-src-open"); srcBtn.setAttribute("aria-expanded", "false"); }
    if (except !== "nav" && root.classList.contains("tx-ux2-nav-open")) { root.classList.remove("tx-ux2-nav-open"); menuBtn.setAttribute("aria-expanded", "false"); }
    if (except !== "layers" && layersOpen()) lyrBtn.click();
    if (except !== "details" && phone() && panel && panel.dataset.sheet === "open" && sheetBtn) sheetBtn.click();
  }
  srcBtn.addEventListener("click", () => { const open = !root.classList.contains("tx-ux2-src-open"); closeAll("src"); root.classList.toggle("tx-ux2-src-open", open); srcBtn.setAttribute("aria-expanded", String(open)); if (open) { const f = demo.querySelector("select"); if (f) f.focus(); } });
  menuBtn.addEventListener("click", () => { const open = !root.classList.contains("tx-ux2-nav-open"); closeAll("nav"); root.classList.toggle("tx-ux2-nav-open", open); menuBtn.setAttribute("aria-expanded", String(open)); if (open && nav) { const a = nav.querySelector("a"); if (a) a.focus(); } });
  /* the page closes the Layers sheet on any pointerdown outside it, which runs before this click: remember whether it was open */
  let wasOpen = null;
  ctl.addEventListener("pointerdown", () => { wasOpen = layersOpen(); });
  ctl.addEventListener("click", () => { const was = wasOpen === null ? layersOpen() : wasOpen; wasOpen = null; opener = ctl;
    if (was) { if (layersOpen()) lyrBtn.click(); return; } closeAll("layers"); lyrBtn.click(); });
  lyrBtn.addEventListener("click", () => { if (!phone()) opener = lyrBtn; }, true);
  if (sheetBtn) sheetBtn.addEventListener("click", () => { if (panel.dataset.sheet !== "open") closeAll("details"); }, true);
  /* Map controls state follows the Layers sheet; when it closes, focus goes back to whichever button opened it */
  new MutationObserver(() => {
    const open = layersOpen(); ctl.setAttribute("aria-expanded", String(open));
    if (!open && opener === ctl && phone()) { const a = document.activeElement; if (!a || a === document.body || a === lyrBtn || pop.contains(a)) ctl.focus(); }
  }).observe(pop, { attributes: true, attributeFilter: ["hidden"] });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const w = root.classList.contains("tx-ux2-src-open") ? srcBtn : root.classList.contains("tx-ux2-nav-open") ? menuBtn : null;
    if (w) { closeAll(); w.focus(); e.preventDefault(); }
  });
  document.addEventListener("click", (e) => { if (!e.target.closest("#txUxSrc, #txUxMenu, #txDemo, .navbar")) { if (root.classList.contains("tx-ux2-src-open") || root.classList.contains("tx-ux2-nav-open")) { root.classList.remove("tx-ux2-src-open", "tx-ux2-nav-open"); srcBtn.setAttribute("aria-expanded", "false"); menuBtn.setAttribute("aria-expanded", "false"); } } });
  demo.addEventListener("change", () => setTimeout(srcLabel, 0));
  srcLabel(); setTimeout(srcLabel, 1500); // the venue list is filled after load
  /* the Legend and the research model live in the Map controls sheet */
  if (legend) { legend.open = false; const host = el("div", { class: "tx-ux2-legend" }); host.appendChild(legend); pop.insertBefore(host, pop.querySelector(".tx-lyract")); }
  if (model && model.parentNode !== pop) pop.insertBefore(model, pop.querySelector(".tx-lyract"));

  /* 3. the Time choices in date order; Day 1-3 show their date; on a phone they are the bottom tab bar */
  const ORDER = ["active", "outlook", "day1", "day2", "day3", "winter", "fire"];
  for (const v of ORDER) { const b = time.querySelector(`.tx-tb[data-view="${v}"]`); if (b) time.appendChild(b); }
  time.setAttribute("aria-label", "Forecast time: changes what time the map shows");
  function dayLabels() {
    const dd = T().dayDate; if (!dd) return;
    for (const n of [1, 2, 3]) { const b = time.querySelector(`.tx-tb[data-view="day${n}"]`); if (!b) continue; const d = dd(n);
      const want = `Day ${n}<span class="tx-ux2-dt"> · ${d.short}</span>`; if (b.innerHTML !== want) b.innerHTML = want; b.setAttribute("aria-label", `Day ${n} outlook, ${d.long}`); }
  }
  const tabs = el("nav", { class: "tx-ux2-tabs", "aria-label": "Forecast time" });
  body.appendChild(tabs);
  function showSelected(btn, smooth) {
    const b = btn || time.querySelector('[aria-pressed="true"]'); if (!b || !phone()) return;
    const r = b.getBoundingClientRect(), t = time.getBoundingClientRect();
    if (r.left < t.left + 24 || r.right > t.right - 24) time.scrollTo({ left: time.scrollLeft + (r.left + r.width / 2) - (t.left + t.width / 2), behavior: smooth ? "smooth" : "auto" });
    cue();
  }
  /* a cue that the row scrolls: faded edge and a chevron on the side with more */
  function cue() { const more = time.scrollWidth - time.clientWidth > 2; tabs.classList.toggle("more-r", more && time.scrollLeft + time.clientWidth < time.scrollWidth - 2); tabs.classList.toggle("more-l", more && time.scrollLeft > 2); }
  time.addEventListener("scroll", cue, { passive: true });
  time.addEventListener("focusin", (e) => { if (e.target.classList.contains("tx-tb")) showSelected(e.target, false); });
  new MutationObserver(() => showSelected(null, true)).observe(time, { attributes: true, subtree: true, attributeFilter: ["aria-pressed"] });
  function placeTime() {
    const top = $("txTop");
    if (phone()) { if (time.parentNode !== tabs) tabs.appendChild(time); }
    else if (top && time.parentNode !== top) top.insertBefore(time, top.firstChild);
    showSelected(null, false);
  }

  /* 4. while the research model is on, its name and "experimental" stay on the map */
  const exp = el("div", { class: "tx-ux2-exp", id: "txUxExp", role: "status", title: "Experimental Forecast Ops guidance, not an official forecast", hidden: "" });
  wrap.appendChild(exp);
  function expChip() {
    const S = T().S, on = !!(S && S.model && model && !model.hidden);
    const txt = on ? `Experimental · our research model · ${String(S.hazard || "").replace(/^./, (c) => c.toUpperCase())}` : "";
    if (exp.hidden === on || exp.textContent !== txt) { exp.hidden = !on; exp.textContent = txt; }
  }

  /* 5. the header height feeds the page height, so the map fills what is left */
  function fit() {
    const h = Math.round(bar.getBoundingClientRect().height);
    document.body.style.setProperty("--tx-top", h + "px");
    placeTime();
    root.style.setProperty("--ux2-tabs", phone() ? Math.round(tabs.getBoundingClientRect().height) + "px" : "0px");
    dayLabels(); expChip(); cue();
  }
  addEventListener("resize", fit); fit(); setTimeout(fit, 300); setTimeout(fit, 2500);
  setInterval(() => { dayLabels(); expChip(); }, 1000); // cheap: text only changes when the outlook day or the model switch changes
  setTimeout(() => { try { const m = T().map; if (m) m.resize(); } catch (e) { /* map not ready */ } }, 350);
  window.TxUx2 = { fit, srcLabel, closeAll };
})();
