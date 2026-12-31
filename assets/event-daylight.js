/* Event Manager daylight: sunrise and sunset at the venue for each venue-local date the event touches, and one short
   note when daylight matters to the schedule. Calculated locally with the Almanac's NOAA Solar Calculator algorithm
   (AlmanacCore.noaaSun), rounded to the minute the way NOAA's table and the Almanac round them. No network.
   Browser: window.EventDaylight; Node: require(). */
(function (root) {
  "use strict";
  const MAX_DAYS = 3; // a longer event lists its first and last dates
  const PHASE_WORD = { setup: "Setup", gates: "Gates", event: "The event", teardown: "Teardown" };
  const lower = (k) => (k === "event" ? "the event" : PHASE_WORD[k] ? PHASE_WORD[k].toLowerCase() : k);
  /* a planner's own slot is named as typed ("Sunset during the Reception"); the fixed parts as before */
  const OWN = (p) => !!p.slot && !(p.label === "Event" && p.key === "event") && !["Setup", "Gates", "Teardown"].includes(p.label);
  const the = (l) => (/^(the|a|an|our|my|day\b|mon|tue|wed|thu|fri|sat|sun)/i.test(String(l).trim()) ? String(l).trim() : `the ${String(l).trim()}`);
  const nameOf = (p) => (OWN(p) ? the(p.label) : lower(p.slot ? { Setup: "setup", Gates: "gates", Teardown: "teardown", Event: "event" }[p.label] || p.key : p.key));
  const addDays = (ymd, n) => new Date(Date.parse(ymd + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
  /* the Almanac's clock: "7:34 AM", venue-local */
  function hm(C, ms, tz) { const s = C.time.toLocal(ms, tz); let h = +s.slice(11, 13); const m = s.slice(14, 16), ap = h >= 12 ? "PM" : "AM"; h = h % 12 || 12; return `${h}:${m} ${ap}`; }
  function dayLabel(ymd) { return new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }); }
  /* sun for one venue-local date, exactly as the Almanac asks for it (offset at local noon handles DST change days) */
  function sunOn(A, C, ymd, lat, lon, tz) {
    const s = A.noaaSun(ymd, lat, lon, C.time.offsetMin(C.time.toUtc(`${ymd}T12:00`, tz), tz));
    return { date: ymd, rise: s.rise == null ? null : A.roundMin(s.rise), set: s.set == null ? null : A.roundMin(s.set), zone: C.time.abbr(C.time.toUtc(`${ymd}T12:00`, tz), tz) };
  }
  /* windows: C.event.windows(ev) (phases plus "all"); returns { days, shown, zone, note, notes } */
  function compute({ A, C, windows, lat, lon, tz }) {
    const phases = windows.filter((w) => w.key !== "all"), all = windows.find((w) => w.key === "all");
    if (!all || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const first = C.time.toLocal(all.startMs, tz).slice(0, 10);
    let last = C.time.toLocal(all.endMs - 1, tz).slice(0, 10); // an end at midnight belongs to the day before
    if (last < first) last = first;
    const days = []; for (let d = first; d <= last && days.length < 8; d = addDays(d, 1)) days.push(sunOn(A, C, d, lat, lon, tz));
    const shown = days.length > MAX_DAYS ? [days[0], days[days.length - 1]] : days;
    /* every sunrise and sunset from the evening before to the morning after, for the schedule notes */
    const around = [sunOn(A, C, addDays(first, -1), lat, lon, tz), ...days, sunOn(A, C, addDays(last, 1), lat, lon, tz)];
    const marks = []; around.forEach((d) => { if (d.rise != null) marks.push({ kind: "rise", ms: d.rise }); if (d.set != null) marks.push({ kind: "set", ms: d.set }); });
    marks.sort((a, b) => a.ms - b.ms);
    const dark = (ms) => { const prev = marks.filter((m) => m.ms <= ms).pop(); return prev ? prev.kind === "set" : false; };
    const notes = [];
    /* the event begins in darkness: before sunrise (early morning) or after sunset (evening) */
    if (dark(all.startMs)) {
      const prev = marks.filter((m) => m.ms <= all.startMs).pop(), next = marks.find((m) => m.ms > all.startMs);
      const evening = C.time.toLocal(prev.ms, tz).slice(0, 10) === C.time.toLocal(all.startMs, tz).slice(0, 10);
      const p0 = phases[0], w = OWN(p0) ? the(p0.label).replace(/^./, (c) => c.toUpperCase()) : PHASE_WORD[p0.slot ? { Setup: "setup", Gates: "gates", Teardown: "teardown", Event: "event" }[p0.label] || p0.key : p0.key] || p0.label;
      if (!next || next.ms >= all.endMs) notes.push({ ms: all.startMs, kind: "allDark", text: evening ? `The whole event is after sunset (${hm(C, prev.ms, tz)}).` : `The whole event is before sunrise (${hm(C, next.ms, tz)}).` });
      else notes.push({ ms: all.startMs, kind: evening ? "afterSet" : "beforeRise", text: evening ? `${w} starts after sunset (${hm(C, prev.ms, tz)}).` : `${w} starts before sunrise (${hm(C, next.ms, tz)}).` });
    }
    /* a sunrise or sunset inside a phase; a phase that already spans a whole night (multi-day events) isn't flagged */
    marks.filter((m) => m.ms > all.startMs && m.ms < all.endMs).forEach((m) => {
      const p = phases.find((x) => m.ms >= x.startMs && m.ms < x.endMs); if (!p || p.endMs - p.startMs > 18 * 3600e3) return;
      if (m.kind === "set") notes.push({ ms: m.ms, kind: "set", text: `Sunset during ${nameOf(p)} (${hm(C, m.ms, tz)}).` });
      else if (!notes.some((n) => n.kind === "beforeRise")) notes.push({ ms: m.ms, kind: "rise", text: `Sunrise during ${nameOf(p)} (${hm(C, m.ms, tz)}).` });
    });
    notes.sort((a, b) => a.ms - b.ms);
    const zones = [...new Set(shown.map((d) => d.zone))];
    /* one short note; an overnight event that crosses both sunset and sunrise gets both in that one line */
    const note = notes.length ? notes.slice(0, 2).map((n, i) => (i ? n.text.charAt(0).toLowerCase() + n.text.slice(1) : n.text)).join(" Then ").replace(/\.\sThen /, "; then ") : "";
    /* marks (every sunrise and sunset from the evening before to the morning after) and each instant's venue-local date and
       zone, for the schedule's per-part tags and the hourly charts' sun markers */
    return { days, shown, skipped: days.length - shown.length, zone: zones.join("/"), zones, note, notes, hm: (ms) => (ms == null ? "Unavailable" : hm(C, ms, tz)), dayLabel,
      marks, ymd: (ms) => C.time.toLocal(ms, tz).slice(0, 10), abbr: (ms) => C.time.abbr(ms, tz) };
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  /* the screen row: Daylight · date · Sunrise time · Sunset time · zone; dates labelled whenever there is more than one */
  function rowHtml(D) {
    if (!D) return "";
    const one = (d) => `<span class="ev-dl-day"><span class="ev-dl-date">${esc(dayLabel(d.date))}</span><span class="ev-dl-t"><span class="k">Sunrise</span> <b data-sunrise="${d.date}">${esc(D.hm(d.rise))}</b></span><span class="ev-dl-t"><span class="k">Sunset</span> <b data-sunset="${d.date}">${esc(D.hm(d.set))}</b></span>${D.zones.length > 1 ? `<span class="ev-dl-zone bx-note">${esc(d.zone)}</span>` : ""}</span>`;
    const days = D.shown.map(one), gap = D.skipped ? `<span class="ev-dl-more bx-note">${D.skipped} more day${D.skipped > 1 ? "s" : ""}</span>` : "";
    if (gap) days.splice(1, 0, gap);
    return `<div class="ev-daylight" data-days="${D.days.length}"><span class="ev-dl-kick">Daylight</span>${days.join("")}${D.zones.length > 1 ? "" : `<span class="ev-dl-zone bx-note">times ${esc(D.zone)}</span>`}</div>`;
  }
  /* page 1 of the printout: one compact line */
  function printLine(D) {
    if (!D) return "";
    const many = D.zones.length > 1, days = D.shown.map((d) => `${dayLabel(d.date)}: Sunrise ${D.hm(d.rise)} · Sunset ${D.hm(d.set)}${many ? ` ${d.zone}` : ""}`).join(D.skipped ? " … " : "; ");
    return `<p class="pv-daylight" data-daylight><b>Daylight</b> ${esc(days)}${many ? "" : ` ${esc(D.zone)}`}${D.note ? `<span class="pv-daylight-note"> · ${esc(D.note)}</span>` : ""}</p>`;
  }
  /* one line for Hour by hour and the TV image: "Sunrise 7:33 AM · Sunset 5:17 PM EST"; dated when the event spans
     more than one venue-local date (each date's zone when a daylight-saving change falls inside) */
  function lineParts(D) {
    if (!D) return [];
    const many = D.zones.length > 1, dated = D.days.length > 1;
    return D.shown.map((d, i) => ({ date: dated ? dayLabel(d.date) : "", rise: D.hm(d.rise), set: D.hm(d.set), zone: many || i === D.shown.length - 1 ? (many ? d.zone : D.zone) : "", gap: D.skipped && i === 0 ? `${D.skipped} more day${D.skipped > 1 ? "s" : ""}` : "" }));
  }
  function lineText(D) {
    return lineParts(D).map((x) => `${x.date ? `${x.date}: ` : ""}Sunrise ${x.rise} · Sunset ${x.set}${x.zone ? ` ${x.zone}` : ""}${x.gap ? ` … ${x.gap} …` : ""}`).join(D && D.skipped ? " " : "; ");
  }
  function lineHtml(D) {
    const parts = lineParts(D); if (!parts.length) return "";
    return `<p class="ev-dl-line" data-daylight-line>${parts.map((x) => `<span class="ev-dl-seg">${x.date ? `<span class="ev-dl-date">${esc(x.date)}:</span> ` : ""}Sunrise <b>${esc(x.rise)}</b> · Sunset <b>${esc(x.set)}</b>${x.zone ? ` <span class="ev-dl-zone">${esc(x.zone)}</span>` : ""}</span>${x.gap ? `<span class="bx-note"> · ${esc(x.gap)} · </span>` : ""}`).join(D.skipped ? "" : '<span class="ev-dl-sep">; </span>')}</p>`;
  }
  /* the schedule's per-part daylight tags (on a one-date event "Starts before sunrise" leaves out the time: the daylight
     row and note just above already give it): a part that starts before sunrise, has a sunrise or sunset inside it, or runs
     after dark. Venue-local times, dated when the event spans more than one date. A part that spans a whole night (over 18
     hours) isn't tagged, as in the note. -> one array of { kind, text } per part, in the parts' order */
  /* each part's tag in "By part of the event" (Brad, heads-up #84 8231473365). The shared daylight row has the exact
     sunrise and sunset with their dates, so a card names only its own transition, by its time and without a date
     ("Sunset 5:25 PM", "Sunrise 7:57 AM"; both, in order, for a part over a whole night). A part with none inside it is
     "Daylight", "After dark" (after a sunset) or "Before sunrise" (dark early on the date of a sunrise to come). No tag
     with no daylight data, or for a part longer than 18 h (multi-day: the row has the dates). -> [[{ kind, text }]] */
  function phaseTags(D, phases) {
    if (!D || !D.marks || !D.marks.length) return phases.map(() => []);
    return phases.map((p) => {
      if (!(p.endMs > p.startMs) || p.endMs - p.startMs > 18 * 3600e3) return [];
      const inside = D.marks.filter((m) => m.ms > p.startMs && m.ms < p.endMs);
      if (inside.length) return inside.map((m) => (m.kind === "set" ? { kind: "set", text: `Sunset ${D.hm(m.ms)}` } : { kind: "rise", text: `Sunrise ${D.hm(m.ms)}` }));
      const prev = D.marks.filter((m) => m.ms <= p.startMs).pop(), next = D.marks.find((m) => m.ms > p.startMs);
      const dark = prev ? prev.kind === "set" : next ? next.kind === "rise" : null;
      if (dark == null) return [];
      if (!dark) return [{ kind: "day", text: "Daylight" }];
      /* dark early on the date of the next sunrise (and not after a sunset on that same date): before sunrise */
      const early = next && next.kind === "rise" && D.ymd(next.ms) === D.ymd(p.startMs) && !(prev && D.ymd(prev.ms) === D.ymd(p.startMs));
      return [early ? { kind: "beforeRise", text: "Before sunrise" } : { kind: "afterDark", text: "After dark" }];
    });
  }
  /* sunrises and sunsets inside the hours the hourly view shows, for markers at the exact venue-local time; dated when the
     event spans more than one date. Each mark belongs to the displayed column whose interval holds it. span: the columns'
     times; ending: true when a column is labelled by the hour it ENDS (planner slots: the 6 PM column is 5–6 PM), false
     when it is labelled by the hour it STARTS (the fixed parts: the 5 PM column is 5–6 PM). So for a 5:16 PM sunset that is
     the 6 PM column with slots and the 5 PM column with the fixed parts. -> [{ kind, ms, col, from, to, label, colText, range, zone }] */
  function sunMarks(D, span, ending) {
    if (!D || !D.marks || !Array.isArray(span) || !span.length) return [];
    const H = 3600e3, dated = D.days.length > 1, o = ending ? H : 0, short = (ms) => D.hm(ms).replace(":00", "");
    return D.marks.map((m) => {
      const col = span.find((L) => (ending ? m.ms > L - H && m.ms <= L : m.ms >= L && m.ms < L + H));
      if (col == null) return null;
      const from = col - o, to = from + H, a = short(from), b = short(to), same = a.slice(-2) === b.slice(-2);
      return { kind: m.kind, ms: m.ms, col, from, to, zone: D.abbr(m.ms), colText: short(col), range: `${same ? a.slice(0, -3) : a}–${b}`,
        label: `${m.kind === "rise" ? "Sunrise" : "Sunset"} ${dated ? `${dayLabel(D.ymd(m.ms))} ` : ""}${D.hm(m.ms)}`,
        /* for the small mark under the charts' hour labels: "5:17", and the label it follows ("5 PM"; "at" on the hour) */
        time: D.hm(m.ms).replace(/ ?[AP]M$/, ""), tick: D.hm(m.ms).replace(/:\d\d/, ""), onTick: /:00/.test(D.hm(m.ms)) };
    }).filter(Boolean);
  }
  /* the line over the hourly charts: only the transitions inside the hours shown (the rest stay in the schedule's
     daylight row), with where the small mark sits on the charts' time axis */
  function marksHtml(M) {
    if (!M || !M.length) return "";
    return `<p class="ev-dl-line ev-dl-marks" data-sun-marks="${M.length}"><span class="ev-dl-kick">Marked on the charts</span> ${M.map((m) => `<span class="ev-dl-seg" data-sun="${m.kind}"><b>${esc(m.label)}</b> <span class="ev-dl-zone">${esc(m.zone)}</span> <span class="ev-dl-col">(${m.kind === "rise" ? "☀↑" : "☀↓"} ${m.onTick ? "at" : "just after"} the ${esc(m.tick)} label)</span></span>`).join(" · ")}</p>`;
  }
  const API = { compute, rowHtml, printLine, lineText, lineHtml, phaseTags, sunMarks, marksHtml, sunOn, hm, dayLabel, MAX_DAYS };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  root.EventDaylight = API;
})(typeof self !== "undefined" ? self : globalThis);
