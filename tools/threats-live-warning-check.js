#!/usr/bin/env node
/* First active-weather verification, run against the live feeds (docs/threats/ACTIVE-WEATHER-CHECKLIST.md, sections 1-3).
   Runs only what is active right now and says what it skipped:
     1. a live tornado or severe thunderstorm WARNING: source JSON saved; desktop national view (drawn, first in "Most urgent
        now"); venue inside the polygon and venue just outside it (desktop and phone with the sheet closed); the detail (headline,
        expiration matching the source, relationship, official bulletin text, source link); then, for WATCH_MIN minutes, the open
        page is watched for an update ("What changed") or the end ("cancelled by NWS" / "no longer listed"), nothing left drawn;
     2. a live tornado or severe thunderstorm WATCH: geometry, affectedZones kinds, messages per office; drawn as one outline with
        "Area drawn from N counties"; expiration and counties against SPC's own watch and WOU pages (saved); a venue inside and one
        just outside, desktop and phone;
     3. an active SPC Mesoscale Discussion in the NOAA map service: service response saved; the MD row says how it was checked;
        the outline is drawn; the detail has the number and a bulletin link.
   Evidence (all labelled LIVE) goes to docs/threats/live-checks/<UTC date>/.
     node tools/threats-live-warning-check.js https://<host> [WATCH_MIN=20]
   Exit: 0 all checks run passed; 1 a check failed; 3 nothing active (no checks run). */
"use strict";
const { chromium } = require("playwright"), fs = require("fs"), path = require("path");
const T = require("../assets/threats-core.js"), F = require("../assets/threats-feeds.js");
const HOST = (process.argv[2] || "").replace(/\/$/, ""), WATCH_MIN = +(process.argv[3] || 20);
if (!HOST) { console.error("usage: threats-live-warning-check.js https://<host> [WATCH_MIN]"); process.exit(2); }
const UA = { "User-Agent": "(forecast-ops, github.com/WxMan33/forecast-ops)", Accept: "application/geo+json" };
const NOW = new Date(), STAMP = NOW.toISOString().replace(/[:.]/g, "").slice(0, 15) + "Z", OUT = path.resolve("docs/threats/live-checks", NOW.toISOString().slice(0, 10));
const results = [], check = (name, cond, detail) => { results.push({ check: name, pass: !!cond, detail }); console.log((cond ? "pass " : "FAIL ") + name + (cond ? "" : " :: " + JSON.stringify(detail).slice(0, 700))); };
const TAG = () => (DRY ? "DRYRUN" : "LIVE");
const save = (name, obj) => { fs.mkdirSync(OUT, { recursive: true }); const f = path.join(OUT, `${TAG()}-${STAMP}-${name}`); fs.writeFileSync(f, typeof obj === "string" ? obj : JSON.stringify(obj, null, 1)); return path.relative(process.cwd(), f); };
const getJSON = async (u, h = UA) => { const r = await fetch(u, { headers: h }); if (!r.ok) throw Error(u + " HTTP " + r.status); return r.json(); };
/* LIVE_EVENTS / LIVE_LAYER: a dry run of the same checks on another live warning type (e.g. "Coastal Flood Warning" / coastal),
   to prove the tool while no severe warning is active; its evidence is labelled DRYRUN, never LIVE */
/* LIVE_REPLAY=archive-lox: the same checks on a saved warning (the alert's last message from the sample's fixture, the page on
   that archived sample, its clock at the message time); labelled DRYRUN. Proves the tool, never the live feed. */
const REPLAY = process.env.LIVE_REPLAY || "", REPLAY_FILE = { "archive-lox": "tests/fixtures/threats/nws-archive-klox-sv-w-0015.json" }[REPLAY];
const EVENTS = (process.env.LIVE_EVENTS || "Tornado Warning,Severe Thunderstorm Warning,Tornado Watch,Severe Thunderstorm Watch").split(","), LAYER = process.env.LIVE_LAYER || "severe", DRY = !!(process.env.LIVE_EVENTS || REPLAY);
const ALERTS = "https://api.weather.gov/alerts/active?event=" + EVENTS.map(encodeURIComponent).join(",");
const MDSVC = "https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/spc_mesoscale_discussion/MapServer/0/query?where=1%3D1&outFields=*&f=geojson";
/* a point inside a polygon, and one just outside it (about 4-8 miles, toward the nearest open side) */
function insidePoint(g, avoid = []) { const b = T.bbox(g); let any = null; // prefer a point outside every `avoid` polygon (Dec 6 16:06Z: the WW 718 point sat in a Tornado Warning, which rightly leads the phone peek)
  for (let n = 8; n <= 64; n *= 2) for (let i = 1; i < n; i++) for (let j = 1; j < n; j++) { const q = [b[0] + (b[2] - b[0]) * i / n, b[1] + (b[3] - b[1]) * j / n];
    if (T.contains(g, q)) { if (!avoid.some((o) => T.contains(o, q))) return q; any = any || q; } }
  return avoid.length ? null : any; }
