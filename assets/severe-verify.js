/* Severe verification (BETA): how National Severe guidance held up, and the storms behind each score.
   Data: the severe-verification-v1 index and case files at the feed named in <meta name="severe-verify-feed">
   (ws4's scoring engine writes them; the preview ships SYNTHETIC fixtures and says so on the page).
   Scoring arithmetic lives in severe-verify-core.js (tested in Node). This file only reads, draws and links.
   Views: the full page; ?view=brief&case=<run id> (one shareable case brief); ?view=week&end=<YYYY-MM-DD> (weekly brief). */
(function () {
  "use strict";
  const O = window.Ops, V = window.SevereVerifyCore, $ = (id) => document.getElementById(id), esc = O.esc;
  const C = window.SevereResearchContours ? window.SevereResearchContours : null;
  const params = new URLSearchParams(location.search);
  const VIEW = ["brief", "week"].includes(params.get("view")) ? params.get("view") : "full";
  const FEED = (() => {
    const m = document.querySelector('meta[name="severe-verify-feed"]'), v = ((m && m.content) || "").trim();
    try { const u = new URL(v, location.href); return (u.origin === location.origin || u.protocol === "https:") && u.pathname.endsWith("/") ? u.href : null; } catch (e) { return null; }
  })();
  const ICON = {
    wind: '<path d="M3 8h10a3 3 0 1 0-3-3"/><path d="M3 12h15a3 3 0 1 1-3 3"/><path d="M3 16h7"/>',
    hail: '<circle cx="7" cy="8" r="2.5"/><circle cx="16" cy="7" r="2"/><circle cx="11" cy="15" r="3"/><circle cx="18" cy="16" r="1.8"/>',
    tornado: '<path d="M21 4H3"/><path d="M18 8H6"/><path d="M19 12H9"/><path d="M16 16h-6"/><path d="M11 20H9"/>',
    issued: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
    replay: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>',
    reports: '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8"/>',
    flask: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3"/>',
  };
  const svg = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k] || ""}</svg>`;
  const HZ_LABEL = { wind: "Wind", hail: "Hail", tornado: "Tornado" };
  /* Verdict wording (better or worse than climatology or SPC) is on hold until the scoring rules are
     reviewed (heads-up#76 7936722169). Numbers and intervals still show. */
  const VERDICT_HOLD = true;
  const HOLD_TEXT = "Verdict wording is on hold while the scoring rules are reviewed.";

  let index = null;
  const st = {
    kind: params.get("kind") === "replay" ? "replay" : "issued",
    day: params.get("day") === "1" ? 1 : 2,
    hazard: ["wind", "hail", "tornado"].includes(params.get("hazard")) ? params.get("hazard") : "wind",
    region: params.get("region") || null,
    common: params.get("common") === "1",
    caseId: params.get("case") || null,
    showQuiet: false,
    weekEnd: /^\d{4}-\d{2}-\d{2}$/.test(params.get("end") || "") ? params.get("end") : null,
  };

  O.shell("severe-verify", "Severe verification", { forecastPoint: false, subtitle: "Beta · how National Severe guidance held up against storm reports" });
  if (VIEW === "full") O.severeViews($("severeViews"), "verify");
  else document.body.classList.add("sv-brief-mode");

  /* ---------- data ---------- */
  async function getJSON(url) { const r = await fetch(url, { cache: "no-cache" }); if (!r.ok) throw Error(`HTTP ${r.status} for ${url.split("/").pop()}`); return r; }
  async function sha256(buf) {
    if (!(window.crypto && crypto.subtle)) return null;
    const h = await crypto.subtle.digest("SHA-256", buf); return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  /* fetch a file and check it against the checksum the index recorded; returns {json, check:"ok"|"mismatch"|"unchecked"} */
  async function verified(url, want) {
    const r = await getJSON(url), buf = await r.arrayBuffer(), got = await sha256(buf);
    const json = JSON.parse(new TextDecoder().decode(buf));
    return { json, check: !want ? "unchecked" : got == null ? "unchecked" : got === want ? "ok" : "mismatch", got };
  }
  const feedUrl = (rel) => new URL(rel, FEED).href;
  const pick = (obj, path) => path.split(".").reduce((o, k) => (o == null ? o : o[k]), obj);

  async function load() {
    if (!FEED) return fail("This page has no verification data source configured.");
    try {
      const r = await getJSON(feedUrl("index.json")); index = V.normalize(await r.json());
    } catch (e) { return fail(`Couldn't load verification data (${e.message}).`); }
    if (index.synthetic) { const b = $("svSynthetic"); b.hidden = false; b.innerHTML = `<b>SYNTHETIC TEST DATA.</b> ${esc(index.synthetic_note || "Every number on this page is made up. Not real scores.")}`; }
    else if (index.notice || index.preliminary) { const b = $("svSynthetic"); b.hidden = false; b.dataset.kind = "notice"; b.innerHTML = `<b>PRELIMINARY.</b> ${esc((index.notice || "Scored against preliminary storm reports, which can still change.").replace(/^Preliminary:\s*/i, ""))}`; }
    const opt = V.options(index, st.kind);
    if (!opt.kinds.includes(st.kind)) st.kind = opt.kinds[0] || "issued";
    fixSelection();
    if (VIEW === "brief") return renderBrief();
    if (VIEW === "week") return renderWeekBrief();
    renderAll();
    if (st.caseId) openCase(st.caseId, false);
  }
  function fail(msg) { for (const id of ["svFinding", "svBriefBody"]) { const el = $(id); if (el) el.innerHTML = `<span role="alert">${esc(msg)}</span>`; } }

  function fixSelection() {
    const opt = V.options(index, st.kind);
    if (!opt.days.includes(st.day)) st.day = opt.days[opt.days.length - 1];
    if (!opt.hazards.includes(st.hazard)) st.hazard = opt.hazards[0];
    const regs = opt.regions.filter((r) => index.cohorts.some((c) => c.kind === st.kind && c.day === st.day && c.hazard === st.hazard && c.region === r.id));
    if (!regs.some((r) => r.id === st.region)) st.region = (regs[0] || opt.regions[0] || {}).id || null;
  }
  function urlFor(extra = {}) {
    const q = new URLSearchParams();
    const s = { kind: st.kind, day: st.day, hazard: st.hazard, region: st.region, ...extra };
    if (s.kind !== "issued") q.set("kind", s.kind);
    q.set("day", s.day); q.set("hazard", s.hazard); if (s.region) q.set("region", s.region);
    if (st.common && !("common" in extra)) q.set("common", "1");
    for (const k of ["case", "view", "end"]) if (s[k]) q.set(k, s[k]);
    return `${location.pathname.split("/").pop() || "severe-verify.html"}?${q}`;
  }
  function syncUrl() { if (VIEW === "full") history.replaceState(null, "", urlFor(st.caseId ? { case: st.caseId } : {})); }

  /* ---------- selection math (all from the core) ---------- */
  function compute(sel) {
    const ids = (sel.cohort && sel.cohort.comparators || []).filter((x) => x !== "climatology");
    const agg = V.aggregate(sel.cases, ids), n = V.counts(sel.cases);
    const whole = !sel.common && sel.cohort && sel.cohort.ref, refC = (id) => ((sel.cohort && sel.cohort.refComparators) || []).find((k) => k.id === id) || null;
    const ratioCI = V.bootstrap(sel.cases, (a) => a.ratio);
    const bssCI = whole && Array.isArray(sel.cohort.ref.bss_ci95) ? sel.cohort.ref.bss_ci95 : V.bootstrap(sel.cases, (a) => a.bss);
    const comps = ids.map((id) => {
      const meta0 = (index.comparators || []).find((c) => c.id === id) || { id, label: id };
      const meta = { ...meta0, label: V.plainLabel(id, meta0.label) };
      const c = agg.comparators[id], k = whole ? refC(id) : null;
      const ci = k && Array.isArray(k.diff_ci95) ? k.diff_ci95 : V.bootstrap(sel.cases.filter((x) => x.comparators && x.comparators[id]), (a) => a.comparators[id] && a.comparators[id].diff, { comparatorIds: [id] });
      return { meta, c, ci, verdict: V.comparatorVerdict(c, ci, meta.label) };
    });
    const leanV = V.lean(agg, ratioCI), skillV = V.skillVerdict(agg, bssCI);
    const spcV = V.headlineComparator(comps);
    const engineCI = !!(whole && Array.isArray(sel.cohort.ref.bss_ci95));
    return { agg, n, ratioCI, bssCI, engineCI, comps, leanV, skillV, spcV, finding: V.finding({ day: st.day, hazard: st.hazard, agg, counts: n, leanV, skillV: VERDICT_HOLD ? null : skillV, spcV: VERDICT_HOLD ? null : spcV }) };
  }

  /* ---------- full page ---------- */
  function renderAll() { renderControls(); renderAnswer(); renderCases(); renderCoverage(); renderWeek(); renderMore(); syncUrl(); }
  function seg(host, items, cur, onPick) {
    host.innerHTML = items.map((it) => `<button type="button" data-v="${esc(String(it.v))}" aria-pressed="${String(it.v) === String(cur)}"${it.disabled ? " disabled" : ""}>${it.icon ? svg(it.icon) : ""}<span>${esc(it.label)}</span></button>`).join("");
    host.onclick = (e) => { const b = e.target.closest("button"); if (!b || b.disabled) return; onPick(b.dataset.v); };
  }
  function renderControls() {
    const all = V.options(index, st.kind);
    seg($("svKind"), V.options(index).kinds.map((k) => ({ v: k, label: V.KIND[k].label, icon: k })), st.kind, (v) => { st.kind = v; st.caseId = null; fixSelection(); closeCase(); renderAll(); });
    seg($("svDay"), [1, 2].map((d) => ({ v: d, label: `Day ${d}`, disabled: !all.days.includes(d) })), st.day, (v) => { st.day = +v; st.caseId = null; fixSelection(); closeCase(); renderAll(); });
    seg($("svHaz"), ["wind", "hail", "tornado"].map((h) => ({ v: h, label: HZ_LABEL[h], icon: h, disabled: !all.hazards.includes(h) || !index.cohorts.some((c) => c.kind === st.kind && c.day === st.day && c.hazard === h) })), st.hazard,
      (v) => { st.hazard = v; st.caseId = null; fixSelection(); closeCase(); renderAll(); });
    const regs = all.regions.filter((r) => index.cohorts.some((c) => c.kind === st.kind && c.day === st.day && c.hazard === st.hazard && c.region === r.id));
    const sel = $("svRegion"); sel.innerHTML = regs.map((r) => `<option value="${esc(r.id)}"${r.id === st.region ? " selected" : ""}>${esc(r.label)}</option>`).join("");
    sel.onchange = () => { st.region = sel.value; st.caseId = null; closeCase(); renderAll(); };
    const s = V.select(index, { kind: st.kind, day: st.day, hazard: st.hazard, region: st.region, common: false });
    const other = index.cohorts.some((c) => c.kind === st.kind && c.day === (st.day === 1 ? 2 : 1) && c.hazard === st.hazard && c.region === st.region && s.cohort && c.product_set === s.cohort.product_set);
    const cb = $("svCommon"); cb.checked = st.common && other; cb.disabled = !other;
    cb.parentElement.title = other ? "Keep only valid days scored for both Day 1 and Day 2, for a direct lead comparison" : "No other lead to compare for this selection";
    cb.onchange = () => { st.common = cb.checked; renderAll(); };
    const co = s.cohort; if (!co) { $("svChips").innerHTML = ""; return; }
    const rep = V.REPORTS[co.reports && co.reports.source] || { label: "Reports", note: "" };
    $("svChips").innerHTML = [
      `<span class="sv-chip" data-k="${esc(co.kind)}" title="${esc(V.KIND[co.kind].note)}">${svg(co.kind)}${esc(co.kind_label || V.KIND[co.kind].label)}</span>`,
      `<span class="sv-chip" title="${esc(rep.note)}">${svg("reports")}${esc(rep.label)}</span>`,
      `<span class="sv-chip" title="Model file sha256 ${esc((co.model && co.model.sha256) || "")}">${svg("flask")}Model ${esc((co.model && co.model.version) || "?")} · ${esc(((co.model && co.model.sha256) || "").slice(0, 8))}</span>`,
      index.synthetic ? `<span class="sv-chip" data-k="synthetic">Synthetic data</span>` : "",
    ].join("");
  }
  function current() { return V.select(index, { kind: st.kind, day: st.day, hazard: st.hazard, region: st.region, common: st.common }); }

  function tile(k, v, s, tone) { return `<div class="sv-tile"${tone ? ` data-tone="${tone}"` : ""}><div class="k">${esc(k)}</div><div class="v">${v}</div><div class="s">${s}</div></div>`; }
  function renderAnswer() {
    const sel = current();
    if (!sel.cohort) { $("svFinding").textContent = "Nothing to show for this selection."; $("svTiles").innerHTML = ""; $("svNote").textContent = ""; return; }
    const r = compute(sel), a = r.agg, n = r.n, few = a.event_dates < V.MIN_EVENT_DATES;
    $("svFinding").textContent = r.finding;
    const span = n.first ? `${V.fmtDay(n.first)} to ${V.fmtDay(n.last)}` : "none yet";
    const tiles = [
      tile("Scored days", String(n.scored), `${esc(span)}${sel.common ? " · days scored at both leads" : ""}`),
      tile("Storm days", String(a.event_dates), `days with an eligible report within 25 miles${a.n_dates ? ` (of ${a.n_dates})` : ""}`, a.event_dates < V.MIN_EVENT_DATES ? "warn" : ""),
      tile("Pending", String(n.pending), n.pending ? "window still open or report file missing · not counted" : "nothing waiting"),
      tile("Unavailable", String(n.unavailable + n.ineligible), [n.unavailable ? "not saved before its window" : "", n.ineligible ? `${n.ineligible} ineligible` : "", n.superseded ? `${n.superseded} superseded version${n.superseded === 1 ? "" : "s"} listed separately` : ""].filter(Boolean).join(" · ") + (n.unavailable + n.ineligible ? " · not scored" : n.superseded ? "" : "every run saved in time")),
      tile("Lean", r.leanV.key === "high" ? "Ran high" : r.leanV.key === "low" ? "Ran low" : r.leanV.key === "even" ? "No clear lean" : "Too early",
        `forecast ${V.pct(a.mean_forecast)} vs observed ${V.pct(a.observed_rate)} average${r.ratioCI ? ` · ratio ${V.num(a.ratio, 2)} (95%: ${V.ci(r.ratioCI, (x) => V.num(x, 2))})` : ""}`, r.leanV.key === "early" ? "warn" : ""),
      tile("vs climatology", a.bss == null || few ? "—" : V.signed(a.bss, 3), `Brier skill score${r.bssCI && !few ? ` · 95%: ${V.ci(r.bssCI, (x) => V.signed(x, 3))}` : ""} · ${esc(VERDICT_HOLD && r.skillV.key !== "early" ? HOLD_TEXT : r.skillV.text)}`, r.skillV.key === "early" ? "warn" : ""),
      ...r.comps.map((x) => tile(`vs ${x.meta.label}`, x.c && x.c.paired_dates && !few ? V.signed(-x.c.diff * 1000, 2) : "—",
        x.c && x.c.paired_dates ? `Brier difference ×1000 (above 0: this guidance had the lower Brier score) · ${x.c.paired_dates} paired days${few ? " · too few storm days to compare" : x.ci ? ` · 95%: ${V.ci([-x.ci[1] * 1000, -x.ci[0] * 1000], (v) => V.signed(v, 2))}` : ""}${x.meta.available_before_model ? "" : " · issued after this guidance, so it had more information"}` : "no matching days",
        x.verdict.key === "early" ? "warn" : "")),
    ];
    $("svTiles").innerHTML = tiles.join("");
    const notes = [];
    if (r.spcV && r.spcV.key === "split" && !few) notes.push(r.spcV.text);
    if (a.n_dates && a.n_dates < V.LOW_SAMPLE_DATES) notes.push(`Small sample: ${a.n_dates} scored days. Treat every number here as provisional.`);
    if (a.event_dates < V.MIN_EVENT_DATES && a.n_dates) notes.push(`Only ${a.event_dates} storm day${a.event_dates === 1 ? "" : "s"}: too few to judge lean or skill.`);
    if (sel.cohort.climatology && sel.cohort.climatology.same_event_definition === false) notes.push(`Climatology caveat: the reference rate does not use exactly the same event rule${sel.cohort.climatology.note ? ` (${sel.cohort.climatology.note})` : ""}, so skill against it is approximate.`);
    if (sel.cohort.kind === "replay") notes.push("Research replay: these cases were rerun after the fact. They are not forecasts anyone saw at the time.");
    if (sel.cohort.reports && /preliminary/.test(sel.cohort.reports.source || "")) notes.push("Scored against preliminary storm reports, which can still change. Scores will be redone when final NOAA data arrives.");
    $("svNote").className = "sv-note" + (notes.length && (a.n_dates < V.LOW_SAMPLE_DATES || a.event_dates < V.MIN_EVENT_DATES) ? " warn" : "");
    $("svNote").textContent = notes.join(" ");
  }

  function caseRow(c) {
    const rs = c.reports || {}, t = c.terms || {};
    const day = V.fmtDay(c.valid_start), cur = c.run_id === st.caseId;
    const reports = c.status !== "scored" ? "—" : `${rs.count ?? t.events ?? 0}${rs.unknown_magnitude ? ` <span class="sv-hide-sm">(${rs.unknown_magnitude} magnitude unknown)</span>` : ""}`;
    const score = c.status === "scored" && t.n_points ? V.num(t.brier_sum / t.n_points * 1000, 2) : "—";
    const label = c.detail ? `<button type="button" class="sv-open" data-case="${esc(c.run_id)}">${esc(day)}</button>` : esc(day);
    return `<tr${cur ? ' aria-current="true"' : ""}><td>${label}<div class="sr-caption sv-hide-sm">${esc(c.run_id)}</div></td><td><span class="sv-status" data-s="${esc(c.status)}">${esc(V.STATUS[c.status] || c.status)}</span>${c.reason ? `<div class="sr-caption">${esc(c.reason)}</div>` : ""}</td>
      <td class="num">${reports}</td><td class="num">${c.status === "scored" ? V.pct(c.max_forecast) : "—"}</td><td class="num sv-hide-sm">${score}</td></tr>`;
  }
  /* storm days, pending and unavailable days always show; quiet scored days fold away behind one button */
  function renderCases() {
    const sel = current(), all = (sel.cases || []).slice().sort((a, b) => b.valid_start.localeCompare(a.valid_start));
    const quiet = (c) => c.status === "scored" && !(c.terms && c.terms.events > 0) && c.run_id !== st.caseId;
    const nQuiet = all.filter(quiet).length, cs = st.showQuiet ? all : all.filter((c) => !quiet(c));
    $("svCasesCount").textContent = `${all.length} ${all.length === 1 ? "day" : "days"}${st.showQuiet || !nQuiet ? "" : `, showing storm days and days not yet scored`} · dates are the 12Z-to-12Z valid day · open a linked date to see its map`;
    $("svCases").innerHTML = `<thead><tr><th scope="col">Valid day</th><th scope="col">Status</th><th scope="col" class="num">Reports</th><th scope="col" class="num">Peak forecast</th><th scope="col" class="num sv-hide-sm">Brier ×1000</th></tr></thead><tbody>${cs.map(caseRow).join("") || '<tr><td colspan="5">No days match.</td></tr>'}</tbody>`;
    $("svCases").onclick = (e) => { const b = e.target.closest("[data-case]"); if (b) openCase(b.dataset.case, true); };
    const q = $("svQuiet"); q.hidden = !nQuiet; q.setAttribute("aria-expanded", String(!!st.showQuiet));
    q.textContent = st.showQuiet ? "HIDE QUIET DAYS" : `SHOW ${nQuiet} QUIET ${nQuiet === 1 ? "DAY" : "DAYS"} (NO REPORTS)`;
    q.onclick = () => { st.showQuiet = !st.showQuiet; renderCases(); };
  }

  /* ---------- weekly scorecard ---------- */
  function renderCoverage() {
    const rows = V.coverage(index), host = $("svCoverageTable"); if (!host) return;
    const date = (iso) => iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "";
    host.innerHTML = `<thead><tr><th scope="col">Product</th><th scope="col">Status</th><th scope="col" class="num">Scored days</th><th scope="col" class="num">Storm days</th><th scope="col" class="num">Pending</th><th scope="col" class="num">Not scored</th></tr></thead><tbody>` +
      rows.map((r) => {
        const name = `${esc(r.domainLabel)} · Day ${r.day} ${esc(V.HAZARD[r.hazard])}`;
        if (r.state !== "scored") return `<tr class="sv-cov-none"><th scope="row">${name}</th><td>NOT SCORED YET<br><span class="sv-cov-sub">not in the verification data</span></td><td class="num">—</td><td class="num">—</td><td class="num">—</td><td class="num">—</td></tr>`;
        const n = r.n, off = n.unavailable + n.ineligible + n.superseded;
        const link = urlFor({ kind: r.kind, day: r.day, hazard: r.hazard, region: r.region, common: undefined });
        return `<tr><th scope="row"><a href="${esc(link)}">${name}</a></th><td>SCORED${r.kind === "replay" ? " · research replay" : ""}<br><span class="sv-cov-sub">${date(n.first)} to ${date(n.last)}</span></td><td class="num">${n.scored}</td><td class="num">${n.event_dates}</td><td class="num">${n.pending}</td><td class="num">${off}</td></tr>`;
      }).join("") + "</tbody>";
    $("svCoverageNote").textContent = "Storm days: scored days with at least one eligible storm report within 25 miles. Pending: the window is still open or its report file is missing. Not scored: ineligible, unavailable or replaced runs. On the Severe page, the three six-product lower-48 replays (Apr 15, May 15 and Jun 15, 2024) carry no storm reports, so they are not scored here.";
  }
  function weekRows(region, end) {
    return index.cohorts.filter((c) => c.kind === "issued" && c.region === region && !c.sensitivity_of).sort((a, b) => a.day - b.day || ["wind", "hail", "tornado"].indexOf(a.hazard) - ["wind", "hail", "tornado"].indexOf(b.hazard)).map((co) => {
      const cs = V.week(co.cases, end), agg = V.aggregate(cs, []), n = V.counts(cs);
      return { co, agg, n, lean: V.lean(agg, V.bootstrap(cs, (a) => a.ratio)) };
    });
  }
  function weekTable(region, end) {
    const rows = weekRows(region, end);
    return `<thead><tr><th scope="col">Lead · hazard</th><th scope="col" class="num">Scored</th><th scope="col" class="num">Pending</th><th scope="col" class="num">Storm days</th><th scope="col" class="num">Forecast vs observed</th><th scope="col">Read</th></tr></thead><tbody>${rows.map((r) =>
      `<tr><td>Day ${r.co.day} ${esc(V.HAZARD[r.co.hazard])}</td><td class="num">${r.n.scored}</td><td class="num">${r.n.pending}</td><td class="num">${r.agg.event_dates}</td><td class="num">${V.pct(r.agg.mean_forecast)} / ${V.pct(r.agg.observed_rate)}</td><td>${esc(r.lean.key === "early" || r.lean.key === "none" ? "Too few storm days in one week to judge" : r.lean.text)}</td></tr>`).join("") || '<tr><td colspan="6">No issued runs for this region.</td></tr>'}</tbody>`;
  }
  function weekEnds() {
    const co = index.cohorts.filter((c) => c.kind === "issued" && c.region === st.region && !c.sensitivity_of);
    const last = V.latestValidDay(co.flatMap((c) => V.scored(c.cases)));
    if (!last) return [];
    const out = []; let t = Date.parse(last + "T12:00:00Z");
    for (let i = 0; i < 5; i++) { out.push(new Date(t).toISOString().slice(0, 10)); t -= 7 * 864e5; }
    return out;
  }
  function renderWeek() {
    const ends = weekEnds(), sel = $("svWeekEnd");
    if (!ends.length || !index.cohorts.some((c) => c.kind === "issued" && c.region === st.region)) { sel.innerHTML = ""; $("svWeek").innerHTML = "<tbody><tr><td>No issued runs for this region.</td></tr></tbody>"; $("svWeekBrief").hidden = true; return; }
    if (!ends.includes(st.weekEnd)) st.weekEnd = ends[0];
    sel.innerHTML = ends.map((e) => `<option value="${e}"${e === st.weekEnd ? " selected" : ""}>${esc(V.fmtDay(e + "T12:00:00Z"))} (valid days ${esc(V.fmtDay(new Date(Date.parse(e + "T12:00:00Z") - 6 * 864e5).toISOString()))} to ${esc(V.fmtDay(e + "T12:00:00Z"))})</option>`).join("");
    sel.onchange = () => { st.weekEnd = sel.value; renderWeek(); };
    $("svWeek").innerHTML = weekTable(st.region, st.weekEnd);
    const a = $("svWeekBrief"); a.hidden = false; a.href = urlFor({ view: "week", end: st.weekEnd, common: false });
  }

  /* ---------- details one click away ---------- */
  function relSvg(bins) {
    const W = 260, P = 34, inner = W - P - 10, maxP = Math.max(0.05, ...bins.map((b) => Math.max(b.mean_forecast || 0, b.observed_rate || 0))) * 1.1;
    const x = (v) => P + (v / maxP) * inner, y = (v) => W - P - (v / maxP) * inner;
    const pts = bins.filter((b) => b.n_points > 0 && b.mean_forecast != null && b.observed_rate != null);
    return `<svg viewBox="0 0 ${W} ${W}" role="img" aria-label="Reliability diagram: observed frequency against forecast probability">
      <rect x="${P}" y="10" width="${inner}" height="${inner}" fill="none" stroke="var(--line)"/>
      <line x1="${x(0)}" y1="${y(0)}" x2="${x(maxP)}" y2="${y(maxP)}" stroke="var(--muted)" stroke-dasharray="4 4"/>
      <polyline fill="none" stroke="var(--text)" stroke-width="2" points="${pts.map((b) => `${x(b.mean_forecast).toFixed(1)},${y(b.observed_rate).toFixed(1)}`).join(" ")}"/>
      ${pts.map((b) => `<circle cx="${x(b.mean_forecast).toFixed(1)}" cy="${y(b.observed_rate).toFixed(1)}" r="${b.n_dates < 3 ? 3 : 4}" fill="${b.n_dates < 3 ? "var(--panel)" : "var(--text)"}" stroke="var(--text)"/>`).join("")}
      <text x="${P + inner / 2}" y="${W - 6}" text-anchor="middle" font-size="10" fill="var(--muted)">Forecast probability (0 to ${V.pct(maxP, 0)})</text>
      <text x="10" y="${10 + inner / 2}" text-anchor="middle" font-size="10" fill="var(--muted)" transform="rotate(-90 10 ${10 + inner / 2})">Observed frequency</text></svg>`;
  }
  function renderMore() {
    const sel = current(), co = sel.cohort; if (!co) { $("svMoreBody").innerHTML = ""; return; }
    const r = compute(sel), a = r.agg, full = !sel.common;
    const rel = full && Array.isArray(co.reliability) && co.reliability.length ? `<div class="sv-rel">${relSvg(co.reliability)}<div class="sv-tablewrap"><table class="sv-table"><thead><tr><th scope="col">Forecast bin</th><th scope="col" class="num">Points</th><th scope="col" class="num">Days</th><th scope="col" class="num">Mean forecast</th><th scope="col" class="num">Observed</th></tr></thead><tbody>${co.reliability.map((b) => `<tr><td>${V.pct(b.lower)} to ${b.upper == null ? "100%" : V.pct(b.upper)}</td><td class="num">${b.n_points}</td><td class="num">${b.n_dates}</td><td class="num">${V.pct(b.mean_forecast)}</td><td class="num">${V.pct(b.observed_rate)}</td></tr>`).join("")}</tbody></table></div></div><p class="sr-caption">Points on the dashed line are perfectly reliable. Open circles: bins with forecasts on fewer than 3 days.</p>`
      : `<p>${full ? "Reliability bins are not in this data yet." : "Reliability is shown for the full cohort only. Clear “Only days scored at both leads” to see it."}</p>`;
    const comps = r.comps.map((x) => `<tr><td>${esc(x.meta.label)}</td><td class="num">${x.c.paired_dates}</td><td class="num">${V.num(x.c.brier_model * 1000, 3)}</td><td class="num">${V.num(x.c.brier_comparator * 1000, 3)}</td><td class="num">${V.signed(x.c.diff * 1000, 3)}</td><td class="num">${x.ci ? V.ci([x.ci[0] * 1000, x.ci[1] * 1000], (v) => V.signed(v, 3)) : "—"}</td><td>${x.meta.available_before_model ? "Before this guidance" : "After this guidance"}</td></tr>`).join("");
    const files = sel.cases.filter((c) => c.reports && c.reports.source_url).slice(0, 400);
    $("svMoreBody").innerHTML = `
      <h3>Reliability</h3>${rel}
      <h3>Metrics</h3>
      <div class="sv-tablewrap"><table class="sv-table"><tbody>
        <tr><th scope="row">Scored days · grid points scored</th><td class="num">${a.n_dates} · ${a.n_points.toLocaleString()}</td></tr>
        <tr><th scope="row">Brier score ×1000 (lower is better)</th><td class="num">${V.num(a.brier * 1000, 3)}</td></tr>
        <tr><th scope="row">Climatology Brier ×1000</th><td class="num">${V.num(a.brier_clim * 1000, 3)}</td></tr>
        <tr><th scope="row">Brier skill score vs climatology (95%)</th><td class="num">${V.signed(a.bss, 3)} (${V.ci(r.bssCI, (x) => V.signed(x, 3))})</td></tr>
        <tr><th scope="row">Mean forecast · observed frequency</th><td class="num">${V.pct(a.mean_forecast)} · ${V.pct(a.observed_rate)}</td></tr>
        <tr><th scope="row">Forecast total ÷ events (95%)</th><td class="num">${V.num(a.ratio, 2)} (${V.ci(r.ratioCI, (x) => V.num(x, 2))})</td></tr>
      </tbody></table></div>
      ${comps ? `<div class="sv-tablewrap" style="margin-top:12px"><table class="sv-table"><thead><tr><th scope="col">Comparator</th><th scope="col" class="num">Paired days</th><th scope="col" class="num">This guidance ×1000</th><th scope="col" class="num">Comparator ×1000</th><th scope="col" class="num">Difference</th><th scope="col" class="num">95%</th><th scope="col">Issued</th></tr></thead><tbody>${comps}</tbody></table></div><p class="sr-caption">Difference is this guidance's Brier score minus the comparator's on the same days and points: below zero means this guidance scored better.</p>` : ""}
      <p class="sr-caption">Intervals: ${r.engineCI ? "from the scoring engine (paired whole-day bootstrap)" : "recomputed on this page from per-day totals for this selection (seeded whole-day bootstrap, 1,000 draws); they can differ slightly from the engine's"}.</p>
      ${sensHtml(sel)}
      <h3>Sources and provenance</h3>
      <ul>
        <li>Cohort <span class="sv-mono">${esc(co.id)}</span> · ${esc(V.KIND[co.kind].label)} · product set <span class="sv-mono">${esc(co.product_set)}</span></li>
        <li>Model ${esc(co.model.version)} · <span class="sv-mono">${esc(co.model.sha256)}</span></li>
        <li>Reports: ${esc((V.REPORTS[co.reports.source] || {}).label || co.reports.source)} · ${esc(co.reports.window || "12Z-12Z")} · within ${esc(String(co.reports.radius_mi || 25))} miles · rule: ${esc(co.reports.event_rule)}</li>
        ${co.rules_version ? `<li>Rules ${esc(co.rules_version)}${index.rules && index.rules[co.rules_version] ? `: ${esc(index.rules[co.rules_version].summary || "")}` : ""}</li>` : ""}
        ${co.climatology ? `<li>Climatology ${V.pct(co.climatology.value)} · ${esc(co.climatology.source || "")}${co.climatology.same_event_definition === false ? " · not the same event rule" : ""}</li>` : ""}
        <li>Scorer ${esc(index.scorer.version)}${index.scorer.commit ? ` · commit <span class="sv-mono">${esc(index.scorer.commit)}</span>` : ""} · data generated ${esc(V.fmtTime(index.generated_at))}${index.preliminary ? " · preliminary" : ""}</li>
        <li>${files.length} report file${files.length === 1 ? "" : "s"} recorded with their checksums (open a case for its file).</li>
      </ul>
      <h3>Methods</h3>
      <ul>
        <li><b>Saved as issued.</b> A run counts only if it was published before its 24-hour valid window (12Z to 12Z) began. The map in each case is drawn from the original saved file, checked against its recorded checksum.</li>
        <li><b>Eligible reports.</b> A grid point is an event when an eligible report falls within 25 miles of it during the window. Reports with unknown magnitude are counted or excluded by the stated rule and shown separately.</li>
        <li><b>Pending is never zero.</b> Days whose window is open, or whose report file is missing, stay pending and out of every total.</li>
        <li><b>Scores.</b> Brier score over grid points; skill against climatology; comparators only on days and points where both exist. 95% intervals come from resampling whole days (${"1000"} draws).</li>
        <li><b>Lean.</b> Total forecast probability divided by reported events. With fewer than ${V.MIN_EVENT_DATES} storm days the page says it is too early to judge.</li>
      </ul>`;
  }

  /* the engine's sensitivity line (e.g. the earlier numeric-speed-only wind rule), on the same days */
  function sensHtml(sel) {
    const sc = V.sensitivity(index, sel.cohort); if (!sc) return "";
    const days = new Set(V.scored(sel.cases).map((c) => c.valid_start)), cs = sc.cases.filter((c) => days.has(c.valid_start));
    const a = V.aggregate(cs, []), b = V.aggregate(sel.cases, []);
    const rule = (index.rules && index.rules[sc.rules_version] && index.rules[sc.rules_version].summary) || sc.rules_version;
    return `<h3>Sensitivity: ${esc(sc.rules_version)}</h3><p>With the earlier rule (${esc(rule)}), on the same ${a.n_dates} days: skill against climatology ${V.signed(a.bss, 3)} (this rule ${V.signed(b.bss, 3)}), ${a.events.toLocaleString()} event points (this rule ${b.events.toLocaleString()}). Shown for comparison only; the main scores use ${esc(sel.cohort.rules_version || "the current rules")}.</p>`;
  }

  /* ---------- case view and map ---------- */
  function closeCase() { $("svCase").hidden = true; destroyMap("main"); }
  async function openCase(id, scroll) {
    const sel = current(), c = (sel.cohort && sel.cohort.cases || []).find((x) => x.run_id === id);
    if (!c) { st.caseId = null; syncUrl(); return; }
    st.caseId = id; renderCases(); syncUrl();
    const box = $("svCase"); box.hidden = false;
    $("svCaseT").textContent = `${V.fmtDay(c.valid_start)} · Day ${st.day} ${V.HAZARD[st.hazard]}`;
    $("svCaseBody").innerHTML = '<p class="msg">Loading the saved forecast…</p>';
    if (scroll) box.scrollIntoView({ behavior: "smooth", block: "start" });
    const out = await caseContent(sel.cohort, c, "main");
    $("svCaseBody").innerHTML = out.html; out.after();
  }
  async function caseContent(co, c, slot) {
    if (!c.detail) return { html: `<p>No map is available for this day${c.status === "scored" ? "" : ` (${esc(V.STATUS[c.status])})`}.</p>`, after() {} };
    let d;
    try { d = (await verified(feedUrl(c.detail))).json; } catch (e) { return { html: `<p role="alert">Couldn't load this case (${esc(e.message)}).</p>`, after() {} }; }
    let issued = null, grid = null, why = "";
    const ref = d.forecast_ref || {}, at = (u) => (u ? (u.rel ? feedUrl(u.rel) : u.abs) : null);
    const fu = at(V.forecastUrl(ref, { synthetic: !!index.synthetic })), gu = at(V.forecastUrl(ref, { synthetic: !!index.synthetic, which: "grid" }));
    if (!fu || !gu) why = "This case doesn't name a saved file this page can open.";
    else try {
      const [f, g] = await Promise.all([verified(fu, ref.sha256), verified(gu, ref.grid_sha256)]);
      if (f.check === "mismatch" || g.check === "mismatch") why = "The saved file doesn't match its recorded checksum, so its map is not shown.";
      else {
        const field = ref.converted ? "probabilities.wind" : `probabilities.${co.hazard}`;
        issued = { values: pick(f.json, field), check: f.check === "ok" && g.check === "ok" ? "ok" : "unchecked", maxEdge: ref.max_edge_km || 25 };
        grid = g.json.coordinates;
        if (!Array.isArray(issued.values) || !Array.isArray(grid) || issued.values.length !== grid.length) { why = "The saved file and its grid don't line up, so its map is not shown."; issued = null; }
      }
    } catch (e) { why = `Couldn't load the saved forecast file (${e.message}).`; }
    const rs = V.reportSummary(d), notCounted = (d.reports || []).filter((r) => r.in_window !== false && V.inWindow(r.time, d.valid_start, d.valid_end) && r.counts_as_event === false), lead = V.leadHours(d.published, d.valid_start), t = c.terms || {};
    const html = `
      <dl class="sv-case-meta">
        <div><dt>Valid window</dt><dd>${esc(V.fmtWindow(d.valid_start, d.valid_end))}</dd></div>
        <div><dt>What it said, and when</dt><dd>${d.published ? `Published ${esc(V.fmtTime(d.published))}${lead != null ? `, ${lead >= 1 ? `${Math.round(lead)} hours` : `${Math.round(lead * 60)} minutes`} before the window` : ""}` : "Research replay (not published at the time)"} · peak ${V.pct(c.max_forecast)}</dd></div>
        <div><dt>Reports in the window</dt><dd>${rs.in_window} (${rs.known} known magnitude, ${rs.unknown} unknown)${notCounted.length ? ` · ${notCounted.length} not counted as an event (${esc([...new Set(notCounted.map((r) => r.why).filter(Boolean))].join("; ") || "by the rule")})` : ""}${rs.outside ? ` · ${rs.outside} outside the window, not paired` : ""}</dd></div>
        <div><dt>Day score</dt><dd>${c.status === "scored" && t.n_points ? `Brier ×1000 ${V.num(t.brier_sum / t.n_points * 1000, 2)} vs climatology ${V.num(t.brier_clim_sum / t.n_points * 1000, 2)} · ${t.events} of ${t.n_points.toLocaleString()} points had a report within 25 miles` : esc(V.STATUS[c.status])}</dd></div>
        <div><dt>Source</dt><dd><span class="sv-mono">${esc(d.run_id)}</span> · model ${esc(co.model.version)} · ${issued ? (issued.check === "ok" ? "file checksum verified" : "checksum not checked in this browser") : "file not shown"}${c.reports && c.reports.source_url ? ` · <a href="${esc(c.reports.source_url)}" rel="noopener" target="_blank">report file</a>` : ""}</dd></div>
      </dl>
      <div class="sv-map" id="svMap-${slot}" role="region" aria-label="Saved forecast and time-matched storm reports"></div>
      ${legendHtml()}
      <div class="sv-keys"><span><i class="dot filled"></i>Report, magnitude known</span><span><i class="dot"></i>Report, magnitude unknown</span>${notCounted.length ? '<span><i class="dot dim"></i>Report not counted by the rule</span>' : ""}<span>Shaded: chance of a report within 25 miles, as issued</span>
        ${(d.spc_outlooks || []).map((o) => `<label class="sv-check"><input type="checkbox" data-spc="${esc(o.id)}"> <span>SPC outlook issued ${esc(V.fmtTime(o.issued_at))} (dashed lines)</span></label>`).join("")}</div>
      ${reportTable(d)}
      ${slot === "main" ? `<div class="sv-actions"><a class="btn sm" href="${esc(urlFor({ case: c.run_id, view: "brief", common: false }))}">OPEN SHAREABLE BRIEF</a><button type="button" class="btn ghost sm" data-copy="${esc(new URL(urlFor({ case: c.run_id, view: "brief", common: false }), location.href).href)}">COPY BRIEF LINK</button></div>` : ""}`;
    return { html, d, rs, after: () => { bindCopy(); drawMap(slot, issued, grid, d, why).then(() => bindSpc(slot, d)); } };
  }
  /* every report row for the case: in-window first, then the ones outside it */
  function reportTable(d) {
    const R = (d.reports || []).map((r) => ({ ...r, inw: r.in_window !== false && V.inWindow(r.time, d.valid_start, d.valid_end) })).sort((x, y) => (y.inw - x.inw) || x.time.localeCompare(y.time));
    if (!R.length) return "";
    const mag = (r) => (r.magnitude_known && r.magnitude != null ? `${r.magnitude}${r.magnitude_unit ? ` ${esc(r.magnitude_unit)}` : r.hazard === "hail" ? " in" : r.hazard === "wind" ? " kt" : ""}` : "unknown");
    return `<details class="sv-more sv-reports"><summary>Reports for this case (${R.length})</summary><div class="sv-tablewrap"><table class="sv-table"><thead><tr><th scope="col">Time (ET)</th><th scope="col">Where</th><th scope="col">Magnitude</th><th scope="col">Counts?</th></tr></thead><tbody>${R.map((r) =>
      `<tr><td>${esc(V.fmtTime(r.time))}</td><td>${esc(r.location || `${r.lat.toFixed(2)}, ${r.lon.toFixed(2)}`)}</td><td>${mag(r)}</td><td>${!r.inw ? "No: outside the window" : r.counts_as_event === false ? `No${r.why ? `: ${esc(r.why)}` : ""}` : "Yes"}</td></tr>`).join("")}</tbody></table></div></details>`;
  }
  function legendHtml() {
    if (!C) return "";
    return `<div class="sv-legend" aria-label="Probability color scale">${C.BANDS.map(([, color, label]) => `<span><i style="background:${color}"></i>${esc(label)}</span>`).join("")}</div>`;
  }
  function bindCopy() {
    for (const b of document.querySelectorAll("[data-copy]")) b.onclick = async () => {
      try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = "LINK COPIED"; } catch (e) { b.textContent = "COPY FAILED"; }
      setTimeout(() => { b.textContent = b.dataset.label || "COPY BRIEF LINK"; }, 1800);
    };
  }

  const maps = {};
  function destroyMap(slot) { if (maps[slot]) { try { maps[slot].remove(); } catch (e) { /* already gone */ } delete maps[slot]; } }
  let shapes = null;
  async function baseShapes() {
    if (shapes) return shapes;
    const [states, lakes] = await Promise.all(["assets/severe-research/states.json", "assets/severe-research/lakes.json"].map((u) => fetch(u).then((r) => (r.ok ? r.json() : null)).catch(() => null)));
    return (shapes = { states, lakes });
  }
  const empty = () => ({ type: "FeatureCollection", features: [] });
  async function drawMap(slot, issued, grid, d, why) {
    destroyMap(slot);
    const el = $(`svMap-${slot}`); if (!el) return;
    const note = (msg) => { const n = document.createElement("div"); n.className = "sv-mapstate"; n.setAttribute("role", "status"); n.textContent = msg; el.appendChild(n); };
    if (!window.maplibregl) return note("The map library didn't load.");
    const light = document.documentElement.dataset.theme !== "dark";
    const P = { bg: light ? "#f4f5f2" : "#151a22", line: light ? "#3d4450" : "#c9d0da", water: light ? "#e2ebf5" : "#192b3b", mark: light ? "#111418" : "#f1f4f8", halo: light ? "#ffffff" : "#0b0f14" };
    const base = await baseShapes();
    let map;
    try {
      map = new maplibregl.Map({ container: el, center: [-87.5, 37.5], zoom: 3.6, minZoom: 2, maxZoom: 9, renderWorldCopies: false, dragRotate: false, pitchWithRotate: false, attributionControl: false,
        style: { version: 8, glyphs: new URL("assets/maps/fonts/open-sans-v1/{fontstack}/{range}.pbf", location.href).href.replace(/%7B/g, "{").replace(/%7D/g, "}"), sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": P.bg } }] } });
    } catch (e) { return note("This browser couldn't start the map (WebGL unavailable)."); }
    maps[slot] = map;
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
    map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: "National Severe research · NOAA SPC reports · US Census / us-atlas · Natural Earth" }), "bottom-left");
    await new Promise((res) => map.on("load", res));
    let bands = empty();
    if (issued && grid && C && Array.isArray(issued.values)) {
      try { const K = C; bands = K.contours(K.mesh(grid, { maxEdgeKm: issued.maxEdge }), issued.values); } catch (e) { why = why || `Couldn't draw the saved forecast (${e.message}).`; }
    }
    const reports = (d.reports || []).filter((r) => r.in_window !== false && V.inWindow(r.time, d.valid_start, d.valid_end) && Number.isFinite(r.lat) && Number.isFinite(r.lon));
    map.addSource("bands", { type: "geojson", data: bands });
    map.addLayer({ id: "bands", type: "fill", source: "bands", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.78, "fill-antialias": false } });
    if (base.lakes) { map.addSource("lakes", { type: "geojson", data: base.lakes }); map.addLayer({ id: "lakes", type: "fill", source: "lakes", paint: { "fill-color": P.water } }); }
    if (base.states) { map.addSource("states", { type: "geojson", data: base.states }); map.addLayer({ id: "states", type: "line", source: "states", paint: { "line-color": P.line, "line-width": 0.8, "line-opacity": 0.85 } }); }
    map.addSource("reports", { type: "geojson", data: { type: "FeatureCollection", features: reports.map((r) => ({ type: "Feature", geometry: { type: "Point", coordinates: [r.lon, r.lat] }, properties: { known: !!r.magnitude_known, counts: r.counts_as_event !== false } })) } });
    map.addLayer({ id: "reports", type: "circle", source: "reports", paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 3, 3.5, 8, 6], "circle-color": ["case", ["get", "known"], P.mark, P.halo], "circle-stroke-color": ["case", ["get", "known"], P.halo, P.mark], "circle-stroke-width": 1.6, "circle-opacity": ["case", ["get", "counts"], 1, 0.35], "circle-stroke-opacity": ["case", ["get", "counts"], 1, 0.45] } });
    map.addSource("spc", { type: "geojson", data: empty() });
    map.addLayer({ id: "spc", type: "line", source: "spc", paint: { "line-color": P.mark, "line-width": 1.4, "line-dasharray": [3, 2] } }, "reports");
    map.addLayer({ id: "spc-label", type: "symbol", source: "spc", layout: { "symbol-placement": "line", "text-field": ["concat", ["to-string", ["get", "DN"]], "%"], "text-size": 11, "text-font": ["Open Sans Semibold"] }, paint: { "text-color": P.mark, "text-halo-color": P.halo, "text-halo-width": 1.4 } }, "reports");
    /* fit to the reports and the 2%+ bands; a loop, since a real grid gives far too many vertices to spread */
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const add = (x, y) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
    for (const r of reports) add(r.lon, r.lat);
    for (const f of bands.features) if (f.properties.threshold >= 0.02) for (const poly of f.geometry.coordinates) for (const ring of poly) for (const p of ring) add(p[0], p[1]);
    if (x0 <= x1) map.fitBounds([[x0 - 1, y0 - 1], [x1 + 1, y1 + 1]], { padding: 24, maxZoom: 6.5, duration: 0 });
    else map.fitBounds([[-100, 30], [-75, 45]], { padding: 16, duration: 0 });
    el.dataset.ready = "true"; el.dataset.bands = String(bands.features.filter((f) => f.geometry.coordinates.length).length); el.dataset.reports = String(reports.length);
    if (why) note(why); else if (!reports.length) note("No eligible reports in this window.");
  }

  function bindSpc(slot, d) {
    const map = maps[slot]; if (!map) return;
    const boxes = [...document.querySelectorAll(`#svMap-${slot} ~ .sv-keys [data-spc]`)];
    const cache = {};
    const geo = async (o) => {
      if (o.geojson) return o.geojson;
      if (cache[o.id]) return cache[o.id];
      if (!/^[\w./-]+$/.test(o.path || "") || o.path.includes("..")) throw Error("no usable outlook file");
      const f = await verified(feedUrl(o.path), o.sha256);
      if (f.check === "mismatch") throw Error("the outlook file doesn't match its recorded checksum");
      return (cache[o.id] = f.json);
    };
    const update = async () => {
      const on = boxes.filter((b) => b.checked).map((b) => b.dataset.spc), el = $(`svMap-${slot}`);
      let feats = [];
      try { for (const o of (d.spc_outlooks || []).filter((x) => on.includes(x.id))) feats = feats.concat(((await geo(o)).features || []).map((f) => ({ ...f, properties: { ...f.properties, src: o.id } }))); el.dataset.spcError = ""; }
      catch (e) { el.dataset.spcError = e.message; for (const b of boxes) b.checked = false; feats = []; const n = el.querySelector(".sv-mapstate") || el.appendChild(Object.assign(document.createElement("div"), { className: "sv-mapstate" })); n.setAttribute("role", "status"); n.textContent = `SPC outlook not shown: ${e.message}.`; }
      if (map.getSource("spc")) map.getSource("spc").setData({ type: "FeatureCollection", features: feats });
      el.dataset.spc = String(feats.length);
    };
    for (const b of boxes) b.onchange = () => { for (const x of boxes) if (x !== b && b.checked) x.checked = false; update(); };
  }

  /* ---------- brief views ---------- */
  function stamp() { return `Brief made ${esc(V.fmtTime(new Date().toISOString()))} from verification data generated ${esc(V.fmtTime(index.generated_at))}${index.synthetic ? " · SYNTHETIC TEST DATA" : ""}.`; }
  async function renderBrief() {
    const sel = V.select(index, { kind: st.kind, day: st.day, hazard: st.hazard, region: st.region, common: false });
    const c = sel.cohort && sel.cohort.cases.find((x) => x.run_id === st.caseId);
    const region = (index.regions.find((r) => r.id === st.region) || {}).label || st.region;
    $("svBriefKicker").textContent = `Case brief · ${V.KIND[st.kind].label}`;
    if (!c) { $("svBriefT").textContent = "Case not found"; $("svBriefBody").innerHTML = `<p>This brief link doesn't match a saved case. <a href="${esc(urlFor({ common: false }))}">Open Severe verification</a>.</p>`; return; }
    $("svBriefT").textContent = `${V.fmtDay(c.valid_start)} · Day ${st.day} ${V.HAZARD[st.hazard]} · ${region}`;
    document.title = `${$("svBriefT").textContent} · Case brief`;
    const out = await caseContent(sel.cohort, c, "brief");
    const r = compute({ cohort: sel.cohort, cases: sel.cohort.cases });
    $("svBriefBody").innerHTML = `${out.html}
      <p class="sv-note">In context: ${esc(r.finding)}</p>
      <div class="sv-actions noprint"><button type="button" class="btn sm" onclick="window.print()">PRINT OR SAVE PDF</button><button type="button" class="btn ghost sm" data-copy="${esc(location.href)}" data-label="COPY LINK">COPY LINK</button><a class="btn ghost sm" href="${esc(urlFor({ case: c.run_id, common: false }))}">OPEN FULL VERIFICATION</a></div>
      <p class="sv-brief-foot">${stamp()} ${esc(V.KIND[st.kind].note)} ${esc((V.REPORTS[sel.cohort.reports.source] || {}).note || "")}</p>`;
    out.after();
  }
  function renderWeekBrief() {
    const region = (index.regions.find((r) => r.id === st.region) || {}).label || st.region;
    const ends = weekEnds(); if (!ends.includes(st.weekEnd)) st.weekEnd = ends[0];
    $("svBriefKicker").textContent = "Weekly regional scorecard · Issued runs";
    if (!st.weekEnd) { $("svBriefT").textContent = "No scored week yet"; $("svBriefBody").innerHTML = "<p>No issued runs are scored for this region yet.</p>"; return; }
    const s = Date.parse(st.weekEnd + "T12:00:00Z") - 6 * 864e5;
    $("svBriefT").textContent = `${region} · valid days ${V.fmtDay(new Date(s).toISOString())} to ${V.fmtDay(st.weekEnd + "T12:00:00Z")}`;
    document.title = `${$("svBriefT").textContent} · Weekly scorecard`;
    $("svBriefBody").innerHTML = `<div class="sv-tablewrap"><table class="sv-table">${weekTable(st.region, st.weekEnd)}</table></div>
      <p class="sv-note">One week is a small sample: read it with the longer record on the full page. Pending days are waiting for their window to close or for report files, and are not counted.</p>
      <div class="sv-actions noprint"><button type="button" class="btn sm" onclick="window.print()">PRINT OR SAVE PDF</button><button type="button" class="btn ghost sm" data-copy="${esc(location.href)}" data-label="COPY LINK">COPY LINK</button><a class="btn ghost sm" href="${esc(urlFor({ common: false }))}">OPEN FULL VERIFICATION</a></div>
      <p class="sv-brief-foot">${stamp()} Scored against preliminary storm reports where marked; scores are redone when final NOAA data arrives.</p>`;
    bindCopy();
  }

  /* redraw maps in the new palette when the theme changes */
  new MutationObserver(() => { if (VIEW === "brief" && st.caseId) renderBrief(); else if (VIEW === "full" && st.caseId && !$("svCase").hidden) openCase(st.caseId, false); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  window.__severeVerify = { state: st, get index() { return index; } };
  load();
})();
