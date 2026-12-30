/* Event Manager beta: Upcoming events and saved venues (stored in this browser via EventStore).
   - Upcoming: one row per event with venue, local time and one briefing status; events that need a weather
     decision first, then by start time; open, edit or remove in one tap.
   - Saved venues: name, coordinates and default setup / gates / teardown offsets (and the tent gust limit),
     applied to new events at that venue; any event can override a time for itself.
   Statuses reuse the briefing's own calculation (BetaStory.eventBrief + readiness), one guidance load per venue. */
(function () {
  "use strict";
  const O = window.Ops, C = O.Core, S = window.BetaStory, U = window.BetaUI, E = window.EventStore, P = window.EventPlanner, $ = O.$, esc = O.esc, H = 3600e3;
  const { fmt, st, fin } = U;
  const myTz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { return null; } })();
  const hm = (s) => (s ? s.slice(11, 16) : "");
  const nextDay = (d, n) => new Date(Date.parse(d + "T12:00Z") + n * 864e5).toISOString().slice(0, 10);
  /* main: the time the list shows and sorts by (the Event part; for planner-defined slots, the whole schedule) */
  const winOf = (ev) => { try { const w = C.event.windows(ev), all = w.find((x) => x.key === "all"), main = (!C.event.hasSlots(ev) && w.find((x) => x.key === "event")) || all; return { all, main }; } catch (e) { return null; } };
  const offText = (d) => { const h = (m) => (m % 60 ? `${Math.floor(m / 60) ? Math.floor(m / 60) + " h " : ""}${m % 60} min` : `${m / 60} h`);
    return [d.setup != null ? `Setup ${h(d.setup)} before` : "No setup", d.gates != null ? `gates ${h(d.gates)} before` : "no gates", d.teardown != null ? `teardown ${h(d.teardown)} after` : "no teardown", d.gust != null ? `gust limit ${d.gust} mph` : ""].filter(Boolean).join(" · "); };

  const noPoint = () => ({ name: "", lat: null, lon: null, tz: null });
  const selectedPoint = p => ({ ...p, name: p.address || p.name, address: p.kind === "pin" ? "" : p.address, tz: null });
  const samePoint = (p, lat, lon) => fin(p.lat) && fin(p.lon) && Math.abs(lat - p.lat) < 0.0001 && Math.abs(lon - p.lon) < 0.0001;
  async function venueZone(p, lat, lon) {
    const matched = samePoint(p, lat, lon);
    if (matched && p.tz) return p.tz;
    const lookup = () => O.zoneFor(lat, lon).catch(() => null);
    return await lookup() || (matched && window.VenueSearch.tzGuess(p)) || await new Promise(ok => setTimeout(ok, 1500)).then(lookup);
  }

  /* ---------------- event editor (new, existing, or a sample/shared event saved as new) ---------------- */
  function editEvent(target, { onSaved, title } = {}) {
    U.track("custom_event_started");
    const stored = target && target.id && E.getEvent(target.id) ? E.getEvent(target.id) : null, saved = E.venues(), vns = [...saved, ...E.BUILTIN.filter((b) => !saved.some((v) => E.norm(v.name) === E.norm(b.name)))];
    const base = stored || target || null;
    let venue = base && base.venueId ? E.getVenue(base.venueId) : !base ? saved[0] || null : null; // a new event starts at the first saved venue (never a built-in one by default)
    let city = base && !venue ? { ...base.loc, tz: base.tz } : noPoint();
    /* an event's own times stay its own: overrides at a saved venue, every time when it has no saved venue */
    const dirty = new Set(stored ? (venue ? stored.overrides || [] : ["setup", "gates", "teardown"].filter((k) => stored.times[k])) : []);
    /* the schedule preset this event uses (the venue's standard schedule when none) */
    let preset = base && base.preset && venue && E.presetsOf(venue).some((p) => p.id === base.preset) ? base.preset : null;
    const t = base ? base.times : {};
    const defDate = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
    const opt = (v) => `<option value="${esc(v.id)}" ${venue && venue.id === v.id ? "selected" : ""}>${esc(v.name)}</option>`;
    $("editForm").innerHTML = `<h2 id="editTitle">${esc(title || (stored ? "Edit event" : "Add event"))}</h2>
      <label>Event name<input id="fName" maxlength="80" value="${esc(base && !base.sample ? base.name : "")}" placeholder="${esc(base ? base.name : "e.g. FC Cincinnati vs. Columbus")}"></label>
      <label>Venue<select id="fVenueSel">${vns.map(opt).join("")}<option value="" ${venue ? "" : "selected"}>${base && !venue && !base.sample && fin(base.loc.lat) ? "This event's venue (not saved)" : "New venue…"}</option></select></label>
      <div id="fNewVenue" class="bx-subform">
        <label>Venue name<input id="fVenue" maxlength="80" value="${esc(base && !venue && !base.sample ? (fin(base.loc.lat) ? base.loc.name : String(base.loc.name || "").split(",")[0].replace(/^Venue not set$/, "")) : "")}" placeholder="e.g. TQL Stadium"></label>
        <div><span class="bx-cap" style="display:block;margin-bottom:4px">${window.VenueSearch && window.VenueSearch.provider() === "census" ? "Find the town, then pin the venue" : "Find the venue (name or street address)"}</span><div id="fCity"></div></div>
        <details><summary class="bx-note">Exact coordinates (optional)</summary><div class="two" style="margin-top:8px"><label>Latitude<input id="fLat" inputmode="decimal" value="${fin(city.lat) ? city.lat : ""}"></label><label>Longitude<input id="fLon" inputmode="decimal" value="${fin(city.lon) ? city.lon : ""}"></label></div></details>
        <p class="bx-note" id="fAreaNote" hidden>City-area forecasts are for planning. Choose an exact point to save a venue or open live monitoring.</p>
        <label class="bx-check"><input type="checkbox" id="fSaveVenue" ${base && !base.sample && !venue && fin(base.loc.lat) ? "" : "checked"}> Save this venue and its schedule for future events</label>
      </div>
      <label>Event type<select id="fKind"><option value="">Not set</option>${P.KINDS.map((k) => `<option value="${esc(k.id)}" ${base && base.kind === k.id ? "selected" : ""}>${esc(k.label)}</option>`).join("")}</select></label>
      <p class="bx-note" id="fKindNote" style="margin:-4px 0 0" hidden></p>
      <label>Schedule<select id="fTpl">${E.TEMPLATES.map((x) => `<option value="${esc(x.id)}">${esc(x.label)}</option>`).join("")}<option value="slots">Your own time slots</option></select></label>
      <div id="fLegacy" class="bx-form-part">
      <div class="two"><label>Starts on<input type="date" id="fDate" value="${esc(t.start ? t.start.slice(0, 10) : defDate)}"></label><label>Ends on<input type="date" id="fEndDate" value="${esc(t.end ? t.end.slice(0, 10) : defDate)}"></label></div>
      <div class="two"><label>Event starts<input type="time" id="fStart" value="${esc(hm(t.start) || "19:30")}" required></label><label>Event ends<input type="time" id="fEnd" value="${esc(hm(t.end) || "21:30")}" required></label></div>
      <fieldset class="bx-sched-f"><legend>Schedule</legend>
        <label id="fPresetBox">Schedule preset<select id="fPreset"></select></label>
        <div class="two"><label>Setup starts<input type="time" id="fSetup" data-k="setup"></label><label>Gates open<input type="time" id="fGates" data-k="gates"></label></div>
        <div class="two"><label>Teardown ends<input type="time" id="fTear" data-k="teardown"></label></div>
        <p class="bx-note" id="fDefNote" style="margin:0"></p>
        <label class="bx-check" id="fMakeDefBox"><input type="checkbox" id="fMakeDef"> <span id="fMakeDefTxt">Make this schedule the venue default</span></label>
        <label id="fNewPresetBox">Save these times as a new preset (optional)<input id="fNewPreset" maxlength="40" placeholder="e.g. Practice"></label>
      </fieldset>
      </div>
      <fieldset class="bx-sched-f ev-slots-f" id="fSlotsBox" hidden><legend>Time slots</legend>
        <p class="bx-note" style="margin:0">Each slot has its own date and times at the venue. An end earlier than the start is the next day. Hours between slots are left out of the event totals and concerns.</p>
        <ol class="ev-slots" id="fSlots"></ol>
        <button type="button" class="bx-btn ev-slot-add" id="fAddSlot">Add slot</button>
        <p class="bx-note" id="fSlotNote" role="status" aria-live="polite" style="margin:0"></p>
      </fieldset>
      <fieldset class="bx-sched-f ev-limits-f" id="fLimits"><legend>Your limits</legend>
        <p class="bx-note" style="margin:0">The briefing and printout mark the hours that reach these. Leave one blank to turn it off.</p>
        <div class="two"><label>Gusts at or above (mph)<input type="number" id="fGust" min="10" max="60"></label><label>Sustained wind at or above (mph)<input type="number" id="fLimWind" data-lim="wind" min="5" max="60"></label></div>
        <div class="two"><label>Lightning within (miles)<input type="number" id="fLimLight" data-lim="light" min="1" max="30"></label><label>Rain at or above (in/hr)<input type="number" id="fLimRain" data-lim="rain" min="0.05" max="2" step="0.05"></label></div>
        <div class="two"><label>Heat index at or above (°F)<input type="number" id="fLimHeat" data-lim="heat" min="80" max="130"></label><label>Wind chill at or below (°F)<input type="number" id="fLimChill" data-lim="chill" min="-40" max="40"></label></div>
        <p class="bx-note" id="fLimNote" style="margin:0"></p>
      </fieldset>
      <fieldset class="bx-sched-f ev-decide-f"><legend>Decide by (optional)</legend>
        <div class="two"><label>Date<input type="date" id="fDecideDate" value="${esc(base && base.decide ? base.decide.slice(0, 10) : "")}"></label><label>Time<input type="time" id="fDecideTime" value="${esc(base && base.decide ? base.decide.slice(11, 16) : "")}"></label></div>
        <p class="bx-note" style="margin:0">Your go/no-go deadline, in the venue's local time. The briefing shows the forecast for the event and the last forecast update before your deadline.</p>
      </fieldset>
      <p class="bx-note" style="margin:0" id="fTzNote"></p>
      <p class="err" id="fErr" hidden></p>
      <div style="display:flex;gap:8px;justify-content:flex-end"><button class="bx-btn" value="cancel" formnovalidate>Cancel</button><button class="bx-btn primary" id="fSave" value="save">Save event</button></div>`;
    const F = { setup: $("fSetup"), gates: $("fGates"), teardown: $("fTear") };
    /* defaults → the schedule fields the planner hasn't changed for this event */
    const defs = () => (venue ? E.defsFor(venue, preset) : E.STD);
    const presetName = () => { const p = venue && preset ? E.presetsOf(venue).find((x) => x.id === preset) : null; return p ? p.name : null; };
    function presetOptions() {
      const list = venue ? E.presetsOf(venue) : [];
      $("fPreset").innerHTML = `<option value="">Standard (${esc(venue ? venue.name : "venue")} default)</option>${list.map((p) => `<option value="${esc(p.id)}" ${p.id === preset ? "selected" : ""}>${esc(p.name)}</option>`).join("")}`;
      $("fPresetBox").hidden = !venue;
    }
    const zone = () => (venue ? venue.tz : city.tz) || null;
    /* the end date follows the start (same day, or the next morning for an end before the start) until the planner sets it;
       moving the start date moves the end date with it, so a multi-day event keeps its length */
    const autoEnd = () => { const d = $("fDate").value, s = $("fStart").value, e = $("fEnd").value; return d && s && e ? (e <= s ? nextDay(d, 1) : d) : d; };
    let endAuto = !t.end || t.end.slice(0, 10) === autoEnd(), prevDate = $("fDate").value;
    const dayGap = (a, b) => Math.round((Date.parse(a + "T12:00Z") - Date.parse(b + "T12:00Z")) / 864e5);
    $("fDate").addEventListener("change", () => { const d = $("fDate").value; if (d && prevDate && $("fEndDate").value && !endAuto) $("fEndDate").value = nextDay($("fEndDate").value, dayGap(d, prevDate)); prevDate = d; });
    ["fDate", "fStart", "fEnd"].forEach((id) => $(id).addEventListener("change", () => { if (endAuto) $("fEndDate").value = autoEnd(); }));
    $("fEndDate").addEventListener("change", () => { endAuto = $("fEndDate").value === autoEnd(); fill(false); });
    const endLocal = () => `${$("fEndDate").value || $("fDate").value}T${$("fEnd").value}`;
    /* the real instant behind a start or end that hasn't been changed: the calendar's own, or the one saved with the event
       (on a fall-back night 1:30 AM happens twice; this keeps the one the event really means) */
    const srcOf = base && base.source && base.source.start ? base.source : null;
    const knownMs = (k, label, tz) => {
      if (!tz || !label) return null;
      if (srcOf && srcOf.end && E.wallAt(k === "start" ? srcOf.start : srcOf.end, tz) === label) return Date.parse(k === "start" ? srcOf.start : srcOf.end);
      if (stored && stored.tz === tz && stored.times[k] === label) return E.msOf(stored, k);
      return null;
    };
    /* ---- the planner's limits and event type (EventPlanner): a type fills starting points the planner can change ---- */
    const limInputs = () => [...$("fLimits").querySelectorAll("[data-lim]")];
    const srcLink = (k) => { const x = P.SOURCES[k]; return `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)}</a>`; };
    function limNote() {
      const k = P.kindOf($("fKind").value);
      $("fKindNote").hidden = !k;
      $("fKindNote").textContent = k ? `Filled in limits and a schedule for ${k.label.toLowerCase()}. Starting points, not official guidance: change any of them.` : "";
      $("fLimNote").innerHTML = `${k ? "Starting points, not official guidance. " : ""}Wind limits come from your tent, stage or supplier rating; there is no single public standard. Guidelines behind the others: ${srcLink("lightning")} (thunder means lightning within about 10 miles), ${srcLink("heat")}, ${srcLink("chill")}, ${srcLink("rain")} (heavy is above 0.30 in/hr). Heat is the heat index only.`;
    }
    function applyKind(k) {
      $("fGust").value = k.limits.gust;
      limInputs().forEach((el) => { const v = k.limits[el.dataset.lim]; el.value = v != null ? v : ""; });
      if (k.sched.tpl === "wedding") { $("fTpl").value = "wedding"; $("fTpl").dispatchEvent(new Event("change")); }
      else {
        if ($("fLegacy").hidden) { $("fTpl").value = "stadium"; $("fTpl").dispatchEvent(new Event("change")); }
        dirty.clear();
        if (k.id !== "stadium") { /* the type's own offsets, marked as this event's times (a venue's saved defaults stay as they are) */
          const d = $("fDate").value, s0 = $("fStart").value;
          if (d && s0 && $("fEnd").value) { const want = E.schedule({ ...E.STD, setup: k.sched.setup, gates: k.sched.gates, teardown: k.sched.teardown }, { start: `${d}T${s0}`, end: endLocal(), tz: zone() }).times;
            Object.entries(F).forEach(([key, el]) => { if (want[key]) { el.value = hm(want[key]); dirty.add(key); } }); }
        }
        fill(false);
      }
      limNote();
    }
    function fill(first) {
      const d = $("fDate").value, s = $("fStart").value, e = $("fEnd").value; if (!d || !s || !e) return;
      const z = zone(), st = `${d}T${s}`, en = endLocal();
      const want = E.schedule(defs(), { start: st, end: en, tz: z, startMs: knownMs("start", st, z), endMs: knownMs("end", en, z) }).times;
      Object.entries(F).forEach(([k, el]) => { if (first && base && base.times && (stored ? true : !base.sample)) { el.value = hm(base.times[k]); } else if (!dirty.has(k)) el.value = hm(want[k]); el.classList.toggle("own", dirty.has(k)); });
      if (first) $("fGust").value = base && base.gust && !base.sample ? base.gust : defs().gust;
      if (first) { const l = (base && !base.sample && base.limits) || {}; limInputs().forEach((el) => { el.value = l[el.dataset.lim] != null ? l[el.dataset.lim] : ""; }); limNote(); }
      const name = venue ? venue.name : $("fVenue").value.trim() || "this venue";
      const pn = presetName();
      $("fDefNote").innerHTML = venue
        ? `From ${esc(pn ? `the ${pn} preset` : `${venue.name} defaults`)} (${esc(offText(defs()))}). A time changed here applies to this event only; the saved ${pn ? "preset" : "defaults"} stay as they are.${dirty.size ? ` <b>Changed for this event: ${esc([...dirty].join(", "))}.</b> <button type="button" class="bx-link" id="fUseDef">Use ${pn ? "preset" : "defaults"}</button>` : ""}`
        : (() => { const k = P.kindOf($("fKind").value); /* a type's own offsets (applyKind) are this event's times; say where they came from */
          return k && k.sched.tpl === "stadium" && k.id !== "stadium" && dirty.size ? `From the ${k.label.toLowerCase()} starting point (${offText(k.sched)}). Change any time for this event.`
            : `Standard offsets until the venue has its own: setup 4 h and gates 90 min before the start, teardown 2 h after the end.`; })();
      $("fMakeDefBox").hidden = !venue; $("fMakeDefTxt").textContent = pn ? `Update the saved ${pn} preset at ${name} to these times` : `Make this schedule the default for ${name}`;
      $("fNewPresetBox").hidden = !venue;
      const ud = $("fUseDef"); if (ud) ud.addEventListener("click", () => { dirty.clear(); fill(false); });
      $("fNewVenue").hidden = !!venue;
      $("fSaveVenue").disabled = !!city.approximate;
      $("fAreaNote").hidden = !city.approximate;
      tzNote();
    }
    Object.entries(F).forEach(([k, el]) => el.addEventListener("input", () => { dirty.add(k); el.classList.add("own"); fill(false); }));
    ["fDate", "fStart", "fEnd"].forEach((id) => $(id).addEventListener("change", () => fill(false)));
    /* a calendar event's date and times come from the calendar's own instants, shown in the chosen venue's time zone */
    const src = base && base.source && base.source.start ? base.source : null;
    const fromSource = (tz) => { if (!src || !tz) return; const s = E.wallAt(src.start, tz), e = E.wallAt(src.end, tz); $("fDate").value = prevDate = s.slice(0, 10); $("fStart").value = s.slice(11, 16); $("fEnd").value = e.slice(11, 16); $("fEndDate").value = e.slice(0, 10); endAuto = e.slice(0, 10) === autoEnd(); };
    $("fVenueSel").addEventListener("change", () => { venue = E.getVenue($("fVenueSel").value); preset = null; presetOptions(); dirty.clear(); if (venue) fromSource(venue.tz); fill(false); if (!$("fKind").value) $("fGust").value = defs().gust; });
    $("fPreset").addEventListener("change", () => { preset = $("fPreset").value || null; dirty.clear(); fill(false); });
    presetOptions();
    $("fVenue").addEventListener("input", () => fill(false));
    function tzNote() { const z = venue ? venue.tz : city.tz; $("fTzNote").textContent = `Times are local to the venue (${z ? `${z}, ${fmt.zone(Date.now(), z)}` : "time zone found on save"}), wherever you are. A teardown earlier than the end is read as after midnight; a setup later than the start, as the day before.`; }
    /* the venue itself (stadium, business, park, school or street address), not just its city; or a dropped pin */
    const calLoc = base && !base.sample && !fin(base.loc.lat) && base.source && base.source.location ? base.source.location : "";
    const clearSearchPoint = () => {
      city = noPoint();
      $("fLat").value = $("fLon").value = "";
      $("fErr").hidden = true;
      fill(false);
    };
    window.VenueSearch.picker($("fCity"), { initial: calLoc, allowArea: true, onNewSearch: clearSearchPoint,
      onPick(p) {
        city = { ...selectedPoint(p), approximate: p.kind === "area" };
        if (city.approximate) city.name += " (area forecast)";
        $("fLat").value = p.lat; $("fLon").value = p.lon;
        if (!$("fVenue").value.trim() || $("fVenue").dataset.auto === "1") { $("fVenue").value = p.name; $("fVenue").dataset.auto = "1"; }
        fill(false);
      } });
    for (const id of ["fLat","fLon"]) $(id).addEventListener("input", () => { city = noPoint(); fill(false); });
    $("fVenue").addEventListener("input", () => { $("fVenue").dataset.auto = ""; });
    fill(true);
    /* ---- time slots: a planner-defined schedule (one window or several); the stadium template is the form above ---- */
    let slots = base && C.event.hasSlots(base) ? C.event.slotsOf(base) : null;
    const slotDay = (x) => x.start.slice(0, 10), endNext = (x) => x.end.slice(0, 10) > x.start.slice(0, 10);
    /* the part's type, set by the planner: pre-filled from an obvious name (Load-in → Setup) until the planner picks one,
       including "Not set", which is then kept; an untagged older part with an unclear name stays "Not set" */
    const phaseSel = (x) => { const own = E.PHASE_TYPES.includes(x.phase) || x.phase === "none", v = own ? (x.phase === "none" ? "" : x.phase) : E.suggestPhase(x.name) || "";
      return `<label class="ev-slot-ph">Type<select data-f="phase"${own ? "" : ' data-auto="1"'}><option value="">Not set</option>${E.PHASE_TYPES.map((k) => `<option value="${k}"${k === v ? " selected" : ""}>${E.PHASE_LABEL[k]}</option>`).join("")}</select></label>`; };
    const rowHtml = (x, i, n) => `<li class="ev-slot" data-i="${i}"><div class="ev-slot-h"><label class="ev-slot-name">Slot name<input data-f="name" maxlength="40" value="${esc(x.name)}" required></label>
        ${n > 1 ? `<button type="button" class="bx-btn ev-slot-x" data-x="${i}" aria-label="Remove ${esc(x.name || "this slot")}">Remove</button>` : ""}</div>
      <div class="ev-slot-t"><label>Date<input type="date" data-f="date" value="${esc(slotDay(x))}" required></label><label>Starts<input type="time" data-f="start" value="${esc(x.start.slice(11, 16))}" required></label><label>Ends<input type="time" data-f="end" value="${esc(x.end.slice(11, 16))}" required></label></div>
      <div class="ev-slot-f">${phaseSel(x)}${n > 1 ? `<label class="bx-check"><input type="radio" name="fMain" data-f="main" ${x.main ? "checked" : ""}> Main slot (leads the headline)</label>` : ""}<span class="bx-note" data-next>${endNext(x) ? "Ends the next day" : ""}</span></div></li>`;
    /* rows → slots: an end at or before the start is the next day; slots are kept in time order */
    const readRows = () => [...$("fSlots").querySelectorAll(".ev-slot")].map((li, k) => {
      const v = (f) => li.querySelector(`[data-f="${f}"]`), d = v("date").value, a = v("start").value, z = v("end").value, old = slots[+li.dataset.i] || {};
      const start = d && a ? `${d}T${a}` : "", end = d && z ? `${z <= a ? nextDay(d, 1) : d}T${z}` : "";
      const ph = v("phase"), phase = ph ? (ph.value || (ph.dataset.auto ? null : "none")) : (old.phase || null); // auto and empty: never set, so no key
      return { id: old.id || E.newSlotId(k), name: v("name").value.trim(), start, end, ...(v("main") && v("main").checked ? { main: true } : {}), ...(phase ? { phase } : {}) }; });
    const sortSlots = (a) => a.slice().sort((x, y) => (x.start < y.start ? -1 : x.start > y.start ? 1 : x.end < y.end ? -1 : 1));
    function drawSlots() {
      if (!slots.some((x) => x.main) && slots.length > 1) { const m = C.event.mainOf(slots); if (m >= 0) slots[m] = { ...slots[m], main: true }; }
      $("fSlots").innerHTML = slots.map((x, i) => rowHtml(x, i, slots.length)).join("");
      slotNote();
    }
    function slotNote() {
      const cur = readRows(), tz = zone(), names = cur.map((x) => x.name.toLowerCase()), dup = names.filter((n, i) => n && names.indexOf(n) !== i);
      const warn = tz && cur.every((x) => x.start && x.end) ? C.event.warnings({ tz, slots: cur }) : [];
      $("fSlotNote").textContent = [...warn.map((w) => `${w} The forecast still covers both.`), dup.length ? `Two slots are called “${cur.find((x) => x.name.toLowerCase() === dup[0]).name}”; different names keep the briefing clear.` : ""].filter(Boolean).join(" ");
      [...$("fSlots").querySelectorAll(".ev-slot")].forEach((li, k) => { const x = cur[k]; li.querySelector("[data-next]").textContent = x.start && x.end && x.end.slice(0, 10) > x.start.slice(0, 10) ? "Ends the next day" : ""; });
    }
    $("fSlots").addEventListener("input", (e) => { if (e.target.dataset.f === "name") { const sel = e.target.closest(".ev-slot").querySelector('[data-f="phase"]'); if (sel && sel.dataset.auto) sel.value = E.suggestPhase(e.target.value) || ""; } slotNote(); });
    $("fSlots").addEventListener("change", (e) => { if (e.target.dataset.f === "phase") { delete e.target.dataset.auto; slots = readRows(); slotNote(); return; } if (e.target.dataset.f === "main") { slots = readRows(); slots.forEach((x, i) => { if (!e.target.checked || i !== +e.target.closest(".ev-slot").dataset.i) delete x.main; }); } else if (e.target.dataset.f !== "name") { slots = sortSlots(readRows()); drawSlots(); } slotNote(); });
    $("fSlots").addEventListener("click", (e) => { const b = e.target.closest("[data-x]"); if (!b) return; slots = readRows(); if (slots.length < 2) return; const gone = slots.splice(+b.dataset.x, 1)[0]; if (gone.main) slots.forEach((x) => delete x.main); drawSlots();
      const f = $("fSlots").querySelector('[data-f="name"]'); if (f) f.focus(); $("fSlotNote").textContent = `Removed ${gone.name || "the slot"}.`; });
    $("fAddSlot").addEventListener("click", () => { slots = readRows(); const last = slots.reduce((m, x) => (!m || x.end > m.end ? x : m), null), d = last ? last.end.slice(0, 10) : $("fDate").value || defDate;
      const a = last ? last.end.slice(11, 16) : "17:00", s0 = `${d}T${a}`, e0 = E.addMin(s0, 60);
      slots.push({ id: E.newSlotId(slots.length), name: `Slot ${slots.length + 1}`, start: s0, end: e0 }); slots = sortSlots(slots); drawSlots();
      const rows = [...$("fSlots").querySelectorAll(".ev-slot")], li = rows.find((r) => r.querySelector('[data-f="name"]').value === `Slot ${slots.length}`) || rows[rows.length - 1]; const inp = li.querySelector('[data-f="name"]'); inp.focus(); inp.select(); });
    /* the template picker: Single window and Wedding start slots on the event's date; Stadium is the fixed schedule form */
    function setMode(m) {
      const legacy = m === "stadium";
      $("fLegacy").hidden = !legacy; $("fSlotsBox").hidden = legacy;
      ["fDate", "fEndDate", "fStart", "fEnd"].forEach((id) => { $(id).required = legacy; });
      $("fTpl").value = m;
      if (!legacy) drawSlots();
    }
    $("fTpl").addEventListener("change", () => {
      const m = $("fTpl").value, d = (slots && slots.length ? slots[0].start.slice(0, 10) : null) || $("fDate").value || defDate;
      if (m === "stadium") { const src = slots && slots.length ? readRows() : null, mi = src ? Math.max(0, C.event.mainOf(src)) : -1;
        if (src && src[mi] && src[mi].start && src[mi].end) { $("fDate").value = prevDate = src[mi].start.slice(0, 10); $("fStart").value = src[mi].start.slice(11, 16); $("fEnd").value = src[mi].end.slice(11, 16); $("fEndDate").value = src[mi].end.slice(0, 10); endAuto = $("fEndDate").value === autoEnd(); dirty.clear(); fill(false); }
        setMode("stadium"); return; }
      if (m === "single") { const st = `${$("fDate").value || d}T${$("fStart").value || "19:30"}`, en = endLocal(); slots = [{ id: E.newSlotId(0), name: "Event", start: st, end: en > st ? en : E.addMin(st, 120) }]; }
      else if (m !== "slots") slots = E.templateSlots(m, d);
      if (!slots || !slots.length) slots = E.templateSlots("single", d);
      setMode(m === "slots" ? "slots" : m);
    });
    /* a new event starts with one editable Event window; a saved or shared event keeps its own schedule */
    if (slots) setMode("slots");
    else if (base && base.times && (base.times.setup || base.times.gates || base.times.teardown || stored)) setMode("stadium");
    else { const st = `${$("fDate").value}T${$("fStart").value}`, en = endLocal(); slots = [{ id: E.newSlotId(0), name: "Event", start: st, end: en > st ? en : E.addMin(st, 120) }]; setMode("single"); }
    $("fKind").addEventListener("change", () => { const k = P.kindOf($("fKind").value); if (k) applyKind(k); else limNote(); });
    $("editDlg").showModal();
    $("fSave").addEventListener("click", async (ev0) => {
      ev0.preventDefault();
      const err = (m) => { $("fErr").textContent = m; $("fErr").hidden = false; };
      const slotMode = !$("fSlotsBox").hidden, own = slotMode ? sortSlots(readRows()) : null;
      if (slotMode && own.some((x) => !x.start || !x.end)) return err("Each slot needs a date, a start and an end.");
      if (slotMode && own.some((x) => !x.name)) return err("Each slot needs a name.");
      const outer = own ? C.event.outerTimes(own, null) : null;
      const date = own ? outer.start.slice(0, 10) : $("fDate").value, s = own ? outer.start.slice(11, 16) : $("fStart").value, e = own ? outer.end.slice(11, 16) : $("fEnd").value;
      if (!date || !s || !e || (!own && !$("fEndDate").value)) return err("Start and end dates and times are required.");
      const end = own ? outer.end : endLocal();
      const before = (v) => (!v ? null : `${v > s ? nextDay(date, -1) : date}T${v}`), tear = (v) => (!v ? null : `${v < end.slice(11, 16) ? nextDay(end.slice(0, 10), 1) : end.slice(0, 10)}T${v}`);
      /* slots that are exactly a Setup / Gates / Event / Teardown schedule are saved the way such events always were */
      const legacyT = own ? C.event.legacyTimes(own) : null, useSlots = !!own && !legacyT;
      const times = own ? (legacyT || { start: `${date}T${s}`, end }) : { setup: before(F.setup.value), gates: before(F.gates.value), start: `${date}T${s}`, end, teardown: tear(F.teardown.value) };
      Object.keys(times).forEach((k) => { if (!times[k]) delete times[k]; });
      let loc, tz, venueId = venue ? venue.id : null;
      if (venue) { loc = { name: venue.name, lat: venue.lat, lon: venue.lon }; tz = venue.tz; }
      else {
        const lat = parseFloat($("fLat").value), lon = parseFloat($("fLon").value), vname = $("fVenue").value.trim() || city.name;
        if (!vname) return err("Name the venue.");
        if (!fin(lat) || !fin(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return err("Find the venue by name or street address, drop a pin, or enter coordinates in decimal degrees (e.g. 39.1111 and -84.5222).");
        const point = city, save = ev0.currentTarget;
        const approximate = point.approximate && samePoint(point, lat, lon);
        save.disabled = true;
        try { tz = await venueZone(point, lat, lon); }
        finally { save.disabled = false; }
        if (!$("editDlg").open || $("fSave") !== save || city !== point || venue) return;
        if (!tz) return err("Couldn't look up the time zone. Try the venue's street address, or try again.");
        loc = { name: approximate ? point.name : vname, lat: +lat.toFixed(5), lon: +lon.toFixed(5), ...(approximate ? { approximate: true } : {}) };
      }
      const gust = Math.min(60, Math.max(10, +$("fGust").value || 25));
      const dd = $("fDecideDate").value, dt = $("fDecideTime").value;
      if (!!dd !== !!dt) return err("Decide by needs both a date and a time (or leave both blank).");
      const limits = P.cleanLimits(Object.fromEntries(limInputs().map((el) => [el.dataset.lim, el.value]))), kind = P.cleanKind($("fKind").value);
      const draft = { name: $("fName").value.trim() || (base && !base.sample ? base.name : "My event"), loc, tz, times, gust,
        gustStd: stored && stored.gustStd && gust === stored.gust ? true : undefined, // the 25 mph standard stays labeled as such until a limit is set here
        kind: kind || undefined, limits: limits || undefined, decide: dd && dt ? `${dd}T${dt}` : undefined };
      if (useSlots) { draft.slots = own.map((x) => { const c = E.cleanSlot(x); if (own.length < 2) delete c.main; return c; }); draft.times = C.event.outerTimes(draft.slots, tz); }
      /* times that happen twice on a fall-back night: settled from the calendar's own instants, the times as saved, or
         the venue defaults; a repeated time typed by hand is still left for validation to flag */
      { const ms = {};
        ["start", "end"].forEach((k) => { const m = knownMs(k, times[k], tz); if (m != null) ms[k] = m; });
        const sch = E.schedule(defs(), { start: times.start, end: times.end, tz, startMs: ms.start, endMs: ms.end });
        Object.keys(times).forEach((k) => { if (ms[k] != null) return; if (stored && stored.tz === tz && stored.times[k] === times[k] && E.msOf(stored, k) != null) ms[k] = E.msOf(stored, k); else if (sch.times[k] === times[k]) ms[k] = E.localMs(times[k], tz, sch.fold[k]); });
        draft.fold = useSlots ? {} : E.foldsFor(times, ms, tz); }
      const errs = C.event.validate(draft); if (errs.length) return err(errs.join(" "));
      if (!venue && !loc.approximate && $("fSaveVenue").checked) { venue = E.saveVenue({ name: loc.name, city: city.name || "", address: city.address || "", lat: loc.lat, lon: loc.lon, tz, defaults: { ...E.offsetsOf(times, tz, draft.fold), gust } }); venueId = venue.id; U.track("venue_saved"); }
      else if (own) { /* a slot schedule never changes a venue's fixed-part defaults or presets */ }
      else if (venue && $("fMakeDef").checked && preset) { const o = E.offsetsOf(times, tz, draft.fold); venue = E.saveVenue({ ...venue, presets: E.presetsOf(venue).map((p) => (p.id === preset ? { ...p, setup: o.setup ?? null, gates: o.gates ?? null, teardown: o.teardown ?? null } : p)) }); U.track("venue_saved"); }
      else if (venue && $("fMakeDef").checked) { venue = E.saveVenue({ ...venue, defaults: { ...venue.defaults, ...E.offsetsOf(times, tz, draft.fold), gust } }); U.track("venue_saved"); }
      const newPreset = venue && !own ? $("fNewPreset").value.trim() : "";
      if (newPreset) { if (venue.builtin) venue = E.saveVenue({ ...venue, builtin: undefined });
        const o = E.offsetsOf(times, tz, draft.fold), id = E.newPresetId();
        venue = E.saveVenue({ ...venue, presets: [...E.presetsOf(venue), { id, name: newPreset, setup: o.setup ?? null, gates: o.gates ?? null, teardown: o.teardown ?? null }] }); preset = id; U.track("venue_saved"); }
      if (venue && venue.builtin) { venue = E.saveVenue({ ...venue, builtin: undefined }); venueId = venue.id; } // a built-in venue becomes a saved one
      /* confirming a calendar event's venue by hand: remember its calendar location for future imports */
      if (venue && src && src.location && (!stored || stored.venueId !== venue.id)) venue = E.rememberAlias(venue, src.location);
      const { slots: _old, ...keep } = stored || {}; // a schedule saved as fixed parts drops any earlier slots
      const rec = E.saveEvent({ ...keep, ...draft, id: stored ? stored.id : null, venueId, preset: venue && !own ? preset : null, overrides: venue && !own ? E.overridesOf(times, E.defsFor(venue, preset), tz, draft.fold) : [], source: (stored && stored.source) || { kind: "manual" } });
      U.track("event_saved", { market: S.market(loc.lat, loc.lon).tuned ? "cincinnati" : "elsewhere" });
      $("editDlg").close(); if (onSaved) onSaved(rec);
    });
  }

  /* ---------------- venue editor ---------------- */
  function editVenue(v, { onSaved } = {}) {
    const d = { ...E.STD, ...((v && v.defaults) || {}) };
    let city = v ? { name: v.city || v.name, lat: v.lat, lon: v.lon, tz: v.tz } : { name: "", lat: null, lon: null, tz: null };
    $("editForm").innerHTML = `<h2 id="editTitle">${v ? "Edit venue" : "Add venue"}</h2>
      <label>Venue name<input id="vName" maxlength="80" value="${esc(v ? v.name : "")}" placeholder="e.g. TQL Stadium"></label>
      <div><span class="bx-cap" style="display:block;margin-bottom:4px">${window.VenueSearch && window.VenueSearch.provider() === "census" ? "Find the town, then pin the venue" : "Find the venue (name or street address)"}</span><div id="vCity"></div></div>${v && v.address ? `<p class="bx-note" style="margin:0">Address: ${esc(v.address)}</p>` : ""}
      <details ${v ? "open" : ""}><summary class="bx-note">Exact coordinates</summary><div class="two" style="margin-top:8px"><label>Latitude<input id="vLat" inputmode="decimal" value="${v ? v.lat : ""}"></label><label>Longitude<input id="vLon" inputmode="decimal" value="${v ? v.lon : ""}"></label></div></details>
      <fieldset class="bx-sched-f"><legend>Default schedule</legend>
        <div class="two"><label>Setup starts (hours before)<input type="number" id="vSetup" min="0" max="48" step="0.25" value="${d.setup / 60}"></label><label>Gates open (minutes before)<input type="number" id="vGates" min="0" max="600" step="5" value="${d.gates}"></label></div>
        <div class="two"><label>Teardown ends (minutes after)<input type="number" id="vTear" min="0" max="1440" step="15" value="${d.teardown}"></label><label>Gust limit (mph)<input type="number" id="vGust" min="10" max="60" value="${d.gust}"></label></div>
        <p class="bx-note" style="margin:0">Applied to new events at this venue. Existing events keep their times.</p></fieldset>
      <fieldset class="bx-sched-f"><legend>Schedule presets</legend>
        <p class="bx-note" style="margin:0">Named schedules for this venue, such as Practice or Match day. Choose one when adding an event; changing one event's times never changes the preset. Leave a time blank when that part isn't used (for example, no gates).</p>
        <div id="vPresets"></div>
        <button type="button" class="bx-btn" id="vAddPreset">+ Add preset</button></fieldset>
      <p class="err" id="vErr" hidden></p>
      <div style="display:flex;gap:8px;justify-content:flex-end"><button class="bx-btn" value="cancel" formnovalidate>Cancel</button><button class="bx-btn primary" id="vSave" value="save">Save venue</button></div>`;
    const presetRow = (p = {}) => `<div class="vp-row" data-id="${esc(p.id || "")}"><label>Name<input class="vp-name" maxlength="40" value="${esc(p.name || "")}" placeholder="e.g. Practice"></label>
      <div class="two"><label>Setup (hours before)<input class="vp-setup" type="number" min="0" max="48" step="0.25" value="${p.setup != null ? p.setup / 60 : ""}"></label><label>Gates (minutes before)<input class="vp-gates" type="number" min="0" max="600" step="5" value="${p.gates != null ? p.gates : ""}"></label></div>
      <div class="two"><label>Teardown (minutes after)<input class="vp-tear" type="number" min="0" max="1440" step="15" value="${p.teardown != null ? p.teardown : ""}"></label><div style="display:flex;align-items:flex-end"><button type="button" class="bx-link vp-del">Remove preset</button></div></div></div>`;
    $("vPresets").innerHTML = (v ? E.presetsOf(v) : []).map(presetRow).join("");
    const wireRows = () => $("vPresets").querySelectorAll(".vp-del").forEach((b) => { b.onclick = () => b.closest(".vp-row").remove(); });
    wireRows();
    $("vAddPreset").addEventListener("click", () => { $("vPresets").insertAdjacentHTML("beforeend", presetRow()); wireRows(); $("vPresets").lastElementChild.querySelector(".vp-name").focus(); });
    window.VenueSearch.picker($("vCity"), { onPick(p) { city = selectedPoint(p); $("vLat").value = p.lat; $("vLon").value = p.lon; if (!$("vName").value.trim()) $("vName").value = p.name; } });
    $("editDlg").showModal();
    $("vSave").addEventListener("click", async (e) => {
      e.preventDefault(); const err = (m) => { $("vErr").textContent = m; $("vErr").hidden = false; };
      const name = $("vName").value.trim(), lat = parseFloat($("vLat").value), lon = parseFloat($("vLon").value);
      if (!name) return err("Name the venue.");
      if (!fin(lat) || !fin(lon)) return err("Find the venue by name or street address, drop a pin, or enter coordinates in decimal degrees.");
      const tz = await venueZone(city, lat, lon);
      if (!tz) return err("Couldn't look up the venue's time zone. Try again.");
      const num = (id, dflt) => (fin(parseFloat($(id).value)) ? parseFloat($(id).value) : dflt);
      const opt = (el, scale) => { const x = parseFloat(el.value); return fin(x) && x >= 0 ? Math.round(x * scale) : null; };
      const presets = []; let bad = null;
      $("vPresets").querySelectorAll(".vp-row").forEach((row) => {
        const name = row.querySelector(".vp-name").value.trim(), setup = opt(row.querySelector(".vp-setup"), 60), gates = opt(row.querySelector(".vp-gates"), 1), teardown = opt(row.querySelector(".vp-tear"), 1);
        if (!name && setup == null && gates == null && teardown == null) return; // an empty row is ignored
        if (!name) { bad = "Name each schedule preset (or remove it)."; return; }
        if (presets.some((p) => E.norm(p.name) === E.norm(name))) { bad = `Two presets are called “${name}”.`; return; }
        presets.push({ id: row.dataset.id || E.newPresetId(), name, setup, gates, teardown });
      });
      if (bad) return err(bad);
      const rec = E.saveVenue({ ...(v || {}), name, city: city.name || (v && v.city) || "", address: city.address != null ? city.address : (v && v.address) || "", lat: +lat.toFixed(5), lon: +lon.toFixed(5), tz,
        defaults: { setup: Math.round(num("vSetup", 4) * 60), gates: Math.round(num("vGates", 90)), teardown: Math.round(num("vTear", 120)), gust: Math.min(60, Math.max(10, num("vGust", 25))) }, presets });
      U.track("venue_saved"); $("editDlg").close(); if (onSaved) onSaved(rec);
    });
  }

  /* ---------------- Upcoming view ---------------- */
  let gen = 0;
  function render(host, { onOpen } = {}) {
    const my = ++gen, now = Date.now(), list = E.events(), vns = E.venues();
    host.innerHTML = `<div class="up-head"><h1 class="up-title">Upcoming events</h1><div class="up-act"><details class="up-wsmenu" id="upWorkspace"><summary class="bx-btn">Workspace</summary><div class="up-wspop" role="group" aria-label="Workspace">
        <p class="bx-note" style="margin:0">Events and venues are stored only in this browser. A workspace file moves them to another browser, device or beta address: your events, saved venues, their schedules and the calendar locations you've matched, plus your forecast preferences (Model Blend and thunder weights) and theme. It never contains sign-ins, API keys or cached forecasts.</p>
        <div class="up-wsrow"><button class="bx-btn" type="button" id="upExport">Export workspace</button><label class="bx-check rs-opt"><input type="checkbox" id="upExportOps"><span>Include the OPE monitoring address</span></label></div>
        <div class="up-wsrow"><button class="bx-btn" type="button" id="upRestore">Import workspace</button><span class="bx-note">Shows what would change first. Merge keeps what's here.</span></div>
        <input type="file" id="upRestoreFile" accept=".json,application/json" hidden></div></details><button class="bx-btn" type="button" id="upImport">Import from calendar</button><button class="bx-btn primary" type="button" id="upAdd">+ Add event</button></div></div><div id="upNote" class="bx-note" hidden></div>
      <div id="upList" class="up-list"></div><details id="upPast" class="up-past" hidden><summary></summary><div class="up-list"></div></details>
      <section class="bx-sec"><div class="bx-bh"><h2>Saved venues</h2><button class="bx-btn" type="button" id="vnAdd">+ Add venue</button></div><div id="vnList" class="up-list" style="margin-top:8px"></div></section>
      <div class="err" id="upBackupErr" role="alert" hidden></div>
      <p class="bx-note" style="margin-top:18px">Calendar imports land in this same list.</p>`;
    $("upAdd").addEventListener("click", () => editEvent(null, { onSaved: () => render(host, { onOpen }) }));
    $("upImport").addEventListener("click", () => window.CalendarImport.open({ onDone: (r) => { render(host, { onOpen }); const need = E.events().filter((x) => !fin(x.loc.lat)).length;
      const n = $("upNote"); n.hidden = false; n.innerHTML = `<b>Import complete:</b> ${r.added} added · ${r.updated} updated${r.unchanged ? ` · ${r.unchanged} unchanged` : ""} · ${need} ${need === 1 ? "needs" : "need"} venue confirmation${need ? " (use Edit to pick a saved venue or search its city)" : ""}.${r.relocated ? ` ${r.relocated} changed location in the calendar and ${r.relocated === 1 ? "was" : "were"} matched again.` : ""}${r.remembered ? ` Remembered ${r.remembered} calendar ${r.remembered === 1 ? "location" : "locations"} for next time.` : ""}`; } }));
    $("vnAdd").addEventListener("click", () => editVenue(null, { onSaved: () => render(host, { onOpen }) }));
    backupControls(host, { onOpen });
    $("vnList").innerHTML = vns.length ? vns.map((v) => `<article class="up-vn" data-id="${esc(v.id)}"><div><b>${esc(v.name)}</b><div class="bx-note">${esc(v.city || `${v.lat}, ${v.lon}`)} · ${esc(fmt.zone(now, v.tz))}</div><div class="bx-note">${esc(offText(v.defaults))}</div>${E.presetsOf(v).length ? `<div class="bx-note">Presets: ${esc(E.presetsOf(v).map((p) => p.name).join(", "))}</div>` : ""}</div>
      <div class="up-act"><button class="bx-btn" type="button" data-vedit>Edit</button><button class="bx-btn" type="button" data-vremove>Remove</button></div></article>`).join("") : '<p class="bx-note">No saved venues yet. Save one with its setup, gates and teardown times, and new events there start from them.</p>';
    $("vnList").querySelectorAll(".up-vn").forEach((row) => {
      const v = E.getVenue(row.dataset.id);
      row.querySelector("[data-vedit]").addEventListener("click", () => editVenue(v, { onSaved: () => render(host, { onOpen }) }));
      row.querySelector("[data-vremove]").addEventListener("click", () => { if (confirm(`Remove ${v.name}? Its events stay, with their own times.`)) { E.removeVenue(v.id); render(host, { onOpen }); } });
    });
    /* rows: first with what is known without guidance, then with each venue's briefing status */
    const rows = list.map((ev) => { const w = winOf(ev); return { ev, w, startMs: w ? w.main.startMs : Infinity, endMs: w ? w.all.endMs : null }; });
    let lead = 6 * 864e5; // typical reach of the guidance used here; replaced by the real one once a venue loads
    const aroundTxt = (ms, tz) => `${fmt.day(ms, tz)}`;
    const base = (r) => E.statusOf(r.ev, { endMs: r.endMs, now, readyAtText: r.w && r.ev.tz ? aroundTxt(Math.max(now, r.endMs - lead), r.ev.tz) : null });
    rows.forEach((r) => { r.status = base(r); });
    const draw = () => {
      if (my !== gen) return;
      const o = E.order(rows), row = (r) => {
        const ev = r.ev, tz = ev.tz, s = r.status, w = r.w;
        const z0 = w && tz ? fmt.zone(w.main.startMs, tz) : "", z1 = w && tz ? fmt.zone(w.main.endMs, tz) : "", otherDay = w && tz && fmt.day(w.main.endMs, tz) !== fmt.day(w.main.startMs, tz);
        const when = w && tz ? `${fmt.day(w.main.startMs, tz)} · ${fmt.clock(w.main.startMs, tz)}${z1 !== z0 ? " " + z0 : ""}–${otherDay ? fmt.day(w.main.endMs, tz) + " " : ""}${fmt.clock(w.main.endMs, tz)} ${z1}` : "Time not set";
        const mine = w && tz && myTz && fmt.zone(w.main.startMs, myTz) !== fmt.zone(w.main.startMs, tz) ? ` <span class="bx-note">(${esc(fmt.clock(w.main.startMs, myTz))} ${esc(fmt.zone(w.main.startMs, myTz))} your time)</span>` : "";
        const own = (ev.overrides || []).length ? `<span class="bx-note"> · ${esc(ev.overrides.map((k) => k.charAt(0).toUpperCase() + k.slice(1)).join(", "))} set for this event</span>` : "";
        const chip = st(s.key === "concern" ? s.tier || "watch" : s.key === "ready" ? "normal" : null, s.label);
        return `<article class="up-ev ${esc(s.key)}" data-id="${esc(ev.id)}" data-status="${esc(s.key)}"${s.key === "concern" ? ` style="--tier:var(--${esc(s.tier || "watch")})"` : ""}><a class="up-open" href="?ev=${encodeURIComponent(ev.id)}">
          <div class="up-name">${esc(ev.name)}</div><div class="up-when">${esc(ev.loc.name)} · ${esc(when)}${mine}${own}</div>
          <div class="up-status">${chip}<span>${esc(s.text)}</span></div></a>
          <div class="up-act"><button class="bx-btn" type="button" data-edit>Edit</button><button class="bx-btn" type="button" data-remove>Remove</button></div></article>`;
      };
      $("upList").innerHTML = o.live.length ? o.live.map(row).join("") : `<div class="up-empty"><p><b>No upcoming events yet.</b></p><p class="bx-note">Add your next event, or save a venue first so its setup, gates and teardown times fill in for you.</p></div>`;
      const past = $("upPast"); past.hidden = !o.past.length; past.querySelector("summary").textContent = `Past events (${o.past.length})`; past.querySelector(".up-list").innerHTML = o.past.map(row).join("");
      host.querySelectorAll(".up-ev").forEach((el) => {
        const id = el.dataset.id;
        el.querySelector(".up-open").addEventListener("click", (e) => { if (onOpen) { e.preventDefault(); onOpen(id); } });
        el.querySelector("[data-edit]").addEventListener("click", () => editEvent(E.getEvent(id), { onSaved: () => render(host, { onOpen }) }));
        el.querySelector("[data-remove]").addEventListener("click", () => { const x = E.getEvent(id); if (x && confirm(`Remove ${x.name}?`)) { E.removeEvent(id); U.track("event_removed"); render(host, { onOpen }); } });
      });
      host.dataset.ready = rows.every((r) => !r.pending) ? "true" : "false";
    };
    /* guidance: one load per venue for events within reach (8 days); everything else is already known */
    const need = rows.filter((r) => r.status.key === "waiting" && r.w && r.startMs - now < 8 * 864e5);
    const byVenue = new Map(); need.forEach((r) => { r.pending = true; r.status = { ...r.status, label: "Checking", text: "Loading the venue forecast…" }; const k = `${r.ev.loc.lat.toFixed(3)},${r.ev.loc.lon.toFixed(3)}`; if (!byVenue.has(k)) byVenue.set(k, []); byVenue.get(k).push(r); });
    draw();
    (async () => {
      for (const group of byVenue.values()) {
        /* the same request the briefing makes (days just past the latest event here), so the list and the briefing agree
           and share the browser's cached guidance; a far-off event's partial coverage still shows correctly */
        const days = Math.min(7, Math.max(3, ...group.map((r) => Math.ceil((r.endMs - Date.now()) / 864e5) + 1)));
        const ev0 = group[0].ev, get = () => U.load({ lat: ev0.loc.lat, lon: ev0.loc.lon }, { days }).catch(() => ({ empty: true }));
        let res = await get();
        /* the guidance service is occasionally busy: one quiet retry before showing "Couldn't check" */
        if ((res.empty || !res.ctx) && my === gen) { await new Promise((ok) => setTimeout(ok, 15000)); if (my !== gen) return; res = await get(); }
        if (my !== gen) return;
        if (res.ctx && res.ctx.B && res.ctx.B.ms.length) lead = Math.max(0, res.ctx.B.ms[res.ctx.B.ms.length - 1] - res.ctx.now);
        group.forEach((r) => {
          r.pending = false;
          if (res.empty || !res.ctx) { r.status = E.statusOf(r.ev, { failed: true, endMs: r.endMs, now }); return; }
          const b = S.eventBrief(res.ctx, r.ev, { gust: r.ev.gust || 25 }); if (b.error) { r.status = E.statusOf(r.ev, { failed: true, endMs: r.endMs, now }); return; }
          const R = S.readiness(b, res.ctx), around = R.readyAt ? `${fmt.day(Math.ceil(R.readyAt / H) * H, r.ev.tz)}, about ${fmt.clock(Math.ceil(R.readyAt / H) * H, r.ev.tz)}` : null;
          r.status = E.statusOf(r.ev, { brief: b, ready: R, decision: b.top ? S.decision(b).text : null, endMs: r.endMs, now, readyAtText: around });
        });
        rows.filter((r) => r.status.key === "waiting" && !r.pending && !need.includes(r)).forEach((r) => { r.status = base(r); });
        draw();
      }
      if (my === gen) { host.dataset.ready = "true"; }
    })();
  }

  /* ---------------- workspace export and import (backup file, version 2) ---------------- */
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const GROUP_WORD = { forecast: "forecast preferences", display: "theme", monitoring: "OPE monitoring address" };
  const stampNow = () => { const d = new Date(), p2 = (x) => String(x).padStart(2, "0"); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}`; };
  function download(b) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(b, null, 2)], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = `forecast-ops-workspace-${stampNow()}.json`; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000); return a.download;
  }
  function backupControls(host, opts) {
    const errBox = $("upBackupErr"), note = $("upNote");
    const fail = (lines) => { errBox.innerHTML = [].concat(lines).map((l) => `<div>${esc(l)}</div>`).join(""); errBox.hidden = false; };
    const tell = (html) => { errBox.hidden = true; note.innerHTML = html; note.hidden = false; };
    $("upExport").addEventListener("click", () => {
      if (!E.storageOk()) return fail("This browser isn't letting the page use its storage (private browsing or storage turned off), so there is nothing saved here to export.");
      const b = E.backup(Date.now(), { forecast: true, display: true, monitoring: $("upExportOps").checked });
      if (!b.counts.events && !b.counts.venues && !b.counts.preferences.length) return fail("Nothing is saved in this browser yet, so there is nothing to export.");
      let name; try { name = download(b); } catch (e) { return fail("The browser couldn't create the workspace file. Try again, or try another browser."); }
      $("upWorkspace").open = false;
      tell(`<b>Workspace exported:</b> ${plural(b.counts.events, "event", "events")} · ${plural(b.counts.venues, "venue", "venues")} · ${plural(b.counts.aliases, "remembered calendar location", "remembered calendar locations")}${b.counts.preferences.length ? ` · ${esc(b.counts.preferences.map((g) => GROUP_WORD[g]).join(", "))}` : ""}. Saved as ${esc(name)}; Import workspace reads it in another browser.`);
    });
    const file = $("upRestoreFile");
    $("upRestore").addEventListener("click", () => { file.value = ""; file.click(); });
    file.addEventListener("change", async () => {
      const f = file.files && file.files[0]; if (!f) return; errBox.hidden = true;
      $("upWorkspace").open = false;
      if (f.size > 5e6) return fail("That file is larger than 5 MB, so it isn't a Forecast Ops workspace. Nothing was changed.");
      let text; try { text = await f.text(); } catch (e) { return fail("The file couldn't be read. Nothing was changed."); }
      const r = E.readBackup(text);
      if (!r.ok) return fail(["This file can't be imported, so nothing was changed:", ...r.errors]);
      restoreDialog(r, () => render(host, opts));
    });
  }
  function restoreDialog(r, onDone) {
    const p = E.planRestore(r), S = p.summary, conflicts = [...p.events, ...p.venues].filter((x) => x.action === "conflict");
    const hereEv = E.events().length, hereVn = E.venues().length, herePrefs = E.preferences({ forecast: true, display: true, monitoring: true });
    /* a preference group is offered only when the file's values differ from this browser's; the same values are "already here" */
    const canon = (x) => (Array.isArray(x) ? x.map(canon) : x && typeof x === "object" ? Object.keys(x).sort().reduce((o, k) => ((o[k] = canon(x[k])), o), {}) : x);
    const differs = (g) => Object.keys(E.PREFS[g].keys).some((k) => JSON.stringify(canon((r.preferences[g] || {})[k] ?? null)) !== JSON.stringify(canon((herePrefs[g] || {})[k] ?? null)));
    const filePrefs = Object.keys(r.preferences || {}), groups = filePrefs.filter(differs), samePrefs = filePrefs.length - groups.length;
    const line = (what, x, extra) => `<li><b>${esc(what)}:</b> ${x.add} new · ${x.same} already here${x.conflict ? ` · <b>${x.conflict} different from what's saved here</b>` : ""}${extra || ""}</li>`;
    const nothing = !S.events.add && !S.venues.add && !conflicts.length && !S.venues.aliases && !groups.length;
    const prefRow = (g) => { const v = r.preferences[g], txt = g === "forecast" ? `Use the file's forecast preferences (Model Blend recipe${v.ops_blend_preset ? ` "${v.ops_blend_preset}"` : ""} and weights, thunder weights). They change the numbers on this browser's briefings, Overview and Model Blend.`
        : g === "display" ? `Use the file's theme (${v.ops_theme || "default"}).` : `Use the file's OPE monitoring address (${v.forecast_ops_monitoring_address_v1}).`;
      return `<label class="bx-check rs-opt"><input type="checkbox" data-pref="${g}" id="rsPref_${g}"><span>${esc(txt)}</span></label>`; };
    $("editForm").innerHTML = `<h2>Import workspace</h2>
      <p class="bx-note" style="margin-top:0">${r.exportedAt ? `File from ${esc(new Date(r.exportedAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }))}${r.version < 2 ? " (an older backup: events and venues only)" : ""}. ` : ""}Nothing is changed until you choose Import.</p>
      <fieldset class="rs-mode"><legend class="bx-note">How to bring it in</legend>
        <label class="bx-check rs-opt"><input type="radio" name="rsMode" value="merge" id="rsModeMerge" checked><span><b>Merge</b> (recommended): add what's new and keep what's saved here</span></label>
        <label class="bx-check rs-opt"><input type="radio" name="rsMode" value="all" id="rsModeAll"><span><b>Replace everything here</b> with the file's events and venues</span></label></fieldset>
      <div id="rsMergeBox"><ul class="bx-note" id="rsSummary" style="padding-left:18px">${line("Events", S.events)}${line("Venues", S.venues, S.venues.aliases ? ` · ${plural(S.venues.aliases, "venue gets", "venues get")} remembered calendar locations from the file` : "")}</ul>
      ${conflicts.length ? `<p class="bx-note">Different here: ${esc(conflicts.slice(0, 6).map((c) => c.name).join(", "))}${conflicts.length > 6 ? ` and ${conflicts.length - 6} more` : ""}. These keep the version saved in this browser unless you choose otherwise; remembered calendar locations from both are kept either way.</p>
        <label class="bx-check rs-opt"><input type="checkbox" id="rsReplace"><span>Replace ${plural(conflicts.length, "record", "records")} saved here with the file's version</span></label>` : ""}
      ${nothing ? '<p class="bx-note"><b>Everything in this file is already saved here.</b> Nothing would change.</p>' : !S.events.add && !S.venues.add && !conflicts.length && !S.venues.aliases ? '<p class="bx-note"><b>Every event and venue in this file is already saved here.</b></p>' : ""}${samePrefs && !nothing ? `<p class="bx-note">${samePrefs === filePrefs.length ? "The file's preferences" : "The file's other preferences"} already match this browser's.</p>` : ""}</div>
      <div id="rsAllBox" hidden><p class="bx-note"><b>This removes the ${plural(hereEv, "event", "events")} and ${plural(hereVn, "venue", "venues")} saved in this browser</b> and puts the file's ${plural(r.events.length, "event", "events")} and ${plural(r.venues.length, "venue", "venues")} in their place.</p>
        ${hereEv || hereVn ? '<p><button class="bx-btn" type="button" id="rsSaveFirst">Save this browser\'s workspace first</button> <span class="bx-note" id="rsSaved"></span></p>' : ""}
        <label class="bx-check rs-opt"><input type="checkbox" id="rsConfirmAll"><span>I understand: replace everything saved here</span></label></div>
      ${groups.length ? `<fieldset class="rs-prefs"><legend class="bx-note">Preferences in this file (not used unless you tick them)</legend>${groups.map(prefRow).join("")}</fieldset>` : ""}
      <p class="err" id="fErr" role="alert" hidden></p>
      <div style="display:flex;gap:8px;justify-content:flex-end"><button class="bx-btn" value="cancel" formnovalidate>${nothing ? "Close" : "Cancel"}</button><button class="bx-btn primary" id="rsGo" value="save"${nothing ? " hidden" : ""}>Import</button></div>`;
    $("editDlg").showModal();
    const go = $("rsGo"), mode = () => ($("rsModeAll").checked ? "all" : "merge"), prefs = () => Object.fromEntries([...document.querySelectorAll("[data-pref]")].map((c) => [c.dataset.pref, c.checked]));
    let savedFirst = !(hereEv || hereVn);
    const sync = () => { const all = mode() === "all", anyPref = Object.values(prefs()).some(Boolean);
      $("rsMergeBox").hidden = all; $("rsAllBox").hidden = !all;
      go.hidden = !all && nothing && !anyPref; go.disabled = all && !(savedFirst && $("rsConfirmAll").checked); };
    document.querySelectorAll('[name="rsMode"], #rsConfirmAll, [data-pref]').forEach((x) => x.addEventListener("change", sync));
    if ($("rsSaveFirst")) $("rsSaveFirst").addEventListener("click", () => { try { const n = download(E.backup(Date.now(), { forecast: true, display: true, monitoring: true })); savedFirst = true; $("rsSaved").textContent = `Saved as ${n}.`; } catch (e) { $("rsSaved").textContent = "The browser couldn't save the file."; } sync(); });
    sync();
    go.addEventListener("click", (ev) => {
      ev.preventDefault(); if (go.disabled) return;
      const all = mode() === "all", chosen = prefs();
      let res; try { res = all ? E.applyRestore(E.planRestore(r, { events: [], venues: [] }), { replaceAll: true, prefs: chosen, preferences: r.preferences })
        : E.applyRestore(p, { replace: !!($("rsReplace") && $("rsReplace").checked), prefs: chosen, preferences: r.preferences }); }
      catch (e) { $("fErr").textContent = e.message; $("fErr").hidden = false; return; }
      $("editDlg").close(); onDone();
      const n = $("upNote"); n.hidden = false;
      const prefsTxt = res.preferences.length ? ` · ${esc(res.preferences.map((g) => GROUP_WORD[g]).join(", "))} applied${res.preferences.includes("display") ? " (the theme shows on the next page load)" : ""}` : "";
      n.innerHTML = all ? `<b>Workspace imported, replacing this browser's:</b> ${plural(res.events.add, "event", "events")} and ${plural(res.venues.add, "venue", "venues")}${prefsTxt}.`
        : `<b>Workspace imported:</b> ${plural(res.events.add, "event", "events")} and ${plural(res.venues.add, "venue", "venues")} added · ${res.events.same + res.venues.same} already here${conflicts.length ? ` · ${res.replaced ? `${res.replaced} replaced with the file's version` : `${plural(conflicts.length, "record", "records")} kept as saved here`}` : ""}${prefsTxt}.`;
    });
  }

  window.BetaUpcoming = { editEvent, editVenue, render };
})();