function outsidePoint(g, others = []) { const b = T.bbox(g), c = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
  for (const mi of [5, 8, 3, 11]) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7]]) {
    // walk from the centre outward until outside, then mi further
    let q = c.slice(), k = 0; while (T.contains(g, q) && k++ < 400) q = [q[0] + dx * 0.01, q[1] + dy * 0.01];
    const deg = mi / 69; q = [q[0] + dx * deg / Math.cos(q[1] * Math.PI / 180), q[1] + dy * deg];
    if (!T.contains(g, q) && !others.some((o) => T.contains(o, q))) return q; } // not inside another office's part of the same watch, nor another watch of that kind (WW 709 bordered WW 708 on Dec 6)
  return null; }
const DEV = { desktop: { viewport: { width: 1440, height: 900 } }, phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } };
(async () => {
  const alerts = REPLAY ? (() => { const all = JSON.parse(fs.readFileSync(REPLAY_FILE, "utf8")).features, last = all.filter((f) => f.geometry).pop(); return { type: "FeatureCollection", features: [last] }; })() : await getJSON(ALERTS),
    md = REPLAY ? { features: [] } : await getJSON(MDSVC, {}).catch((e) => ({ error: e.message }));
  const warns = alerts.features.filter((f) => /Warning$/.test(f.properties.event) && f.geometry), watches = alerts.features.filter((f) => /Watch$/.test(f.properties.event));
  const mds = (md.features || []).filter((f) => f.properties && !/noarea/i.test(f.properties.name || ""));
  console.log(`${TAG()} ${NOW.toISOString()}: ${warns.length} warning(s) with polygons, ${watches.length} watch message(s), ${mds.length} MD(s)`);
  if (!warns.length && !watches.length && !mds.length) { console.log("nothing active: no checks run"); process.exit(3); }
  const src = save("alerts.json", alerts); if (mds.length) save("md-service.json", md);
  const b = await chromium.launch(), out = { host: HOST, at: NOW.toISOString(), source: src, warning: null, watch: null, md: null };
  const open = async (o, q) => { const ctx = await b.newContext(o), p = await ctx.newPage(), errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.goto(HOST + "/threats?" + q + (REPLAY ? "&scenario=" + REPLAY : ""), { waitUntil: "domcontentloaded" });
    await p.waitForFunction(() => window.__threats && window.__threats.ready && (window.__threats.S.scenario !== "live" || window.__threats.liveReady) && !window.__threats.data.loading, null, { timeout: 90000 }); await p.waitForTimeout(4000);
    return { ctx, p, errs }; };
  const shot = (p, name) => p.screenshot({ path: path.join(OUT, `${TAG()}-${STAMP}-${name}.png`) });

  /* 1. a warning */
  if (warns.length) {
    // a warning still in effect: an EXP or CAN message is the warning's end, which the map rightly stops drawing (Dec 6 22:06Z: KBMX TO.W.0049 EXP picked first)
    const ending = (f) => /^\/O\.(EXP|CAN)\./.test(((f.properties.parameters || {}).VTEC || [])[0] || ""), live = warns.filter((f) => !ending(f)), pool = live.length ? live : warns;
    const w = pool.find((f) => f.properties.event === "Tornado Warning") || pool[0], P = w.properties, id = P.id;
    const vtec = ((P.parameters || {}).VTEC || [])[0] || "", key = vtec.split(".").slice(2, 6).join(".") + ".", inP = insidePoint(w.geometry), outP = outsidePoint(w.geometry, warns.filter((x) => x !== w).map((x) => x.geometry)); // not inside another warning (Dec 6 06:06Z: the point fell in three)
    out.warning = { id, key, event: P.event, sender: P.senderName, expires: P.expires, ends: P.ends, vtec, inside: inP, outside: outP };
    console.log(`warning: ${P.event} ${vtec} ${P.areaDesc} until ${P.expires}`);
    // national view, desktop
    { const { ctx, p, errs } = await open(DEV.desktop, "layers=" + LAYER + "&scope=national&view=active");
      const r = await p.evaluate((key) => { const T = window.__threats, prods = T.data.products, mine = prods.find((x) => x.kind === "warning" && String(x.id).startsWith(key)) || null;
        const drawn = new Set((T.map.getSource("active")._data.features || []).map((f) => f.properties.id)), first = document.querySelector("#txPanelBody .px-group .tx-item");
        return { found: mine && mine.id, drawn: mine ? drawn.has(mine.id) : false, firstId: first && first.dataset.id, firstText: first && first.innerText.replace(/\s+/g, " ").slice(0, 120), warnings: prods.filter((x) => x.kind === "warning").length }; }, key);
      await shot(p, "1-national-desktop"); out.warning.national = r;
      check(`LIVE WARNING national (desktop): ${P.event} drawn; first item in Most urgent now is a warning (${r.firstText})`, r.found && r.drawn && r.firstId && /Warning/.test(r.firstText || "") && !errs.length, { r, errs });
      await ctx.close(); }
    // venue inside and just outside, desktop and phone (sheet closed)
    let pendingWatch = null;
    for (const [where, pt] of [["inside", inP], ["outside", outP]]) { if (!pt) { check(`LIVE WARNING venue ${where}: no test point found`, false, null); continue; }
      for (const [d, o] of Object.entries(DEV)) { const q = `layers=${LAYER}&scope=venue&lat=${pt[1].toFixed(4)}&lon=${pt[0].toFixed(4)}&name=LIVE%20test%20(${where})&sheet=${d === "phone" ? "peek" : "open"}`;
        const { ctx, p, errs } = await open(o, q);
        const r = await p.evaluate(() => ({ brief: (document.querySelector(".px-brief") || {}).innerText || "", peek: [1, 2, 3].map((i) => document.getElementById("txPeek" + i).textContent).join(" | ") }));
        await shot(p, `1-venue-${where}-${d}`); (out.warning.venue = out.warning.venue || {})[where + "-" + d] = r;
        const txt = d === "phone" ? r.peek : r.brief;
        check(`LIVE WARNING venue ${where} (${d}): ${where === "inside" ? "'In effect at the venue'" : "'N miles <dir> · the venue is outside the warning area'"} (${txt.replace(/\s+/g, " ").slice(0, 140)})`,
          (where === "inside" ? /In effect at the venue|at LIVE test/i.test(txt) && new RegExp(P.event).test(txt) : /miles? (north|south|east|west|northeast|northwest|southeast|southwest)[^·]*· the venue is outside the warning area|outside the warning|· venue outside it/i.test(txt)) && !errs.length, { r, errs });
        if (where === "inside" && d === "desktop") {
          // the detail: headline, expiration (same as the source), relationship, bulletin text, source link
          const det = await p.evaluate((key) => { const T = window.__threats, x = T.data.products.find((y) => y.kind === "warning" && String(y.id).startsWith(key)); T.S.sel = x.id; T.drawAll();
            const body = document.getElementById("txPanelBody"); return { id: x.id, expires: x.expires, text: body.innerText.replace(/\s+/g, " "), links: [...body.querySelectorAll("a[href]")].map((a) => a.href), bulletin: !!body.querySelector(".px-bulletin pre") && body.querySelector(".px-bulletin pre").textContent.length }; }, key);
          await p.locator("#txPanelBody .px-bulletin summary").first().click().catch(() => {}); await shot(p, "1-detail-desktop"); out.warning.detail = { ...det, text: det.text.slice(0, 600) };
          check(`LIVE WARNING detail: headline, expiration equal to the source's (${P.expires}), relationship, official bulletin text (${det.bulletin} chars), source link`,
            Date.parse(det.expires) === Date.parse(P.expires) && /In effect at the venue/i.test(det.text) && det.bulletin > 100 && det.links.some((h) => /weather\.gov|alerts/.test(h)) && new RegExp(P.event).test(det.text), det);
          // watch the open page for an update or the end: after every venue check (desktop and phone, inside and outside),
          // so those run against this warning while it is still in effect
          if (WATCH_MIN > 0) pendingWatch = async () => { const until = Date.now() + WATCH_MIN * 60e3, seen = []; let last = null;
            while (Date.now() < until) { await p.waitForTimeout(60e3);
              const s = await p.evaluate((key) => { const T = window.__threats, x = T.data.products.find((y) => y.kind === "warning" && String(y.id).startsWith(key)); T.S.sel = null; T.drawAll();
                return { present: !!x, expires: x && x.expires, changed: !!(x && x.previous), notices: [...document.querySelectorAll(".px-notice")].map((n) => n.innerText.replace(/\s+/g, " ")).filter((t) => /cancelled|no longer listed|expired|upgraded/i.test(t)), drawn: (T.map.getSource("active")._data.features || []).filter((f) => f.properties.kind === "warning").length }; }, key);
              const k = JSON.stringify([s.present, s.expires, s.changed, s.notices]); if (k !== last) { seen.push({ at: new Date().toISOString(), ...s }); last = k; console.log("  watch:", JSON.stringify(s).slice(0, 300)); if (!s.present) { await shot(p, "1-ended-desktop"); break; } if (s.changed) await shot(p, "1-updated-desktop"); } }
            out.warning.watched = { minutes: WATCH_MIN, states: seen };
            const ended = seen.find((x) => !x.present), upd = seen.find((x) => x.changed);
            if (ended) check(`LIVE WARNING ended while open: the venue says '${(ended.notices[0] || "").slice(0, 80)}'; the warning is no longer drawn`, ended.notices.some((t) => /cancelled by NWS|no longer listed|expired/i.test(t)), ended);
            if (upd) check(`LIVE WARNING updated while open: 'What changed' available (new expiration ${upd.expires})`, upd.changed, upd);
            if (!ended && !upd) console.log(`  (no update or end within ${WATCH_MIN} min: those two checklist items stay open)`); await ctx.close(); };
        }
        if (!(where === "inside" && d === "desktop" && pendingWatch)) await ctx.close(); } }
    if (pendingWatch) await pendingWatch();
  } else console.log("section 1 skipped: no tornado or severe thunderstorm warning with a polygon is active");

  /* 2. a watch */
  if (watches.length) {
    // one watch is phenomenon.significance.number (TO.A.0707); each issuing office sends its own message for its counties
    const byEvent = {}; for (const f of watches) { const v = (((f.properties.parameters || {}).VTEC || [])[0] || "").split(".").slice(3, 6).join("."); (byEvent[v] = byEvent[v] || []).push(f); }
    // LIVE_WATCH=SV.A.0711 picks one watch when several are active (default: the first listed)
    const [v, msgs] = process.env.LIVE_WATCH && byEvent[process.env.LIVE_WATCH] ? [process.env.LIVE_WATCH, byEvent[process.env.LIVE_WATCH]] : Object.entries(byEvent)[0], zones = [...new Set(msgs.flatMap((f) => f.properties.affectedZones || []))];
    out.watch = { vtec: v, messages: msgs.length, offices: [...new Set(msgs.map((f) => f.properties.senderName))], geometryNull: msgs.every((f) => !f.geometry), zoneKinds: zones.reduce((o, z) => { const k = /\/county\//.test(z) ? "county" : /\/forecast\//.test(z) ? "forecast" : "other"; o[k] = (o[k] || 0) + 1; return o; }, {}) };
    console.log("watch:", JSON.stringify(out.watch));
    const { ctx, p, errs } = await open(DEV.desktop, "layers=" + LAYER + "&scope=national&view=active"); await p.waitForTimeout(8000);
    const EV = msgs[0].properties.event, ETN = v.split(".")[2];
    // the watch this run is about (its event and its VTEC number, matched exactly), not the first watch of any kind (a Freeze Watch
    // came first on Dec 3) nor a text match (other products' message ids can hold the same digits: WW 708 was picked for WW 709 on Dec 5)
    const r = await p.evaluate(([EV, ETN]) => { const T = window.__threats, ws = T.data.products.filter((x) => x.kind === "watch" && x.event === EV), drawn = new Set((T.map.getSource("active")._data.features || []).map((f) => f.properties.id)); const w = ws.find((x) => x.vtec && x.vtec.etn === ETN); if (!w) return { n: ws.length, event: EV, missing: ETN }; T.S.sel = w.id; T.drawAll(); return { others: ws.filter((x) => x !== w && x.geometry).map((x) => x.geometry), n: ws.length, drawn: drawn.has(w.id), title: w.title, event: w.event, expires: w.expires, geometry: w.geometry, area: (document.getElementById("txPanelBody").innerText.match(/(Incomplete area|Area drawn from)[^\n]*/) || [""])[0] }; }, [EV, ETN]);
    await shot(p, "2-watch-desktop"); out.watch.map = r;
    check(`LIVE WATCH: ${r.title || "?"} drawn as one outline; '${r.area}'`, r.n >= 1 && r.drawn && /Area drawn from|Incomplete area/.test(r.area) && !errs.length, { r, errs });
    // SPC's own pages for the watch: the valid period (the WW page header) and the counties (the latest WOU), against the NWS messages
    const etn = v.split(".")[2], text = (h) => h.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&gt;/g, ">").replace(/&lt;/g, "<");
    const getT = async (u) => { const res = await fetch(u, { headers: { "User-Agent": UA["User-Agent"] } }); if (!res.ok) throw Error(u + " HTTP " + res.status); return res.text(); };
    try {
      const [wwH, wouH] = await Promise.all([getT(`https://www.spc.noaa.gov/products/watch/ww${etn}.html`), getT(`https://www.spc.noaa.gov/products/watch/wou${etn}.html`)]);
      save(`spc-ww${etn}.html`, wwH); save(`spc-wou${etn}.html`, wouH);
      const hdr = /WW\s+(\d+)\s+(TORNADO|SEVERE TSTM)[^\n]*?(\d{6})Z\s*-\s*(\d{6})Z/.exec(text(wwH)), pre = (/<pre>([\s\S]*?)<\/pre>/i.exec(wouH) || [null, text(wouH)])[1];
      const wou = F.wouToAlert(text(pre).replace(/-[ \t]*\r?\n[ \t]*(?=\d{3}[->]|\d{6}-|[A-Z]{2}[CZ]\d{3})/g, "-")), spcEnd = Date.parse(wou.properties.expires), nwsEnd = Math.max(...msgs.map((f) => Date.parse(f.properties.expires)));
      const cnty = (zs) => new Set(zs.map((z) => (/\/zones\/county\/([A-Z]{2}C\d{3})$/.exec(z) || [])[1]).filter(Boolean));
      const nwsC = cnty(zones), spcC = cnty(wou.properties.affectedZones), missing = [...spcC].filter((c) => !nwsC.has(c)), extra = [...nwsC].filter((c) => !spcC.has(c));
      out.watch.spc = { header: hdr && hdr[0], spcEnd: new Date(spcEnd).toISOString(), nwsEnd: new Date(nwsEnd).toISOString(), mapEnd: r.expires, spcCounties: spcC.size, nwsCounties: nwsC.size, missing, extra };
      /* SPC's WW and WOU pages keep the INITIAL bulletin's end time. When an office extends the watch in time (VTEC EXT/EXB), the current
         end is the extension's VTEC end: the map must show that, and SPC's initial end must be earlier (Dec 6: WW 710 04Z → 07Z) */
      /* An office's later CON message replaces its EXA/EXB/EXT message in the active feed (Dec 6: Tulsa's EXA adding ARC007, ARC015,
         OKC041 to WW 713 at 05:45Z was superseded by a CON at 06:05Z). Follow each message's `references` back (same watch only) so
         superseded extensions still count. */
      const seen = new Set(msgs.map((f) => f.properties.id)), prior = []; let todo = msgs.flatMap((f) => f.properties.references || []);
      for (let depth = 0; depth < 4 && todo.length; depth++) { const next = [];
        for (const ref of todo) { if (seen.has(ref.identifier) || seen.size > 60) continue; seen.add(ref.identifier);
          const f = await getJSON(ref["@id"]).catch(() => null); if (!f || !f.properties) continue;
          const vt = (((f.properties.parameters || {}).VTEC || [])[0] || ""); if (!vt.includes("." + v + ".")) continue;
          prior.push(f); next.push(...(f.properties.references || [])); }
        todo = next; }
      out.watch.prior = prior.map((f) => ({ id: f.properties.id, sent: f.properties.sent, vtec: ((f.properties.parameters || {}).VTEC || [])[0], zones: (f.properties.geocode || {}).UGC }));
      const vAct = (f) => ((((f.properties.parameters || {}).VTEC || [])[0] || "").split(".")[1] || ""), extT = [...msgs, ...prior].filter((f) => /^EX[TB]$/.test(vAct(f)));
      const vEnd = (f) => { const m = /-(\d{2})(\d{2})(\d{2})T(\d{2})(\d{2})Z\/$/.exec((((f.properties.parameters || {}).VTEC || [])[0] || "")); return m ? Date.UTC(2000 + +m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : NaN; };
      if (!extT.length) check(`LIVE WATCH vs SPC: expiration NWS ${new Date(nwsEnd).toISOString()} · SPC WOU ${new Date(spcEnd).toISOString()} (${hdr ? hdr[0].trim() : "WW header not found"}) · map ${r.expires}`, Math.abs(nwsEnd - spcEnd) <= 60e3 && Math.abs(Date.parse(r.expires) - spcEnd) <= 60e3, out.watch.spc);
      else { const extEnd = Math.max(...msgs.map(vEnd)); // the current end: a superseding CON carries the extended end out.watch.spc.extended = { extEnd: new Date(extEnd).toISOString() };
        check(`LIVE WATCH vs SPC (extended in time, ${[...new Set(extT.map(vAct))].join("/")}): SPC initial end ${new Date(spcEnd).toISOString()} (${hdr ? hdr[0].trim() : "WW header not found"}) → NWS extension's VTEC end ${new Date(extEnd).toISOString()} · NWS expires ${new Date(nwsEnd).toISOString()} · map ${r.expires}`,
          spcEnd < extEnd && Math.abs(nwsEnd - extEnd) <= 60e3 && Math.abs(Date.parse(r.expires) - extEnd) <= 60e3, out.watch.spc); }
      /* SPC's WOU page is the watch's INITIAL county list. Once offices extend the watch (VTEC EXA/EXB) or clear part of it, the
         current NWS counties = initial − cleared + added: the added ones must be exactly those in EXA/EXB messages; the cleared ones
         can't be checked against SPC's initial page and are listed, not passed (Dec 6: WW 708 had 19 added, 3 cleared) */
      const act = (f) => ((((f.properties.parameters || {}).VTEC || [])[0] || "").split(".")[1] || ""), updated = [...msgs, ...prior].some((f) => act(f) !== "NEW");
      if (!updated) check(`LIVE WATCH vs SPC: counties NWS ${nwsC.size} · SPC WOU ${spcC.size}${missing.length ? " · missing from NWS " + missing.join(",") : ""}${extra.length ? " · extra in NWS " + extra.join(",") : ""}`, spcC.size > 0 && !missing.length && !extra.length, out.watch.spc);
      else { const exaC = cnty([...msgs, ...prior].filter((f) => /^EX[AB]$/.test(act(f))).flatMap((f) => f.properties.affectedZones || [])), odd = extra.filter((c) => !exaC.has(c));
        out.watch.spc.updated = { actions: [...new Set([...msgs, ...prior].map(act))], added: extra.filter((c) => exaC.has(c)), unexplained: odd, cleared: missing };
        check(`LIVE WATCH vs SPC (updated watch, actions ${out.watch.spc.updated.actions.join("/")}): SPC initial ${spcC.size} · NWS now ${nwsC.size} = ${spcC.size} − ${missing.length} no longer listed + ${extra.length - odd.length} added by EXA/EXB${odd.length ? " · UNEXPLAINED in NWS " + odd.join(",") : ""}${missing.length ? " · no longer listed (cleared; not checkable against SPC's initial page) " + missing.join(",") : ""}`, spcC.size > 0 && !odd.length, out.watch.spc); }
    } catch (e) { check(`LIVE WATCH vs SPC: SPC watch pages not compared (${e.message})`, false, { error: e.message }); }
    await ctx.close();
    // the venue: inside the watch area and just outside it, desktop and phone (sheet closed)
    const wIn = r.geometry ? (insidePoint(r.geometry, warns.map((x) => x.geometry)) || insidePoint(r.geometry)) : null, wOut = r.geometry ? outsidePoint(r.geometry, r.others || []) : null; out.watch.inside = wIn; out.watch.outside = wOut;
    for (const [where, pt] of [["inside", wIn], ["outside", wOut]]) { if (!pt) { check(`LIVE WATCH venue ${where}: no test point (the watch area isn't drawn)`, false, null); continue; }
      for (const [d, o] of Object.entries(DEV)) { const q = `layers=${LAYER}&scope=venue&lat=${pt[1].toFixed(4)}&lon=${pt[0].toFixed(4)}&name=LIVE%20watch%20test%20(${where})&sheet=${d === "phone" ? "peek" : "open"}`;
        const vv = await open(o, q); const t = await vv.p.evaluate(() => ({ brief: (document.querySelector(".px-brief") || {}).innerText || "", peek: [1, 2, 3].map((i) => document.getElementById("txPeek" + i).textContent).join(" | ") }));
        await shot(vv.p, `2-watch-venue-${where}-${d}`); (out.watch.venue = out.watch.venue || {})[where + "-" + d] = t;
        const txt = (d === "phone" ? t.peek : t.brief).replace(/\s+/g, " "), here = new RegExp(r.event + " (in effect )?at (the venue|LIVE watch test)", "i").test(txt);
        check(`LIVE WATCH venue ${where} (${d}): ${where === "inside" ? "'" + r.event + " in effect at the venue'" : "not in effect at the venue"} (${txt.slice(0, 140)})`, (where === "inside" ? here : !here) && !vv.errs.length, { t, errs: vv.errs });
        await vv.ctx.close(); } }
  } else console.log("section 2 skipped: no tornado or severe thunderstorm watch is active");

  /* 3. an MD in the NOAA map service */
  if (mds.length) {
    out.md = { service: mds.map((f) => ({ name: f.properties.name, popupinfo: f.properties.popupinfo, folderpath: f.properties.folderpath, idp_filedate: f.properties.idp_filedate })) };
    const { ctx, p, errs } = await open(DEV.desktop, "layers=" + LAYER + "&scope=national&view=active");
    const r = await p.evaluate(() => { const T = window.__threats, m = T.data.products.filter((x) => x.kind === "md"), drawn = new Set((T.map.getSource("active")._data.features || []).map((f) => f.properties.id)), row = [...document.querySelectorAll(".px-src")].map((x) => x.innerText.replace(/\s+/g, " ")).find((t) => /Mesoscale/.test(t));
      const x = m[0]; if (x) { T.S.sel = x.id; T.drawAll(); } const body = document.getElementById("txPanelBody"); return { n: m.length, drawn: x ? drawn.has(x.id) : false, row, number: x && x.number, links: [...body.querySelectorAll("a[href]")].map((a) => a.href).filter((h) => /spc\.noaa\.gov/.test(h)) }; });
    await shot(p, "3-md-desktop"); out.md.map = r;
    check(`LIVE MD: row says how it was checked ('${r.row}'); outline drawn; detail has number ${r.number} and an SPC bulletin link`, r.n >= 1 && r.drawn && /Checked/.test(r.row || "") && r.links.length > 0 && !errs.length, { r, errs }); await ctx.close();
  } else console.log("section 3 skipped: no active MD in the NOAA map service");

  /* section 1 is met only by a live tornado or severe thunderstorm WARNING whose checks all passed; a watch or an MD (of any topic)
     never meets it, so an exit of 0 from watches or MDs alone is not a section 1 pass */
  const s1 = results.filter((x) => /^LIVE WARNING/.test(x.check)), section1 = s1.length > 0 && s1.every((x) => x.pass);
  out.section1Satisfied = section1;
  console.log(section1 ? "SECTION 1 SATISFIED: a live severe warning passed" : "SECTION 1 NOT SATISFIED: " + (s1.length ? "a live warning was checked but did not pass" : "no live tornado or severe thunderstorm warning (watches and MDs don't count)"));
  save("results.json", { ...out, results }); await b.close();
  const failed = results.filter((x) => !x.pass).length; console.log(`${results.length - failed} of ${results.length} passed · evidence in ${path.relative(process.cwd(), OUT)}`); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
