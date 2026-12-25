/* Event Manager beta: decision first. The weather takeaway leads; the schedule (setup → gates → event →
   teardown) is the graphic, with the affected window marked; the map and detail sit below.
   Opens on a sample event with no account or calendar; edits stay in this browser.
   Calculations: BetaStory over the Model Blend data, recipe and Core.event phase windows. */
(function () {
  "use strict";
  const O = window.Ops, C = O.Core, S = window.BetaStory, U = window.BetaUI, $ = O.$, esc = O.esc, H = 3600e3;
  const { fmt, vt, st, deg, inch, mph, fin } = U;
  const BUI = window.EventBriefingUI;
  const E = window.EventStore, UP = window.BetaUpcoming, SEEN = "beta_event_seen_v1";
  const Q = new URLSearchParams(location.search);
  E.migrate(); // the earlier single saved event becomes the first item in Upcoming events
  /* ?ev=<id> opens an event from Upcoming (and survives a refresh); otherwise the last one opened */
  const storedOk = (id) => { const x = id ? E.getEvent(id) : null; return x && (!C.event.validate(x).length || !fin(x.loc.lat)) ? x : null; };
  /* a link can carry a whole event (?e=…) or just a city (?lat=&lon=&name=&tz=) for a sample there */
  const linkEvent = Q.get("e") ? S.eventFromParam(Q.get("e"), C) : null;
  const linkCity = (() => { const lat = parseFloat(Q.get("lat")), lon = parseFloat(Q.get("lon")); return fin(lat) && fin(lon) ? { name: Q.get("name") || `${lat.toFixed(3)}, ${lon.toFixed(3)}`, lat, lon, tz: Q.get("tz") || null } : null; })();
  /* ?sample=wedding or ?sample=festival opens that sample (dated from today) instead of the concert sample */
  const sampleKind = Object.prototype.hasOwnProperty.call(S.SAMPLES, Q.get("sample") || "") ? Q.get("sample") : null;
  const sampleAt = (city) => sampleKind ? S.SAMPLES[sampleKind].make(C, Date.now(), (city && city.tz) || "America/New_York", city || null)
    : S.sampleEvent(C, Date.now(), (city && city.tz) || "America/New_York", 1, city || null);
  let retried = false;
  let lastView = null, chartController = null, dashController = null, updatedMs = null, lastHourly = null, hourlyJumped = false;
  /* a local event address (?ev=…) opened in a browser that doesn't have that event: say so; never show another event */
  let missingId = Q.get("ev") && !storedOk(Q.get("ev")) && !linkEvent ? Q.get("ev") : null;
  let ev = storedOk(Q.get("ev")) || linkEvent || (linkCity || missingId || sampleKind ? null : storedOk(E.last())) || null, tzFromPick = false, pickSeq = 0, gen = 0, lastRes = null, bus = null, pendingCity = linkCity;
  if (!ev) ev = sampleAt(linkCity && linkCity.tz ? linkCity : null);
  /* multi-day events (EventDays): "plan" is the planner's whole event (what is saved, edited and shared); "ev" is what the
     briefing covers: the selected day's scheduled time for a multi-day event, otherwise the event itself, unchanged */
  const DY = window.EventDays;
  let plan = ev, dayPick = /^(\d{4}-\d{2}-\d{2}|all)$/.test(Q.get("day") || "") ? Q.get("day") : null, dayList = [];
  function applyDay(now = Date.now()) {
    dayList = DY ? DY.days(C, plan) : [];
    if (dayList.length < 2) { ev = plan; return; }
    if (dayPick === "all") { ev = plan; return; } // All days: the whole-event briefing and printout, as before
    if (!dayPick || !dayList.some((d) => d.date === dayPick)) dayPick = DY.defaultDay(dayList, now);
    ev = DY.dayEvent(C, plan, dayPick);
  }
  /* header "Overview": a real event (opened from a shared link or saved here) opens Overview at its venue; a sample keeps
     Overview's own point (a sample opened from a city link is already at that city) */
  const overviewHref = () => { if (isSample()) return O.shareUrl("index.html"); const u = new URL("index.html", location.href);
    u.search = new URLSearchParams({ lat: plan.loc.lat, lon: plan.loc.lon, name: plan.loc.name }).toString(); return u.toString(); };
  const syncOverview = () => { const a = document.querySelector(".bx-head-in > a.bx-btn:last-child"); if (a) a.href = overviewHref(); };
  const setPlan = (x) => { plan = x; applyDay(); syncOverview(); };
  applyDay();
  const isSample = () => !!plan.sample, isStored = () => !!(plan.id && E.getEvent(plan.id));
  /* a saved event opened again in a later session (approximate, per browser) */
  if (!linkEvent && !linkCity && !isSample()) { const last = O.store.get(SEEN, null); let sess = null; try { sess = sessionStorage.getItem("beta_sess_seen"); sessionStorage.setItem("beta_sess_seen", "1"); } catch (e) { /* no storage */ }
    if (last && !sess) U.track("event_revisited"); }
  const link = () => { const u = new URL(location.href); u.hash = ""; u.search = isSample() ? new URLSearchParams(plan.sampleKind && plan.loc.name === S.SAMPLES[plan.sampleKind].venue.name ? { sample: plan.sampleKind }
    : { ...(plan.sampleKind ? { sample: plan.sampleKind } : {}), lat: plan.loc.lat, lon: plan.loc.lon, name: plan.loc.name, tz: plan.tz }) : new URLSearchParams({ e: S.eventToParam(plan) });
    if (ev.day) u.searchParams.set("day", ev.day.date); else if (dayList.length > 1 && dayPick === "all") u.searchParams.set("day", "all"); // a multi-day event opens on the day being looked at
    const x = !isSample() && window.EventThreats && window.EventThreats.shareParams ? window.EventThreats.shareParams(plan) : null; if (x) Object.entries(x).forEach(([k, v]) => u.searchParams.set(k, v)); // weather threats: airports travel beside the event, never inside e
    return u.toString(); };
  /* Print / PDF sits in the toolbar with the other page controls (before Feedback); live once a briefing is ready */
  const PRINT_ICON = '<svg class="bx-ico" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 6V1.5h8V6M4 12H2.5A1 1 0 0 1 1.5 11V7a1 1 0 0 1 1-1h11a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H12M4 9.5h8v5H4z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>';
  const ASK_ICON = '<svg class="bx-ico" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M6.2 6.2a1.9 1.9 0 1 1 2.6 1.8c-.5.2-.8.6-.8 1.1v.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="8" cy="11.6" r=".9" fill="currentColor"/></svg>';
  const head = U.header({ audience: "Event", other: { self: "event-beta.html", href: overviewHref(), label: "Overview" }, ctx: `<div id="picker" class="bx-ctx" style="flex:1 1 auto"></div>`,
    actions: `<button class="bx-btn bx-ask" type="button" id="askTop" aria-expanded="false" aria-controls="askPanel" aria-label="Ask about this event's weather" title="Ask about this event's weather">${ASK_ICON}<span>Ask</span></button><button class="bx-btn bx-print" type="button" id="printTop" disabled title="Available once the briefing loads">${PRINT_ICON}<span>Print / PDF</span></button>` });
  document.title = "Event Manager · Forecast Ops";
  const picker = U.placePicker($("picker"), { current: { name: ev.loc.name }, link, label: "Venue city",
    async onPick(p) { const my = ++pickSeq; const tz = p.tz || await O.zoneFor(p.lat, p.lon).catch(() => null); if (my !== pickSeq) return; // a later pick wins, even over a slow time-zone lookup
      /* no time zone (lookup failed): still switch city, and take the zone from that city's forecast response */
      if (!tz) { U.track("city_selected", { market: S.market(p.lat, p.lon).tuned ? "cincinnati" : "elsewhere" }); if (isSample()) pendingCity = { ...p, tz: null }; else { setPlan({ ...plan, loc: { name: p.name, lat: p.lat, lon: p.lon } }); tzFromPick = true; } return run(); }
      U.track("city_selected", { market: S.market(p.lat, p.lon).tuned ? "cincinnati" : "elsewhere" });
      if (isSample()) setPlan(sampleAt({ ...p, tz })); else setPlan({ ...plan, loc: { name: p.name, lat: p.lat, lon: p.lon }, tz });
      run(); } });
  head.onRefresh(() => run());
  /* on a phone the toolbar shows Print and Feedback as icons: keep their names for screen readers and a tooltip */
  const fbName = () => { const f = document.getElementById("bxFeedback"); if (f && !f.title) { f.title = "Feedback"; f.setAttribute("aria-label", "Feedback"); } };
  fbName(); addEventListener("load", fbName); setTimeout(fbName, 1500);
  { const pc = $("picker").querySelector(".bx-ppcopy"); if (pc) pc.title = "Copy a link to this event (also under Share)"; }
  /* first visit: the sample briefing says what it is and offers a blank event of the planner's own */
  $("addOwnBtn").addEventListener("click", () => UP.editEvent(null, { title: "Add event", onSaved: (rec) => { setPlan(rec); E.setLast(rec.id); O.store.set(SEEN, Date.now()); history.replaceState(null, "", `?ev=${encodeURIComponent(rec.id)}`); upCount(); run(); } }));
  $("editBtn").addEventListener("click", () => UP.editEvent(plan, { title: isStored() ? "Edit event" : "Save as your event", onSaved: (rec) => { setPlan(rec); E.setLast(rec.id); O.store.set(SEEN, Date.now()); history.replaceState(null, "", `?ev=${encodeURIComponent(rec.id)}`); upCount(); run(); } }));
  $("resetBtn").addEventListener("click", () => { E.setLast(null); history.replaceState(null, "", location.pathname); dayPick = null; setPlan(sampleAt(null));
    if (missingId) { missingId = null; delete document.body.dataset.missing; const pc = $("picker").querySelector(".bx-ppcopy"); if (pc) pc.hidden = false; $("editBtn").hidden = false; $("shareMenu").hidden = false; $("resetBtn").textContent = "Use sample event"; $("secDetails") && ($("secDetails").hidden = false); briefStarted = true; }
    run(); });
  /* two views on one page: the briefing (main screen) and Upcoming events (#upcoming) */
  let briefStarted = false;
  function upCount() { const n = E.events().length; $("upLink").textContent = n ? `Upcoming events (${n})` : "Upcoming events"; }
  function view() {
    const up = location.hash === "#upcoming"; document.body.dataset.view = up ? "upcoming" : "brief"; $("briefView").hidden = up; $("upView").hidden = !up;
    if (up) { U.track("upcoming_opened"); UP.render($("upView"), { onOpen: (id) => { location.href = `${location.pathname}?ev=${encodeURIComponent(id)}`; } }); window.scrollTo(0, 0); }
    else { upCount(); if (missingId) { notSaved(); return; } if (!briefStarted) { briefStarted = true; run(); } }
  }
  function notSaved() {
    document.body.dataset.missing = "1"; document.body.dataset.readiness = "missing";
    $("sampleTag").hidden = true; $("editBtn").hidden = true; $("shareMenu").hidden = true; $("resetBtn").hidden = false; $("resetBtn").textContent = "Open the sample event instead";
    $("evName").textContent = "Event not found"; $("evVenue").textContent = ""; $("evWhen").textContent = "";
    $("decision").textContent = "This event isn’t saved in this browser";
    $("keys").innerHTML = ""; picker.setCurrent({ name: "No event open" }); const pc = $("picker").querySelector(".bx-ppcopy"); if (pc) pc.hidden = true;
    $("coverage").className = "bx-pending ev-missing"; $("coverage").hidden = false;
    $("coverage").innerHTML = `<p>Saved events live only in the browser where they were saved, so this address doesn't open them anywhere else.</p>
      <p class="bx-note">Ask the person who sent it for the <b>Share</b> link (Share → Copy event link), which opens the event on any device, or import their workspace file under <a href="#upcoming">Upcoming events</a> → Workspace → Import workspace.</p>`;
    $("secTimeline").hidden = true; $("evChartsSec").hidden = true; $("secDetails") && ($("secDetails").hidden = true);
  }
  window.addEventListener("hashchange", view);
  if (isSample()) U.track("sample_opened");

  /* one recovery of rate-limited sources per briefing load; a new load (venue, schedule or ↻) cancels it */
  let recovery = null;
  async function run({ auto = false } = {}) {
    const g = ++gen, t0 = Date.now();
    if (recovery) { recovery.ctl.abort(); recovery = null; }
    coverageNote(null);
    delete document.body.dataset.firstUsable;
    /* a city link without a time zone: look it up; failing that, take it from the forecast response for that point */
    let tzFromData = null;
    if (pendingCity && !pendingCity.tz) { const tz = await O.zoneFor(pendingCity.lat, pendingCity.lon).catch(() => null); if (g !== gen) return;
      if (tz) setPlan(sampleAt({ ...pendingCity, tz })); else { tzFromData = pendingCity; setPlan({ ...sampleAt(null), loc: { name: pendingCity.name, lat: pendingCity.lat, lon: pendingCity.lon } }); } }
    pendingCity = null;
    if (isStored()) E.setLast(ev.id);
    if (!fin(ev.loc.lat) || !fin(ev.loc.lon)) { context(); $("decision").textContent = "Venue needs confirmation"; $("keys").innerHTML = '<dt>Next</dt><dd>Pick the venue to get a site-specific forecast.<span class="bx-note">Use Edit to choose a saved venue or search its city.</span></dd>'; return; }
    const where = { lat: ev.loc.lat, lon: ev.loc.lon }, mk = S.market(ev.loc.lat, ev.loc.lon);
    picker.setCurrent({ name: ev.loc.name }); document.body.dataset.place = ev.loc.name; document.body.dataset.loaded = ""; document.body.dataset.office = ""; document.body.dataset.tz = ev.tz; document.body.dataset.market = mk.tuned ? "tuned" : "default";
    context();
    $("briefUpdate").hidden = true; $("opsHandoff").hidden = true; $("secTimeline").hidden = true; $("gapFlag").hidden = true; printReady(false);
    /* nothing from the previous briefing (another venue, or guidance that has since failed) may stay on screen or in print */
    lastRes = null; lastView = null;
    if (chartController) { chartController.destroy(); chartController = null; }
    if (dashController) { dashController.destroy(); dashController = null; } $("evDash").hidden = true;
    lastHourly = null; ["shareImage"].forEach((id) => { $(id).disabled = true; $(id).title = "Available once the hourly forecast covers this event"; }); $("evChartsSec").hidden = true; // no charts without an hourly forecast
    if ($("map")._dispose) $("map")._dispose();
    ["alertsStatus", "leadUrgent", "leadBody", "evDash", "evCharts", "evGrid", "evGridLegend", "nwsEv", "blendLine", "hourlyValid", "map", "printView"].forEach((id) => { const el = $(id); if (el) el.innerHTML = ""; }); $("leadUrgent").hidden = true;
    head.setUpdated(null);
    $("decision").textContent = "Reading the guidance…"; $("coverage").hidden = true; document.body.dataset.readiness = ""; ["sourceCoverage", "keys", "daylight", "hourlyDaylight", "detailBody", "phases", "checks"].forEach((id) => { $(id).innerHTML = ""; });
    /* the parts of the event and daylight need no forecast: shown now, while the briefing loads, is pending or fails */
    showSchedule(C.event.windows(ev).filter((w) => w.key !== "all"));
    dayPicker(null);
    const alertsPromise = U.alerts(where);
    alertsPromise.then((a) => { if (g !== gen) return; alertsCheckedAt = Date.now(); officialBlock(a); });
    const endMs = Math.max(...C.event.windows(ev).map((w) => w.endMs)), days = 7; // the same forecast length Overview and Model Blend request, so this tab's answers for them are reused (briefing values are identical)
    const res = await U.load(where, { days });
    if (g !== gen) return;
    if (res.empty) {
      U.track("load_failed", { what: "models" });
      /* the guidance service is occasionally busy for a minute: try once more on our own before asking */
      /* one automatic retry, after 20 s or the provider's Retry-After if longer; a wait over two minutes is left to the planner */
      /* refused for rate limiting (HTTP 429): those requests are retried one at a time instead, never also reloaded whole */
      const limited = U.rateLimited(res.parts, where);
      if (!retried && !auto && limited.length) { retried = true; $("decision").textContent = "Guidance is slow to answer…"; const first = limited[0].retryAfter != null ? limited[0].retryAfter : U.RETRY.defaultMs / 1000;
        $("keys").innerHTML = `<p class="bx-note">The forecast service is limiting requests. Trying ${limited.length} source${limited.length > 1 ? "s" : ""} again one at a time, the first in ${Math.ceil(first)} seconds${limited[0].retryAfter != null ? " as the service asked" : ""}.</p>`; startRecovery(g, where, res, alertsPromise, t0, { fromEmpty: true }); return; }
      const wait = Math.max(20, fin(res.retryAfter) ? res.retryAfter : 0);
      if (!retried && wait <= 120) { retried = true; $("decision").textContent = "Guidance is slow to answer…"; $("keys").innerHTML = `<p class="bx-note">Trying again in ${wait} seconds.</p>`; setTimeout(() => { if (g === gen) run({ auto: true }); }, wait * 1000); return; }
      $("decision").textContent = "Weather guidance could not be loaded."; $("keys").innerHTML = `<p class="bx-note">${wait > 120 ? `The guidance service asked us to wait about ${Math.ceil(wait / 60)} minutes. Try <span aria-hidden="true">↻</span> after ${esc(fmt.clock(Date.now() + wait * 1000, ev.tz))}.` : "Try <span aria-hidden='true'>↻</span> in a minute."}</p>`; retried = false; return;
    }
    retried = false;
    if (!res.NW || !res.NW.ok) U.track("load_failed", { what: "nws" });
    if (tzFromData) { setPlan(sampleAt({ ...tzFromData, tz: res.ctx.B.tz })); context(); document.body.dataset.tz = ev.tz; }
    if (!(await show(g, res, alertsPromise, t0))) return;
    /* the briefing and Print are ready; only now are refused sources tried again (never after an automatic whole reload,
       which already asked every source a second time) */
    if (!auto && U.rateLimited(res.parts, where).length) startRecovery(g, where, res, alertsPromise, t0);
  }
  /* put a usable result on screen and in print; false when a newer load has taken over */
  async function show(g, res, alertsPromise, t0, opts = {}) {
    if (tzFromPick) { tzFromPick = false; setPlan({ ...plan, tz: res.ctx.B.tz }); if (isStored()) setPlan(E.saveEvent(plan)); context(); document.body.dataset.tz = ev.tz; }
    res.alerts = await alertsPromise; res.alertsAvailable = res.alerts.available !== false;
    if (g !== gen) return false;
    lastRes = res; render(res, opts); chartDays(); openLinks();
    document.body.dataset.loaded = ev.loc.name; document.body.dataset.office = res.NW && res.NW.ok ? res.NW.office : "";
    if (!document.body.dataset.firstUsable) document.body.dataset.firstUsable = String(Date.now() - t0);
    return true;
  }
  /* ---- retry only the sources refused with HTTP 429; announce what came back as a coverage change ---- */
  function startRecovery(g, where, res, alertsPromise, t0, { fromEmpty = false } = {}) {
    const ctl = new AbortController(), log = [], total = U.rateLimited(res.parts, where).length;
    recovery = { ctl, g, log };
    document.body.dataset.recovery = "running";
    window.EventRecoveryLog = log; // read by the offline checks: which requests were retried, when, and how they ended
    const sources = () => lastRes && lastRes.feeds ? `${lastRes.feeds.used.length} of ${lastRes.feeds.used.length + lastRes.feeds.missing.length}` : "no";
    const pending = () => total - log.filter((x) => x.outcome).length;
    coverageNote(`Trying ${total} rate-limited source${total > 1 ? "s" : ""} again, one at a time. The forecast shown uses ${sources()} sources until then.`, "running");
    U.recover(where, res, { signal: ctl.signal,
      onAttempt: (x) => { if (g !== gen) return; if (!log.includes(x)) log.push(x);
        if (x.outcome !== "recovered") coverageNote(`${x.name} was still unavailable on its retry (${x.outcome}).${pending() ? ` Trying ${pending()} more, one at a time.` : ""}`, pending() ? "running" : "done"); },
      onUpdate: async (next, x) => {
        if (g !== gen || ctl.signal.aborted) return; // a late answer for a venue or schedule that is no longer shown
        const before = $("decision").textContent, hadBriefing = !!lastView;
        if (!(await show(g, next, alertsPromise, t0, { recovered: true }))) return;
        const after = $("decision").textContent;
        coverageNote(`Coverage update: ${x.name} answered on its retry. The briefing now uses ${sources()} sources. ${!hadBriefing ? "" : before === after ? "The forecast decision did not change." : `With it, the forecast changed: “${after}”`}${pending() ? ` Trying ${pending()} more, one at a time.` : ""}`, pending() ? "running" : "done");
      } })
      .then((out) => {
        if (g !== gen || out.cancelled) return;
        recovery = null; document.body.dataset.recovery = "done";
        if (fromEmpty && !lastView) { retried = false; $("decision").textContent = "Weather guidance could not be loaded."; $("keys").innerHTML = '<p class="bx-note">The forecast service kept limiting requests from this network. Try <span aria-hidden="true">↻</span> later, or from another network.</p>'; coverageNote(null); }
      });
  }
  function coverageNote(text, state) {
    const host = $("coverageUpdate"); if (!host) return;
    host.hidden = !text; host.textContent = text || ""; host.dataset.state = state || "";
    if (!text) delete document.body.dataset.recovery;
  }
  /* the same event (venue, schedule) keeps its selected hour across refreshes; anything else starts at the focus hour */
  let selKey = null;
  const selectionKey = () => JSON.stringify([ev.id || ev.name, ev.loc.lat, ev.loc.lon, ev.tz, ev.times, ev.slots || null]);
  /* ---- multi-day events: the day picker. One button per scheduled day with its times and, once guidance is loaded, that
     day's status from the same briefing engine (EventDays.status): its concern and hours, no concern, or how much of the
     day the hourly guidance reaches. Choosing a day re-briefs that day (same loaded guidance, served from the cache). ---- */
  function dayPicker(ctx, thr) {
    const host = $("dayPick"); if (!host) return;
    if (dayList.length < 2) { host.hidden = true; host.innerHTML = ""; delete document.body.dataset.day; return; }
    const tz = plan.tz, clock = (ms) => fmt.clock(ms, tz).replace(":00", "");
    /* "5–11 PM", "10 AM–6 PM", "9 PM–3 AM": the day is already on the button */
    const span = (a, z) => { const x = clock(a), y = clock(z), ax = x.split(" "), ay = y.split(" "); return ax[1] && ax[1] === ay[1] && z - a < 12 * H ? `${ax[0]}–${y}` : `${x}–${y}`; }; // 11 AM–1 AM keeps both halves
    const stat = (d) => (ctx ? DY.status(C, S, ctx, plan, d.date, thr, tz) : null);
    const all = !ev.day; host.hidden = false; document.body.dataset.day = all ? "all" : ev.day.date;
    /* one compact row (about 40 px) so the decision, callouts and next check, and any warning, stay on a phone's first
       screen: day, a one- or two-word status coloured by tier; the full line is the chip's tooltip and accessible name */
    const chip = (d) => { const x = stat(d), on = !all && d.date === ev.day.date, nm = d.label.replace(/^(\w+), \w+ (\d+)$/, "$1 $2"), slots = x && x.state === "concern" && x.slots && x.slots.length && d.pieces.length > 1 ? ` · ${x.slots.join(", ")}` : "";
      /* a setup or teardown day says so on its button, from the planner's own part tags (public days and untagged days as before) */
      const ty = DY.dayType ? DY.dayType(d) : null, kind = ty === "setup" || ty === "teardown" ? E.PHASE_LABEL[ty] : "";
      const full = `${d.label}${kind ? ` (${kind.toLowerCase()} day)` : ""}, ${span(d.startMs, d.endMs)}: ${x ? x.text + slots : "loading"}`;
      return `<button type="button" class="ev-day${on ? " is-on" : ""}" data-day="${esc(d.date)}" aria-pressed="${on}" title="${esc(full)}" aria-label="${esc(full)}"${x && x.tier ? ` data-tier="${esc(x.tier)}" style="--tier:var(--${esc(x.tier)})"` : ""} data-state="${esc(x ? x.state : "loading")}"${x && x.cover ? ` data-cover="${esc(x.cover)}"` : ""}${kind ? ` data-kind="${esc(ty)}"` : ""}><b>${esc(nm)}${kind ? ` <i class="ev-day-k">${esc(kind)}</i>` : ""}</b><span class="ev-day-s">${esc(x ? x.short : "…")}</span></button>`; };
    host.innerHTML = `<div class="ev-days-row" role="group" aria-label="${esc(all ? `All ${dayList.length} days` : `Day ${ev.day.index + 1} of ${ev.day.count}`)}: choose a day">${dayList.map(chip).join("")}` +
      `<button type="button" class="ev-day ev-day-all${all ? " is-on" : ""}" data-day="all" aria-pressed="${all}" title="The whole event in one briefing" aria-label="All ${dayList.length} days: the whole event in one briefing"><b>All</b><span class="ev-day-s">${esc(dayList[0].label.split(",")[0])}–${esc(dayList[dayList.length - 1].label.split(",")[0])}</span></button></div>`;
    { const row = host.querySelector(".ev-days-row"), on = host.querySelector(".ev-day.is-on"); // keep the selected day in view in the sideways-scrolling row
      if (row && on) { const l = on.offsetLeft - row.offsetLeft, r = l + on.offsetWidth; if (r > row.scrollLeft + row.clientWidth) row.scrollLeft = r - row.clientWidth + 8; else if (l < row.scrollLeft) row.scrollLeft = Math.max(0, l - 8); }
      /* when the row is wider than the screen, fade the edge that has more days, so it reads as scrollable */
      if (row) { const edge = () => { const L = row.scrollLeft > 1, R = row.scrollLeft + row.clientWidth < row.scrollWidth - 1; if (L || R) row.dataset.more = L && R ? "both" : L ? "left" : "right"; else delete row.dataset.more; };
        edge(); row.addEventListener("scroll", edge, { passive: true }); if (window.ResizeObserver) new ResizeObserver(edge).observe(row); } }
    host.querySelectorAll("[data-day]").forEach((btn) => btn.addEventListener("click", () => selectDay(btn.dataset.day)));
  }
  /* one way to change the day, from the picker or the charts: the same dayPick, ?day= and briefing (cached guidance) */
  let selStart = null; /* the event start instant, while it is still the untouched selection (see hourGrid) */
  let chartEnter = null; /* "start" or "end": where the charts open after Earlier / Later crossed into this day */
  let chartAnchor = null;
  function selectDay(day, from) {
    if (!day || day === dayPick) return;
    dayPick = day; applyDay();
    const u = new URL(location.href); u.searchParams.set("day", dayPick); history.replaceState(null, "", u.toString());
    if (from) { /* changed at the charts: keep that control where it is on screen while the page re-briefs, and keep focus on it */
      const el = $(from.host); chartAnchor = { host: from.host, role: from.role, top: el.getBoundingClientRect().top, gen: gen + 1 };
      document.body.style.minHeight = `${document.documentElement.scrollHeight}px`;
      setTimeout(() => { if (chartAnchor && chartAnchor.gen <= gen) { chartAnchor = null; document.body.style.minHeight = ""; } }, 6000); }
    run();
  }
  /* the day control at the four charts, at their heading and after the last chart (so a phone needn't scroll back up):
     Previous day, the day with "Day X of Y" (a menu of every day and All days), Next day. Multi-day events only. */
  /* the neighbouring day for Earlier (-1) / Later (+1), or null at the first or last day (and for All days) */
  const nearDay = (dir) => { if (!ev.day || dayList.length < 2) return null; return dayList[ev.day.index + dir] || null; };
  function step(dir, host, role) {
    if (chartController && lastHourly && chartController.move(dir)) return; // paged within the day
    const d = nearDay(dir); if (!d) return;
    chartEnter = dir < 0 ? "end" : "start"; selectDay(d.date, { host, role });
  }
  /* Earlier / Later: off only at the very start and end of the event; the label says when a press moves to another day */
  function dayButtons() {
    const e = chartController && lastHourly ? chartController.edge() : { atStart: true, atEnd: true };
    [["prev", -1, e.atStart, "Earlier"], ["next", 1, e.atEnd, "Later"]].forEach(([role, dir, atEdge, word]) => { const d = atEdge ? nearDay(dir) : null;
      document.querySelectorAll(`#chartDays [data-cd="${role}"], #chartDaysEnd [data-cd="${role}"]`).forEach((b) => {
        const off = atEdge && !d; if (off && document.activeElement === b) b.parentElement.querySelector("select").focus({ preventScroll: true }); // focus never strands on a button that just switched off
        b.disabled = off; b.setAttribute("aria-label", d ? `${word}: ${d.label}` : off ? word : `${word} hours`); }); }); // off at the event's start or end: plain "Earlier" / "Later" (ws3)
  }
  function chartDays() {
    const hosts = ["chartDays", "chartDaysEnd"].map($), none = $("chartsNone"), sec = $("evChartsSec"), share = sec.querySelector(".ev-shareto");
    if (dayList.length < 2) { hosts.forEach((h) => { h.hidden = true; h.innerHTML = ""; }); none.hidden = true; if (share) share.hidden = false; delete document.body.dataset.chartDays; return; }
    document.body.dataset.chartDays = "1"; // the section stays up for its day control, even for a day the guidance doesn't reach
    const n = dayList.length, all = !ev.day, i = all ? -1 : ev.day.index;

    const opts = dayList.map((d, k) => `<option value="${esc(d.date)}"${k === i ? " selected" : ""}>${esc(d.label)} · Day ${k + 1} of ${n}</option>`).join("") + `<option value="all"${all ? " selected" : ""}>All ${n} days</option>`;
    /* Earlier / Later (Brad, via heads-up#76): page the charts' hours and carry on into the previous or next day */
    const arrow = (role) => `<button type="button" class="bx-btn ev-cd-arrow" data-cd="${role}">${role === "prev" ? `<span aria-hidden="true">←</span><span class="ev-cd-w">Earlier</span>` : `<span class="ev-cd-w">Later</span><span aria-hidden="true">→</span>`}</button>`;
    hosts.forEach((h) => { h.hidden = false;
      h.innerHTML = `<div class="ev-cd" role="group" aria-label="Hours and day shown in the charts">${arrow("prev")}<label class="ev-cd-pick"><span class="sr-only">Day</span><select data-cd="pick">${opts}</select></label>${arrow("next")}</div>`;
      h.querySelectorAll("button[data-cd]").forEach((b) => b.addEventListener("click", () => step(b.dataset.cd === "prev" ? -1 : 1, h.id, b.dataset.cd)));
      h.querySelector("select").addEventListener("change", (e) => selectDay(e.target.value, { host: h.id, role: "pick" })); });
    /* a day the hourly guidance doesn't reach yet: the controls stay, with a plain note in place of the charts */
    dayButtons(); chartEnter = null; // used once, by the charts just drawn
    const charts = !!lastHourly; sec.hidden = false; none.hidden = charts; if (share) share.hidden = !charts;
    if (!charts) { $("evCharts").innerHTML = ""; const past = !all && dayList[i] && dayList[i].endMs < Date.now();
      none.textContent = all ? "The hourly guidance doesn't cover these days yet." : past ? `${ev.day.label} has passed; the hourly guidance no longer covers it.` : `The hourly guidance doesn't reach ${ev.day.label} yet. Check back closer to the day.`; 
      /* a …#charts link (or Back from Model Blend or the Threat Map) to a day without charts still lands on its day control */
      if (location.hash === "#charts" && !hourlyJumped) { hourlyJumped = true; let user = false; ["wheel", "touchstart", "keydown", "mousedown"].forEach((t) => addEventListener(t, () => { user = true; }, { once: true, passive: true }));
        [0, 400, 1200, 2500].forEach((ms) => setTimeout(() => { if (!user) sec.scrollIntoView({ block: "start" }); }, ms)); } }
    if (chartAnchor && chartAnchor.gen === gen) {
      const a = chartAnchor, place = () => { const el = $(a.host); if (el && !el.hidden) window.scrollBy(0, el.getBoundingClientRect().top - a.top); };
      const f = $(a.host).querySelector(`[data-cd="${a.role}"]`), target = f && !f.disabled ? f : $(a.host).querySelector("select");
      place(); if (target) target.focus({ preventScroll: true });
      /* late content above (alerts, the map) can still move the page: hold the control in place until the viewer acts */
      const hold = new AbortController(), stop = () => hold.abort(); // any wheel, touch, click or key from the viewer ends the hold
      ["wheel", "touchstart", "mousedown", "keydown"].forEach((t) => addEventListener(t, stop, { passive: true, signal: hold.signal }));
      [150, 600, 1500].forEach((ms) => setTimeout(() => { if (!hold.signal.aborted && gen === a.gen) place(); }, ms));
      setTimeout(stop, 1600); /* the listeners go with the hold */
      chartAnchor = null; document.body.style.minHeight = ""; }
  }
  /* the venue on the other pages, from the charts: Model Blend at the venue, and the Threat Map's venue view on the SPC
     outlook day (12Z to 12Z) holding the start of the day shown, when that is Day 1 to 3; Back returns to this day's charts */
  function openLinks() {
    const host = $("chartsOpen"), loc = ev.loc, tz = ev.tz; if (!host || !loc || !fin(+loc.lat) || !fin(+loc.lon)) { if (host) host.hidden = true; return; }
    const q = { lat: (+loc.lat).toFixed(4), lon: (+loc.lon).toFixed(4), name: loc.name };
    const main = C.event.windows(ev).find((w) => w.key === "event") || C.event.windows(ev)[0], spc = main ? BUI.spcDay(main.startMs) : null;
    const tq = new URLSearchParams({ ...q, ...(tz ? { tz } : {}), ...(spc ? { view: `day${spc}` } : {}) });
    host.innerHTML = `<span class="bx-note">Open this venue in</span><a class="bx-btn" data-open="blend" href="blend.html?${esc(new URLSearchParams(q).toString())}">Model Blend</a><a class="bx-btn" data-open="threats" href="threats.html?${esc(tq.toString())}">Threat Map</a>`;
    host.hidden = false;
    /* Back lands on these charts for the same day: the address already holds ?day=; add #charts before leaving */
    host.querySelectorAll("a").forEach((a) => a.addEventListener("click", () => { const u = new URL(location.href); u.hash = "charts"; history.replaceState(history.state, "", u); }));
  }
  function context() {
    const w = C.event.windows(ev), ph = Object.fromEntries(w.map((x) => [x.key, x])), main = ph.event || ph.all, tz = ev.tz;
    $("sampleTag").hidden = !isSample(); $("sampleCta").hidden = !isSample(); $("resetBtn").hidden = isSample();
    $("evName").textContent = ev.name.replace(/ \(sample\)$/, "");
    $("evVenue").textContent = ev.loc.name;
    /* planner-defined slots: the whole schedule's dates and times (the slots are listed under Event schedule) */
    const slotted = C.event.hasSlots(ev) && w.length > 2;
    $("evWhen").textContent = slotted && ph.all ? BUI.dateSpan(ph.all.startMs, ph.all.endMs, tz) : main ? `${BUI.dateSpan(main.startMs, main.endMs, tz)}${ph.setup ? ` · setup from ${fmt.clock(ph.setup.startMs, tz)}` : ""}` : "";
    venueZone(main ? [main.startMs, (ph.all || main).endMs - 1] : []);
    const pn = $("secPhases") && $("secPhases").querySelector("summary .bx-note"); if (pn) pn.textContent = C.event.hasSlots(ev) ? w.filter((x) => x.key !== "all").map((x) => x.label).join(", ") : "setup, gates, event, teardown";
    if (window.EventThreats) window.EventThreats.update(ev); // weather threats follow the venue and schedule on screen
  }

  /* the site overview's time-zone label: every time on the page is the venue's local time, named in full and abbreviated
     (both zones when a daylight-saving change falls inside the event) */
  function venueZone(ms) {
    const el = $("evZone"); if (!el) return;
    const name = (t, style) => (new Intl.DateTimeFormat("en-US", { timeZone: ev.tz, timeZoneName: style }).formatToParts(new Date(t)).find((x) => x.type === "timeZoneName") || {}).value || "";
    const z = [...new Map(ms.filter(fin).map((t) => [name(t, "short"), [name(t, "long"), name(t, "short")]])).values()];
    /* one line with the day's sunrise and sunset (#evSun); a phone shows the short zone name only, to keep the summary on the first screen */
    el.innerHTML = z.length ? `Venue time: ${z.map(([l, s]) => `<span class="ev-zone-long">${esc(l)} (${esc(s)})</span><span class="ev-zone-short">${esc(s)}</span>`).join(" / ")}` : ""; el.hidden = !z.length;
  }
  /* sunrise and sunset at the venue (the Almanac's NOAA calculation), with one note when daylight matters */
  function daylight() { return window.EventDaylight && window.AlmanacCore ? window.EventDaylight.compute({ A: window.AlmanacCore, C, windows: C.event.windows(ev), lat: ev.loc.lat, lon: ev.loc.lon, tz: ev.tz }) : null; }
  function showSchedule(phases) {
    if (!phases.length) return;
    const D = daylight(); $("daylight").innerHTML = window.EventDaylight ? window.EventDaylight.rowHtml(D) : ""; document.body.dataset.daylight = D ? (D.note ? "note" : "times") : "";
    /* the site overview keeps the day's sunrise and sunset too, including one outside the hours the hourly view shows */
    { const sun = $("evSun"), t0 = D && window.EventDaylight.lineText ? window.EventDaylight.lineText(D) : "", t = D && D.zones.length === 1 ? t0.replace(new RegExp(` ${D.zone}$`), "") : t0; // one zone: already named in "Venue time"
      if (sun) { sun.textContent = ""; sun.hidden = true; void t; } } // Brad 8009494317: sunrise/sunset once, in the Daylight strip
    $("secTimeline").hidden = false;
    /* each part daylight affects: starts before sunrise, has a sunrise or sunset inside it, or runs after dark */
    dayTags = window.EventDaylight && window.EventDaylight.phaseTags ? window.EventDaylight.phaseTags(D, phases) : [];
    /* the parts need no forecast: each with its name, times and daylight tag at once (loading, pending or failed); the
       briefing replaces these cards with the same parts and their weather */
    $("phases").innerHTML = phases.map((p, i) => `<div class="bx-phase pending" data-phase="${esc(p.key)}"><div>${partHead(p, i, ev.tz)}</div></div>`).join("");
  }
  /* shown on each part's row in "By part of the event" */
  let dayTags = [];
  /* a part's time range, each end kept whole so a time never wraps away from its AM/PM; the text is fmt.span's, unchanged */
  const spanHtml = (a, b, tz) => esc(fmt.span(a, b, tz)).split(" – ").map((x) => `<span class="nw">${x}</span>`).join(" – ");
  /* the part's name: the first child of .nm, so checks and the printout keep reading the label the same way */
  /* the part's planner-set type (Setup, Public, Teardown), drawn after its name from data-type (CSS), so the name's own
     text, which checks and the printout read, is unchanged; nothing for an untagged part */
  const partKind = (p) => { const sl = (ev.slots || []).find((x) => x.id === p.id), t = E.phaseOf(sl); return t ? ` data-phase-type="${t}" data-type="${E.PHASE_LABEL[t]}"` : ""; };
  const partHead = (p, i, tz) => `<div class="nm"><span class="lb"${partKind(p)}>${esc(p.label)}</span> <span class="tm">${spanHtml(p.startMs, p.endMs, tz)}</span>${dayTag(i)}</div>`;
  const dayTag = (i) => { const T = dayTags[i]; return T && T.length ? ` <em class="ev-dl-tag" data-daylight-tag="${esc(T.map((t) => t.kind).join(" "))}">${esc(T.map((t) => t.text).join(" · ")).replace(/\b(\d{1,2}(?::\d\d)? [AP]M)\b/g, '<span class="nw">$1</span>')}</em>` : ""; };
  /* the rain-timing state the briefing uses for slots shorter than an hour, so the support panel says the same thing */
  function rainLimitedOf(b) {
    const t = b && (b.concerns || []).map((c) => c.key === "rain" && c.timing).find(Boolean);
    if (!t || !t.unread) return null;
    const ps = (t.limitedSpans || []).map((x) => b.phases.find((p) => p.startMs === x.s && p.endMs === x.e)).filter(Boolean);
    return { unread: t.unread, show: t.show || 0, where: ps.length ? ps.map((p) => `the ${p.label} slot`).join(" and ") : "a slot shorter than an hour" };
  }
  function renderSupport(res,b,now=Date.now()) {
    const open=$("sourceCoverage").querySelector('details')?.open;
    res.support=window.ForecastSupport.analyze({C,B:res.ctx.B,requested:res.RB?.ws||res.ctx.ws,rules:res.ctx.rules,
      start:Math.max(b.all.startMs,Math.floor(now/3600e3)*3600e3),end:b.all.endMs,now,names:U.NAMES,meta:res.ctx.meta||{},nws:res.NW,rainLimited:rainLimitedOf(b)});
    $("sourceCoverage").innerHTML=BUI.sourceHtml({...res,feeds:res.eventFeeds||res.feeds})+window.ForecastSupport.html(res.support);
    if(open)$("sourceCoverage").querySelector('details').open=true;
  }
  // Refresh ages without making provider requests or resetting the selected forecast hour.
  const refreshSupport=()=>{if(!document.hidden&&lastRes&&lastView){renderSupport(lastRes,lastView.b);refreshCheck();}};
  setInterval(refreshSupport,60000);
  document.addEventListener('visibilitychange',refreshSupport);
  /* ---- official alerts: the venue's watches, warnings and advisories in effect, in the banner above the site (nothing
     when none is in effect); whether the check worked, in Sources and model details. Drawn from the alert answer alone,
     so it is the same whether that answer comes before the forecast, with it, or while the forecast is pending ---- */
  let alertsCheckedAt = null, lastLead = null;
  const LEAD = window.EventLead;
  function officialBlock(a) {
    const O = LEAD.official(a, a && a.available !== false, Date.now()), banner = LEAD.bannerHtml(O.wwa, { tz: ev.tz, lat: ev.loc.lat, lon: ev.loc.lon });
    $("leadUrgent").innerHTML = banner; $("leadUrgent").hidden = !banner;
    $("alertsStatus").innerHTML = LEAD.alertsStatusHtml(O, { tz: ev.tz, checkedAt: alertsCheckedAt });
    document.body.dataset.alerts = O.state === "unchecked" ? "unchecked" : O.wwa.map((x) => x.event).join("|") || "none";
  }
  /* the last hour the HRRR (the forecast radar's model) has guidance for, from the loaded data */
  function hrrrEnd(B) { const h = B.models.gfs_hrrr && B.models.gfs_hrrr.h, a = h && (h.precipitation || h.precipitation_probability); if (!a) return null;
    for (let i = a.length - 1; i >= 0; i--) if (fin(a[i])) return B.ms[i]; return null; }
  /* the lead: one concern, its timing and phases, what it means and the next check */
  function renderLead(res, { b, A, R, V, top, limited }) {
    const ctx = res.ctx, feeds = res.eventFeeds || res.feeds;
    const o = { b, A, R, S, V, ctx, feeds, alerts: res.alerts, alertsAvailable: res.alertsAvailable, tz: ev.tz, now: ctx.now, limit: ev.gust || 25, recipe: res.recipe,
      names: U.NAMES, checkedAt: alertsCheckedAt, update: lastView && lastView.update, mapOk: !!S.market(ev.loc.lat, ev.loc.lon).map, hrrrEnd: hrrrEnd(ctx.B) };
    const L = LEAD.model(o); lastLead = { L, o }; lastView.lead = lastLead;
    document.body.dataset.leadKind = L.kind; document.body.dataset.official = L.official.state + (L.official.urgent.length ? "-urgent" : "");
    $("leadBody").innerHTML = LEAD.leadHtml(L, { tz: ev.tz, lat: ev.loc.lat, lon: ev.loc.lon });
    officialBlock(res.alerts);
  }
  function render(res, { recovered = false } = {}) {
    const ctx = res.ctx, tz = ev.tz, now = ctx.now, thr = { gust: ev.gust || 25 };
    if (isSample() && !plan.picked) { const v = plan.loc.name === S.SAMPLE_VENUE.name ? null : plan.loc; setPlan({ ...S.pickSample(ctx, C, plan.tz, [1, 2, 3], v), picked: true }); context(); }
    /* guidance reused from this tab's short cache keeps its original retrieval time and is labelled as a saved copy
       (a copy under a minute old is simply current) */
    const got = Object.keys(ctx.ws).map((id) => ctx.B.models[id]).filter(Boolean), oldest = Math.min(...got.map((m) => Date.parse(m.retrievedAt)).filter(fin));
    const saved = got.some((m) => m.fromCache && ctx.B.viewedAt - Date.parse(m.retrievedAt) > 60e3);
    head.setUpdated(saved && fin(oldest) ? oldest : ctx.B.viewedAt, { saved: saved && fin(oldest) }); updatedMs = saved && fin(oldest) ? oldest : ctx.B.viewedAt;
    const b = S.eventBrief(ctx, ev, thr);
    if (b.error) { $("decision").textContent = b.error; return; }
    /* the operational check comes from the schedule and the clock (S.opCheck); the next model update is shown on its own,
       because it comes from each browser's own model metadata */
    const top = b.top, checks = S.checkAgain(ctx, b, U.NAMES), op = S.opCheck(ctx, b), mu = S.nextModelUpdate(ctx, U.NAMES, b.all.endMs);
    const next = op && op.state === "upcoming" ? { at: op.at, what: op.what } : op && op.state === "now" ? { at: op.at, what: `Check now: ${op.opens.toLowerCase()} at ${fmt.time(op.opensMs, tz)}`, now: true } : null;
    dayPicker(ctx, thr);
    /* one set of hourly values for everything below: the grid, the phase summaries and the printout */
    const V = window.HourlyViews.eventView({ C, S, M: window.HourlyModel, ctx, brief: b, thr, tz, now });
    const PS = window.HourlyModel.phaseSummaries(S, b, V.hrs, V.cover, V.coverAt), live = PS.filter((p) => p.covered);
    const peak = live.filter((p) => p.peakPop).reduce((a, p) => (!a || p.peakPop.v > a.v ? p.peakPop : a), null);
    const lightAll = lightningOf(PS), nwsTh = window.HourlyModel.nwsThunder(ctx.nws, b.all.startMs, b.all.endMs);
    const A = BUI.attention({ b, V, S, thr }); // the same hourly values and venue limit feed the screen tracks and the printout
    const prevUpdate = lastView && lastView.update;
    lastView = { b, V, PS, peak, lightAll, nwsTh, R: null, checks, top, A, daylight: daylight(), op, mu, next };
    /* Ask Forecast Ops: answers from this briefing (every render, including a day with no guidance yet); a new event,
       venue or day clears the old answer */
    lastAsk = { b, V, PS, lightAll, thr, tz };
    if (ask) ask.update([ev.id || "", ev.name, ev.loc && ev.loc.lat, ev.loc && ev.loc.lon, ev.day ? ev.day.date : (dayList.length > 1 ? dayPick || "all" : "one"), JSON.stringify(ev.times || {}), JSON.stringify(ev.slots || [])].join("|"));
    if (recovered && prevUpdate) lastView.update = prevUpdate; // a late source is a coverage change, not a new visit
    /* ---- the decision, then the three facts that support it ---- */
    /* ---- how much of the event the guidance reaches: pending, partly covered or ready ---- */
    const R = S.readiness(b, ctx); document.body.dataset.readiness = R.state; lastView.R = R;
    /* missing or thin guidance for the event hours (EventLead.gaps): never read as "no concern" anywhere below */
    const G = LEAD.gaps({ b, V, R, feeds: BUI.eventFeeds(res.feeds, ctx.B, b.all.startMs, b.all.endMs), alertsAvailable: res.alertsAvailable, now, tz });
    const PL = plannerView(b, R.state === "pending" ? null : V, ctx, now, tz); lastView.planner = PL;
    if (R.state === "past") { $("decision").textContent = "This event has ended."; $("keys").innerHTML = '<dt>Next</dt><dd>Edit the event to brief a future date.</dd>'; $("coverage").hidden = true; return; }
    const around = (ms) => { const h = Math.ceil(ms / H) * H; return `${fmt.day(h, tz)}, about ${fmt.clock(h, tz)}`; };
    const remind = R.readyAt ? remindHtml(R.readyAt, "Add a calendar reminder") : "";
    if (R.state === "pending") {
      $("decision").textContent = "Weather briefing pending";
      $("keys").innerHTML = plannerRows(PL).decide; // the go/no-go time still stands before the forecast reaches the event
      $("coverage").className = "bx-pending"; $("coverage").hidden = false;
      $("coverage").innerHTML = `Hourly guidance doesn’t reach this event yet. We’ll flag when ${esc(R.all)} come into range.
        <span class="bx-note" style="display:block;margin-top:6px">Guidance here reaches about ${Math.round(R.lead / 864e5)} days ahead: it should start covering ${esc(R.names[0])} around ${esc(around(R.firstAt))} and the whole event by ${esc(around(R.readyAt))}.</span>${remind}`;
    } else {
      $("coverage").className = "bx-cover"; $("coverage").hidden = R.state === "ready"; // full coverage is routine; a gap is stated here
      $("coverage").innerHTML = R.state === "ready" ? `<b>Forecast covers ${esc(R.names[0])} through ${esc(R.names[R.names.length - 1])}.</b>`
        : `<b>${esc(R.line)}</b><span class="bx-note"> · full briefing around ${esc(around(R.readyAt))}</span>${remind}`;
      const d = S.decision(b), text = !top && R.state === "partial" ? `No weather concern so far for ${R.inRange}.` : d.text;
      const displayText = BUI.headline(b, text, { limited: G.limited, incomplete: G.incomplete, partial: R.state === "partial", windows: top ? BUI.rounds(A.items.find((x) => x.key === top.key), b, A) : null });
      /* the hazard word is highlighted wherever the headline puts it ("Rain likely…", "Plan for rain…") */
      const hz = top ? new RegExp(esc(top.noun).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") : null;
      $("decision").innerHTML = top ? esc(displayText).replace(hz, (m) => `<span class="hz" style="--tier:var(--${top.tier});--tier-ink:var(--${top.tier}-ink)">${m}</span>`) : esc(displayText);
      /* the next model update, on its own line under the callouts: it comes from this browser's model metadata */
      { const m = $("modelNext"); if (m) { m.hidden = !mu; m.textContent = mu ? `Next model update: ${String(mu.name).replace(/ \(.*\)$/, "")}, ${fmt.time(mu.at, tz)}` : ""; } }
      setTimeout(refreshCheck, 0);
      $("keys").innerHTML = callouts({ A, PS, live, peak, lightAll, op, R, tz, now, gapText: G.incompleteRain, gapAll: G.incomplete, PR: plannerRows(PL) });
    }
    $("coverage").querySelectorAll("[data-remind]").forEach((a) => a.addEventListener("click", () => U.track("reminder_exported", { via: a.dataset.remind })));
    earlyOutlook(res, R, around);
    /* counted for this event's hours: a source whose forecast ends before the event is named, not counted */
    res.eventFeeds = BUI.eventFeeds(res.feeds, ctx.B, b.all.startMs, b.all.endMs);
    renderSupport(res,b,now);
    if (!recovered) briefingUpdate(ev.dayKey ? { ...ev, id: ev.dayKey } : ev, b, V, res); // a multi-day event keeps one comparison per day // a source answering late is a coverage change, not a new visit to compare
    monitoringHandoff(ev, b, now);
    gapFlag(res);
    if (R.state !== "pending") renderLead(res, { b, A, R, V, top }); else { $("leadBody").innerHTML = ""; officialBlock(res.alerts); }
    $("secTimeline").hidden = false;
    showSchedule(b.phases);
    if (R.state === "pending") { detail(b, ctx, thr); return; } // nothing at event time yet: the parts with their times (showSchedule) and sources only
    /* ---- phases: from the same hours as the grid ---- */
    $("phases").innerHTML = b.phases.map((p, i) => {
      const P = PS[i], past = p.cov.status === "past";
      const gap = G.missingHours.some((ms) => ms + H > p.startMs && ms < p.endMs); // a part with hours that have no guidance is not "no concern"
      if (!past && !P.covered && gap) return `<div class="bx-phase pending" data-phase="${esc(p.key)}"><div>${partHead(p, i, tz)}<div class="ps">${st("monitor", "Guidance incomplete")} <span class="bx-note">no forecast data for these hours (missing, not zero)</span></div></div></div>`;
      if (!past && !P.covered) return `<div class="bx-phase pending"><div>${partHead(p, i, tz)}<div class="ps">${st(null, "Pending")} <span class="bx-note">in range around ${esc(around(Math.max(now, p.startMs - R.lead)))}</span></div></div></div>`;
      const lvl = p.level, status = past ? st(null, "Done") : lvl ? st(S.LEVEL_TIER[lvl], `${S.HAZARDS[p.top].label}: ${S.LEVEL_WORD[lvl].toLowerCase()}`) : gap ? st("monitor", "Guidance incomplete") : st(null, "No concern found");
      const temp = P.temp ? (Math.round(P.temp.lo) === Math.round(P.temp.hi) ? `${Math.round(P.temp.hi)}°` : `${Math.round(P.temp.lo)}–${Math.round(P.temp.hi)}°`) : "No data";
      const L = P.lightning, lw = L.state === "limited" ? `${L.word} · limited guidance` : L.word;
      const lim = !past && PL && PL.sum && PL.sum.chips[p.label], chip = lim ? `<div class="ev-limchip" data-limchip>Your limits: ${esc(lim.join(", "))}</div>` : "";
      return `<div class="bx-phase ${past ? "past" : ""}" data-phase="${esc(p.key)}"><div>${partHead(p, i, tz)}<div class="ps">${status}</div></div><div class="tp">${temp}</div>
        <div class="mt">${chip}<span data-row="rain">Rain <span class="nw"><b data-peak>${esc(P.peakPop ? (U.pctNone(P.peakPop.v) ? "No rain expected" : U.pct(P.peakPop.v)) : "No data")}</b>${P.peakPop && !U.pctNone(P.peakPop.v) ? ` <span class="bx-note">${esc(BUI.hourWindow(P.peakPop.at, tz))}</span>` : ""}</span></span><span data-row="light">Lightning: <b data-light>${esc(lw)}</b></span><span data-row="gust">Gusts to <b>${esc(P.gust ? mph(P.gust.v) : "No data")}</b></span></div></div>`;
    }).join("");
    {
      $("nwsEv").innerHTML = thunderNote(nwsTh, lightAll, tz); }
    $("blendLine").innerHTML = `<b>Model blend:</b> ${esc(U.blendLine(res))}. ${esc(res.verified)}`;
    $("checksNote").textContent = op && op.state === "upcoming" ? `next ${fmt.time(op.at, tz)}` : op && op.state === "now" ? "check now" : "";
    $("checks").innerHTML = checks.length ? checks.map((c) => `<li><div class="when">${esc(fmt.time(c.at, tz))}<em>${esc(fmt.rel(c.at, now))}</em></div><div><b>${esc(c.what)}</b><div class="bx-note">${esc(c.why)}</div></div></li>`).join("") : '<li><div class="when">Now</div><div>Use radar, lightning detection and NWS warnings.</div></li>';
    /* ---- one selected time for the map and the hour-by-hour chart: the concern's start, or the event start ---- */
    const evStart = (b.phases.find((p) => p.key === "event") || b.phases[0]).startMs, focus = top && top.from != null ? top.from : evStart;
    const key = selectionKey(), prev = bus && selKey === key ? bus.get() : null;
    const keep = fin(prev) && prev >= b.all.startMs - 2 * H && prev < b.all.endMs + H ? prev : null;
    bus = U.timeBus(keep ?? focus); selKey = key; selStart = keep == null ? focus : null; /* the concern's start or the event's start: an instant, not a column */
    bus.on((ms) => { document.body.dataset.selected = ms; }); document.body.dataset.selected = bus.get();
    if (S.market(ev.loc.lat, ev.loc.lon).map) U.mapPanel($("map"), { view: "venue", field: "refc", place: { ...ev.loc }, bus, tz, now, autoRun: true, parts: b.phases.map((p) => ({ key: p.key, label: p.label, startMs: p.startMs, endMs: p.endMs })) }); else U.mapUnavailable($("map"), ev.loc);
    $("hourlyValid").innerHTML = `${esc(fmt.span(V.span[0], V.span[V.span.length - 1] + H, tz))} ${esc(fmt.zone(V.span[0], tz))}`;
    hourGrid(V, now, res);
    winterRead(V);
    detail(b, ctx, thr);
    printView(res);
  }
  /* ---- the planner's own setup (EventPlanner): limits, decide-by time, heat and cold for people. One computation feeds
     the callouts, the part cards and the printout. A limits row only for an event with its own limits or type (the gust
     row already covers the gust limit alone); the heat or cold row only when it matters; decide-by only when set. ---- */
  function plannerView(b, V, ctx, now, tz) {
    const P = window.EventPlanner; if (!P) return null;
    const lim = P.limitsOf(ev), own = !!(ev.kind || (ev.limits && Object.keys(ev.limits).length));
    const span = (a, z) => BUI.clockSpan(a, z, tz, b.all.startMs);
    const res = V ? P.evaluate({ hrs: V.hrs, starts: V.hourStart || V.span, cover: V.cover, limits: lim }) : [];
    const sum = V && own ? P.summary(res, span, ev.kind) : null;
    const ppl = V ? P.people(res, V.hrs, V.hourStart || V.span, V.cover) : null;
    const dMs = ev.decide && ev.tz ? E.localMs(ev.decide, ev.tz) : null;
    const D = P.decide({ deadlineMs: dMs, now, meta: ctx.meta, names: U.NAMES, startMs: b.all.startMs, endMs: b.all.endMs });
    const at = D ? `${fmt.day(D.at, tz)}, ${fmt.clock(D.at, tz)}` : "";
    const verdict = sum ? (sum.state === "over" ? `${sum.lines.length} of your limits reached` : sum.state === "ok" ? "inside your limits" : "no limit reached where data exists") : "";
    const dLine = !D ? null : {
      state: D.state,
      head: D.state === "passed" ? `Passed (${at})` : D.state === "soon" ? `${fmt.clock(D.at, tz)} · ${D.hoursLeft < 1 ? "under an hour" : `about ${Math.round(D.hoursLeft)} h`} left` : at, // the row's label says "Decide by"
      note: [D.state === "passed" ? "Forecasts keep updating; use radar, lightning detection and NWS warnings for live calls." : D.last ? `Last forecast update before then: ${String(D.last.name).replace(/ \(.*\)$/, "")}, about ${fmt.clock(D.last.at, tz)}.` : "",
        D.state !== "passed" && verdict ? `For the event, as forecast now: ${verdict}.` : "", D.afterEnd ? "Your deadline is after the event ends." : D.afterStart ? "Your deadline is after the event starts." : ""].filter(Boolean).join(" ") };
    /* printout page 1: the same facts, one short line each */
    const print = [];
    if (D) print.push({ key: "decide", label: "Decide by", text: D.state === "passed" ? `${at} (passed)` : `${at}${D.last ? ` · last forecast update before then: ${String(D.last.name).replace(/ \(.*\)$/, "")}, about ${fmt.clock(D.last.at, tz)}` : ""}${D.afterStart ? " · after the event starts" : ""}` });
    if (sum && sum.state !== "none") print.push({ key: "limits", label: "Your limits", text: `${sum.lines.join("; ")}${sum.state === "ok" ? ` (${sum.note})` : sum.note ? `. ${sum.note}` : ""}` });
    if (ppl) print.push({ key: "people", label: "For people", text: `${ppl.map((x) => x.text).join("; ")}${ppl.some((x) => x.key === "heat") ? " · heat index only (no WBGT)" : ""}` });
    return { lim, res, sum, ppl, D, dLine, print };
  }
  const plannerRows = (PL) => {
    if (!PL) return { concern: "", decide: "", rest: "" };
    const { sum, ppl, dLine } = PL, out = { concern: "", decide: "", rest: "" };
    if (dLine) out.decide = `<dt${dLine.state === "soon" ? ' data-tier="monitor" style="--tier:var(--monitor)"' : ""}>Decide by</dt><dd class="ev-c" data-decide="${esc(dLine.state)}"><b>${esc(dLine.head)}</b><span class="bx-note">${esc(dLine.note)}</span></dd>`;
    if (sum && sum.state !== "none") { const hot = sum.state === "over";
      const row = `<dt${hot ? ' data-tier="prepare" style="--tier:var(--prepare)"' : ""}>Your limits</dt><dd class="ev-c" data-limits="${esc(sum.state)}"${hot ? ' data-tier="prepare" style="--tier:var(--prepare)"' : ""}>${esc(sum.lines[0])}${sum.lines.length > 1 || sum.note ? `<span class="bx-note">${esc([sum.lines.slice(1).join("; "), sum.note].filter(Boolean).join(". "))}</span>` : ""}</dd>`; // the first limit reached on the line, the rest beneath it
      if (hot) out.concern += row; else out.rest += row; }
    if (ppl) { const label = ppl.length > 1 ? "Heat and cold" : ppl[0].key === "heat" ? "Heat index" : "Wind chill", hot = ppl.some((x) => x.over);
      const row = `<dt${hot ? ' data-tier="monitor" style="--tier:var(--monitor)"' : ""}>${label}</dt><dd class="ev-c" data-people="${esc(ppl.map((x) => x.key).join(" "))}">${ppl.map((x) => esc(x.text)).join("; ")}<span class="bx-note">${esc(ppl.map((x) => x.note).join(" "))}</span></dd>`;
      if (hot) out.concern += row; else out.rest += row; }
    return out;
  };
  /* ---- the briefing's callouts: rain, lightning potential, and the third concern (gusts against the venue limit unless
     another hazard ranks higher), then the next check. Values come from the briefing engine and the attention model. ---- */
  function callouts({ A, PS, live, peak, lightAll, op = null, R, tz, now, gapText = "", gapAll = "", PR = plannerRows(null) }) {
    /* the lead above already gives the primary concern's hours; its callout keeps only where in the schedule it falls */
    const item = (k) => A.items.find((x) => x.key === k), when = (it) => { const f = BUI.focusOf(it, A.phases), lead = A.items[0] === it && f.text;
      return [f.text, f.from != null && !lead ? fmt.span(f.from, f.to, tz) : ""].filter(Boolean).join(" · "); };
    const tierCls = (it) => it && it.tier ? ` class="ev-c" data-tier="${esc(it.tier)}" style="--tier:var(--${esc(it.tier)})"` : ' class="ev-c"';
    const dt = (label, it) => `<dt${it && it.tier ? ` data-tier="${esc(it.tier)}" style="--tier:var(--${esc(it.tier)})"` : ""}>${esc(label)}</dt>`;
    const rain = item("rain"), light = item("lightning"), wind = item("wind");
    /* each number and each label has its own job: the value line is the forecast number; the planning impact (the tier
       word and its practical line, EventLead.IMPLICATION) sits on its own line, so "Likely disruptive · up to 90%" can't
       read as a 90% chance of disruption. The primary concern's hours are in the lead line above. */
    const primary = A.items[0], impact = (it) => { const line = it && it.word && LEAD.IMPLICATION[it.key] ? LEAD.IMPLICATION[it.key][it.level] : "";
      return it && it.word ? `<span class="bx-note ev-impact" data-impact><b>${esc(it.word)}.</b> ${esc(line || "")}</span>` : ""; };
    const sub = (it) => (it === primary && it.word ? impact(it) : `<span class="bx-note">${it && it.word ? `<b>${esc(it.word)}.</b> ` : ""}${esc(when(it))}</span>`);
    /* the rain number is the highest single-hour chance of rain (HourlyModel.phaseSummaries peakPop), so it says so */
    const rainDd = rain ? `<dd${tierCls(rain)}>Up to ${esc(U.pct(peak ? peak.v : (rain.peak && rain.peak.v)))} in the likeliest hour${sub(rain)}</dd>`
      : peak && gapText ? `<dd class="ev-c" data-incomplete>Up to ${esc(U.pct(peak.v))} in hours with guidance<span class="bx-note">${esc(gapText)}.</span></dd>`
      : peak ? `<dd class="ev-c">Peak hourly ${esc(U.pct(peak.v))}<span class="bx-note">${esc(fmt.day(peak.at, tz))}, ${esc(BUI.hourWindow(peak.at, tz))} · no rain concern for the plan</span></dd>`
      : `<dd class="ev-c">${live.length ? "Unavailable" : "Not in range yet"}<span class="bx-note">${live.length ? "No hourly rain chance came back for these hours (not zero). Try <span aria-hidden='true'>↻</span> later." : ""}</span></dd>`;
    const lnote = gapAll && lightAll.limited && lightAll.base === "Low" ? "Low is not zero; some hours have no data." : lightAll.note; // shorter when the lead already names the missing hours
    const lightDd = light && light === primary && light.word ? `<dd${tierCls(light)}>${esc(lightAll.word)} potential${impact(light)}</dd>`
      : `<dd${tierCls(light)}>${esc(lightAll.word)}<span class="bx-note">${[light ? esc(when(light)) : "", esc(lnote.trim())].filter(Boolean).join(". ")}</span></dd>`;
    /* third: another hazard the engine ranks above wind (heat, snow, cold), else gusts against the venue's own limit */
    const other = A.items.find((x) => !["rain", "lightning", "wind"].includes(x.key) && (!wind || x.level > wind.level));
    let third;
    if (other) third = `${dt(other.label, other)}<dd${tierCls(other)}>${esc(when(other) || other.label)}${other === primary ? impact(other) : `<span class="bx-note"><b>${esc(other.word || "")}.</b></span>`}</dd>`;
    else {
      const g = live.filter((p) => p.gust), gmax = g.length ? Math.max(...g.map((p) => p.gust.v)) : null;
      third = wind && wind.windows.length ? `${dt("Gusts", wind)}<dd${tierCls(wind)}><b>Reach your ${A.limit} mph limit</b> · up to ${esc(mph(Math.max(...wind.windows.map((w) => w.peak ? w.peak.v : 0))))}${wind === primary && wind.word ? impact(wind) : `<span class="bx-note">${esc(when(wind))}</span>`}</dd>`
        : `${dt("Gusts", wind)}<dd${tierCls(wind)}>${fin(gmax) ? `Up to ${esc(mph(gmax))}${gapAll ? " in hours with guidance" : ""}` : "Unavailable"}<span class="bx-note">${fin(gmax) ? `${gapAll ? `Below your ${A.limit} mph limit` : `Below your ${A.limit} mph venue limit`}` : "No gust guidance for these hours (not zero)"}</span></dd>`;
    }
    const nextDd = nextCheckHtml(op, tz, now);
    /* what matters, then when to check again: the rows that are a concern (a tier) come first, then Next check, then the
       rows that are not (lightning low, gusts below the venue limit, no rain concern), so the concern and the next check
       share the first phone screen even under an active warning. Each row's own content is unchanged. */
    const rows = [[dt("Rain chance", rain) + rainDd, !!(rain && rain.tier)], [dt("Lightning potential", light) + lightDd, !!(light && light.tier)],
      [third, /<dt[^>]*data-tier/.test(third)]];
    const next = `<dt>Next check</dt><dd class="ev-next">${nextDd}</dd>`;
    return rows.filter((r) => r[1]).map((r) => r[0]).join("") + PR.concern + next + PR.decide + rows.filter((r) => !r[1]).map((r) => r[0]).join("") + PR.rest;
  }
  /* the operational check: the same for everyone with this schedule (the next model update has its own line below) */
  function nextCheckHtml(op, tz, now) {
    const hm = (ms) => new Date(ms).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: new Date(ms).getUTCMinutes() ? "2-digit" : undefined }); // the day is in the time stamp above
    return op && op.state === "upcoming" ? `${vt(op.at, tz, now)}<span class="bx-note" data-op-check>${esc(op.what)} at ${esc(hm(op.opensMs))}</span>`
      : op && op.state === "now" ? `<b class="ev-checknow" data-op-check="now">Check now</b><span class="bx-note">${esc(op.what)} at ${esc(hm(op.opensMs))}</span>`
      : "Now: use radar, lightning detection and NWS warnings.";
  }
  /* a page left open: the checkpoint moves on with the clock (upcoming, Check now, then live monitoring once gates open)
     without a reload or a weather request. Only the Next check row and the Sources note change; the selected forecast
     hour, the warning and everything else stay as they are. Runs each minute, when the tab is shown again, and exactly
     at the next checkpoint or gate time. */
  let opTimer = null;
  /* Ask helper (EventAsk; Neil inside the panel): reads the briefing already on the page; no weather request of its own. Toolbar + floating launcher. */
  let lastAsk = null;
  const ask = window.EventAsk ? window.EventAsk.mount($("askHelper"), { topButton: $("askTop"),
    getX: () => (lastAsk && lastRes ? { C, S, ctx: lastRes.ctx, b: lastAsk.b, V: lastAsk.V, op: S.opCheck({ now: Date.now() }, lastAsk.b), alerts: lastRes.alerts, alertsAvailable: lastRes.alertsAvailable,
      thr: lastAsk.thr, ev, tz: lastAsk.tz, now: Date.now(), multiDayAll: dayList.length > 1 && (!ev.day), lightning: lastAsk.lightAll && lastAsk.lightAll.word } : null),
    onLink: (href) => { if (href === "#secHourly") { jumpHourly(); return; } const t = document.querySelector(href); if (t) { if (t.tagName === "DETAILS") t.open = true; t.scrollIntoView({ behavior: "smooth", block: "start" }); } } }) : null;
  /* phones: the floating Ask launcher stays hidden while the key facts (#keys) are on screen, so it never covers a line of
     them; the toolbar's Ask is always there. It appears once the facts scroll away. */
  if ($("askHelper") && $("keys") && "IntersectionObserver" in window) {
    const mq = matchMedia("(max-width: 600px)"); let factsShown = false;
    const quiet = () => $("askHelper").classList.toggle("ask-quiet", mq.matches && factsShown);
    new IntersectionObserver((es) => { factsShown = es[es.length - 1].isIntersecting; quiet(); }).observe($("keys"));
    if (mq.addEventListener) mq.addEventListener("change", quiet);
  }
  function refreshCheck() {
    clearTimeout(opTimer); if (!lastView || !lastView.b || !ev) return;
    const now = Date.now(), tz = ev.tz, op = S.opCheck({ now }, lastView.b), dd = document.querySelector("#keys dd.ev-next");
    if (dd) { const html = nextCheckHtml(op, tz, now); if (dd.innerHTML !== html) dd.innerHTML = html; }
    const note = $("checksNote"); if (note) note.textContent = op && op.state === "upcoming" ? `next ${fmt.time(op.at, tz)}` : op && op.state === "now" ? "check now" : "";
    const nextAt = op && op.state === "upcoming" ? op.at : op && op.state === "now" ? op.opensMs : null;
    if (nextAt && nextAt - now < 24 * 3600e3) opTimer = setTimeout(refreshCheck, Math.max(250, nextAt - now + 50));
  }
  /* a material gap in the guidance belongs next to the decision; routine counts stay under Sources */
  function gapFlag(res) {
    const f = res.eventFeeds || res.feeds, host = $("gapFlag"); if (!f || !host) return;
    const total = f.used.length + f.missing.length, material = total && f.used.length / total < 0.7;
    host.hidden = !material;
    /* one line: what is missing and the hours it affects; each source's own reason sits one tap away */
    if (material) host.innerHTML = `<span class="ev-kind" data-kind="missing">Missing guidance</span> ${esc(f.used.length)} of ${esc(total)} model sources reach these hours (missing ${esc(f.missing.slice(0, 3).map((m) => m.name).join(", "))}${f.missing.length > 3 ? ` and ${f.missing.length - 3} more` : ""}). Treat timing as rough.`
      + `<details class="ev-gapwhy"><summary>Why each source is missing</summary><ul>${f.missing.map((m) => `<li>${esc(m.name)}: ${esc(m.why || "no answer")}</li>`).join("")}</ul></details>`;
  }
  /* lightning potential across the event: the strongest hourly tier, said plainly; missing guidance never reads Low */
  function lightningOf(PS) {
    const live = PS.filter((p) => p.covered), withL = live.filter((p) => p.lightning.state !== "missing");
    const RANK = { Low: 0, Moderate: 1, High: 2 };
    if (!withL.length) return { word: live.length ? "Unavailable" : "Not available yet", note: "No lightning guidance reaches these hours. Use lightning detection and NWS forecasts.", state: "missing" };
    const w = withL.reduce((a, p) => (RANK[p.lightning.word] > RANK[a] ? p.lightning.word : a), "Low"), limited = withL.length < live.length || withL.some((p) => p.lightning.state === "limited");
    return { word: limited ? `${w} · limited guidance` : w, base: w, limited, state: limited ? "limited" : "ok",
      note: `${w === "Low" ? "Low is not zero. " : ""}${limited ? "Some hours have no lightning guidance." : ""}` };
  }
  /* NWS thunderstorm wording during the event, and one line when it differs from the model signal */
  function thunderNote(nwsTh, L, tz) {
    if (!nwsTh.length && !(L && (L.base === "Moderate" || L.base === "High"))) return "";
    const words = [...new Set(nwsTh.map((h) => h.short))].slice(0, 3).join("; ");
    const span = nwsTh.length ? `${fmt.time(nwsTh[0].s, tz)} – ${fmt.clock(nwsTh[nwsTh.length - 1].e, tz)}` : "";
    const diff = nwsTh.length && L && L.base === "Low" ? "The NWS mentions thunderstorms while the model signal is low; treat thunderstorms as possible."
      : !nwsTh.length && L && (L.base === "Moderate" || L.base === "High") ? "The models show lightning potential that the NWS forecast doesn't mention for these hours; check for updates."
      : !nwsTh.length ? "" : "";
    return `<div class="bx-thunder" data-nws-thunder>${nwsTh.length ? `<b>NWS thunderstorm wording:</b> ${esc(words)} <span class="bx-note">(${esc(span)})</span>` : "<b>NWS:</b> no thunderstorms in the hourly wording for the event."}${diff ? `<span class="bx-note" style="display:block">${esc(diff)}</span>` : ""}</div>`;
  }
  /* ---- hour-by-hour grid: setup through teardown, the briefing engine's concerns per hour, the blend's values ---- */
  /* ---- winter: what could stick, for events with snow or near-freezing precipitation ----
     The Winter page's own read (OpsCore.winter.stickRead) over the event's hours, from the same inputs that page uses:
     snow ensembles (the Winter page's saved weights, else its defaults) and the deterministic models' type, wet-bulb and
     ground temperature. Loaded only when the event's blend has snow, or precipitation at 35°F or colder. */
  let winterGen = 0;
  async function winterRead(V) {
    const my = ++winterGen, box = $("evWinter"), W = C.winter;
    const wintry = window.EventHourlyCharts.wintry(V); // the same test the dashboard's snow tile uses
    if (lastView) lastView.winter = null;
    if (!wintry || !box) { if (box) { box.hidden = true; box.innerHTML = ""; } return; }
    box.hidden = false; box.innerHTML = '<p class="bx-note">Winter: checking what could stick at the venue…</p>';
    const where = { lat: ev.loc.lat, lon: ev.loc.lon }, ES = C.config.winter, DS = C.config.winterDet;
    let E = null, D = null;
    try { [E, D] = await Promise.all([O.Data.loadEnsemble(ES, where), O.Data.loadModels(DS, { ...where, days: 5 })]); } catch (e) { E = E || { empty: true }; }
    if (my !== winterGen) return;
    const sv = O.store.get("ops_winter_models", {}) || {}, wOf = (m) => (sv[m.id] ? (sv[m.id].on ? sv[m.id].w : 0) : m.on === false ? 0 : m.w);
    const members = (k) => (!E || E.empty ? [] : ES.models.flatMap((m) => { const arrs = (E.ens[m.id] && E.ens[m.id][k]) || [], w = wOf(m); return w > 0 && arrs.length ? arrs.map((a) => ({ e: m, w: w / arrs.length, a })) : []; }));
    const snow = members("snowfall"), temp = members("temperature_2m");
    const s = E && !E.empty ? E.ms.indexOf(V.span[0]) : -1, eEnd = E && !E.empty ? E.ms.indexOf(V.span[V.span.length - 1]) : -1;
    let det = null;
    if (D && !D.empty) { det = { ms: D.ms, rows: {} }; Object.keys(D.models).forEach((id) => { const md = D.models[id]; det.rows[id] = W.series(md.h, D.times.length, md.elev); }); }
    const link = `winter.html?lat=${encodeURIComponent(ev.loc.lat)}&lon=${encodeURIComponent(ev.loc.lon)}&name=${encodeURIComponent(ev.loc.name)}`;
    if (s < 0 || eEnd < 0 || !snow.length) {
      box.innerHTML = `<div class="ev-wbox"><b>Winter: what could stick</b><p class="bx-note">The winter guidance didn't load or doesn't reach these hours yet, so sticking can't be judged here. <a href="${esc(link)}">Open Winter</a> for the latest.</p></div>`;
      return;
    }
    const R = W.stickRead(W.readHours({ ms: E.ms, snow, temp, det, ids: DS.models.map((m) => m.id), s, e: eEnd + 1, lead: 12 }), W.windowStats(snow, s, eEnd + 1));
    if (lastView) lastView.winter = R;
    const word = { favored: "Favored", possible: "Possible", unlikely: "Unlikely", none: "No snow" }, tierOf = { favored: "prepare", possible: "monitor", unlikely: "normal", none: "nodata" };
    const at = (ms) => U.fmt.clock ? U.fmt.clock(ms, ev.tz) : new Date(ms).toLocaleTimeString("en-US", { timeZone: ev.tz, hour: "numeric", minute: "2-digit" });
    const lvl = (k) => `<span class="evc-tbadge" style="--tier:var(--${tierOf[k] || "nodata"});--tier-ink:var(--${tierOf[k] || "nodata"}-ink)">${esc(word[k] || k)}</span>`;
    const A = R.amount, inch = (x) => (fin(x) ? x.toFixed(1) : "no data");
    box.innerHTML = `<div class="ev-wbox" data-winter="${esc(R.status)}"><b>Winter: what could stick</b>${R.status === "snow" ? `
      <div class="ev-wrow"><span>Grass &amp; elevated surfaces</span>${lvl(R.grass.level)}<span>Paved roads &amp; sidewalks</span>${lvl(R.paved.level)}</div>
      ${R.ranges.length ? `<p><b>When:</b> ${R.ranges.map((r) => `${esc(at(r.s))}–${esc(at(r.e + H))}`).join(", ")}</p>` : ""}
      ${R.callouts.length ? `<ul>${R.callouts.map((c) => `<li><b>${esc(at(c.ms))}</b> · ${esc(c.text)}</li>`).join("")}</ul>` : ""}
      ${A ? `<p class="bx-note">Snowfall potential: typical ${inch(A.p50)} in., higher outcome ${inch(A.p90)} in. (modeled snowfall before melting, ${esc(A.conf)} confidence). Bridges and untreated roads are not assessed.</p>` : ""}
      ${R.conflict ? `<p class="bx-note"><b>Conflicting guidance:</b> ${esc(R.conflict)}.</p>` : ""}`
      : R.status === "dry" ? '<p class="bx-note">Little or no snow in the winter guidance for these hours; nothing expected to stick.</p>'
      : '<p class="bx-note">Not enough winter guidance to judge what could stick.</p>'}
      <p class="bx-note"><a href="${esc(link)}">Open Winter</a> for the full read, odds and timing.</p></div>`;
  }
  function hourGrid(V, now, res) {
    const G = window.HourlyGrid;
    /* Keep the original NWS thunder intervals beside the hourly precipitation type. */
    let nwsAxis = null; try { if (res?.NW?.ok) nwsAxis = C.nws.onAxis(res.NW, V.span); } catch (e) { /* the charts can still draw model guidance */ }
    const nwsTypes = nwsAxis?.ptype || [], nwsThunder = nwsAxis?.thunderIv || [];
    if (chartController) chartController.destroy();
    const pick = (ms) => (fin(ms) ? Math.min(V.span[V.span.length - 1], Math.max(V.span[0], Math.floor(ms / H) * H)) : V.span[0]);
    /* the columns are hours ending at their time: an untouched selection at a start instant (the event's start, 4:00 PM, or
       a concern's start, "rain from 1 PM") opens on the hour holding it (4–5 PM, 1–2 PM), not the hour before; a clicked
       hour is already a column */
    const cur = bus && bus.get(), sel0 = pick(fin(cur) && cur === selStart ? Math.floor(cur / H) * H + H : cur);
    /* sunrise and sunset inside these hours: marked on the charts at their exact time, on the data table's column for the
       hour that contains them (columns are labelled by the hour they end), and listed over the charts */
    const D = lastView && lastView.daylight, sun = window.EventDaylight && window.EventDaylight.sunMarks ? window.EventDaylight.sunMarks(D, V.span, !!V.custom) : [];
    const grid = G.render($("evGrid"), { marks: sun.map((m) => ({ ms: m.col, kind: m.kind, at: (m.ms - m.from) / H, text: `${m.kind === "rise" ? "☀↑ Sunrise" : "☀↓ Sunset"} ${m.label.replace(/^Sun(rise|set) /, "")}` })), axis: V.axis, rows: V.rows, selected: sel0, now, label: "Event hour by hour", caption: C.event.hasSlots(ev) ? "Event weather hour by hour, across your time slots" : "Event weather hour by hour, setup through teardown",
      onSelect: (ms) => { if (bus) bus.set(ms, "grid"); } });
    /* the key, shown plainly under the charts and the table: no separate "how to read" disclosure */
    $("evGridLegend").innerHTML = `${G.legend(V.legend)}<p class="bx-note ev-shareto"><button type="button" class="bx-link" data-open-share="table">Share a link or export this table as a TV image (PNG)</button></p>`;
    $("hourlyDaylight").innerHTML = "";
    chartController = window.EventHourlyCharts.render($("evCharts"), { view: V, selected: sel0, tz: ev.tz, gustLimit: ev.gust || 25, nwsTypes, nwsThunder, sun, hourNav: dayList.length > 1 ? "none" : "primary", enter: chartEnter, onWindow: () => dayButtons(), onSelect: ms => { if (bus) bus.set(ms, "variable-charts"); } }); chartEnter = null;
    /* the dashboard under the callouts: the same view, the same selected hour */
    if (dashController) dashController.destroy();
    $("evDash").hidden = false;
    dashController = window.EventHourlyCharts.dashboard($("evDash"), { view: V, tz: ev.tz, gustLimit: ev.gust || 25, selected: sel0, gapText: lastLead && lastLead.L.gaps.incomplete, schedule: C.event.hasSlots(ev) ? window.EventHourlyCharts.glanceSchedule(C.event.windows(ev)) : null,
      onSelect: (ms) => { if (bus) bus.set(ms, "dashboard"); }, onOpenHourly: () => jumpHourly() });
    lastHourly = { V, nwsTypes, sun }; ["shareImage"].forEach((id) => { $(id).disabled = false; $(id).title = "Save a 1920 × 1080 image of these hours for a TV display"; }); $("evChartsSec").hidden = false;
    /* a display link opens straight to the hourly table (…#hourly) or to the four charts on the page (…#charts) */
    if ((location.hash === "#hourly" || location.hash === "#charts") && !hourlyJumped) { hourlyJumped = true; const charts = location.hash === "#charts", d = charts ? $("evChartsSec") : $("secHourly");
      /* alerts, the map and late sources can still grow the page above; keep the section in place until the viewer acts */
      let user = false; const stop = () => { user = true; }; ["wheel", "touchstart", "keydown", "mousedown"].forEach((t) => addEventListener(t, stop, { once: true, passive: true }));
      [0, 400, 1200, 2500, 5000].forEach((ms) => setTimeout(() => { if (!user) d.scrollIntoView({ block: "start" }); }, ms)); }
    if (bus) bus.on((ms) => { const hm = Math.floor(ms / H) * H; if (V.span.includes(hm)) { grid.setSelected(hm); chartController.setSelected(hm); if (dashController) dashController.setSelected(hm); } });
  }
  function briefingUpdate(event, b, V, res) {
    const host = $("briefUpdate"); host.hidden = true;
    if (!isStored() || isSample()) return;
    const history = window.EventBriefingHistory;
    const current = history.snapshot(event, b, V, res);
    let delta; try { delta = history.visit(localStorage, event.id, current); } catch { delta = { state: "first", stored: false, items: [] }; }
    lastView.update = delta;
    if (delta.state === "first" && delta.stored) return;
    const note = delta.state === "recipe-changed" ? "Your blend recipe changed. Weather trends start fresh with these weights." : delta.state === "sources-changed" ? "Model source coverage changed. Weather trends are not compared across different contributors or missing hours."
      : delta.state === "event-changed" ? "Your venue, schedule or gust limit changed. This briefing starts a new comparison."
      : delta.state === "no-overlap" ? "There is not enough matching future guidance to compare yet."
      : !delta.stored ? "This browser could not save the briefing. Changes cannot be remembered reliably."
      : delta.items.length ? "" : "No meaningful change in the matching event hours since your last briefing.";
    const better = delta.items.filter((x) => x.trend === "better").length, allBetter = better > 0 && better === delta.items.length;
    host.className = !delta.items.length ? "brief-update quiet" : allBetter ? "brief-update has-changes is-better" : "brief-update has-changes";
    host.hidden = !delta.items.length; // routine notes (no change, recipe or source changes) are not briefing news
    const tag = (x) => x.kind === "alert" ? "New alert" : x.trend === "better" ? "Better" : x.trend === "timing" ? "Timing" : "Worse";
    host.innerHTML = `${delta.items.length ? `<h2>${allBetter ? "Improved since your last briefing" : "Since your last briefing"}</h2><ul>`+delta.items.map(x=>`<li class="is-${x.trend||'alert'}"><b>${tag(x)}:</b> ${esc(x.text)}</li>`).join("")+'</ul>' : ''}${note ? `<p>${esc(note)}</p>` : ''}${delta.previousAt ? `<small>Compared with ${esc(BUI.date(delta.previousAt,event.tz))}, ${esc(fmt.clock(delta.previousAt,event.tz))} ${esc(fmt.zone(delta.previousAt,event.tz))}. Saved only in this browser.</small>` : ''}`;
  }
  function monitoringHandoff(event, b, now) {
    if (event.loc.approximate) { $("opsHandoff").hidden = true; return; }
    const K = window.EventOpsHandoff, host = $("opsHandoff"), data = K.payload(event,b,now), day = K.eventDay(event,b,now);
    let address = null; try { address = K.baseAddress(localStorage.getItem(K.KEY) || ""); } catch {}
    host.hidden = false; host.className = `ops-handoff${day ? " is-event-day" : ""}`;
    const url = address ? K.link(address,data) : null;
    host.innerHTML = `<h2>${day ? "Event day: switch to live monitoring" : "Ready for event day"}</h2><p>Use OPE for live radar and lightning monitoring. The forecast below is for planning; your venue’s lightning policy governs stop and resume decisions.</p><div class="ops-actions">${url ? `<a class="bx-btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Open venue in OPE ↗</a>` : ''}<button type="button" class="bx-btn" data-copy-venue>Copy venue &amp; coordinates</button></div><details class="bx-more" ${!address ? '' : ''}><summary>${address ? "OPE connection" : "Connect your OPE address"}</summary><p class="bx-note">OPE must be running with the Forecast Ops handoff update. This opens a venue review, not an automatic change to the monitored site.</p><label class="bx-note">OPE address <input type="url" data-ops-address placeholder="http://localhost:3000" value="${esc(address||'')}" /></label><button type="button" class="bx-btn" data-save-ops>Save address</button><p class="bx-note" data-ops-note aria-live="polite"></p></details><textarea data-copy-fallback hidden readonly aria-label="Venue details to copy"></textarea>`;
    if (!day) { const sec = $("secChecks"); sec.append(host); } else { $("briefUpdate").after(host); }
    host.querySelector("[data-save-ops]").onclick = () => { const v = K.baseAddress(host.querySelector("[data-ops-address]").value); const note = host.querySelector("[data-ops-note]"); if (!v) { note.textContent = "Use an HTTPS address, or HTTP localhost for your local OPE. Do not include a token, query string or password."; return; } try { localStorage.setItem(K.KEY,v); monitoringHandoff(event,b,now); } catch { note.textContent = "This browser could not save the address."; } };
    host.querySelector("[data-copy-venue]").onclick = async () => { const text = K.venueText(data), button = host.querySelector("[data-copy-venue]"); try { await navigator.clipboard.writeText(text); button.textContent = "Venue copied"; } catch { const box = host.querySelector("[data-copy-fallback]"); box.hidden = false; box.value = text; box.select(); } };
  }
  /* Early weather outlook (event-outlook.js): the daily Forecast Blend for the event dates the hourly briefing doesn't
     reach yet. Loaded only then, separately from the briefing; nothing hourly is inferred from it. */
  function earlyOutlook(res, R, around) {
    const host = $("outlook"), my = gen; host.innerHTML = ""; host.hidden = true; delete document.body.dataset.outlook;
    if (!R || (R.state !== "pending" && R.state !== "partial")) return;
    const ctx = res.ctx, tz = ev.tz, now = ctx.now, ms = ctx.B.ms, hourlyEndMs = ms.length ? ms[ms.length - 1] + H : now, windows = C.event.windows(ev);
    const f = { dayName: (k) => new Date(k + "T12:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }), when: (t) => `${around(t)} ${fmt.zone(t, tz)}`, first: R.names && R.names[0] };
    const remind = R.state === "pending" && R.readyAt ? remindHtml(R.readyAt, "Add a calendar reminder") : "";
    const show = (rows) => {
      if (my !== gen) return;
      const m = window.EventOutlook.build({ windows, rows, hourlyEndMs, R, day: (t) => C.time.toLocal(t, tz).slice(0, 10), now });
      host.innerHTML = window.EventOutlook.html(m, f, remind); host.hidden = !host.innerHTML; document.body.dataset.outlook = m.state;
      if (R.state === "pending" && host.innerHTML) { $("coverage").hidden = true; $("coverage").innerHTML = ""; } // the outlook carries the timing and the one reminder
      host.querySelectorAll("[data-remind]").forEach((a) => a.addEventListener("click", () => U.track("reminder_exported", { via: a.dataset.remind })));
    };
    const start = Math.min(...windows.map((w) => w.startMs));
    if (start >= now + (window.EventOutlook.OUTLOOK_DAYS - 1) * 864e5) { show([]); return; } // past the daily outlook: no request
    host.hidden = false; host.innerHTML = '<p class="bx-note">Loading the early outlook…</p>';
    U.outlook({ lat: ev.loc.lat, lon: ev.loc.lon }, { ws: (res.RB || {}).ws || ctx.ws, rules: (res.RB || {}).rules || ctx.rules, NW: res.NW })
      .then((r) => show(r.empty ? null : r.rows), () => show(null));
  }
  function remindHtml(atMs, label) {
    const r = S.reminder(ev, atMs, link()), ics = "data:text/calendar;charset=utf-8," + encodeURIComponent(r.ics);
    const h = Math.ceil(atMs / H) * H, when = `${fmt.day(h, ev.tz)}, about ${fmt.clock(h, ev.tz)} ${fmt.zone(h, ev.tz)}`;
    return `<details class="bx-remind"><summary class="bx-btn">${esc(label)}</summary><div class="opts"><p class="bx-note" style="margin:0;flex-basis:100%">Set for ${esc(when)}, the estimated time the full briefing will be ready. It links back to this event.</p><a class="bx-btn" data-remind="google" href="${esc(r.google)}" target="_blank" rel="noopener">Google Calendar</a><a class="bx-btn" data-remind="ics" href="${ics}" download="weather-briefing-reminder.ics">Apple / Outlook (.ics)</a></div></details>`;
  }
  /* ---- supporting detail ---- */
  function detail(b, ctx, thr) {
    const tz = ev.tz;
    const ages = S.guidanceAge(ctx, U.NAMES), words = [...new Set((ctx.nws && ctx.nws.hourly ? ctx.nws.hourly : []).filter((h) => h.s < b.all.endMs && h.e > b.all.startMs).map((h) => h.short).filter(Boolean))];
    const mq = new URLSearchParams({ lat: ev.loc.lat, lon: ev.loc.lon, name: ev.loc.name });
    $("sourcesNote").textContent = lastRes && (lastRes.eventFeeds || lastRes.feeds) ? `${(lastRes.eventFeeds || lastRes.feeds).used.length} of ${(lastRes.eventFeeds || lastRes.feeds).used.length + (lastRes.eventFeeds || lastRes.feeds).missing.length} sources` : "";
    $("detailBody").innerHTML = `
      <details><summary>All concerns</summary>${b.concerns.length ? `<ul class="bx-list" style="margin-top:8px">${b.concerns.map((c) => `<li><b>${esc(c.label)}: ${esc(c.word.toLowerCase())}.</b> ${esc(c.why)}. ${c.from != null ? "Most likely " + esc(fmt.span(c.from, c.to, tz)) + ". " : ""}Timing: ${esc(c.certainty.word)}.</li>`).join("")}</ul>` : (b.coverage === "full" ? '<p class="bx-note">No hazard reaches a planning threshold.</p>' : '<p class="bx-note">Concerns are listed once the guidance reaches every phase.</p>')}</details>
      <details><summary>NWS forecast wording</summary><p>${words.length ? esc(words.slice(0, 6).join(" → ")) : "NWS hourly wording unavailable."}</p></details>
      ${lastView ? `<details id="ensDetail"><summary>Rain across ensemble members (a different measure)</summary><p class="bx-note">The share of ensemble model runs with at least 0.01″ of rain at some point during each part of the event. It is not the hourly rain chance shown above, and it usually differs from it.</p><table class="bx-age"><tbody>${lastView.PS.map((P) => `<tr><td>${esc(P.label)}</td><td class="n">${P.ensemble != null ? esc(U.pct(P.ensemble * 100)) + " of members" : "not available"}</td></tr>`).join("")}</tbody></table></details>` : ""}
      <details><summary>Why the numbers can differ</summary><p class="bx-note">Rain chance is the blended hourly chance of rain at the venue's exact location; each part of the event shows its highest single hour, which is not the chance of rain sometime during that part. The rating in the headline (watch, plan for it, likely disruptive) weighs all the guidance for each part, including the ensemble share and how much rain falls, so a part can be rated “plan for it” with a modest hourly chance, or the reverse. The NWS forecast is issued separately and is shown alongside, not mixed in.</p></details>
      <details><summary>How this briefing is built</summary><p class="bx-note">Values are the Forecast Ops model blend (${esc(lastRes.recipe)}${lastRes.market.tuned ? "" : ", unverified for this market"}) at the venue's coordinates, the same calculation as Model Blend. Lightning potential uses the Thunder page's tiers: Low (its LOW tier, not zero), Moderate (MARGINAL or ELEVATED), High (HIGH); hours without thunder guidance read Unavailable. It describes forecast potential, not detected lightning. NWS thunder percentages are rounded to the nearest 5%; a multi-hour NWS value repeats across its interval.${lastView && lastView.V && lastView.V.note ? ` Hour by hour: ${esc(lastView.V.note)} Tap an hour to select it in every chart and the table.` : ""} Ratings use display thresholds: gusts ${thr.gust}/35/45 mph; rain 20/50/70% of ensemble members or 0.02/0.1/0.25″; snow 0.05/0.3/1″; heat 90/95°; feels-like 32/20°. They are not calibrated probabilities. Timing compares when each model source first shows the hazard.</p></details>
      <details><summary>Sources and how recent they are</summary><table class="bx-age"><tbody>${ages.map((a) => `<tr><td>${esc(a.name)}</td><td class="n ${a.late ? "bx-late" : ""}">${a.unknown ? "run time unknown" : esc(fmt.age(a.ageH)) + " old" + (a.late ? " · late" : "")}</td></tr>`).join("")}</tbody></table></details>
      <p style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><a class="bx-btn" href="meteorologist-beta.html?${mq}">Meteorologist view of this venue</a><button class="bx-btn" type="button" id="printBtn">Print / PDF</button></p>`;
    $("printBtn").addEventListener("click", () => { printView(lastRes); window.print(); });
    $("foot").innerHTML = `<span>Model guidance only, not an official forecast or warning. Follow NWS warnings and your venue's lightning policy.</span><span>Data: Open-Meteo (CC BY 4.0), NWS, NOAA HRRR. ${lastRes.problems.length ? `Partial data: ${esc(lastRes.problems.slice(0, 3).join("; "))}.` : ""}</span><span>Your events and venues are stored only in this browser.</span>`;
  }

  /* ---- printout: two US Letter pages for a typical single-day event, built from the same values as the screen ---- */
  function printView(res) {
    const host = $("printView"); if (!host || !lastView || !res) return;
    renderSupport(res, lastView.b);
    host.innerHTML = BUI.printMarkup({ ev: ev.day ? { ...ev, name: `${ev.name} · ${ev.day.label}` } : ev, res: { ...res, feeds: res.eventFeeds || res.feeds }, view: lastView, S, U });
    BUI.fitPrint(host); // two sheets whatever the content: tighten spacing on a page that would spill onto a third
    printReady(true);
  }
  /* the top Print button is live only once a full briefing exists to print */
  function printReady(on) { const b = $("printTop"); if (!b) return; b.disabled = !on; b.title = on ? "Print or save the two-page briefing" : "Available once the briefing loads"; }
  /* TV displays: a 1920 x 1080 image of the hourly charts, or a link that opens them (no sign-in; the event is in the link) */
  /* ---- sharing: one set of actions, from the Share menu or from Hour by hour ---- */
  async function exportImage(themeSel, msg, layoutSel) {
    if (!lastHourly) { msg.textContent = "The image is available once the hourly forecast covers this event."; return; }
    const when = (ms) => (fin(ms) ? `${new Date(ms).toLocaleString("en-US", { timeZone: ev.tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} ${fmt.zone(ms, ev.tz)}` : "Unavailable");
    const now = Date.now(), l = C.time.toLocal(now, ev.tz); // file name: the export time, venue-local
    try {
      /* a multi-day event's day view names which day of the set the image shows ("Day 2 of 4 · Sat, Dec 26 …") */
      const data = { title: $("evName").textContent, venue: $("evVenue").textContent, when: (ev.day ? `Day ${ev.day.index + 1} of ${ev.day.count} · ` : "") + $("evWhen").textContent, takeaway: $("decision").textContent,
        daylight: lastView && lastView.daylight && lastView.daylight.note ? lastView.daylight.note : "",
        daylightLine: lastView && lastView.daylight && window.EventDaylight ? window.EventDaylight.lineText(lastView.daylight) : "",
        updated: when(updatedMs), zone: fmt.zone(lastHourly.V.span[0], ev.tz), view: lastHourly.V, nwsTypes: lastHourly.nwsTypes, gustLimit: ev.gust || 25, sun: lastHourly.sun || [],
        /* the four charts (default) or the hourly table, both 1920 x 1080 */
        layout: layoutSel && layoutSel.value === "table" ? "table" : "charts",
        stamp: `${l.slice(0, 10)}-${l.slice(11, 13)}${l.slice(14, 16)}`,
        /* Match page theme (default), or an explicit Light / Dark PNG without switching the site */
        theme: themeSel.value === "match" ? (document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark") : themeSel.value };
      window.__lastHourly = data; // read-only test hook
      const r = await window.EventTvExport.exportPng(data);
      msg.textContent = `Saved ${r.name} (1920 × 1080, ${data.layout === "table" ? "hourly table" : "four charts"}, ${data.theme}): the forecast as of ${data.updated}.`;
    } catch (e) { msg.textContent = `Couldn't make the image (${e.message}).`; }
  }
  async function copyLink(kind, msg) {
    const url = link() + (kind === "hourly" ? "#hourly" : kind === "charts" ? "#charts" : "");
    const said = kind === "hourly" ? "Hourly display link copied. It opens the hourly table on any device, with the forecast loaded when it's opened."
      : kind === "charts" ? "Charts link copied. It opens the four hourly charts on any device, with the forecast loaded when it's opened."
      : "Event link copied. It opens this event on any device, with the forecast loaded when it's opened.";
    try { await navigator.clipboard.writeText(url); msg.textContent = said; } catch (e) { msg.textContent = "Copy this link: " + url; }
    U.track("link_copied");
  }
  $("shareEvent").addEventListener("click", () => copyLink("event", $("shareMsg")));
  $("shareHourly").addEventListener("click", () => copyLink("hourly", $("shareMsg")));
  $("shareCharts").addEventListener("click", () => copyLink("charts", $("shareMsg")));
  $("shareImage").addEventListener("click", () => exportImage($("shareTheme"), $("shareMsg"), $("shareLayout")));
  /* "Share or export…" under the hourly table and over the charts: opens the one Share menu (no second set of buttons) */
  document.addEventListener("click", (e) => { const b = e.target.closest && e.target.closest("[data-open-share]"); if (!b) return;
    const m = $("shareMenu"); if (b.dataset.openShare === "table" || b.dataset.openShare === "charts") $("shareLayout").value = b.dataset.openShare;
    m.open = true; m.scrollIntoView({ block: "nearest" }); const first = b.dataset.openShare === "charts" ? $("shareCharts") : $("shareHourly"); first.focus({ preventScroll: false }); });
  $("shareMenu").addEventListener("toggle", () => { if ($("shareMenu").open) $("shareMsg").textContent = ""; });
  /* a tap outside closes the menu; the page's own clicks (the image download) don't */
  document.addEventListener("click", (e) => { if (e.isTrusted && $("shareMenu").open && !$("shareMenu").contains(e.target) && !(e.target.closest && e.target.closest("[data-open-share]"))) $("shareMenu").open = false; });
  /* the hourly table is on the page: a jump to it scrolls there and moves focus to its heading */
  function jumpHourly() { const d = $("secHourly"), h = $("secHourlyH"); d.scrollIntoView({ behavior: "smooth", block: "start" }); h.tabIndex = -1; h.focus({ preventScroll: true }); }
  $("printTop").addEventListener("click", () => { if (!lastRes) return; printView(lastRes); window.print(); });
  window.addEventListener("beforeprint", () => printView(lastRes));

  view();
})();
