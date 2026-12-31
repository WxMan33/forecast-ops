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
  /* private details (the event, a city, the day) travel in the URL fragment (#e=…), which browsers never send to a
     server, so no access log or third party sees them; older links carry them in the query (?e=…) and still open */
  const PRIVATE = ["e", "lat", "lon", "name", "tz", "day"];
  const hashParams = () => { const h = location.hash.slice(1); return new URLSearchParams(/=/.test(h) ? h : ""); };
  const hashView = () => { const h = location.hash.slice(1); return /=/.test(h) ? hashParams().get("v") || "" : h; };
  /* an older link: move its private details into the fragment now, so a refresh or a copied address doesn't send them again */
  if (PRIVATE.some((k) => Q.has(k))) { const u = new URL(location.href), h = hashParams(); PRIVATE.forEach((k) => { if (Q.has(k)) { if (!h.has(k)) h.set(k, Q.get(k)); u.searchParams.delete(k); } });
    const v = location.hash.slice(1); if (v && !/=/.test(v)) h.set("v", v); u.hash = h.toString(); history.replaceState(null, "", u.toString()); }
  /* read after the move above, so an older link's details count as the fragment's (no reload on return from #upcoming; ws3) */
  const HP = hashParams(), P = (k) => (HP.has(k) ? HP.get(k) : Q.get(k));
  /* the fragment's private details, kept when the day changes; a plain view (#upcoming) replaces them, as before */
  const setHashParam = (k, v) => { const u = new URL(location.href), h = hashParams(); h.set(k, v); u.hash = h.toString(); history.replaceState(null, "", u.toString()); };
  E.migrate(); // the earlier single saved event becomes the first item in Upcoming events
  /* the personal profile is opt-in (?data=personal): the page's own addresses keep it, so it never switches silently */
  const keepProfile = (u) => (/[?&]data=personal(&|$)/.test(location.search) ? u + (u.includes("?") ? "&" : "?") + "data=personal" : u);
  /* ?ev=<id> opens an event from Upcoming (and survives a refresh); otherwise the last one opened */
  const storedOk = (id) => { const x = id ? E.getEvent(id) : null; return x && (!C.event.validate(x).length || !fin(x.loc.lat)) ? x : null; };
  /* a link can carry a whole event (?e=…) or just a city (?lat=&lon=&name=&tz=) for a sample there */
  const linkEvent = P("e") ? S.eventFromParam(P("e"), C) : null;
  const linkCity = (() => { const lat = parseFloat(P("lat")), lon = parseFloat(P("lon")); return fin(lat) && fin(lon) ? { name: P("name") || `${lat.toFixed(3)}, ${lon.toFixed(3)}`, lat, lon, tz: P("tz") || null } : null; })();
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
  let plan = ev, dayPick = /^(\d{4}-\d{2}-\d{2}|all)$/.test(P("day") || "") ? P("day") : null, dayList = [];
  function applyDay(now = Date.now()) {
    dayList = DY ? DY.days(C, plan) : [];
    if (dayList.length < 2) { ev = plan; return; }
    if (dayPick === "all") { ev = plan; return; } // All days: the whole-event briefing and printout, as before
    if (!dayPick || !dayList.some((d) => d.date === dayPick)) dayPick = DY.defaultDay(dayList, now);
    ev = DY.dayEvent(C, plan, dayPick);
  }
  /* header "Overview": a real event (opened from a shared link or saved here) opens Overview at its venue; a sample keeps
     Overview's own point (a sample opened from a city link is already at that city) */
  const overviewHref = () => (isSample() ? O.shareUrl("index.html") : new URL("index.html", location.href).toString());
  /* a real event's venue reaches Overview through this site's own storage, never in the address */
  const syncOverview = () => { const a = document.querySelector(".bx-head-in > a.bx-btn:last-child"); if (!a) return; a.href = overviewHref();
    if (!a.dataset.venueHandoff) { a.dataset.venueHandoff = "1"; a.addEventListener("click", () => { if (!isSample()) O.store.set("ops_loc", { name: plan.loc.name, lat: plan.loc.lat, lon: plan.loc.lon }); }); } };
  const setPlan = (x) => { plan = x; applyDay(); syncOverview(); };
  applyDay();
  const isSample = () => !!plan.sample, isStored = () => !!(plan.id && E.getEvent(plan.id));
  /* a saved event opened again in a later session (approximate, per browser) */
  if (!linkEvent && !linkCity && !isSample()) { const last = O.store.get(SEEN, null); let sess = null; try { sess = sessionStorage.getItem("beta_sess_seen"); sessionStorage.setItem("beta_sess_seen", "1"); } catch (e) { /* no storage */ }
    if (last && !sess) U.track("event_revisited"); }
  /* the query says only which profile and sample; the event, its place and times, a city and the day go in the fragment */
  const link = (view = "") => { const u = new URL(location.href), sampleOnly = isSample() && plan.sampleKind && plan.loc.name === S.SAMPLES[plan.sampleKind].venue.name;
    u.search = new URLSearchParams(isSample() && plan.sampleKind ? { sample: plan.sampleKind } : {}).toString();
    u.searchParams.set("data", "commercial"); // a shared link always opens on the commercial profile: a personal (Open-Meteo) session never reaches a customer
    const h = new URLSearchParams(isSample() ? (sampleOnly ? {} : { lat: plan.loc.lat, lon: plan.loc.lon, name: plan.loc.name, tz: plan.tz }) : { e: S.eventToParam(plan) });
    if (ev.day) h.set("day", ev.day.date); else if (dayList.length > 1 && dayPick === "all") h.set("day", "all"); // a multi-day event opens on the day being looked at
    const x = !isSample() && window.EventThreats && window.EventThreats.shareParams ? window.EventThreats.shareParams(plan) : null; if (x) Object.entries(x).forEach(([k, v]) => h.set(k, v)); // weather threats: airports travel beside the event (they hint at its place), never inside e
    if (view && [...h.keys()].length) h.set("v", view);
    u.hash = [...h.keys()].length ? h.toString() : view;
    return u.toString(); };
  /* Print / PDF sits in the toolbar with the other page controls (before Feedback); live once a briefing is ready */
  const PRINT_ICON = '<svg class="bx-ico" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 6V1.5h8V6M4 12H2.5A1 1 0 0 1 1.5 11V7a1 1 0 0 1 1-1h11a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H12M4 9.5h8v5H4z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>';
  const ASK_ICON = '<svg class="bx-ico" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M6.2 6.2a1.9 1.9 0 1 1 2.6 1.8c-.5.2-.8.6-.8 1.1v.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="8" cy="11.6" r=".9" fill="currentColor"/></svg>';
  const head = U.header({ audience: "Event", other: { self: "event-beta.html", href: overviewHref(), label: "Home" }, ctx: `<div id="picker" class="bx-ctx" style="flex:1 1 auto"></div>`,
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
  syncOverview(); // the header's Overview hands a real event's venue over through storage, not the address
  /* on a phone the toolbar shows Print and Feedback as icons: keep their names for screen readers and a tooltip */
  const fbName = () => { const f = document.getElementById("bxFeedback"); if (f && !f.title) { f.title = "Feedback"; f.setAttribute("aria-label", "Feedback"); } };
  fbName(); addEventListener("load", fbName); setTimeout(fbName, 1500);
  { const pc = $("picker").querySelector(".bx-ppcopy"); if (pc) pc.title = "Copy a link to this event (also under Share)"; }
  /* first visit: the sample briefing says what it is and offers a blank event of the planner's own */
  $("addOwnBtn").addEventListener("click", () => UP.editEvent(null, { title: "Add event", onSaved: (rec) => { setPlan(rec); E.setLast(rec.id); O.store.set(SEEN, Date.now()); history.replaceState(null, "", keepProfile(`?ev=${encodeURIComponent(rec.id)}`)); upCount(); run(); } }));
  $("editBtn").addEventListener("click", () => UP.editEvent(plan, { title: isStored() ? "Edit event" : "Save as your event", onSaved: (rec) => { setPlan(rec); E.setLast(rec.id); O.store.set(SEEN, Date.now()); history.replaceState(null, "", keepProfile(`?ev=${encodeURIComponent(rec.id)}`)); upCount(); run(); } }));
  $("resetBtn").addEventListener("click", () => { E.setLast(null); history.replaceState(null, "", keepProfile(location.pathname)); dayPick = null; setPlan(sampleAt(null));
    if (missingId) { missingId = null; delete document.body.dataset.missing; const pc = $("picker").querySelector(".bx-ppcopy"); if (pc) pc.hidden = false; $("editBtn").hidden = false; $("shareMenu").hidden = false; $("resetBtn").textContent = "Use sample event"; $("secDetails") && ($("secDetails").hidden = false); briefStarted = true; }
    run(); });
  /* two views on one page: the briefing (main screen) and Upcoming events (#upcoming) */
  let briefStarted = false;
  function upCount() { const n = E.events().length; $("upLink").textContent = n ? `Upcoming events (${n})` : "Upcoming events"; }
  function view() {
    const up = hashView() === "upcoming"; document.body.dataset.view = up ? "upcoming" : "brief"; $("briefView").hidden = up; $("upView").hidden = !up;
    if (up) { U.track("upcoming_opened"); UP.render($("upView"), { onOpen: (id) => { location.href = keepProfile(`${location.pathname}?ev=${encodeURIComponent(id)}`); } }); window.scrollTo(0, 0); }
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
  /* another link pasted into this tab changes only the fragment: open what it carries, as a new address would */
  const carried = (h) => ["e", "lat", "lon", "name", "tz"].map((k) => h.get(k) || "").join("|");
  window.addEventListener("hashchange", () => { const h = hashParams(); if (/=/.test(location.hash) && carried(h) !== carried(HP)) { location.reload(); return; } view(); });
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
    const where = { lat: ev.loc.lat, lon: ev.loc.lon, tz: ev.tz || null }, mk = S.market(ev.loc.lat, ev.loc.lon); // tz: the venue's zone, for the axis when NWS is down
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
    /* a sample reads sample weather (event-sample-guidance.js): no request to the live model services; a test fixture that
       replaced U.load is used as is. The whole plan, not one day of it, so every day view shows the same weather */
    const res = isSample() && U.sampleLoad && U.load === U.liveLoad ? await U.sampleLoad(where, plan) : await U.load(where, { days });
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
      $("decision").textContent = "Weather guidance could not be loaded."; $("keys").innerHTML = `<p class="bx-note">${res.pointsOnly && res.problems[1] ? `${esc(res.problems[1])}. ` : ""}${wait > 120 ? `The guidance service asked us to wait about ${Math.ceil(wait / 60)} minutes. Try <span aria-hidden="true">↻</span> after ${esc(fmt.clock(Date.now() + wait * 1000, ev.tz))}.` : "Try <span aria-hidden='true'>↻</span> in a minute."}</p>`; retried = false; return;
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
    lastRes = res; window.__lastWeights = res.weights || null; render(res, opts); // read-only test hook: the blend weights in use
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
        if (fromEmpty && !lastView) { retried = false; $("decision").textContent = "Weather guidance could not be loaded."; $("keys").innerHTML = '<p class="bx-note">The forecast service kept limiting requests. Try <span aria-hidden="true">↻</span> in a minute.</p>'; coverageNote(null); }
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
    const span = (a, z) => { const x = clock(a), y = clock(z), ax = x.split(" "), ay = y.split(" "); return ax[1] && ax[1] === ay[1] ? `${ax[0]}–${y}` : `${x}–${y}`; };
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
    host.querySelectorAll("[data-day]").forEach((btn) => btn.addEventListener("click", () => { if (btn.dataset.day === dayPick) return;
      dayPick = btn.dataset.day; applyDay();
      setHashParam("day", dayPick);
      run(); }));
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
    /* sunrise and sunset sit once, in the Daylight strip above the parts: no part card repeats a sun time or a
       "Daylight" / "After dark" label (Brad, #84 8241171041, superseding the per-part tags of 8231473365) */
    /* the parts need no forecast: each with its name and times at once (loading, pending or failed); the briefing
       replaces these cards with the same parts and their weather */
    $("phases").innerHTML = phases.map((p, i) => `<div class="bx-phase pending" data-phase="${esc(p.key)}"><div>${partHead(p, i, ev.tz)}</div></div>`).join("");
  }
  /* a part's time range, each end kept whole so a time never wraps away from its AM/PM; the text is fmt.span's, unchanged */
  const spanHtml = (a, b, tz) => esc(fmt.span(a, b, tz)).split(" – ").map((x) => `<span class="nw">${x}</span>`).join(" – ");
  /* the part's name: the first child of .nm, so checks and the printout keep reading the label the same way */
  /* the part's planner-set type (Setup, Public, Teardown), drawn after its name from data-type (CSS), so the name's own
     text, which checks and the printout read, is unchanged; nothing for an untagged part */
  const partKind = (p) => { const sl = (ev.slots || []).find((x) => x.id === p.id), t = E.phaseOf(sl); return t ? ` data-phase-type="${t}" data-type="${E.PHASE_LABEL[t]}"` : ""; };
  const partHead = (p, i, tz) => `<div class="nm"><span class="lb"${partKind(p)}>${esc(p.label)}</span> <span class="tm">${spanHtml(p.startMs, p.endMs, tz)}</span></div>`;
  /* the rain-timing state the briefing uses for slots shorter than an hour, so the support panel says the same thing */
  function rainLimitedOf(b) {
    const t = b && (b.concerns || []).map((c) => c.key === "rain" && c.timing).find(Boolean);
    if (!t || !t.unread) return null;
    const ps = (t.limitedSpans || []).map((x) => b.phases.find((p) => p.startMs === x.s && p.endMs === x.e)).filter(Boolean);
    return { unread: t.unread, show: t.show || 0, where: ps.length ? ps.map((p) => `the ${p.label} slot`).join(" and ") : "a slot shorter than an hour" };
  }
  function renderSupport(res,b,now=Date.now()) {
    const open=$("sourceCoverage").querySelector('details')?.open;
    /* sources the venue has no NOAA site for (commercial) aren't expected here, so coverage doesn't list them */
    const notHere=res.ctx.B.notHere||[],req=res.RB?.ws?Object.fromEntries(Object.entries(res.RB.ws).filter(([id])=>!notHere.includes(id))):res.ctx.ws;
    res.support=window.ForecastSupport.analyze({C,B:res.ctx.B,requested:req,rules:res.ctx.rules,
      start:Math.max(b.all.startMs,Math.floor(now/3600e3)*3600e3),end:b.all.endMs,now,names:U.NAMES,meta:res.ctx.meta||{},nws:res.NW,rainLimited:rainLimitedOf(b)});
    $("sourceCoverage").innerHTML=BUI.sourceHtml({...res,feeds:res.eventFeeds||res.feeds})+(res.sample?'':window.ForecastSupport.html(res.support));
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
  /* commercial snow: NBM leads only when its snowfall covers every hour of the event's totals (the hours ending after the
     start through the end); otherwise the amount is the official NWS forecast's, labelled so, and the box says why */
  /* NBM's snowfall reaches every event hour: hourly to f048, then whole windows that fill the event exactly (ops-core sourceValue) */
  function nbmCovers(ctx, b) {
    const md = ctx.B.models.ncep_nbm_conus, ix = new Map(ctx.B.ms.map((m, i) => [m, i])), use = [];
    if (!md || !md.h || !md.h.snowfall) return false;
    for (let m = Math.floor(b.all.startMs / H) * H + H; m <= b.all.endMs; m += H) { if (!ix.has(m)) return false; use.push(ix.get(m)); }
    return !!C.blend.sourceValue(md, "snowfall", "sum", use, ctx.B);
  }
  function render(res, { recovered = false } = {}) {
    let ctx = res.ctx; const tz = ev.tz, now = ctx.now, thr = { gust: ev.gust || 25 };
    if (isSample() && !plan.picked) { const v = plan.loc.name === S.SAMPLE_VENUE.name ? null : plan.loc; setPlan({ ...S.pickSample(ctx, C, plan.tz, [1, 2, 3], v), picked: true }); context(); }
    /* guidance reused from this tab's short cache keeps its original retrieval time and is labelled as a saved copy
       (a copy under a minute old is simply current) */
    const got = Object.keys(ctx.ws).map((id) => ctx.B.models[id]).filter(Boolean), oldest = Math.min(...got.map((m) => Date.parse(m.retrievedAt)).filter(fin));
    const saved = got.some((m) => m.fromCache && ctx.B.viewedAt - Date.parse(m.retrievedAt) > 60e3);
    head.setUpdated(saved && fin(oldest) ? oldest : ctx.B.viewedAt, { saved: saved && fin(oldest) }); updatedMs = saved && fin(oldest) ? oldest : ctx.B.viewedAt;
    let b = S.eventBrief(ctx, ev, thr), snowFrom = res.snowFrom || null, snowWhy = null;
    if (b.error) { $("decision").textContent = b.error; return; }
    if (snowFrom === "NBM" && !nbmCovers(ctx, b)) {
      snowWhy = "NBM snowfall doesn't cover every event hour";
      const swap = ctx.ws.nws_grid ? "nws_grid" : null, rules = { ...(ctx.rules || {}), absoluteByVar: { ...((ctx.rules || {}).absoluteByVar || {}), snowfall: swap ? { [swap]: 1 } : {} } };
      ctx = { ...ctx, rules, opts: { ...ctx.opts, rules } }; snowFrom = swap ? "NWS" : null; b = S.eventBrief(ctx, ev, thr);
    }
    /* the operational check comes from the schedule and the clock (S.opCheck); the next model update is shown on its own,
       because it comes from each browser's own model metadata */
    const top = b.top, checks = S.checkAgain(ctx, b, U.NAMES), op = S.opCheck(ctx, b), mu = S.nextModelUpdate(ctx, U.NAMES, b.all.endMs);
    const next = op && op.state === "upcoming" ? { at: op.at, what: op.what } : op && op.state === "now" ? { at: op.at, what: `Check now: ${op.opens.toLowerCase()} at ${fmt.time(op.opensMs, tz)}`, now: true } : null;
    dayPicker(ctx, thr);
    /* one set of hourly values for everything below: the grid, the phase summaries and the printout */
    const V = window.HourlyViews.eventView({ C, S, M: window.HourlyModel, ctx, brief: b, thr, tz, now });
    V.snowFrom = snowFrom; V.snowWhy = snowWhy; // the commercial snow amount's one source (NBM guidance, else the NWS forecast) and why NBM isn't
    const PS = window.HourlyModel.phaseSummaries(S, b, V.hrs, V.cover, V.coverAt), live = PS.filter((p) => p.covered);
    const peak = live.filter((p) => p.peakPop).reduce((a, p) => (!a || p.peakPop.v > a.v ? p.peakPop : a), null);
    const lightAll = lightningOf(PS, O.Data.commercial ? nbmPeak(ctx.th, b.all.startMs, b.all.endMs) : null), nwsTh = window.HourlyModel.nwsThunder(ctx.nws, b.all.startMs, b.all.endMs);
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
      $("keys").innerHTML = callouts({ A, PS, live, peak, lightAll, op, R, tz, now, gapText: G.incompleteRain, gapAll: G.incomplete, PR: plannerRows(PL), un: b.unassessed });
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
      const lvl = p.level, status = past ? st(null, "Done") : lvl ? st(S.LEVEL_TIER[lvl], `${S.HAZARDS[p.top].label}: ${S.LEVEL_WORD[lvl].toLowerCase()}`) : gap ? st("monitor", "Guidance incomplete") : b.unassessed && b.unassessed.phases.includes(p.label) ? st(null, "Rain not assessed") : st(null, "No concern found");
      const temp = P.temp ? (Math.round(P.temp.lo) === Math.round(P.temp.hi) ? `${Math.round(P.temp.hi)}°` : `${Math.round(P.temp.lo)}–${Math.round(P.temp.hi)}°`) : "No data";
      const L = P.lightning, lw = lightAll.off ? "Not available" : L.state === "limited" ? `${L.word} · limited guidance` : L.word;
      const lim = !past && PL && PL.sum && PL.sum.chips[p.label], chip = lim ? `<div class="ev-limchip" data-limchip>Your limits: ${esc(lim.join(", "))}</div>` : "";
      return `<div class="bx-phase ${past ? "past" : ""}" data-phase="${esc(p.key)}"><div>${partHead(p, i, tz)}<div class="ps">${status}</div></div><div class="tp">${temp}</div>
        <div class="mt">${chip}<span data-row="rain">Rain <span class="nw"><b data-peak>${esc(P.peakPop ? (U.pctNone(P.peakPop.v) ? "No rain expected" : U.pct(P.peakPop.v)) : "No data")}</b>${P.peakPop && !U.pctNone(P.peakPop.v) ? ` <span class="bx-note">${esc(BUI.hourWindow(P.peakPop.at, tz))}</span>` : ""}</span>${popSrcNote(P.peakPop)}</span><span data-row="light">Lightning: <b data-light>${esc(lw)}</b></span><span data-row="gust">Gusts to <b>${esc(P.gust ? mph(P.gust.v) : "No data")}</b></span></div></div>`;
    }).join("");
    {
      $("nwsEv").innerHTML = thunderNote(nwsTh, lightAll, tz); }
    /* a NOAA model whose run stops before the event ends (or starts after it begins) is named, not dropped silently */
    const shortRuns = res.commercial && res.noaa && res.noaa.list && res.parts && res.parts.B ? res.noaa.list.filter((x) => { const md = res.parts.B.models[x.id], t = md && md.h.temperature_2m;
      if (!t) return false; // the run's own first and last valid times: 3- and 6-hourly steps leave gaps inside it, which don't count
      const tt = (md.payload && md.payload.times) || [], a = Date.parse(tt[0]), z = Date.parse(tt[tt.length - 1]);
      return !(a <= V.span[0] && V.span[V.span.length - 1] <= z); }).map((x) => x.name) : [];
    $("blendLine").innerHTML = (res.sample ? "<b>Sample weather</b>, made up to show how a briefing reads: not a forecast." : `<b>${res.commercial ? "Source" : "Model blend"}:</b> ${esc(U.blendLine(res))}. ${esc(res.verified)}`)
      + (shortRuns.length ? ` <span class="bx-note" data-short-run>The ${esc(shortRuns.join(" and "))} run${shortRuns.length > 1 ? "s don't" : " doesn't"} cover the whole event.</span>` : "");
    $("checksNote").textContent = op && op.state === "upcoming" ? `next ${fmt.time(op.at, tz)}` : op && op.state === "now" ? "check now" : "";
    $("checks").innerHTML = checks.length ? checks.map((c) => `<li><div class="when">${esc(fmt.time(c.at, tz))}<em>${esc(fmt.rel(c.at, now))}</em></div><div><b>${esc(c.what)}</b><div class="bx-note">${esc(c.why)}</div></div></li>`).join("") : '<li><div class="when">Now</div><div>Use radar, lightning detection and NWS warnings.</div></li>';
    /* ---- one selected time for the map and the hour-by-hour chart: the concern's start, or the event start ---- */
    const evStart = (b.phases.find((p) => p.key === "event") || b.phases[0]).startMs, focus = top && top.from != null ? top.from : evStart;
    const key = selectionKey(), prev = bus && selKey === key ? bus.get() : null;
    const keep = fin(prev) && prev >= b.all.startMs - 2 * H && prev < b.all.endMs + H ? prev : null;
    bus = U.timeBus(keep ?? focus); selKey = key;
    bus.on((ms) => { document.body.dataset.selected = ms; }); document.body.dataset.selected = bus.get();
    $("secMapH").textContent = res.sample ? "Forecast radar" : "Forecast radar · HRRR model"; // a sample names no model (heads-up#76, ws2)
    if (res.sample) $("map").innerHTML = '<p class="bx-note">The forecast map shows for your own events, not for sample weather.</p>';
    else if (S.market(ev.loc.lat, ev.loc.lon).map) U.mapPanel($("map"), { view: "venue", field: "refc", place: { ...ev.loc }, bus, tz, now, autoRun: true, parts: b.phases.map((p) => ({ key: p.key, label: p.label, startMs: p.startMs, endMs: p.endMs })) }); else U.mapUnavailable($("map"), ev.loc);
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
  /* where a rain chance came from: an NWS period chance (6 or 12 h, repeated per hour) is named so, not "hourly" */
  const popSrcNote = (pk) => { const s = pk && C.blend.popSource ? C.blend.popSource(pk.src) : null; return s ? ` <span class="bx-note" data-pop-src="${s.key}">${esc(s.text)}</span>` : ""; };
  function callouts({ A, PS, live, peak, lightAll, op = null, R, tz, now, gapText = "", gapAll = "", PR = plannerRows(null), un = null }) {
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
    const rainDd = rain ? `<dd${tierCls(rain)}>Up to ${esc(U.pct(peak ? peak.v : (rain.peak && rain.peak.v)))} in the likeliest hour${popSrcNote(peak)}${sub(rain)}</dd>`
      : peak && gapText ? `<dd class="ev-c" data-incomplete>Up to ${esc(U.pct(peak.v))} in hours with guidance${popSrcNote(peak)}<span class="bx-note">${esc(gapText)}.</span></dd>`
      : peak ? `<dd class="ev-c">${(() => { const s = C.blend.popSource ? C.blend.popSource(peak.src) : null; return s && s.key === "nws" ? `<span data-pop-src="nws">${esc(s.text)}</span>` : s ? `Peak hourly (<span data-pop-src="mixed">${esc(s.text)}</span>)` : "Peak hourly"; })()} ${esc(U.pct(peak.v))}<span class="bx-note">${esc(fmt.day(peak.at, tz))}, ${esc(BUI.hourWindow(peak.at, tz))} · ${un ? `<span data-unassessed>${esc(un.short)}</span>` : "no rain concern for the plan"}</span></dd>`
      : `<dd class="ev-c">${live.length ? "Unavailable" : "Not in range yet"}<span class="bx-note">${live.length ? "No hourly rain chance came back for these hours (not zero). Try <span aria-hidden='true'>↻</span> later." : ""}</span></dd>`;
    const lnote = gapAll && lightAll.limited && lightAll.base === "Low" ? "Low is not zero; some hours have no data." : lightAll.note; // shorter when the lead already names the missing hours
    /* NBM thunder tiers on the commercial profile are placeholders until reviewed: said on the row itself */
    const lightPh = lastRes && lastRes.ctx && lastRes.ctx.th && lastRes.ctx.th.placeholder ? '<span class="bx-note" data-placeholder>Placeholder thresholds (preview).</span>' : "";
    /* commercial: the NBM's own peak chance, said on the row whether or not lightning leads the briefing */
    const lightNb = lightAll.nbm ? `<span class="bx-note" data-nbm-thunder>NBM thunder chance up to ${esc(String(Math.round(lightAll.nbm.v)))}%${lightAll.nbm.win ? ` (for a ${lightAll.nbm.win} h window)` : ""}. Model guidance, not detected lightning.</span>` : "";
    const lightDd = (light && light === primary && light.word ? `<dd${tierCls(light)}>${esc(lightAll.word)} potential${impact(light)}${lightNb}</dd>`
      : `<dd${tierCls(light)}>${esc(lightAll.word)}<span class="bx-note">${[light ? esc(when(light)) : "", esc(lnote.trim())].filter(Boolean).join(". ")}</span></dd>`).replace(/<\/dd>$/, `${lightPh}</dd>`);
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
  /* the highest NBM thunder chance over the event's hours (each hour ending after the start through the end) and, when it
     comes from one of the NBM's 3 or 6 h windows past its first 36 h, that window's length: the chance is for the window */
  function nbmPeak(th, s, e) {
    if (!th || th.source !== "NBM" || !th.win) return null;
    let best = null;
    for (let m = s + H; m <= e; m += H) { const v = th.pct(m); if (v != null && (!best || v > best.v)) best = { v, at: m, win: th.win(m) }; }
    return best;
  }
  function lightningOf(PS, nbm = null) {
    const live = PS.filter((p) => p.covered), withL = live.filter((p) => p.lightning.state !== "missing");
    const RANK = { Low: 0, Marginal: 1, Elevated: 2, High: 3 };
    /* commercial profile: no lightning source at all (COMMERCIAL_LIGHTNING off, heads-up #84 8189447422 item 1): say
       "not available", never a phrase about these hours that could read as "no lightning expected" */
    if (!withL.length && O.Data.commercial) return { word: "Not available", note: "Lightning guidance: not available. Use lightning detection and NWS forecasts.", state: "missing", off: true };
    if (!withL.length) return { word: live.length ? "Unavailable" : "Not available yet", note: "No lightning guidance reaches these hours. Use lightning detection and NWS forecasts.", state: "missing" };
    const w = withL.reduce((a, p) => (RANK[p.lightning.word] > RANK[a] ? p.lightning.word : a), "Low"), limited = withL.length < live.length || withL.some((p) => p.lightning.state === "limited");
    /* commercial: the NBM's own number, and that it is model guidance (owner decision 8195527006); Low is never an all-clear */
    const nb = nbm ? `NBM thunder chance up to ${Math.round(nbm.v)}%${nbm.win ? ` (for a ${nbm.win} h window)` : ""}. Model guidance, not detected lightning. ` : "";
    return { word: limited ? `${w} · limited guidance` : w, base: w, limited, state: limited ? "limited" : "ok", nbm,
      note: `${nb}${w === "Low" ? "Low is not zero. " : ""}${limited ? "Some hours have no lightning guidance." : ""}` };
  }
  /* NWS thunderstorm wording during the event, and one line when it differs from the model signal */
  function thunderNote(nwsTh, L, tz) {
    if (!nwsTh.length && !(L && (L.base === "Marginal" || L.base === "Elevated" || L.base === "High"))) return "";
    const words = [...new Set(nwsTh.map((h) => h.short))].slice(0, 3).join("; ");
    const span = nwsTh.length ? `${fmt.time(nwsTh[0].s, tz)} – ${fmt.clock(nwsTh[nwsTh.length - 1].e, tz)}` : "";
    const diff = nwsTh.length && L && L.base === "Low" ? "The NWS mentions thunderstorms while the model signal is low; treat thunderstorms as possible."
      : !nwsTh.length && L && (L.base === "Marginal" || L.base === "Elevated" || L.base === "High") ? "The models show lightning potential that the NWS forecast doesn't mention for these hours; check for updates."
      : !nwsTh.length ? "" : "";
    return `<div class="bx-thunder" data-nws-thunder>${nwsTh.length ? `<b>NWS thunderstorm wording:</b> ${esc(words)} <span class="bx-note">(${esc(span)})</span>` : "<b>NWS:</b> no thunderstorms in the hourly wording for the event."}${diff ? `<span class="bx-note" style="display:block">${esc(diff)}</span>` : ""}</div>`;
  }
  /* ---- hour-by-hour grid: setup through teardown, the briefing engine's concerns per hour, the blend's values ---- */
  /* ---- winter: what could stick, for events with snow or near-freezing precipitation ----
     The Winter page's own read (OpsCore.winter.stickRead) over the event's hours, from the same inputs that page uses:
     snow ensembles (the Winter page's saved weights, else its defaults) and the deterministic models' type, wet-bulb and
     ground temperature. Loaded only when the event's blend has snow, or precipitation at 35°F or colder. */
  /* the commercial profile's winter box (owner decision, heads-up#84 8136347406): NOAA model guidance leads (NBM's own
     snowfall and type chances, HRRR's type), labelled guidance; the official NWS forecast (snowfall, ice, type) sits apart
     below it, over the same event hours, and a material difference between the two snow amounts is said, never blended.
     Forecast amounts before melting only: no observed totals, and whether snow sticks isn't judged here. */
  const PTYPE_WORD = { snow: "Snow", sleet: "Sleet", freezing_rain: "Freezing rain", mix: "Mixed", rain: "Rain" };
  /* the winter rows for the event hours, guidance first (NOAA NBM, NOAA HRRR) then the official NWS grid:
     [source, snow, ice, type, role]; role "guidance" or "official" */
  function noaaWinterData(V) {
    /* amounts over the event: the hours ending after its start through its end (V.hourStart: each row's own hour), the
       same window as the event totals; types at the rows' times */
    const B = lastRes && lastRes.parts && lastRes.parts.B, ms = V.span, hs = V.hourStart || ms.map((m) => m - H), s = hs[0], e = hs[hs.length - 1] + H;
    const accMs = hs.map((m) => m + H);
    const at = (m) => fmt.clock(m, ev.tz).replace(":00", "");
    const ix = B ? new Map(B.ms.map((m, i) => [m, i])) : new Map();
    /* an amount over the window: hourly values when every hour has one, else the model's longer windows ("about" when split) */
    const amount = (md, k, dp) => {
      if (!md) return null;
      const h = md.h && md.h[k], vals = h ? accMs.map((m) => (ix.has(m) ? h[ix.get(m)] : null)) : [];
      if (vals.length && vals.every(fin)) return vals.reduce((a, b) => a + b, 0).toFixed(dp) + " in";
      const iv = md.iv && md.iv[k]; if (!iv || !iv.length) return null;
      const t = C.nws.totalOver(iv, s, e); if (!t.covers) return null;
      if (t.exact) return t.lower.toFixed(dp) + " in";
      const p = C.nws.prorate(iv, s, e); return p == null ? null : `about ${p.toFixed(dp)} in`;
    };
    /* wintry type ranges in the event hours: "Snow 7–9 PM" */
    const typeRanges = (md) => {
      const a = md && md.ptype; if (!a) return null;
      const seen = ms.map((m) => (ix.has(m) ? a[ix.get(m)] : undefined));
      if (seen.every((x) => x === undefined)) return null;
      const out = []; let cur = null;
      seen.forEach((t, j) => { const w = t && t !== "rain" ? t : null; if (w && cur && cur.t === w && cur.e === ms[j] - H) cur.e = ms[j]; else if (w) out.push((cur = { t: w, s: ms[j], e: ms[j] })); else cur = null; });
      return out.length ? out.map((r) => `${PTYPE_WORD[r.t]} ${at(r.s)}–${at(r.e + H)}`).join(", ") : "None";
    };
    /* the NBM's chance of each wintry type, the highest hour in the event */
    const typeChances = (md) => {
      if (!md) return null;
      const peak = (k) => { const h = md.h[k]; if (!h) return null; const xs = ms.map((m) => (ix.has(m) ? h[ix.get(m)] : null)).filter(fin); return xs.length ? Math.max(...xs) : null; };
      const parts = [["ptype_probability_snow", "snow"], ["ptype_probability_freezing_rain", "freezing rain"], ["ptype_probability_ice_pellets", "sleet"]].map(([k, w]) => [peak(k), w]).filter(([v]) => v != null);
      if (!parts.length) return null;
      const shown = parts.filter(([v]) => v >= 5);
      return shown.length ? shown.map(([v, w], i) => `${i ? w : w[0].toUpperCase() + w.slice(1)} up to ${Math.round(v)}%`).join(", ") : "Under 5%";
    };
    const nws = B && B.models.nws_grid, nbm = B && B.models.ncep_nbm_conus, hrrr = B && B.extra && B.extra.hrrr_point;
    const rows = [...(nbm ? [["NOAA NBM", amount(nbm, "snowfall", 1), null, typeChances(nbm), "guidance"]] : []),
      ...(hrrr ? [["NOAA HRRR", null, null, typeRanges(hrrr), "guidance"]] : []),
      ["NWS forecast grid", amount(nws, "snowfall", 1), amount(nws, "ice_accumulation", 2), typeRanges(nws), "official"]].filter((r) => r.slice(1, 4).some((x) => x != null));
    const sample = lastRes.noaa && lastRes.noaa.sample ? [lastRes.noaa.sample] : [];
    const nbmSn = nbm ? amount(nbm, "snowfall", 1) : null, nwsSn = amount(nws, "snowfall", 1);
    /* NBM snow odds: each published 6 h window that overlaps the event, as published (never added across windows) */
    const odds = nbm ? window.OpsPoint.snowOdds(nbm.iv, s, e) : null;
    return { rows, sample: sample[0] || null, diff: BUI.snowDiff(nbmSn, nwsSn), prorated: rows.some((r) => /^about /.test(r[1] || "") || /^about /.test(r[2] || "")),
      odds, oddsLabel: (r) => oddsWindow(r.s, r.e) };
  }
  /* a 6 h window in the event's time zone: "Tue 7 AM–1 PM" (both days named when it crosses midnight) */
  const oddsWindow = (s, e) => { const d = (m) => new Intl.DateTimeFormat("en-US", { timeZone: ev.tz, weekday: "short" }).format(new Date(m)), h = (m) => fmt.clock(m, ev.tz).replace(":00", "");
    return d(s) === d(e - 1) ? `${d(s)} ${h(s)}–${h(e)}` : `${d(s)} ${h(s)}–${d(e)} ${h(e)}`; };
  /* the snow-odds table: one row per window; the 0.1 to 6 in columns always, 8, 10 and 12 in only when a window reaches 1% */
  function snowOddsHtml(W) {
    const O2 = W.odds;
    if (!O2) return '<p class="bx-note" data-snow-odds="none"><b>Snow odds:</b> not available yet.</p>';
    const keys = O2.keys.filter((o) => o.inches <= 6 || O2.rows.some((r) => r.v && r.v[o.key] >= 1));
    const pct = (v) => (v == null ? "—" : v > 0 && v < 1 ? "<1%" : `${Math.round(v)}%`);
    const rows = O2.rows.map((r) => `<tr><th scope="row">${esc(W.oddsLabel(r))}</th>${r.v ? keys.map((o) => `<td>${pct(r.v[o.key])}</td>`).join("") : `<td colspan="${keys.length}" class="bx-note">not available</td>`}</tr>`).join("");
    return `<table class="ev-wtab ev-odds" data-snow-odds><caption>NBM snow odds: chance of more than…</caption><thead><tr><th scope="col">6-hour period</th>${keys.map((o) => `<th scope="col">${o.inches} in</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>
      <p class="bx-note" data-snow-odds-note>NBM's own 6-hour periods, as published. Each is a separate chance, never added together; a period can start before setup or end after teardown.</p>`;
  }
  /* the screen's winter box; the PDF and the TV image say the same rows in a line (event-briefing-ui.js winterLine) */
  function noaaWinterBox(V) {
    const W = noaaWinterData(V), { rows, sample: smp } = W, sample = smp ? [smp] : [];
    if (lastView) lastView.winterNoaa = W;
    const cell = (x) => `<td>${x == null ? '<span class="bx-note">—</span>' : esc(x)}</td>`;
    const group = (role, label) => { const rs = rows.filter((r) => r[4] === role); return rs.length ? `<tr class="ev-wgroup"><th colspan="4" scope="rowgroup">${label}</th></tr>${rs.map((r) => `<tr><th scope="row">${esc(r[0])}</th>${cell(r[1])}${cell(r[2])}${cell(r[3])}</tr>`).join("")}` : ""; };
    return `<div class="ev-wbox" data-winter="noaa"><b>Winter: snow and ice</b>${rows.length ? `
      <table class="ev-wtab"><thead><tr><th scope="col">Source</th><th scope="col">Snow</th><th scope="col">Ice</th><th scope="col">Type</th></tr></thead>
      <tbody>${group("guidance", "Model guidance")}${group("official", "Official NWS forecast")}</tbody></table>${W.diff ? `
      <p class="ev-wdiff" data-winter-diff><b>They differ:</b> NBM ${esc(W.diff.nbm)}, NWS ${esc(W.diff.nws)}. Check the next update.</p>` : ""}` : '<p class="bx-note">No snow or ice guidance reaches these hours yet.</p>'}
      ${snowOddsHtml(W)}
      <p class="bx-note" data-winter-src>${V.snowWhy ? "NBM snowfall doesn't cover every event hour, so the snow total is the official NWS forecast's." : "NBM and NWS amounts cover the same event hours."}${W.prorated ? " “About” means split from a longer forecast period." : ""} Forecast snowfall before melting, not observed totals; whether it sticks isn't judged in this preview.${sample.length ? ` NOAA rows are sample data from ${esc(sample[0])}, not current.` : ""}</p></div>`;
  }
  let winterGen = 0;
  async function winterRead(V) {
    const my = ++winterGen, box = $("evWinter"), W = C.winter;
    const wintry = window.EventHourlyCharts.wintry(V); // the same test the dashboard's snow tile uses
    if (lastView) { lastView.winter = null; lastView.winterNoaa = null; }
    if (!wintry || !box) { if (box) { box.hidden = true; box.innerHTML = ""; } return; }
    box.hidden = false; box.innerHTML = '<p class="bx-note">Winter: checking what could stick at the venue…</p>';
    if (O.Data.commercial) { box.innerHTML = noaaWinterBox(V); return; }
    const where = { lat: ev.loc.lat, lon: ev.loc.lon }, ES = C.config.winter, DS = C.config.emWinterDet; // no UKMO (CC BY-SA) in a brief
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
    const sel0 = pick(bus && bus.get());
    /* sunrise and sunset inside these hours: marked on the charts at their exact time, on the data table's column for the
       hour that contains them (columns are labelled by the hour they end), and listed over the charts. The table's tick
       goes by its exact time between the hour labels' centres (HourlyGrid.markPlace; Brad, #84 8256476765) */
    const D = lastView && lastView.daylight, sun = window.EventDaylight && window.EventDaylight.sunMarks ? window.EventDaylight.sunMarks(D, V.span, !!V.custom) : [];
    const grid = G.render($("evGrid"), { marks: sun.map((m) => ({ ms: m.col, t: m.ms, kind: m.kind, text: `${m.kind === "rise" ? "☀↑ Sunrise" : "☀↓ Sunset"} ${m.label.replace(/^Sun(rise|set) /, "")}` })), axis: V.axis, rows: V.rows, selected: sel0, now, label: "Event hour by hour", caption: C.event.hasSlots(ev) ? "Event weather hour by hour, across your time slots" : "Event weather hour by hour, setup through teardown",
      onSelect: (ms) => { if (bus) bus.set(ms, "grid"); } });
    /* the key, shown plainly under the charts and the table: no separate "how to read" disclosure */
    $("evGridLegend").innerHTML = `${G.legend(V.legend)}<p class="bx-note ev-shareto"><button type="button" class="bx-link" data-open-share="table">Share a link or export this table as a TV image (PNG)</button></p>`;
    $("hourlyDaylight").innerHTML = "";
    chartController = window.EventHourlyCharts.render($("evCharts"), { view: V, selected: sel0, tz: ev.tz, gustLimit: ev.gust || 25, nwsTypes, nwsThunder, sun, onSelect: ms => { if (bus) bus.set(ms, "variable-charts"); } });
    /* the dashboard under the callouts: the same view, the same selected hour */
    if (dashController) dashController.destroy();
    $("evDash").hidden = false;
    dashController = window.EventHourlyCharts.dashboard($("evDash"), { view: V, tz: ev.tz, gustLimit: ev.gust || 25, sample: !!(lastRes && lastRes.sample), selected: sel0, gapText: lastLead && lastLead.L.gaps.incomplete, unassessed: (lastLead && lastLead.o.b && lastLead.o.b.unassessed && lastLead.o.b.unassessed.text) || "", schedule: C.event.hasSlots(ev) ? window.EventHourlyCharts.glanceSchedule(C.event.windows(ev)) : null,
      onSelect: (ms) => { if (bus) bus.set(ms, "dashboard"); }, onOpenHourly: () => jumpHourly() });
    lastHourly = { V, nwsTypes, sun }; ["shareImage"].forEach((id) => { $(id).disabled = false; $(id).title = "Save a 1920 × 1080 image of these hours for a TV display"; }); $("evChartsSec").hidden = false;
    /* a display link opens straight to the hourly table (…#hourly) or to the four charts on the page (…#charts) */
    if ((hashView() === "hourly" || hashView() === "charts") && !hourlyJumped) { hourlyJumped = true; const charts = hashView() === "charts", d = charts ? $("evChartsSec") : $("secHourly");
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
    if (!R || (R.state !== "pending" && R.state !== "partial") || res.sample) return; // sample weather has no early outlook
    const ctx = res.ctx, tz = ev.tz, now = ctx.now, ms = ctx.B.ms, hourlyEndMs = ms.length ? ms[ms.length - 1] + H : now, windows = C.event.windows(ev);
    const f = { dayName: (k) => new Date(k + "T12:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }), when: (t) => `${around(t)} ${fmt.zone(t, tz)}`, first: R.names && R.names[0] };
    const remind = R.state === "pending" && R.readyAt ? remindHtml(R.readyAt, "Add a calendar reminder") : "";
    const show = (rows, offered = true) => {
      if (my !== gen) return;
      const m = window.EventOutlook.build({ windows, rows, hourlyEndMs, R, day: (t) => C.time.toLocal(t, tz).slice(0, 10), now, offered });
      host.innerHTML = window.EventOutlook.html(m, f, remind); host.hidden = !host.innerHTML; document.body.dataset.outlook = m.state;
      if (R.state === "pending" && host.innerHTML) { $("coverage").hidden = true; $("coverage").innerHTML = ""; } // the outlook carries the timing and the one reminder
      host.querySelectorAll("[data-remind]").forEach((a) => a.addEventListener("click", () => U.track("reminder_exported", { via: a.dataset.remind })));
    };
    const start = Math.min(...windows.map((w) => w.startMs));
    if (start >= now + (window.EventOutlook.OUTLOOK_DAYS - 1) * 864e5) { show([]); return; } // past the daily outlook: no request
    host.hidden = false; host.innerHTML = '<p class="bx-note">Loading the early outlook…</p>';
    /* commercial profile: the same 10-day outlook from our point files (parity with personal); a venue whose files reach
       no further than the hourly range (or none at all) keeps the timing-only outlook, never "could not be loaded" */
    U.outlook({ lat: ev.loc.lat, lon: ev.loc.lon, tz: ev.tz || null }, { ws: (res.RB || {}).ws || ctx.ws, rules: (res.RB || {}).rules || ctx.rules, NW: res.NW })
      .then((r) => (res.commercial && (r.empty || r.through == null || r.through < hourlyEndMs) ? show([], false) : show(r.empty ? null : r.rows)), () => show(res.commercial ? [] : null, !res.commercial));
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
    $("sourcesNote").textContent = lastRes && lastRes.sample ? "sample weather" : lastRes && (lastRes.eventFeeds || lastRes.feeds) ? `${(lastRes.eventFeeds || lastRes.feeds).used.length} of ${(lastRes.eventFeeds || lastRes.feeds).used.length + (lastRes.eventFeeds || lastRes.feeds).missing.length} sources` : "";
    $("detailBody").innerHTML = `
      <details><summary>All concerns</summary>${b.concerns.length ? `<ul class="bx-list" style="margin-top:8px">${b.concerns.map((c) => `<li><b>${esc(c.label)}: ${esc(c.word.toLowerCase())}.</b> ${esc(c.why)}. ${c.from != null ? "Most likely " + esc(fmt.span(c.from, c.to, tz)) + ". " : ""}Timing: ${esc(c.certainty.word)}.</li>`).join("")}</ul>` : (b.coverage === "full" ? '<p class="bx-note">No hazard reaches a planning threshold.</p>' : '<p class="bx-note">Concerns are listed once the guidance reaches every phase.</p>')}</details>
      <details><summary>NWS forecast wording</summary><p>${words.length ? esc(words.slice(0, 6).join(" → ")) : "NWS hourly wording unavailable."}</p></details>
      ${lastView && !lastRes.sample && !(lastRes.commercial && !(lastRes.noaa && lastRes.noaa.ensemble)) ? `<details id="ensDetail"><summary>Rain across ensemble members (a different measure)</summary><p class="bx-note">The share of ensemble model runs with at least 0.01″ of rain at some point during each part of the event. It is not the hourly rain chance shown above, and it usually differs from it.</p><table class="bx-age"><tbody>${lastView.PS.map((P) => `<tr><td>${esc(P.label)}</td><td class="n">${P.ensemble != null ? esc(U.pct(P.ensemble * 100)) + " of members" : "not available"}</td></tr>`).join("")}</tbody></table></details>` : ""}
      <details><summary>Why the numbers can differ</summary><p class="bx-note">Rain chance is the blended hourly chance of rain at the venue's exact location; each part of the event shows its highest single hour, which is not the chance of rain sometime during that part. The rating in the headline (watch, plan for it, likely disruptive) weighs all the guidance for each part, including the ensemble share and how much rain falls, so a part can be rated “plan for it” with a modest hourly chance, or the reverse. The NWS forecast is issued separately and is shown alongside, not mixed in.</p></details>
      ${lastRes.commercial ? `<details><summary>How this briefing is built</summary><p class="bx-note">${lastRes.noaa && lastRes.noaa.detail ? `Values blend the National Weather Service forecast grid for the venue's grid square with ${lastRes.noaa.creditDetail}, read at our nearest fixed site, at the same weights as the standard recipe (commercial profile, preview). Rain chance is the NWS chance for each hour.${lastRes.noaa.runs ? ` ${lastRes.noaa.runsLabel}: ${lastRes.noaa.runs}, from our point files at ${lastRes.noaa.from}.` : ""}${lastRes.noaa.sample ? ` The NOAA values are sample data from ${lastRes.noaa.sample}, not the current forecast.` : ""}` : `Values are the National Weather Service forecast grid for the venue's grid square, read hour by hour (commercial profile, preview). There is no model blend and no ensemble spread.${lastRes.notHere && lastRes.notHere.length ? " Our NOAA point files have no site within 3 km of this venue, so they aren't used here." : ""} Rain chance is the NWS chance for each hour.`} ${lastRes.ctx && lastRes.ctx.th && lastRes.ctx.th.source === "NBM" ? "Lightning potential comes from the NBM's thunder chance (NOAA model guidance, not detected lightning): Low under 10%, Marginal from 10%, Elevated from 25%, High from 50%. Past the NBM's first 36 hours its chance is for 3 or 6 hour windows, not single hours." : "Lightning potential needs thunder guidance this profile does not have yet."}</p></details>` : ""}
      ${lastRes.commercial ? "" : lastRes.sample ? `<details><summary>How this briefing is built</summary><p class="bx-note">This is sample weather, made up to show how a briefing reads. It is not the Forecast Ops model blend or any model's output. Add your own event for a briefing from the latest guidance.</p></details>` : `<details><summary>How this briefing is built</summary><p class="bx-note">Values are the Forecast Ops model blend (${esc(lastRes.recipe)}${lastRes.market.tuned ? "" : ", unverified for this market"}) at the venue's coordinates, the same calculation as Model Blend. Lightning potential uses the Thunder page's tiers: Low (not zero), Marginal, Elevated and High, one word per tier; hours without thunder guidance read Unavailable. It describes forecast potential, not detected lightning. NWS thunder percentages are rounded to the nearest 5%; a multi-hour NWS value repeats across its interval.${lastView && lastView.V && lastView.V.note ? ` Hour by hour: ${esc(lastView.V.note)} Tap an hour to select it in every chart and the table.` : ""} Ratings use display thresholds: gusts ${thr.gust}/35/45 mph; rain 20/50/70% of ensemble members or 0.02/0.1/0.25″; snow 0.05/0.3/1″; heat 90/95°; feels-like 32/20°. They are not calibrated probabilities. Timing compares when each model source first shows the hazard.</p></details>
      <details><summary>Sources and how recent they are</summary><table class="bx-age"><tbody>${ages.map((a) => `<tr><td>${esc(a.name)}</td><td class="n ${a.late ? "bx-late" : ""}">${a.unknown ? "run time unknown" : esc(fmt.age(a.ageH)) + " old" + (a.late ? " · late" : "")}</td></tr>`).join("")}</tbody></table></details>`}
      <p style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">${lastRes.commercial ? "" : `<a class="bx-btn" href="meteorologist-beta.html?${mq}">Meteorologist view of this venue</a>`}<button class="bx-btn" type="button" id="printBtn">Print / PDF</button></p>`;
    $("printBtn").addEventListener("click", () => { if (printView(lastRes)) window.print(); else refused(lastRes); });
    $("foot").innerHTML = `<span>${lastRes.commercial && !lastRes.sample ? `Built from ${lastRes.nwsDown ? (lastRes.noaa && lastRes.noaa.names ? `${lastRes.noaa.credit} (the NWS forecast grid is unavailable)` : "no NWS forecast grid (unavailable)") : `the NWS forecast grid${lastRes.noaa && lastRes.noaa.names ? ` and ${lastRes.noaa.credit}` : ""}`}${lastRes.noaa && lastRes.noaa.sample ? ` (NOAA sample data from ${lastRes.noaa.sample}, not current)` : ""}; not an official forecast or warning.` : "Model guidance only, not an official forecast or warning."} Follow NWS warnings and your venue's lightning policy.</span><span>${lastRes.sample ? "Sample weather, not a forecast." : lastRes.commercial ? `Data: ${lastRes.nwsDown ? "" : "National Weather Service forecast grid"}${lastRes.noaa && lastRes.noaa.names ? `${lastRes.nwsDown ? "" : " and "}${lastRes.noaa.credit}` : ""} (${(lastRes.noaa && lastRes.noaa.licenceHtml) || "public domain"}); map: NOAA HRRR.` : "Personal profile, not for customers: Open-Meteo (non-commercial use), NWS, NOAA HRRR."} ${lastRes.problems.length ? `Partial data: ${esc(lastRes.problems.slice(0, 3).join("; "))}.` : ""}</span>${creditsHtml(lastRes)}${lastRes.commercial && !lastRes.sample && lastRes.noaa && lastRes.noaa.ecmwf ? window.OpsData.ecmwfTermsHtml() : ""}<span>Your events and venues are stored only in this browser.</span>`;
  }

  /* ---- printout: two US Letter pages for a typical single-day event, built from the same values as the screen ---- */
  function printView(res) {
    const host = $("printView"); if (!host || !lastView || !res) return;
    /* a paid printout carries only commercially cleared sources (paid-export-guard.js); otherwise the sheet says why */
    if (!paidCheck(res).ok) { host.innerHTML = `<div class="pv-page" data-pv="refused"><p>${esc(refusalText(res))}</p></div>`; return false; }
    renderSupport(res, lastView.b);
    host.innerHTML = BUI.printMarkup({ ev: ev.day ? { ...ev, name: `${ev.name} · ${ev.day.label}` } : ev, res: { ...res, feeds: res.eventFeeds || res.feeds, credits: creditText(res) }, view: lastView, S, U });
    BUI.fitPrint(host); // two sheets whatever the content: tighten spacing on a page that would spill onto a third
    printReady(true); return true;
  }
  /* without the guard script a commercial export is refused, never let through */
  /* a refused export says why where it was asked for: one alert at the top of the page (the Print buttons), or the Share menu's line (the image) */
  function refused(res) {
    const t = refusalText(res);
    let m = $("exportMsg"); if (!m) { m = document.createElement("p"); m.id = "exportMsg"; m.className = "bx-note ev-sharemsg"; m.setAttribute("role", "alert"); document.querySelector("main").prepend(m); }
    m.textContent = t; return t;
  }
  /* the licence credits a commercial briefing must show (PaidExportGuard.creditItems: DWD, ECCC, Météo-France when their
     values are in it), on the page with links, on paper and in the image as one plain line; none for samples or the personal profile */
  /* ECMWF's CC BY 4.0 credit is already on the sources line whenever an ECMWF file is used (res.noaa.ecmwf, beta-ui.js), so it is not repeated here */
  const creditItems = (res) => (res && res.commercial && !res.sample && window.PaidExportGuard ? (paidCheck(res).creditItems || []).filter((x) => !(res.noaa && res.noaa.ecmwf && /ECMWF/.test(x.text))) : []);
  const creditText = (res) => (window.PaidExportGuard && window.PaidExportGuard.creditLine ? window.PaidExportGuard.creditLine(creditItems(res)) : "");
  const creditsHtml = (res) => { const c = creditItems(res); return c.length ? `<span data-credits>Credits: ${c.map((x) => esc(x.text) + (x.url ? ` (<a href="${esc(x.url)}" rel="noopener" target="_blank">licence</a>)` : "")).join("; ")}.</span>` : ""; };
  const refusalText = (res) => (window.PaidExportGuard ? window.PaidExportGuard.refusal(paidCheck(res)) : "Not exported: the export check didn't load.");
  const paidCheck = (res) => (window.PaidExportGuard ? window.PaidExportGuard.check(res) : res && res.commercial && !res.sample ? { ok: false, problems: ["the export check didn't load"] } : { ok: true, problems: [] });
  /* the top Print button is live only once a full briefing exists to print */
  function printReady(on) { const b = $("printTop"); if (!b) return; b.disabled = !on; b.title = on ? "Print or save the two-page briefing" : "Available once the briefing loads"; }
  /* TV displays: a 1920 x 1080 image of the hourly charts, or a link that opens them (no sign-in; the event is in the link) */
  /* ---- sharing: one set of actions, from the Share menu or from Hour by hour ---- */
  async function exportImage(themeSel, msg, layoutSel) {
    if (!lastHourly) { msg.textContent = "The image is available once the hourly forecast covers this event."; return; }
    if (!paidCheck(lastRes).ok) { msg.textContent = refused(lastRes); return; }
    const when = (ms) => (fin(ms) ? `${new Date(ms).toLocaleString("en-US", { timeZone: ev.tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} ${fmt.zone(ms, ev.tz)}` : "Unavailable");
    const now = Date.now(), l = C.time.toLocal(now, ev.tz); // file name: the export time, venue-local
    try {
      /* a multi-day event's day view names which day of the set the image shows ("Day 2 of 4 · Sat, Dec 26 …") */
      const data = { title: lastRes && lastRes.sample ? ev.name : $("evName").textContent /* a sample image keeps "(sample)", like print */, venue: $("evVenue").textContent, when: (ev.day ? `Day ${ev.day.index + 1} of ${ev.day.count} · ` : "") + $("evWhen").textContent, takeaway: $("decision").textContent,
        daylight: lastView && lastView.daylight && lastView.daylight.note ? lastView.daylight.note : "",
        daylightLine: lastView && lastView.daylight && window.EventDaylight ? window.EventDaylight.lineText(lastView.daylight) : "",
        /* the image prints ECMWF's full terms in full (wrapped, never cut) on the credit lines whenever ECMWF values are in it */
        credits: [creditText(lastRes), lastRes && lastRes.commercial && !lastRes.sample && lastRes.noaa && lastRes.noaa.ecmwf ? window.OpsData.ECMWF_TERMS : ""].filter(Boolean).join(" "),
        sample: !!(lastRes && lastRes.sample), commercial: !!(lastRes && lastRes.commercial), noaa: (lastRes && lastRes.noaa && lastRes.noaa.names) || "", noaaCredit: (lastRes && lastRes.noaa && lastRes.noaa.credit) || "", noaaLicence: (lastRes && lastRes.noaa && lastRes.noaa.licence) || "",
        winter: lastView && lastView.winterNoaa ? BUI.winterLine(lastView.winterNoaa, { short: true }) : "",
        lightningPlaceholder: !!(lastRes && lastRes.ctx && lastRes.ctx.th && lastRes.ctx.th.placeholder), updated: when(updatedMs), zone: fmt.zone(lastHourly.V.span[0], ev.tz), view: lastHourly.V, nwsTypes: lastHourly.nwsTypes, gustLimit: ev.gust || 25, sun: lastHourly.sun || [],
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
    const url = link(kind === "hourly" || kind === "charts" ? kind : "");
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
  $("printTop").addEventListener("click", () => { if (!lastRes) return; if (printView(lastRes)) window.print(); else refused(lastRes); });
  window.addEventListener("beforeprint", () => printView(lastRes));

  view();
})();
