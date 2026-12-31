/* Shared dashboard pieces for Severe and Winter (P1 dashboard restore, heads-up#84 8241141249).
   One layout for both pages, ws5's A–E skeleton (8231975425, Winter design 8231531106):
     A freshnessChips  one chip per source; a stale or missing source says so on its chip
     B officialCard    official products in their own section and style; model guidance never goes in it
     C summaryRow      one guidance row: what, value, when, agreement, trend, and the reasons folded away
     D sourceStrip     one row per source on a shared axis; a row ends where its data ends, missing hours hatched
     E detailsSection  folded on phones, open on wide screens
   Pure render: each function takes values the page already computes and returns HTML. No requests, no storage and no
   science here. The only words written by these pieces themselves are in WORDS, all strings already shown elsewhere in
   the app; everything else (titles, labels, values, times) comes from the page. A missing or out-of-range input renders
   an explicit state, never a blank and never an all-clear. Works in the browser (window.DashUI) and in Node (tests). */
(function (root) {
  "use strict";
  const WORDS = { stale: "STALE", missing: "MISSING", na: "Not available", sources: "Sources" };
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const has = (v) => v != null && v !== "";
  /* strip colours: #hex or an ops.css variable only; anything else is treated as no data */
  const okColor = (c) => typeof c === "string" && /^(#[0-9a-f]{3}|#[0-9a-f]{6}|var\(--[a-z0-9-]+\))$/i.test(c);
  /* a cell's background: one colour, or colors: [a, b] for a block with two types (two halves, a hard edge); null when unusable */
  const bgOf = (c) => (!c ? null : Array.isArray(c.colors) ? (c.colors.length === 2 && c.colors.every(okColor) ? `linear-gradient(90deg, ${c.colors[0]} 0 50%, ${c.colors[1]} 50% 100%)` : null) : okColor(c.color) ? c.color : null);
  const safeUrl = (u) => (/^https?:\/\//i.test(String(u || "")) ? String(u) : null);
  const stateLine = (state, words) => `<p class="dash-state" data-state="${esc(state)}">${esc(words)}</p>`;

  /* A: [{ name, label?, state: "fresh" | "stale" | "missing", title? }]. A source with no known state is not fresh. */
  function freshnessChips(sources) {
    const list = Array.isArray(sources) ? sources.filter(Boolean) : [];
    if (!list.length) return `<div class="dash-fresh" data-dash="fresh"><span class="chip err" data-state="missing">${esc(WORDS.na)}</span></div>`;
    const chip = (s) => {
      const st = s.state === "fresh" || s.state === "stale" ? s.state : "missing";
      const words = [s.name, s.label].filter(has).join(" ") + (st === "stale" ? " · " + WORDS.stale : st === "missing" ? " · " + WORDS.missing : "");
      return `<span class="chip ${st === "fresh" ? "live" : st === "stale" ? "warn" : "err"}" data-state="${st}"${has(s.title) ? ` title="${esc(s.title)}"` : ""}>${esc(words)}</span>`;
    };
    return `<div class="dash-fresh" data-dash="fresh" role="list">${list.map(chip).join("")}</div>`;
  }

  /* B: { title, items: [{ headline, valid?, link? }], state?: "ok" | "missing", emptyText?, stateText? }.
     Items marked model: true are refused: official products only. A missing feed shows its state, never old items. */
  function officialCard(o) {
    const c = o || {}, items = (Array.isArray(c.items) ? c.items : []).filter((x) => x && !x.model && has(x.headline));
    const item = (x) => { const u = safeUrl(x.link), h = esc(x.headline);
      return `<div class="dash-oitem">${u ? `<a href="${esc(u)}" rel="noopener" target="_blank">${h}</a>` : `<b>${h}</b>`}${has(x.valid) ? ` <span class="dash-valid">${esc(x.valid)}</span>` : ""}</div>`; };
    const body = c.state === "missing" ? stateLine("missing", has(c.stateText) ? c.stateText : WORDS.na)
      : items.length ? items.map(item).join("") : stateLine("none", has(c.emptyText) ? c.emptyText : WORDS.na);
    return `<section class="card dash-official" data-dash="official"><h2 class="dash-h">${esc(has(c.title) ? c.title : WORDS.na)}</h2>${body}</section>`;
  }

  /* C: { what, value, when?, agree?, trend?, why? (HTML from the page), whyLabel?, state?: "ok" | "missing" | "out", stateText? }.
     No value means no row content to show: the row says so rather than reading as quiet. */
  function summaryRow(o) {
    const c = o || {}, what = `<span class="dash-what">${esc(has(c.what) ? c.what : WORDS.na)}</span>`;
    const st = c.state === "missing" || c.state === "out" ? c.state : has(c.value) ? "ok" : "missing";
    if (st !== "ok") return `<div class="dash-row" data-dash="guidance" data-state="${st}">${what} <span class="dash-val dash-na">${esc(has(c.stateText) ? c.stateText : WORDS.na)}</span></div>`;
    const part = (cls, v) => (has(v) ? `<span class="${cls}">${esc(v)}</span>` : "");
    const why = has(c.why) ? `<details class="fold dash-why"><summary>${esc(has(c.whyLabel) ? c.whyLabel : WORDS.sources)}</summary>${c.why}</details>` : "";
    const parts = [what, part("dash-val", c.value), part("dash-when", c.when), part("dash-agree", c.agree), part("dash-trend", c.trend), why].filter(Boolean);
    return `<div class="dash-row" data-dash="guidance" data-state="ok">${parts.join(" ")}</div>`; // spaces so the row reads as words, not run together
  }

  /* D: rows [{ name, cells: [{ color | colors: [a, b], text?, title? } | null], endText? }], axis { labels: [text | { text, day }], now?, label?, ndText? }; a day label stays visible on phones;
     ndText (e.g. "—") is printed inside every hatched no-data cell.
     label names the scrolling box (role=region) when the strip scrolls; without it the box gets no role and no name.
     text is a short visible code (S, R, FZRA, PL) so a type reads without colour or hover.
     null, or a cell without a usable #hex or var(--…) colour (or pair), inside a row = no data for that step (hatched). Steps after a row's last cell = its data has ended (marked,
     never coloured, never zero). A row with no cells is ended from the start. */
  function sourceStrip(rows, axis) {
    const ax = axis || {}, labels = Array.isArray(ax.labels) ? ax.labels : [], n = labels.length;
    const list = Array.isArray(rows) ? rows.filter(Boolean) : [];
    if (!list.length || !n) return `<div class="dash-strip" data-dash="strip">${stateLine("missing", WORDS.na)}</div>`;
    const cols = `style="grid-template-columns: 64px repeat(${n}, minmax(0, 1fr))"`;
    const now = (i) => (ax.now === i ? " now" : "");
    const ndTx = has(ax.ndText) ? esc(ax.ndText) : ""; // printed inside each hatched no-data cell, e.g. "—"
    const row = (r) => {
      const cells = Array.isArray(r.cells) ? r.cells : [], endWords = has(r.endText) ? r.endText : WORDS.na;
      let h = "";
      for (let i = 0; i < n; i++) {
        if (i >= cells.length) h += `<span class="strip-cell dash-end${now(i)}" title="${esc(endWords)}"></span>`;
        else if (!bgOf(cells[i])) h += `<span class="strip-cell dash-nd${now(i)}" title="${esc(WORDS.na)}">${ndTx}</span>`;
        else { const c = cells[i], tx = has(c.text);
          h += `<span class="strip-cell${tx ? " dash-tx" : ""}${now(i)}" style="background:${bgOf(c)}"${has(c.title) ? ` title="${esc(c.title)}"` : ""}>${tx ? esc(c.text) : ""}</span>`; }
      }
      return `<div class="strip-row dash-srow" ${cols} data-source="${esc(r.name)}"><span class="strip-name">${esc(r.name)}</span>${h}</div><!--/row-->`;
    };
    const axisRow = `<div class="strip-row dash-axis" ${cols} aria-hidden="true"><span></span>${labels.map((l) => (l && typeof l === "object" ? `<span class="dash-tick${l.day ? " dash-day" : ""}">${esc(l.text)}</span>` : `<span class="dash-tick">${esc(l)}</span>`)).join("")}</div>`;
    /* with visible codes, keep 34 px a column and let the strip scroll in its own box (focusable) rather than clip them */
    const wide = list.some((r) => Array.isArray(r.cells) && r.cells.some((c) => c && has(c.text) && bgOf(c)));
    const region = wide && has(ax.label) ? ` role="region" aria-label="${esc(ax.label)}"` : ""; // named only by the page
    return `<div class="dash-strip strip-scroll${wide ? ' dash-wide" data-dash="strip" tabindex="0"' + region : '" data-dash="strip"'}><div class="strip dash-sgrid"${wide ? ` style="min-width:${64 + 34 * n}px"` : ""}>${list.map(row).join("")}${axisRow}</div></div>`;
  }

  /* E: folded on phones and open on wide screens (applyDetails), or always open with { collapsedOnPhone: false } */
  function detailsSection(title, bodyHtml, opts) {
    const fold = !(opts && opts.collapsedOnPhone === false);
    return `<details class="fold dash-details" data-dash="details" data-phone-collapsed="${fold ? 1 : 0}"${fold ? "" : " open"}><summary>${esc(has(title) ? title : WORDS.na)}</summary><div class="dash-dbody">${has(bodyHtml) ? bodyHtml : stateLine("missing", WORDS.na)}</div></details>`;
  }
  const WIDE = "(min-width: 900px)";
  function applyDetails(rootEl, win) {
    const w = win || (typeof window !== "undefined" ? window : null), wide = !!(w && w.matchMedia && w.matchMedia(WIDE).matches);
    for (const el of rootEl.querySelectorAll('details[data-dash="details"]')) if (el.dataset.phoneCollapsed === "1") el.open = wide;
  }

  /* layout styles, injected once; colours come from ops.css variables */
  const CSS = [
    ".dash-fresh{display:flex;flex-wrap:wrap;gap:6px}",
    ".dash-bc{display:grid;gap:16px;min-width:0}@media (min-width:900px){.dash-bc{grid-template-columns:minmax(0,3fr) minmax(0,2fr);align-items:start}}",
    ".dash-official{border-left:4px solid var(--accent)}",
    ".dash-h{font-size:12px;font-weight:800;letter-spacing:.5px;text-transform:uppercase;color:var(--muted);margin:0 0 8px}",
    ".dash-oitem{padding:4px 0;font-weight:700}.dash-valid{font-weight:400;color:var(--muted)}",
    ".dash-state{margin:4px 0;font-weight:700;color:var(--muted)}",
    ".dash-row{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;padding:8px 0;border-top:1px solid var(--line)}",
    ".dash-what{font-weight:800;min-width:110px}.dash-val{font-weight:800}.dash-na{color:var(--muted)}",
    ".dash-when,.dash-agree{color:var(--muted)}.dash-why{flex-basis:100%}",
    ".strip-cell.dash-nd{background:repeating-linear-gradient(135deg,var(--nodata) 0 3px,transparent 3px 6px)}",
    ".strip-cell.dash-end{background:transparent;border-left:1px dashed var(--line)}",
    /* legend swatches for the same two states (a page's own .legend .sw) */
    ".sw.dash-nd{height:10px;background:repeating-linear-gradient(135deg,var(--nodata) 0 3px,transparent 3px 6px)}",
    ".sw.dash-end{height:10px;background:transparent;border:1px dashed var(--muted)}",
    ".dash-strip.dash-wide{overflow-x:auto}",
    ".strip-cell.dash-tx{display:flex;align-items:center;justify-content:center;overflow:hidden;white-space:nowrap;font:800 9px/1 var(--font-mono,monospace);color:#0b0f14;text-shadow:0 0 2px rgba(255,255,255,.7)}",
    ".dash-tick{font-size:10px;color:var(--muted);overflow:hidden;white-space:nowrap}",
    "@media (max-width:600px){.dash-axis .dash-tick{overflow:visible}.dash-axis .dash-tick:nth-child(2n+1):not(.dash-day){visibility:hidden}}",
  ].join("\n");
  function ensureStyle(doc) {
    const d = doc || (typeof document !== "undefined" ? document : null);
    if (!d || d.getElementById("dash-ui-style")) return;
    const s = d.createElement("style"); s.id = "dash-ui-style"; s.textContent = CSS; d.head.appendChild(s);
  }

  const api = { WORDS, freshnessChips, officialCard, summaryRow, sourceStrip, detailsSection, applyDetails, ensureStyle };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.DashUI = api;
})(typeof window !== "undefined" ? window : null);
