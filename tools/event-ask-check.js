#!/usr/bin/env node
/* Ask helper, Neil inside the panel (assets/event-ask.js) in the Event Manager briefing, at 375 × 667 and on desktop. Weather is SYNTHETIC
   (tests/fixtures/event-slots-data.js) run through the real engines; schedules are invented. Not a forecast.
   Cases: a stadium with gates; a single-window reception; a wedding with rain during the ceremony; the same wedding with
   rain only in the gap before it; a multi-day festival whose Sunday has no guidance yet; a sunny event with gusts above
   the venue limit and an active warning (also asked what to watch, and greeted). Also: the closed helper leaves the warning and Next check where they are,
   keyboard use, and a new day clears the old answer.
   Usage: node tools/event-ask-check.js [out-dir] */
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { chromium } = require('playwright');
const out = path.resolve(process.argv[2] || path.join(require('node:os').tmpdir(), 'event-ask')); fs.mkdirSync(out, { recursive: true });
const here = path.resolve(__dirname, '..');
let failed = 0; const check = (ok, name) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };
const PHONE = { viewport: { width: 375, height: 667 }, deviceScaleFactor: 2 }, DESK = { viewport: { width: 1280, height: 900 } };
const CLOCK = '2026-11-25T14:00:00Z', D = '2026-11-26';
const serve = () => new Promise((ok) => { const s = http.createServer((req, res) => { const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, ''); const file = path.resolve(here, rel || 'event-beta.html');
  try { res.setHeader('Content-Type', file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html'); res.end(fs.readFileSync(file)); } catch { res.writeHead(404).end(); } });
  s.listen(0, '127.0.0.1', () => ok({ s, base: 'http://127.0.0.1:' + s.address().port })); });
async function open(browser, srv, { query, device = PHONE, clock = CLOCK }) {
  const ctx = await browser.newContext({ ...device, timezoneId: 'America/New_York' }), p = await ctx.newPage(), errors = [], extReq = [];
  p.on('pageerror', (e) => errors.push(e.message)); await p.clock.install({ time: new Date(clock) });
  await p.addInitScript(() => { localStorage.setItem('ops_theme', JSON.stringify('light')); localStorage.setItem('beta_analytics_optout', '1'); window.print = () => {}; });
  const fx = fs.readFileSync(path.join(here, 'tests/fixtures/event-slots-data.js'), 'utf8');
  await ctx.route('**/*', (r) => { const u = new URL(r.request().url()); if (u.origin !== srv.base) { extReq.push(u.hostname); return r.fulfill({ status: 200, body: '' }); }
    if (u.pathname === '/assets/beta-event.js') return r.fulfill({ contentType: 'application/javascript', body: fx + '\n' + fs.readFileSync(path.join(here, 'assets/beta-event.js'), 'utf8') }); return r.continue(); });
  await p.goto(`${srv.base}/event-beta.html${query}`);
  await p.waitForFunction(() => document.body.dataset.loaded, null, { timeout: 25000 }); await p.waitForTimeout(600);
  return { ctx, p, errors, extReq };
}
const E = (o) => '?e=' + encodeURIComponent(JSON.stringify({ v: { name: 'Riverfront park (synthetic), Cincinnati, OH', lat: 39.1, lon: -84.5 }, z: 'America/New_York', g: 25, ...o }));
async function ask(p, q) {
  await p.evaluate(() => { const b = document.querySelector('#askHelper .ask-open'); if (b.getAttribute('aria-expanded') !== 'true') b.click(); });
  await p.fill('#askQ', q); await p.press('#askQ', 'Enter'); await p.waitForTimeout(200);
  return p.evaluate(() => { const a = document.querySelector('#askHelper .ask-answer'); return { kind: document.getElementById('askHelper').dataset.answer, text: a.innerText.replace(/\s+/g, ' ').trim(), warn: !!a.querySelector('.ask-warn'), warnFirst: !!a.querySelector('.ask-q + .ask-warn'), links: [...a.querySelectorAll('a[data-ask-link]')].map((x) => x.getAttribute('href')) }; });
}
/* a phone capture of the answer as a planner sees it: the page scrolled so the question sits just under the sticky header */
const capture = async (p, file) => { await p.evaluate(() => { const q = document.querySelector('#askHelper .ask-answer'), head = document.querySelector('.bx-top, header'); const h = head ? head.getBoundingClientRect().height : 120; window.scrollTo(0, q.getBoundingClientRect().top + scrollY - h - 16); }); await p.waitForTimeout(150); await p.screenshot({ path: file }); };
const layout = (p) => p.evaluate(() => { const dd = document.querySelector('#keys dd.ev-next') || [...document.querySelectorAll('#keys dd')].pop(), al = document.querySelector('.bx-alert'), h = document.getElementById('askHelper'), r = (e) => e && Math.round(e.getBoundingClientRect().bottom);
  /* the floating buddy: does its button cover any text of the warning or of the Next check row? */
  const bb = h.querySelector('.ask-open').getBoundingClientRect(), hit = (e) => { if (!e) return false; const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { if (!n.textContent.trim()) continue; const rg = document.createRange(); rg.selectNodeContents(n); for (const q of rg.getClientRects()) if (q.right > bb.left && q.left < bb.right && q.bottom > bb.top && q.top < bb.bottom) return true; } return false; };
  const a = { next: r(dd), alert: r(al), covers: hit(dd) || hit(dd && dd.previousElementSibling) || hit(al), fixed: getComputedStyle(h).position === 'fixed', vh: innerHeight, hs: document.documentElement.scrollWidth > innerWidth + 1 };
  h.style.display = 'none'; const b = { next: r(dd), alert: r(al) }; h.style.display = ''; return { ...a, nextWithout: b.next, alertWithout: b.alert }; });
(async () => {
  const browser = await chromium.launch(), srv = await serve();
  const stadium = E({ n: 'Riverfront stadium show', t: { setup: `${D}T12:00`, gates: `${D}T16:30`, start: `${D}T17:00`, end: `${D}T22:00` } });
  const wedding = E({ n: 'Garden wedding', t: { start: `${D}T13:00`, end: `${D}T22:00` }, s: [['Vendor setup', `${D}T13:00`, `${D}T15:00`], ['Outdoor ceremony', `${D}T16:00`, `${D}T16:30`, { m: 1 }], ['Reception', `${D}T17:00`, `${D}T22:00`]] });
  try {
    for (const [dev, device] of [['phone', PHONE], ['desktop', DESK]]) {
      /* the closed helper: below the callouts; the warning and Next check sit exactly where they would without it */
      { const { ctx, p, errors } = await open(browser, srv, { query: stadium + '&wx=ceremony&meta=a&alerts=warn&thunder=1', device }), L = await layout(p);
        check(L.next === L.nextWithout && L.alert === L.alertWithout && L.fixed && !L.covers && !L.hs && !errors.length, `${dev} closed helper: it floats (fixed) and never moves or covers the warning (${L.alert} px) or Next check (${L.next} px)`);
        const closed = await p.evaluate(() => { const b = document.querySelector('#askHelper .ask-open'); return { label: b.getAttribute('aria-label'), badge: b.querySelector('.ask-badge')?.textContent, topVisible: !!document.querySelector('#askTop')?.getClientRects().length, expanded: b.getAttribute('aria-expanded'), panel: document.getElementById('askPanel').hidden, mascot: !!b.querySelector('svg.ask-mascot'), anim: getComputedStyle(b.querySelector('svg')).animationName }; });
        check(closed.label === "Ask about this event's weather" && closed.badge === '?' && closed.topVisible && closed.expanded === 'false' && closed.panel && closed.mascot && closed.anim === 'none', `${dev} closed helper: a still cloud with a question mark and a visible Ask toolbar button; the panel stays shut until tapped (${closed.label})`);
        /* the buddy is the planner's: pick one of five, rename it, hide it; the toolbar's Ask brings it back; all remembered here */
        { await p.click('#askHelper .ask-open'); await p.click('#askHelper .ask-gear'); const picks = await p.$$eval('#askHelper .ask-pick', (b) => b.map((x) => x.innerText.trim()));
          await p.click('#askHelper .ask-pick[data-kind="tornado"]'); await p.fill('#askName', 'Twister <b>Tess</b>'); await p.click('#askHelper .ask-x');
          const r1 = await p.evaluate(() => ({ intro: document.querySelector('#askHelper .ask-intro').textContent, tag: !!document.querySelector('#askHelper b b, #askHelper .ask-open b'), top: document.querySelector('#askTop span').textContent.trim() }));
          await p.reload(); await p.waitForFunction(() => document.body.dataset.loaded, null, { timeout: 25000 });
          const kept = await p.$eval('#askHelper .ask-intro', (el) => el.textContent);
          await p.click('#askHelper .ask-open'); await p.click('#askHelper .ask-gear'); await p.click('#askHelper .ask-hide');
          const hidden = await p.evaluate(() => getComputedStyle(document.getElementById('askHelper')).display === 'none' && document.querySelector('#askTop span').textContent.trim() === 'Enable helper');
          await p.click('#askTop'); await p.waitForTimeout(100);
          const back = await p.evaluate(() => ({ shown: getComputedStyle(document.getElementById('askHelper')).display !== 'none', open: !document.getElementById('askPanel').hidden }));
          await p.click('#askHelper .ask-gear'); await p.click('#askHelper .ask-reset'); await p.click('#askHelper .ask-pick[data-kind="cloud"]'); await p.click('#askHelper .ask-x');
          const reset = await p.$eval('#askHelper .ask-intro', (el) => el.textContent);
          check(picks.join(',') === 'Neil,Carl,Larry,Fran,Gus' && /^Hi, I’m Twister (?:bTess\/b|Tess)\./.test(r1.intro) && !r1.tag && r1.top === 'Ask' && kept === r1.intro && hidden && back.shown && back.open && reset.startsWith('Hi, I’m Neil.'),
            `${dev} buddy: five to pick (${picks.join(', ')}), renamed without markup (${r1.intro}), kept after a reload, hidden, brought back by the toolbar's Ask (${r1.top}), reset to Neil`); }
        { // main's launcher checks
        const closed = await p.evaluate(() => { const b = document.querySelector('#askHelper .ask-open'); const r = b.getBoundingClientRect(); return { label: b.innerText.trim(), name: b.getAttribute('aria-label'), title: b.title, qs: (b.textContent.match(/\?/g) || []).length, w: Math.round(r.width), h: Math.round(r.height), neil: /neil/i.test(b.outerHTML + document.getElementById('askHelper').getAttribute('aria-label')), expanded: b.getAttribute('aria-expanded'), panel: document.getElementById('askPanel').hidden, mascot: !!b.querySelector('svg.ask-mascot'), anim: getComputedStyle(b.querySelector('svg')).animationName }; });
        check(closed.label === '?' && closed.qs === 1 && closed.name === 'Ask about this event\'s weather' && closed.title === closed.name && !closed.neil && closed.w >= 44 && closed.h >= 44 && closed.expanded === 'false' && closed.panel && closed.mascot && closed.anim === 'none', `${dev} closed helper: the still cloud with one "?" (${closed.qs}), named and titled "${closed.name}", no "Neil" outside the panel, ${closed.w}×${closed.h} px; the panel stays shut until tapped (${closed.label})`);
        /* both launchers while enabled; Esc returns focus to the one used; the bottom launcher stays put while scrolling */
        check(await p.locator('#askTop').isVisible() && (await p.locator('#askTop').innerText()).trim() === 'Ask' && await p.locator('#askTop').getAttribute('aria-label') === 'Ask about this event\'s weather' && await p.locator('#askTop').getAttribute('title') === 'Ask about this event\'s weather', `${dev} "Ask" is visible in the toolbar while enabled, named and titled "Ask about this event's weather"`);
        await p.click('#askTop'); check(await p.evaluate(() => /Neil/.test(document.querySelector('#askPanel .ask-who').innerText) && /^Hi, I.m Neil\./.test(document.querySelector('#askPanel .ask-intro').innerText.trim())), `${dev} the opened panel introduces Neil by name ("Hi, I'm Neil.")`); await p.keyboard.press('Escape');
        await p.click('#askTop');
        check(await p.locator('#askPanel').isVisible() && await p.locator('#askTop').getAttribute('aria-expanded') === 'true', `${dev} top launcher opens the panel`);
        await p.keyboard.press('Escape');
        check(await p.evaluate(() => document.activeElement.id === 'askTop' && document.getElementById('askPanel').hidden), `${dev} Esc closes the panel and returns focus to the top launcher`);
        await p.click('#askHelper .ask-open'); await p.keyboard.press('Escape');
        check(await p.evaluate(() => document.activeElement === document.querySelector('#askHelper .ask-open')), `${dev} Esc returns focus to the bottom launcher when it opened the panel`);
        const floating = '#askHelper .ask-open', beforeScroll = await p.locator(floating).boundingBox();
        await p.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' })); await p.waitForTimeout(100);
        const afterScroll = await p.locator(floating).boundingBox();
        check(beforeScroll && afterScroll && Math.abs(beforeScroll.y - afterScroll.y) < 1, `${dev} bottom launcher stays in place while scrolling (${beforeScroll && Math.round(beforeScroll.y)} -> ${afterScroll && Math.round(afterScroll.y)} px)`);
        /* scrolled to the bottom: the launcher sits over no text, link, button or field of the page */
        const under = await p.evaluate(() => { const bb = document.querySelector('#askHelper .ask-open').getBoundingClientRect(), hits = [];
          const over = (q) => q.right > bb.left && q.left < bb.right && q.bottom > bb.top && q.top < bb.bottom;
          const shut = (e) => { const d = e.closest('details:not([open])'); return !!d && !e.closest('summary'); }; // a closed section's content still reports layout boxes
          const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { if (!n.textContent.trim() || n.parentElement.closest('#askHelper') || shut(n.parentElement)) continue; const st = getComputedStyle(n.parentElement); if (st.visibility === 'hidden') continue; const rg = document.createRange(); rg.selectNodeContents(n); for (const q of rg.getClientRects()) if (q.width && over(q)) { hits.push(n.textContent.trim().slice(0, 30)); break; } }
          for (const e of document.querySelectorAll('a, button, input, select, textarea, summary')) { if (e.closest('#askHelper') || !e.offsetParent || shut(e)) continue; const q = e.getBoundingClientRect(); if (q.width && over(q)) hits.push('<' + e.tagName.toLowerCase() + '> ' + (e.innerText || e.value || '').trim().slice(0, 20)); }
          return hits; });
        check(!under.length, `${dev} scrolled to the bottom, the floating launcher covers no content or controls${under.length ? ': ' + under.join(' | ') : ''}`);
        await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        /* off switch: Settings -> Turn off helper; remembered across a reload; the toolbar reads "Enable helper" and brings both back */
        await p.click('#askHelper .ask-open'); await p.click('#askHelper .ask-gear'); await p.click('#askHelper .ask-hide');
        const offNow = await p.evaluate(() => ({ gone: getComputedStyle(document.getElementById('askHelper')).display === 'none', panel: document.getElementById('askPanel').hidden, top: document.getElementById('askTop').innerText.trim(), focus: document.activeElement.id }));
        await p.reload(); await p.waitForFunction(() => document.body.dataset.loaded, null, { timeout: 25000 }); await p.waitForTimeout(300);
        const offReload = await p.evaluate(() => ({ gone: getComputedStyle(document.getElementById('askHelper')).display === 'none', top: document.getElementById('askTop').innerText.trim() }));
        await p.click('#askTop'); await p.waitForTimeout(100);
        const back = await p.evaluate(() => ({ shown: getComputedStyle(document.getElementById('askHelper')).display !== 'none', open: !document.getElementById('askPanel').hidden, top: document.getElementById('askTop').innerText.trim() }));
        await p.keyboard.press('Escape'); await p.reload(); await p.waitForFunction(() => document.body.dataset.loaded, null, { timeout: 25000 }); await p.waitForTimeout(300);
        const onReload = await p.evaluate(() => getComputedStyle(document.getElementById('askHelper')).display !== 'none' && document.getElementById('askTop').innerText.trim() === 'Ask');
        check(offNow.gone && offNow.panel && offNow.top === 'Enable helper' && offNow.focus === 'askTop' && offReload.gone && offReload.top === 'Enable helper' && back.shown && back.open && back.top === 'Ask' && onReload,
          `${dev} Turn off helper removes the launcher and closes the panel (focus to toolbar), stays off after a reload with "Enable helper" in the toolbar; Enable restores both and opens the panel; stays on after a reload`);
        } // main: launcher, focus, scroll and off-switch checks (they hold with beta's buddy picker too)
        if (dev === 'phone') await p.screenshot({ path: path.join(out, 'phone-closed.png') });
        /* keyboard: focus the button, Enter opens and focuses the field, Enter asks */
        await p.focus('#askHelper .ask-open'); await p.keyboard.press('Enter'); await p.waitForTimeout(100);
        const focused = await p.evaluate(() => document.activeElement && document.activeElement.id);
        await p.keyboard.type('When will rain likely arrive?'); await p.keyboard.press('Enter'); await p.waitForTimeout(200);
        const kb = await p.evaluate(() => document.getElementById('askHelper').dataset.answer);
        check(focused === 'askQ' && kb === 'rain-timing', `${dev} keyboard: Enter opens the panel with the question field focused; Enter asks (${focused}, ${kb})`);
        /* stadium: rain timing and "before gates" (the hourly chart's values for that interval) */
        const t = await ask(p, 'When will rain likely arrive?');
        check(/Rain is most likely [0-9–: APM]+, during (the event|gates)/.test(t.text) && t.warn && t.warnFirst, `${dev} stadium: rain timing, after the warning (${t.text.slice(0, 170)})`);
        const g = await ask(p, 'Is it going to rain before gates?');
        check(g.kind === 'rain-gap' && /before gates open, during setup \(12–4 PM\)/.test(g.text) && /these hours are part of your schedule \(setup\) and count in the event totals/.test(g.text) && !/outside your scheduled slots|not in the event totals/.test(g.text), `${dev} stadium: before gates, scheduled setup hours counted as scheduled (${g.text.slice(0, 200)})`);
        const lightning = await ask(p, 'Could there be lightning during the game?');
        check(lightning.warnFirst && lightning.kind === 'lightning-forecast' && /NWS thunder chance for the game/.test(lightning.text) && /30% · 5–8 PM/.test(lightning.text) && !/90%/.test(lightning.text) && /Multi-hour values are listed once/.test(lightning.text) && /no live strike feed/.test(lightning.text) && lightning.links.includes('#opsHandoff'), `${dev} stadium: game-only probabilities and a separate live monitoring link (${lightning.text})`);
        check(!errors.length, `${dev} stadium: no page errors ${errors.join('; ')}`); await ctx.close(); }
      /* single-window reception */
      { const { ctx, p } = await open(browser, srv, { query: E({ n: 'Smith reception', t: { start: `${D}T18:00`, end: `${D}T22:00` }, s: [['Reception', `${D}T18:00`, `${D}T22:00`]] }) + '&wx=evening&meta=a', device }), a = await ask(p, 'How much rain during the event?');
        check(a.kind === 'rain-amount' && /^.*About 0\.2\d in of rain during your scheduled hours/.test(a.text) && a.links.includes('#keys'), `${dev} reception: amount (${a.text.slice(0, 160)})`); await ctx.close(); }
      /* wedding, rain during the ceremony */
      { const { ctx, p, extReq } = await open(browser, srv, { query: wedding + '&wx=ceremony&meta=a', device }), n0 = extReq.length;
        const a = await ask(p, 'Will it rain during the ceremony?');
        check(a.kind === 'rain-slot' && /Rain is likely during Outdoor ceremony \(4–4:30 PM\): up to \d+% in the likeliest hour, about 0\.1\d in\./.test(a.text) && a.links.includes('#secHourly'), `${dev} wedding: rain during the ceremony (${a.text.slice(0, 170)})`);
        if (dev === 'phone') await capture(p, path.join(out, 'phone-answer-ceremony.png'));
        const d = await ask(p, 'Should I move the wedding indoors?');
        check(d.kind === 'decision' && /^.*I’?'?d get the indoor backup ready\. The most likely rain window, 4–5 PM, overlaps your 4 PM Outdoor ceremony\. Check the hourly chart again at your 3:30 PM check, before Outdoor ceremony\./.test(d.text) && /What would change this/.test(d.text), `${dev} wedding: move indoors (${d.text.slice(0, 220)})`);
        /* "what if I move the ceremony from 4 to 5 PM?": both windows side by side from the same loaded forecast; nothing saved */
        const before = await p.evaluate(() => JSON.stringify(localStorage) + location.search);
        const wi = await ask(p, 'What if I move the ceremony from 4 to 5 PM?');
        const tbl = await p.evaluate(() => { const t = document.querySelector('#askHelper .ask-compare'); if (!t) return null; const r = t.getBoundingClientRect();
          return { head: [...t.querySelectorAll('thead th')].map((x) => x.innerText.trim()), rows: [...t.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((c) => c.innerText.trim())), right: r.right, card: document.getElementById('askHelper').querySelector('.ask-panel').getBoundingClientRect().right, spill: [...t.querySelectorAll('th, td')].filter((c) => { const g = document.createRange(); g.selectNodeContents(c); return g.getBoundingClientRect().right > c.getBoundingClientRect().right + 1; }).length, vw: document.documentElement.clientWidth, sx: document.documentElement.scrollWidth > document.documentElement.clientWidth }; });
        const after = await p.evaluate(() => JSON.stringify(localStorage) + location.search);
        const row = (l) => (tbl && tbl.rows.find((x) => x[0] === l)) || [];
        check(wi.kind === 'what-if' && /Outdoor ceremony at 4–4:30 PM compared with 5–5:30 PM\. Your schedule isn.t changed\./.test(wi.text) && /overlap Reception \(5–10 PM\)/.test(wi.text), `${dev} wedding what-if: side by side, schedule untouched, overlap named (${wi.text.slice(0, 200)})`);
        check(tbl && tbl.head[1] === 'Now, 4–4:30 PM' && tbl.head[2] === 'If moved, 5–5:30 PM' && /^up to \d+%$/.test(row('Rain chance, likeliest hour')[1]) && /^0\.1\d in$/.test(row('Rain amount')[1]) && /^(less than 0\.01 in|0\.0\d in)$/.test(row('Rain amount')[2]), `${dev} wedding what-if: the rain the ceremony would miss by moving (${JSON.stringify(tbl && tbl.rows)})`);
        check(before === after, `${dev} wedding what-if: read-only, nothing saved or changed`);
        check(tbl && tbl.right <= tbl.card && !tbl.spill && !tbl.sx, `${dev} wedding what-if: the comparison fits inside the panel: no cell spills, no sideways scroll (${tbl && JSON.stringify({ right: tbl.right, card: tbl.card, spill: tbl.spill })})`);
        if (dev === 'phone') await capture(p, path.join(out, 'phone-answer-whatif.png'));
        check(extReq.length === n0, `${dev} wedding: answers make no weather request (${extReq.length - n0})`); await ctx.close(); }
      /* the same wedding with rain only in the gap before the ceremony */
      { const { ctx, p } = await open(browser, srv, { query: wedding + '&wx=gap&meta=a', device });
        const a = await ask(p, 'Will it rain during the ceremony?'), b = await ask(p, 'Will it rain between the setup and the ceremony?'), c = await ask(p, 'How much rain during the event?');
        check(/Rain isn’?'?t expected during Outdoor ceremony/.test(a.text), `${dev} gap wedding: none during the ceremony (${a.text.slice(0, 140)})`);
        check(b.kind === 'rain-gap' && /About 0\.1\d in of rain between Vendor setup and Outdoor ceremony \(3–4 PM\)/.test(b.text), `${dev} gap wedding: the gap itself, from the hourly chart (${b.text.slice(0, 160)})`);
        check(/No measurable rain in the forecast during your scheduled hours|About 0\.0\d in/.test(c.text) && /Gaps between your slots are left out|No measurable/.test(c.text), `${dev} gap wedding: the event total leaves the gap out (${c.text.slice(0, 160)})`); await ctx.close(); }
      /* the same wedding with other guidance but no rain amount or chance for 4–5 PM and no chance for 3–4 PM:
         unavailable rain values are named, never read as dry or 0% */
      { const { ctx, p } = await open(browser, srv, { query: wedding + '&wx=norain&meta=a', device });
        const a = await ask(p, 'Will it rain during the ceremony?'), c = await ask(p, 'How much rain during the event?'), d = await ask(p, 'Should I move the wedding indoors?'), b = await ask(p, 'Will it rain between the setup and the ceremony?');
        const dry = /No measurable rain|isn.t expected|Little or no rain|\b0%/;
        check(a.kind === 'rain-slot' && /I can.t say yet whether it will rain during Outdoor ceremony\. Rain amount and rain chance aren.t available for 4–5 PM\./.test(a.text) && !dry.test(a.text), `${dev} missing rain data: the ceremony is not read as dry (${a.text.slice(0, 200)})`);
        check(/Less than 0\.01 in of rain during your scheduled hours that have a rain amount; the rest isn.t known yet\./.test(c.text) && /Rain amount and rain chance aren.t available for 4–5 PM\./.test(c.text) && !dry.test(c.text), `${dev} missing rain data: the event amount names which values are unavailable (${c.text.slice(0, 220)})`);
        check(d.kind === 'decision' && /I can.t make a call on Outdoor ceremony yet: rain amount and rain chance aren.t available for 4–5 PM\./.test(d.text), `${dev} missing rain data: no recommendation (${d.text.slice(0, 200)})`);
        check(b.kind === 'rain-gap' && /rain chance isn.t available for 3–4 PM/i.test(b.text) && !/\b0%/.test(b.text), `${dev} missing rain data: the gap names the missing chance (${b.text.slice(0, 220)})`);
        await ctx.close(); }
      /* a planner's own window and activity questions (synthetic weather): "rain between 6 and 9", "the tee box", "the pitching game" */
      { const { ctx, p } = await open(browser, srv, { query: wedding + '&wx=ceremony&meta=a', device });
        const w1 = await ask(p, 'How much rain between 6p and 9p?'), w2 = await ask(p, 'How much rain between 6 and 9?'), w3 = await ask(p, 'How windy from 5 to 8 pm?');
        const hr = await ask(p, 'What about 7 PM?'), tmp = await ask(p, 'Do we need jackets for the reception?'), sun = await ask(p, 'When is sunset?'), sumq = await ask(p, 'Anything I should worry about?'), typo = await ask(p, 'Will it rian during the ceremony?');
        check(hr.kind === 'hour' && /^“What about 7 PM\?” 7–8 PM: \d+°, rain chance/.test(hr.text) && tmp.kind === 'temperature' && /during Reception \(5–10 PM\); coldest around/.test(tmp.text) && /feels-like aren.t in this briefing/.test(tmp.text)
          && sun.kind === 'daylight' && /sunset \d+:\d\d PM/i.test(sun.text) && sumq.kind === 'summary' && /^“Anything I should worry about\?” Overall, during your scheduled hours/.test(sumq.text) && typo.kind === 'rain-slot',
          `${dev} broader questions: one hour, temperature for a slot, sunset, an overall summary and a typo all answer from the briefing (${hr.text.slice(0, 90)} | ${tmp.text.slice(0, 80)} | ${sun.text.slice(0, 70)})`);
        check(w1.kind === 'rain-window' && /in that window, during Reception \(6–9 PM\)/.test(w1.text) && w2.kind === 'rain-window' && /\(6–9 PM\)/.test(w2.text) && w3.kind === 'wind-window' && /mph 5–8 PM/.test(w3.text),
          `${dev} time windows: "6p–9p" and a bare "6 and 9" read 6–9 PM; "5 to 8 pm" reads 5–8 PM (${w1.text.slice(0, 120)} | ${w3.text.slice(0, 90)})`);
        await ctx.close(); }
      { const golf = E({ n: 'Member-guest golf', t: { start: `${D}T12:00`, end: `${D}T18:00` } }), ball = E({ n: 'Ballgame (synthetic)', t: { start: `${D}T18:00`, end: `${D}T22:00` } });
        let o = await open(browser, srv, { query: golf + '&wx=ceremony&meta=a', device }); const g = await ask(o.p, 'How will this impact the tee box?'); await o.ctx.close();
        o = await open(browser, srv, { query: ball + '&wx=night&meta=a', device }); const b = await ask(o.p, 'Will this impact the pitching game?'); await o.ctx.close();
        check(g.kind === 'activity-golf' && /^“How will this impact the tee box\?” For golf during your scheduled hours \(12–6 PM\): rain about 0\.\d\d in/.test(g.text) && /gusts up to \d+ mph/.test(g.text) && /lightning potential \w+ \(a forecast, not detected lightning\)/.test(g.text) && /Turf, bunker and green conditions .* aren.t in the forecast/.test(g.text),
          `${dev} golf: the tee box gets rain, gusts, lightning and temperature from the forecast, and says what it can't know (${g.text.slice(0, 160)})`);
        check(b.kind === 'activity-ball' && /For the game during your scheduled hours \(6–10 PM\)/.test(b.text) && /depends on which way your field faces/.test(b.text),
          `${dev} baseball: the pitching game reads the game's hours and names what the forecast can't know (${b.text.slice(0, 160)})`); }
      /* multi-day festival: Sunday has no guidance yet; a new day clears the old answer */
      { const fest = E({ n: 'Riverside weekend festival', t: { start: '2026-11-27T17:00', end: '2026-11-29T18:00' }, s: [['Friday set', '2026-11-27T17:00', '2026-11-27T23:00'], ['Main day', '2026-11-28T10:00', '2026-11-28T23:00', { m: 1 }], ['Closing day', '2026-11-29T10:00', '2026-11-29T18:00']] });
        const { ctx, p } = await open(browser, srv, { query: fest + '&wx=festival&meta=a&day=2026-11-28', device });
        const sat = await ask(p, 'When will rain likely arrive?');
        await p.click('#askHelper .ask-x'); // the helper floats over the page (a bottom sheet on a phone): close it before picking a day
        await p.click('#dayPick [data-day="2026-11-29"]'); await p.waitForFunction(() => document.body.dataset.day === '2026-11-29' && document.body.dataset.loaded, null, { timeout: 25000 }); await p.waitForTimeout(500);
        const cleared = await p.evaluate(() => document.querySelector('#askHelper .ask-answer').innerText.trim());
        const sun = await ask(p, 'How much rain during the event?'), move = await ask(p, 'Should we move indoors?');
        check(/^.*Sat, Nov 28: /.test(sat.text), `${dev} festival Saturday: the answer names the day (${sat.text.slice(0, 120)})`);
        check(cleared === '', `${dev} festival: picking Sunday clears Saturday's answer`);
        check(/Sun, Nov 29: I can.t give a rain amount yet/.test(sun.text) && /not counted as dry/.test(sun.text), `${dev} festival Sunday, no guidance: says so plainly (${sun.text.slice(0, 160)})`);
        check(/Sun, Nov 29: I can.t make a call on Closing day yet: the 10 AM–6 PM hours have no forecast data yet\./.test(move.text), `${dev} festival Sunday: no recommendation without guidance (${move.text.slice(0, 160)})`);
        if (dev === 'phone') await capture(p, path.join(out, 'phone-answer-missing.png'));
        await ctx.close(); }
      /* sunny, gusts above the venue limit, active warning */
      { const { ctx, p } = await open(browser, srv, { query: E({ n: 'Sunny street fair', t: { start: `${D}T15:00`, end: `${D}T20:00` }, s: [['Street fair', `${D}T15:00`, `${D}T20:00`]] }) + '&wx=sunny-wind&meta=a&alerts=warn', device });
        const w = await ask(p, 'Will wind be a problem?');
        if (dev === 'phone') await capture(p, path.join(out, 'phone-answer-warning.png'));
        const s = await ask(p, 'Is it safe to stay outside with lightning?');
        check(w.warnFirst && /Flash Flood Warning in effect until .* Follow it first\. NWS forecast for this venue ↗/.test(w.text) && !/NWS bulletin/.test(w.text) && /Gusts reach your 25 mph limit during your scheduled hours, 3–7 PM, up to 31 mph\./.test(w.text), `${dev} sunny and gusty with a warning: warning first, then gusts against the venue limit (${w.text.slice(0, 220)})`);
        check(/follow your venue.s weather policy, live lightning detection and NWS warnings/.test(s.text) && /can.t give an all-clear/.test(s.text), `${dev} safety question: points to the venue policy and live monitoring, no all-clear`);
        const noLightning = await ask(p, 'Could there be lightning?');
        check(noLightning.warnFirst && /No NWS thunder probabilities are available/.test(noLightning.text) && !/0%/.test(noLightning.text), `${dev} no NWS thunder grid: missing probabilities do not read as zero`);
        const pr = await ask(p, 'What should I watch?');
        if (dev === 'phone') await capture(p, path.join(out, 'phone-answer-priorities.png'));
        check(pr.kind === 'priorities' && pr.warnFirst && /First thing I.d watch: Wind during Street fair\. Peak gust near 31 mph\. Next weather check: /.test(pr.text) && pr.links.includes('#secTimeline') && /By part of the event/.test(pr.text) && pr.links.includes('#keys'), `${dev} what to watch: the warning first, then the briefing's top concern (${pr.text.slice(0, 220)})`);
        const hi = await ask(p, 'Hey Neil!');
        check(hi.kind === 'greeting' && hi.warnFirst && /Hi, I.m Neil! I.ve got your event brief\./.test(hi.text), `${dev} greeting: short and friendly, introduces Neil, the warning still above it`);
        const nm = await ask(p, "What's your name?");
        check(nm.kind === 'name' && nm.warnFirst && /Follow it first\..* I.m Neil, your event weather helper\. I answer from this briefing.s forecast and schedule\.$/.test(nm.text), `${dev} asked its name, the helper answers Neil (warning still above it): ${nm.text.slice(-86)}`);
        const f = await ask(p, 'What should I wear?');
        check(f.kind === 'fallback' && /Try one of the examples/.test(f.text) && (await p.evaluate(() => (document.querySelector('#askHelper .ask-chip') || {}).textContent)) === 'What should I watch?', `${dev} out-of-scope question: suggests what it can answer, starting with what to watch`); await ctx.close(); }
    }
    /* the toolbar entry's place: on a phone, Ask (Enable helper when off) sits in the second header row beside Copy
       link, so the header keeps its height and the warning does not move (each compared with the same page with the
       entry removed); its tap target is 44 px tall; the venue field still shows the venue, cut with an ellipsis. On a
       desktop it stays in the first toolbar row. Long event and venue names, an active warning. */
    { const long = E({ n: 'Riverfront stadium homecoming weekend show and fireworks', v: { name: 'Grand Riverside Botanical Conservatory & Lakeside Pavilion (synthetic), Cincinnati, OH', lat: 39.1, lon: -84.5 }, t: { setup: `${D}T12:00`, gates: `${D}T16:30`, start: `${D}T17:00`, end: `${D}T22:00` } }) + '&wx=ceremony&meta=a&alerts=warn&thunder=1';
      const place = (p) => p.evaluate(() => { const h = document.querySelector('.bx-head'), a = document.getElementById('askTop'), al = document.querySelector('.bx-alert'), cp = document.querySelector('.bx-ppcopy'), pr = document.getElementById('printTop'), inp = document.querySelector('.bx-pp input');
        const r = a.getBoundingClientRect(), x = r.left + r.width / 2; let tapH = 0; for (let y = r.top - 20; y < r.bottom + 20; y += 1) if (a.contains(document.elementFromPoint(x, y + 0.5))) tapH++;
        const m = { head: Math.round(h.getBoundingClientRect().height), alert: Math.round(al.getBoundingClientRect().top), label: a.innerText.trim(), visible: !!a.offsetParent, beside: cp ? Math.abs(cp.getBoundingClientRect().top + cp.getBoundingClientRect().height / 2 - (r.top + r.height / 2)) < 3 : false,
          firstRow: Math.abs(pr.getBoundingClientRect().top + pr.getBoundingClientRect().height / 2 - (r.top + r.height / 2)) < 3, tapH, tap: tapH >= 44, right: r.right <= innerWidth, hs: document.documentElement.scrollWidth > innerWidth + 1,
          venue: inp.placeholder, whole: (() => { const sp = a.querySelector('span'); return sp.scrollWidth <= sp.clientWidth + 1; })(), name: a.getAttribute('aria-label'), ellipsis: getComputedStyle(inp).textOverflow === 'ellipsis', venueW: Math.round(inp.getBoundingClientRect().width) };
        a.style.display = 'none'; m.headWithout = Math.round(h.getBoundingClientRect().height); m.alertWithout = Math.round(al.getBoundingClientRect().top); a.style.display = ''; return m; });
      for (const w of [320, 375]) { const { ctx, p, errors } = await open(browser, srv, { query: long, device: { viewport: { width: w, height: 700 }, deviceScaleFactor: 1 } });
        const on = await place(p);
        await p.click('#askTop'); await p.click('#askHelper .ask-gear'); await p.click('#askHelper .ask-hide'); await p.waitForTimeout(100);
        const offM = await place(p);
        for (const [st, m, lab, nm] of [['on', on, 'Ask', 'Ask about this event\'s weather'], ['off', offM, 'Enable helper', 'Enable helper']])
          check(m.visible && m.label === lab && m.whole && m.name === nm && m.beside && m.head === m.headWithout && m.alert === m.alertWithout && m.tap && m.right && !m.hs && /^Grand Riverside Botanical Conservatory/.test(m.venue) && m.ellipsis && m.venueW >= 90 && !errors.length,
            `${w} px, helper ${st}: "${m.label}" (whole, not cut short: ${m.whole}; named "${m.name}") sits beside Copy link (${m.beside}); header ${m.head} px and warning at ${m.alert} px, the same as without it (${m.headWithout}, ${m.alertWithout}); tap target ${m.tapH} px; venue field ${m.venueW} px with an ellipsis ("${m.venue.slice(0, 24)}…")`);
        await ctx.close(); }
      { const { ctx, p } = await open(browser, srv, { query: long, device: DESK }); const m = await place(p);
        check(m.visible && m.label === 'Ask' && m.firstRow && !m.hs, `desktop: Ask stays in the first toolbar row`); await ctx.close(); } }
  } catch (e) { console.log('FAIL ' + (e.stack || e)); failed++; }
  await browser.close(); srv.s.close();
  console.log(failed ? `${failed} ask checks failed` : 'all ask checks passed'); process.exit(failed ? 1 : 0);
})();
