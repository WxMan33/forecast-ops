/* Threat Map accessibility check (heads-up#76): desktop and phone, light and dark.
   - one level-one heading, "Weather threats" (visually hidden; axe page-has-heading-one);
   - light theme: the LIVE data chip and the outlook "Not confirmed:" note read at 4.5:1 or better on their background;
   - dark theme: both keep their colours (the chip in --normal, the note in #c8a200).
   - the Time and Layers buttons' accessible names contain their visible text (WCAG 2.5.3, axe label-content-name-mismatch):
     the label and summary spans need a space between them, or "TimeNext 7 days" is not in "Time: Next 7 days. Open to change";
   - the scope, filter, Refresh and phone MENU buttons are at least 24 px tall (WCAG 2.2 target size 2.5.8).
   Outside requests are blocked, so the feeds fail and the "Not confirmed:" note shows; on a host where every feed answers
   the note may be absent, and its checks are then reported as skipped.
   Usage: node tools/threats-a11y-check.js http://host [outDir] */
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), OUT = process.argv[3] && path.resolve(process.argv[3]);
if (!HOST) { console.error("usage: node tools/threats-a11y-check.js http://host [outDir]"); process.exit(2); }
const PAGE = /\.(dev|app|com)$/.test(new URL(HOST).hostname) ? "" : ".html";
let fails = 0, passes = 0;
const check = (name, ok, detail) => { if (ok) passes++; else fails++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : " :: " + JSON.stringify(detail)}`); };

(async () => {
  const b = await chromium.launch(), origin = new URL(HOST).origin;
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
  for (const theme of ["light", "dark"]) for (const dev of ["desktop", "phone"]) {
    const ctx = await b.newContext(dev === "phone" ? devices["iPhone 13"] : { viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript((t) => { try { localStorage.setItem("ops_theme", JSON.stringify(t)); } catch (e) { /* storage blocked */ } }, theme);
    const p = await ctx.newPage(), tag = `${dev} ${theme}`;
    await p.route((u) => !u.toString().startsWith(origin), (r) => r.abort());
    await p.goto(`${HOST}/threats${PAGE}`, { waitUntil: "load", timeout: 60000 });
    await p.waitForFunction(() => document.querySelector(".px-olunk, #dataChip.live"), null, { timeout: 15000 }).catch(() => {});
    await p.waitForTimeout(1500);
    const d = await p.evaluate(() => {
      const P = (s) => { const m = s.match(/[\d.]+/g).map(Number); return m.length < 4 ? m.concat([1]) : m; };
      const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
      const over = (t, u) => [0, 1, 2].map((i) => t[i] * t[3] + u[i] * (1 - t[3])).concat([1]);
      const bgOf = (el) => { const L = []; for (let e = el; e; e = e.parentElement) { const c = P(getComputedStyle(e).backgroundColor); if (c[3] > 0) { L.push(c); if (c[3] >= 1) break; } } let r = [255, 255, 255, 1]; for (let i = L.length - 1; i >= 0; i--) r = over(L[i], r); return r; };
      const ink = (el) => { if (!el) return null; const bg = bgOf(el), fg = over(P(getComputedStyle(el).color), bg), a = lum(fg), c = lum(bg);
        return { text: el.textContent.trim().slice(0, 40), color: getComputedStyle(el).color, shown: getComputedStyle(el).display !== "none" && el.getClientRects().length > 0, ratio: +((Math.max(a, c) + 0.05) / (Math.min(a, c) + 0.05)).toFixed(2) }; };
      return { h1: [...document.querySelectorAll("h1")].map((h) => h.textContent.trim()), chip: ink(document.querySelector("#dataChip.live")), note: ink(document.querySelector(".px-olunk")),
        normal: getComputedStyle(document.documentElement).getPropertyValue("--normal").trim(),
        /* visible text: the text nodes outside aria-hidden parts, joined as written; compared without case or punctuation */
        names: ["txWhenBtn", "txLayersBtn"].map((id) => { const el = document.getElementById(id); if (!el) return { id, missing: true };
          const vis = (n) => (n.nodeType === 3 ? n.nodeValue : n.nodeType === 1 && n.getAttribute("aria-hidden") !== "true" ? [...n.childNodes].map(vis).join("") : "");
          const norm = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
          const name = el.getAttribute("aria-label") || vis(el), text = vis(el);
          return { id, text: text.trim(), name, ok: norm(name).includes(norm(text)) }; }),
        small: [...document.querySelectorAll(".tx-sb, .tx-fb, button.px-link, .tx-menu")].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden")
          .map((e) => ({ t: (e.id || e.className) + " \"" + e.textContent.trim().slice(0, 24) + "\"", h: Math.round(e.getBoundingClientRect().height * 10) / 10 })).filter((x) => x.h < 24) };
    });
    check(`${tag}: one level-one heading "Weather threats" (${JSON.stringify(d.h1)})`, d.h1.length === 1 && d.h1[0] === "Weather threats", d.h1);
    if (!d.chip || !d.chip.shown) console.log(`SKIP ${tag}: LIVE data chip not shown (${d.chip ? "hidden at this width" : "absent"})`);
    else if (theme === "light") check(`${tag}: LIVE data chip ${d.chip.ratio}:1 (${d.chip.color})`, d.chip.ratio >= 4.5, d.chip);
    else check(`${tag}: LIVE data chip keeps --normal ${d.normal} (${d.chip.color})`, d.chip.color === "rgb(34, 197, 94)", d.chip);
    if (!d.note) console.log(`SKIP ${tag}: no "Not confirmed:" outlook note (every feed answered)`);
    else if (theme === "light") check(`${tag}: outlook "${d.note.text}" ${d.note.ratio}:1 (${d.note.color})`, d.note.ratio >= 4.5, d.note);
    else check(`${tag}: outlook note keeps #c8a200 (${d.note.color})`, d.note.color === "rgb(200, 162, 0)", d.note);
    for (const n of d.names) check(`${tag}: ${n.id} accessible name contains its visible text ("${n.text}" in "${n.name}")`, !n.missing && n.ok, n);
    check(`${tag}: scope, filter, Refresh and MENU buttons at least 24 px tall`, d.small.length === 0, d.small);
    if (OUT) await p.screenshot({ path: path.join(OUT, `threats-a11y-${dev}-${theme}.png`) });
    await ctx.close();
  }
  await b.close();
  console.log(fails ? `${fails} failed, ${passes} passed` : `all threats accessibility checks passed (${passes})`);
  process.exit(fails ? 1 : 0);
})();
