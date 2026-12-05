/* Weather threats, map-first layout prototype (heads-up#76). Loaded only with ?ui=compact; threats.js sets html.tx-ux2 and
   the CSS in threats.css (scoped to .tx-ux2) does most of the work. This file only moves existing controls (their own
   handlers keep working) and adds four buttons:
   - top bar: one row on phone and desktop: page title, the tool links (behind Menu on a phone), one "venue · data" chip that
     opens the data/venue choices, and the theme switch;
   - phone: the Time tabs move to a bottom tab bar that scrolls sideways and never wraps;
   - one Map controls button opens the existing Layers sheet, which now also holds the Legend and the research model;
   - the valid-time line and the source-status chips sit in one line at the top of the map (the outage chip always visible). */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id), root = document.documentElement;
  if (!root.classList.contains("tx-ux2")) return;
  const bar = document.querySelector(".statusbar"), nav = document.querySelector(".navbar"), demo = $("txDemo");
  const body = document.querySelector(".tx-body"), wrap = document.querySelector(".tx-mapwrap"), time = document.querySelector(".tx-time");
  const lyrBtn = $("txLayersBtn"), pop = $("txLayersPop"), legend = $("txLegend"), model = $("txModel");
  if (!bar || !demo || !body || !wrap || !time || !lyrBtn || !pop) return;
  const phone = () => matchMedia("(max-width: 760px)").matches;
  const el = (tag, attrs, html) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); if (html != null) e.innerHTML = html; return e; };

  /* 1. top bar: tool links inline on desktop, behind Menu on a phone */
  const util = bar.querySelector(".utility") || bar;
  const menuBtn = el("button", { type: "button", class: "chip tx-ux2-menu", id: "txUxMenu", "aria-expanded": "false", "aria-controls": "txUxNav" }, "Menu");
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
  const closeAll = (except) => {
    if (except !== "src") { root.classList.remove("tx-ux2-src-open"); srcBtn.setAttribute("aria-expanded", "false"); }
    if (except !== "nav") { root.classList.remove("tx-ux2-nav-open"); menuBtn.setAttribute("aria-expanded", "false"); }
  };
  srcBtn.addEventListener("click", () => { const open = !root.classList.contains("tx-ux2-src-open"); closeAll("src"); root.classList.toggle("tx-ux2-src-open", open); srcBtn.setAttribute("aria-expanded", String(open)); if (open) { const f = demo.querySelector("select"); if (f) f.focus(); } });
  menuBtn.addEventListener("click", () => { const open = !root.classList.contains("tx-ux2-nav-open"); closeAll("nav"); root.classList.toggle("tx-ux2-nav-open", open); menuBtn.setAttribute("aria-expanded", String(open)); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && (root.classList.contains("tx-ux2-src-open") || root.classList.contains("tx-ux2-nav-open"))) { const w = root.classList.contains("tx-ux2-src-open") ? srcBtn : menuBtn; closeAll(); w.focus(); } });
  document.addEventListener("click", (e) => { if (!e.target.closest("#txUxSrc, #txUxMenu, #txDemo, .navbar")) closeAll(); });
  demo.addEventListener("change", () => setTimeout(srcLabel, 0));
  srcLabel(); setTimeout(srcLabel, 1500); // the venue list is filled after load

  /* 2. phone: the Time tabs become a bottom tab bar (the same buttons; their handlers move with them) */
  const tabs = el("nav", { class: "tx-ux2-tabs", "aria-label": "Forecast time" });
  body.appendChild(tabs);
  function placeTime() {
    const top = document.getElementById("txTop");
    if (phone()) { if (time.parentNode !== tabs) tabs.appendChild(time); }
    else if (top && time.parentNode !== top) top.insertBefore(time, top.firstChild);
    const cur = time.querySelector('[aria-pressed="true"]'); if (cur && phone() && cur.scrollIntoView) cur.scrollIntoView({ block: "nearest", inline: "center" });
  }

  /* 3. one Map controls button: the Layers sheet, which also holds the Legend and the research model */
  const ctl = el("button", { type: "button", class: "tx-ux2-ctl", id: "txUxCtl", "aria-controls": "txLayersPop", "aria-expanded": "false", "aria-label": "Map controls: layers, legend and research model" },
    '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 3 2 8l10 5 10-5-10-5Zm-8.2 9L12 16.1 20.2 12 22 13l-10 5-10-5 1.8-1Zm0 4L12 20.1 20.2 16 22 17l-10 5-10-5 1.8-1Z" fill="currentColor"/></svg><span>Layers</span>');
  wrap.appendChild(ctl);
  ctl.addEventListener("click", () => { lyrBtn.click(); });
  new MutationObserver(() => ctl.setAttribute("aria-expanded", String(!pop.hidden))).observe(pop, { attributes: true, attributeFilter: ["hidden"] });
  if (legend) { legend.open = false; const host = el("div", { class: "tx-ux2-legend" }); host.appendChild(legend); pop.insertBefore(host, pop.querySelector(".tx-lyract")); }
  if (model && model.parentNode !== pop) pop.insertBefore(model, pop.querySelector(".tx-lyract"));

  /* 4. the header height feeds the page height, so the map fills what is left */
  function fit() {
    const h = Math.round(bar.getBoundingClientRect().height);
    document.body.style.setProperty("--tx-top", h + "px");
    root.style.setProperty("--ux2-tabs", phone() ? Math.round(tabs.getBoundingClientRect().height) + "px" : "0px");
    placeTime();
  }
  addEventListener("resize", fit); fit(); setTimeout(fit, 300);
  if (window.__threats && window.__threats.drawAll) setTimeout(() => { try { const m = window.__threats.map; if (m) m.resize(); } catch (e) { /* map not ready */ } }, 350);
  window.TxUx2 = { fit, srcLabel };
})();
