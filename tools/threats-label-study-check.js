/* Offline check of a built label-study.html: two participants per run on desktop and phone, with localStorage working, throwing,
   and failing on every call; taps on the venue must hit its areas; CSV and JSON downloads must carry every trial; no network
   request may leave the page. Usage: node tools/threats-label-study-check.js <path/to/label-study.html> */
const { chromium, devices } = require("playwright"); const fs = require("fs");
const FILE = "file://" + require("path").resolve(process.argv[2] || "docs/threats/label-study/label-study.html");
(async () => { const b = await chromium.launch(); let fail = 0; const ok = (c, m, x) => { console.log((c ? "PASS " : "FAIL ") + m + (c ? "" : " :: " + JSON.stringify(x))); if (!c) fail++; };
 for (const mode of ["storage-ok", "storage-throws", "storage-missing"]) for (const dev of ["desktop", "phone"]) {
  const ctx = await b.newContext({ ...(dev === "phone" ? devices["iPhone 13"] : { viewport: { width: 1440, height: 900 } }), acceptDownloads: true });
  const net = []; await ctx.route("**/*", (r) => { const u = r.request().url(); if (u.startsWith("file:") || u.startsWith("data:")) return r.continue(); net.push(u); return r.abort(); });
  const p = await ctx.newPage(), errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  if (mode === "storage-throws") await p.addInitScript(() => { Object.defineProperty(window, "localStorage", { get() { throw new DOMException("blocked", "SecurityError"); } }); });
  if (mode === "storage-missing") await p.addInitScript(() => { Object.defineProperty(window, "localStorage", { get() { return { getItem() { throw Error("x"); }, setItem() { throw Error("QuotaExceededError"); } }; } }); });
  await p.goto(FILE); const tag = `${mode} ${dev}`;
  for (const pid of [1, 2]) {
   await p.fill("#pid", String(pid)); await p.selectOption("#dev", dev); await p.click("#go");
   const n = await p.evaluate(() => DATA.scenes.length / 6); let taps = 0, venueHit = 0;
   for (let i = 0; i < n; i++) {
    const d = await p.evaluate(() => { const t = S.trials[S.i]; return DATA.scenes.find((s) => s.scene === t.scene && s.dev === S.dev && s.variant === t.variant); });
    const im = await p.locator("#im").boundingBox(); await p.locator("#im").click({ position: { x: d.venue[0] * im.width / d.W, y: d.venue[1] * im.height / d.H } }); taps++;
    const last = await p.evaluate(() => S.trials[S.i].taps.slice(-1)[0]); const inside = d.areas.some((a) => a.venue);
    if (inside) { ok(!last.wrong, `${tag} p${pid} ${d.scene}/${d.variant}: tap on the venue hits its areas (${last.hits.join(", ")})`, last); venueHit++; }
    else ok(last.wrong, `${tag} p${pid} ${d.scene}/${d.variant}: venue outside every area, tap counted as not a venue area (${last.hits.join(", ") || "none"})`, last);
    for (const [nm, v] of [["inside", "Yes"], ["hazard", "Not sure"], ["type", "Warning"], ["now", "Yes, now"], ["conf", "Fairly"]]) await p.check(`input[name=${nm}][value="${v}"]`);
    await p.fill("input[name=until]", "1:30 PM"); await p.click("#nx");
   }
   await p.fill("input[name=fa]", "flood advisory"); await p.click("button:has-text('Save and finish')"); await p.click("#b");
  }
  const dl = await Promise.all([p.waitForEvent("download"), p.click("#csv")]); const csv = fs.readFileSync(await dl[0].path(), "utf8");
  const dj = await Promise.all([p.waitForEvent("download"), p.click("#json")]); const js = JSON.parse(fs.readFileSync(await dj[0].path(), "utf8"));
  ok(js.length === 2 && js.every((r) => r.trials.length === 5 && r.trials.every((t) => t.key && typeof t.ms === "number")), `${tag}: JSON download has both participants, 5 scored trials each`, js.length);
  ok(csv.split("\n").filter(Boolean).length >= 11 && /flood advisory/.test(csv), `${tag}: CSV download has a row per trial and the free text (${csv.split("\n").filter(Boolean).length} lines)`, csv.slice(0, 300));
  const vs = js.map((r) => r.trials.map((t) => t.variant)); ok(vs.flat().includes("codes") && vs.flat().includes("callouts") && vs.flat().includes("none"), `${tag}: every variant shown across participants 1-2`, vs);
  await p.click("#txt"); const txt = await p.inputValue("#txta"); ok(txt === csv, `${tag}: "Show results as text" gives the same CSV as the download`, txt.slice(0, 200));
  ok(net.length === 0, `${tag}: no network requests`, net); ok(errs.length === 0, `${tag}: no page errors`, errs);
  await ctx.close(); }
 await b.close(); console.log(fail ? `${fail} failed` : "all passed"); process.exit(fail ? 1 : 0); })();
