/* Event briefing presentation. No forecast calculations, weights or threat thresholds live here. */
(function (root) {
  'use strict';
  const H = 3600e3, esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  /* part names in sentences: the fixed parts (Setup, Gates, Event, Teardown) read as before, in lower case; a planner's
     own slot keeps its name as typed (PW: "Outdoor ceremony"), with an article after "during" or "for" (PS: "the Outdoor ceremony") */
  /* lightning words in order (Brad's labels, heads-up #84 8197473923); the top one among raised hours, Marginal at least */
  const LRANK = { Low: 0, Marginal: 1, Elevated: 2, High: 3 };
  const topLight = (ws, floor = 'Marginal') => ws.reduce((a, w) => ((LRANK[w] ?? -1) > (LRANK[a] ?? -1) && w !== 'Low' ? w : a), floor);
  const PARTS = ['Setup', 'Gates', 'Event', 'Teardown'];
  const PW = (l) => (PARTS.includes(l) ? String(l).toLowerCase() : String(l == null ? '' : l));
  const PS = (l) => (PARTS.includes(l) ? String(l).toLowerCase() : /^(the|a|an|our|my|day\b|mon|tue|wed|thu|fri|sat|sun)/i.test(String(l).trim()) ? String(l).trim() : `the ${String(l).trim()}`);
  const date = (ms, tz) => new Date(ms).toLocaleDateString('en-US', {timeZone:tz, weekday:'short', month:'short', day:'numeric', year:'numeric'});
  const dayKey = (ms, tz) => new Date(ms).toLocaleDateString('en-CA', {timeZone:tz});
  const clock = (ms, tz) => new Date(ms).toLocaleTimeString('en-US', {timeZone:tz, hour:'numeric', minute:'2-digit'}).replace(':00','');
  const zone = (ms, tz) => new Intl.DateTimeFormat('en-US', {timeZone:tz,timeZoneName:'short'}).formatToParts(new Date(ms)).find(x=>x.type==='timeZoneName').value;
  function dateSpan(s, e, tz) {
    const same = dayKey(s,tz) === dayKey(e,tz), zs = zone(s,tz), ze = zone(e,tz);
    return `${date(s,tz)} · ${clock(s,tz)}${zs !== ze ? ' '+zs : ''} – ${same ? '' : date(e,tz)+' · '}${clock(e,tz)} ${ze}`;
  }
  function hourWindow(ms, tz) {
    // These are whole-hour probabilities, even when the phase begins partway through the hour.
    const e = ms + H, zs = zone(ms,tz), ze = zone(e,tz);
    return `${clock(ms,tz)}${zs !== ze ? ' '+zs : ''}–${clock(e,tz)}${zs !== ze ? ' '+ze : ''} hour`;
  }
  /* The separate windows of one concern inside the planning window: the attention model's runs of hours that meet the
     briefing's hourly rule (A.items[*].windows), clipped to setup..teardown. Two rounds stay two windows; an hour with
     no forecast data between two of them is kept as `noData` on the later window, so a gap is never read as dry. */
  function rounds(it, b, A) {
    if (!it || !b || !b.all) return [];
    const lo = b.all.startMs, hi = b.all.endMs, sh = A && A.shift ? A.shift(it.key) : 0;
    const ws = (it.windows || []).map((w) => ({ ...w, from: Math.max(lo, w.from), to: Math.min(hi, w.to) })).filter((w) => w.to > w.from);
    return ws.map((w, i) => { if (!i || !A) return w;
      const miss = A.hours.map((x) => ({ ms: x.ms - sh, v: x[it.key] ? x[it.key].v : null })).filter((x) => x.ms >= ws[i - 1].to && x.ms < w.from && x.v == null);
      return miss.length ? { ...w, noData: { from: miss[0].ms, to: miss[miss.length - 1].ms + H } } : w; });
  }
  /* several windows in words: each with its own phases and times, two at most, then "N more"; fmt(w) words one window */
  function roundsText(ws, fmt, tz, day0) {
    const head = ws.slice(0, 2).map(fmt).join(', and again ') + (ws.length > 2 ? `, and ${ws.length - 2} more time${ws.length > 3 ? 's' : ''} (see the hourly table)` : '');
    const gap = ws.slice(1, 2).find((w) => w.noData);
    return { text: head, note: gap ? ` No forecast for ${clockSpan(gap.noData.from, gap.noData.to, tz, day0)} in between.` : '' };
  }
  /* opts.limited: the guidance is missing or thin for the event hours (EventLead.gaps), so "no concern" is not an all-clear;
     opts.partial: only part of the event is covered (the caller's fallback already says "so far") */
  function headline(b, fallback, opts = {}) {
    const t = b.top;
    /* rain not assessed (S.eventBrief): never "no concern" */
    if (!t && b.unassessed) return opts.incomplete ? `${opts.incomplete}. ${b.unassessed.text}` : b.unassessed.text;
    if (t && t.key === 'rain' && t.level === 2 && t.from == null)
      return `Have a rain plan for ${t.phases.length ? t.phases.map(x=>PS(x)).join(' and ') : 'the event'}.`;
    if (!t && !opts.partial && opts.incomplete) return `${opts.incomplete}.`;
    if (!t && !opts.partial && opts.limited) return 'No concern found, but confidence is limited.';
    const a = anchored(b, opts.windows); if (a) return a;
    if (!t && !opts.partial && b.coverage === 'full') return 'No weather concern for your event window.';
    return fallback;
  }
  /* the concern led by the part of the event it reaches and that part's local time: "Rain likely through the 9 AM race
     start". The verb follows the engine's level (3 likely, 2 plan for, 1 watch for); timing is the concern's own hours. */
  /* ws (optional): the concern's separate windows (rounds()). With two or more, the slot and the times come from the
     window that actually reaches a slot, so a dry gap between rounds is never named as affected. */
  function anchored(b, ws = null) {
    const t0 = b.top, tz = b.ev && b.ev.tz; let ev = b.phases && b.phases.find((p) => p.key === 'event');
    if (!t0 || t0.from == null || t0.to == null || !ev || !tz) return null;
    const multi = ws && ws.length > 1, hitW = (p) => (multi ? ws.find((w) => w.from < p.endMs && w.to > p.startMs) : null);
    let t = t0;
    const word = root.EventLead ? root.EventLead.eventWord(b.ev.name) : 'event', noun = t.noun.charAt(0).toUpperCase() + t.noun.slice(1);
    const lead = t.level >= 3 ? `${noun} likely` : t.level === 2 ? `Plan for ${t.noun}` : `Watch for ${t.noun}`;
    /* a planner's own main slot is named as typed: "Rain likely through the 4 PM Outdoor ceremony" */
    if (ev.slot && (ev.label !== 'Event' || b.phases.length > 1)) {
      /* the slot the concern reaches: the main slot when it does, otherwise the first slot it touches */
      const touch = (p) => (multi ? !!hitW(p) : t.from < p.endMs && t.to > p.startMs), a = touch(ev) ? ev : b.phases.find(touch) || ev, n = a.label === 'Event' ? word : a.label;
      if (multi && hitW(a)) t = { ...t0, from: hitW(a).from, to: hitW(a).to };
      if (a !== ev) return t.from <= a.startMs ? `${lead} through the ${clock(a.startMs, tz)} ${n}.` : `${lead} during ${a.label === 'Event' ? `the ${word}` : PS(n)}, from ${clock(t.from, tz)}.`;
      ev = a;
      if (t.from <= ev.startMs && t.to > ev.startMs) return `${lead} through the ${clock(ev.startMs, tz)} ${n}.`;
      if (t.from > ev.startMs && t.from < ev.endMs) return `${lead} during ${a.label === 'Event' ? `the ${word}` : PS(n)}, from ${clock(t.from, tz)}.`;
      if (t.to <= ev.startMs) return `${lead} before the ${clock(ev.startMs, tz)} ${n}.`;
      return `${lead} after ${a.label === 'Event' ? `the ${word}` : PS(n)}, from ${clock(t.from, tz)}.`;
    }
    if (multi) { const w = hitW(ev) || ws[0]; t = { ...t0, from: w.from, to: w.to }; }
    /* the whole event: "Cold through the whole event; coldest at teardown (feels like 25°)." never "through the start",
       which reads as if it ends there */
    if (t.from <= ev.startMs && t.to >= ev.endMs) return `${wholeLead(t, word)}${worstPart(b, t)}.`;
    if (t.from <= ev.startMs && t.to > ev.startMs) return `${lead} through the ${clock(ev.startMs, tz)} ${word} start.`;
    if (t.from > ev.startMs && t.from < ev.endMs) return `${lead} during the ${word}, from ${clock(t.from, tz)}.`;
    if (t.to <= ev.startMs) return `${lead} before the ${clock(ev.startMs, tz)} ${word} start.`;
    return `${lead} after the ${word}, from ${clock(t.from, tz)}.`;
  }
  function wholeLead(t, word) { const noun = t.noun.charAt(0).toUpperCase() + t.noun.slice(1);
    return t.level >= 3 ? `${noun} likely through the whole ${word}` : t.level === 2 ? `Plan for ${t.noun} through the whole ${word}` : `${noun} through the whole ${word}`; }
  /* the coldest (feels like) or hottest (temperature) hour inside the concern's span, and the part of the event it falls
     in: "; coldest at teardown (feels like 25°)". Empty for other hazards or without hourly values. */
  function worstPart(b, t) {
    const k = t.key === 'cold' ? 'feel' : t.key === 'heat' ? 'temp' : null; if (!k || !Array.isArray(b.hours)) return '';
    const hs = b.hours.filter((h) => Number.isFinite(h[k]) && h.ms >= t.from - H && h.ms < t.to); if (!hs.length) return '';
    const w = hs.reduce((a, h) => (k === 'feel' ? h[k] < a[k] : h[k] > a[k]) ? h : a), p = (b.phases || []).find((x) => w.ms >= x.startMs && w.ms < x.endMs) || (b.phases || []).slice(-1)[0];
    const v = Math.round(w[k]), first = hs[0], flat = Math.round(first[k]) === v;
    if (flat) return k === 'feel' ? ` (feels like ${v}°)` : ` (near ${v}°)`;
    /* the event is the only part: "through the whole match" already says where, so no part is named */
    if (p && p.key === 'event' && !p.slot && (b.phases || []).length === 1) return k === 'feel' ? ` (coldest feels like ${v}°)` : ` (hottest near ${v}°)`;
    const part = !p ? '' : p.key === 'event' && !p.slot ? 'during the event' : `${p.key === 'event' || !PARTS.includes(p.label) ? 'during' : 'at'} ${PS(p.label)}`;
    return k === 'feel' ? `; coldest ${part} (feels like ${v}°)` : `; hottest ${part} (near ${v}°)`;
  }
  function coverage(res) {
    const feeds = res.feeds || {used:[],missing:[]}, used = feeds.used.length, missing = feeds.missing || [];
    const down = missing.filter(x=>!x.range), short = missing.filter(x=>x.range);
    return {limited:missing.length>0, text:`${used} of ${used+missing.length} model sources available`,
      detail:missing.length ? `${down.length?`Unavailable: ${down.map(x=>x.name).join(', ')}. `:''}${short.length?`Forecast does not reach the event hours yet: ${short.map(x=>x.name).join(', ')}. `:''}The blend uses the sources available.` : 'All configured model sources returned guidance.'};
  }
  /* "available" for an event means guidance for at least one of its hours, not just a response: a model whose
     forecast ends before the event (HRRR at 48 h, say) is listed as not reaching it rather than counted */
  function eventFeeds(feeds, B, startMs, endMs) {
    if (!feeds || !Array.isArray(feeds.usedIds) || !B || !Array.isArray(B.ms)) return feeds;
    const idx = B.ms.map((m,i)=>m+3600e3>startMs&&m<endMs?i:-1).filter(i=>i>=0);
    /* a source counted once (GFS repeating HRRR) still reaches the hours its delivered values cover (heads-up#76, ws4) */
    const reaches = id => { const md = B.models && B.models[id], h = md && md.h, raw = md && md.sameAs && md.sameAs.raw || {}; return !!h && [...Object.values(h), ...Object.values(raw)].some(a=>Array.isArray(a)&&idx.some(i=>Number.isFinite(a[i]))); };
    const used=[], usedIds=[], short=[];
    feeds.usedIds.forEach((id,k)=>{ if(reaches(id)){used.push(feeds.used[k]);usedIds.push(id);} else short.push({id,name:feeds.used[k],why:'does not reach the event hours yet',range:true}); });
    return {...feeds, used, usedIds, missing:[...(feeds.missing||[]), ...short]};
  }
  function sourceHtml(res) {
    /* a sample uses no model source: its panel says so instead of naming real models (heads-up#76, ws2) */
    const c = res.sample ? {limited:false, text:'Sample weather', detail:'No model sources were used. These numbers were made up to show how a briefing reads.'} : coverage(res);
    return `<aside class="brief-source${c.limited ? ' is-limited' : ''}" aria-label="Model source coverage"><span class="brief-source-dot" aria-hidden="true"></span><div><b>${esc(c.text)}</b><span>${esc(c.detail)}</span></div></aside>`;
  }
  const rainAmount = x => !Number.isFinite(x) ? 'No data' : !(x > 0) ? '0' : x < 0.01 ? '<0.01' : x.toFixed(2);
  const fin = Number.isFinite;
  const shortDay = (ms, tz) => new Date(ms).toLocaleDateString('en-US', {timeZone:tz, weekday:'short', month:'short', day:'numeric'});
  /* "Thu, Nov 12 · 2–5 PM EST" (or both dates when the window crosses midnight) */
  function windowText(s, e, tz) {
    const same = dayKey(s,tz) === dayKey(e - 1,tz), zs = zone(s,tz), ze = zone(e,tz);
    return `${shortDay(s,tz)} · ${clock(s,tz)}${zs !== ze ? ' '+zs : ''}–${same ? '' : shortDay(e,tz)+' · '}${clock(e,tz)} ${ze}`;
  }

  /* ---- Which part of the event needs attention, and when ----
     Presentation only. Every value comes from the briefing's hourly view (V.hrs, V.rows) and every test from the
     briefing engine's own hazard rules (S.HAZARDS[*].hour, with the venue's saved gust limit in thr). The same
     model feeds the screen and the printout. */
  const TRACK_KEYS = ['rain', 'wind', 'lightning'];
  function attention({ b, V, S, thr }) {
    const limit = (thr && thr.gust) || 25, row = k => V.rows.find(r => r.key === k);
    const lightRow = row('lightning'), rainRow = row('hz-rain'), windRow = row('hz-wind');
    /* an hour wholly in a gap between slots is shown but never needs attention (b.spans is set only when there are gaps) */
    /* planner-defined slots (b.custom): rain chance and gusts are hour-ending values, so the rain and wind tracks place
       each value in the hour before its label and count it only when that hour meets a slot; lightning is read at its
       label. The fixed parts keep their tracks exactly as before. */
    const KIND = { rain: 'end', wind: 'end', lightning: 'at' }, SH = (key) => (b.custom && KIND[key] === 'end' ? H : 0);
    const inEv = (ms, key = 'rain') => !b.custom || b.spans.some(x => (KIND[key] === 'end' ? x.s < ms && x.e > ms - H : x.s <= ms && ms <= x.e));
    const hours = V.span.map((ms, i) => {
      const h = V.hrs[i] || {}, ok = h.state === 'ok', lc = lightRow && lightRow.cells[i], rc = rainRow && rainRow.cells[i], wc = windRow && windRow.cells[i];
      const pop = ok && fin(h.pop) ? h.pop : null, gust = ok && fin(h.gust) ? h.gust : null;
      const lword = !ok || !lc || lc.state === 'missing' ? null : lc.state === 'concern' ? lc.text : 'Low';
      return { ms, i,
        rain: { v: pop, signal: ok && inEv(ms, 'rain') && S.HAZARDS.rain.hour(h, thr), tier: rc && rc.state === 'concern' ? rc.tier : null },
        wind: { v: gust, signal: gust != null && inEv(ms, 'wind') && S.HAZARDS.wind.hour(h, thr), tier: wc && wc.state === 'concern' ? wc.tier : null },
        lightning: { v: lword, signal: !!(lc && lc.state === 'concern') && inEv(ms, 'lightning'), tier: lc && lc.state === 'concern' ? lc.tier : null } };
    });
    const runs = key => { const out = []; let cur = null;
      hours.forEach(x0 => { const x = SH(key) ? { ...x0, ms: x0.ms - H } : x0; if (!x[key].signal) { cur = null; return; } if (cur && cur.to === x.ms) { cur.to += H; cur.hours.push(x); } else out.push(cur = { from: x.ms, to: x.ms + H, hours: [x] }); });
      return out; };
    const phasesIn = (from, to) => b.phases.filter(p => p.startMs < to && p.endMs > from);
    const peakOf = (key, hs) => key === 'lightning' ? hs.reduce((a, x) => (LRANK[x.lightning.v] > (LRANK[a] ?? -1) ? x.lightning.v : a), null)
      : hs.filter(x => fin(x[key].v)).reduce((a, x) => (!a || x[key].v > a.v ? { v: x[key].v, at: x.ms } : a), null);
    const items = [], seen = new Set();
    const build = (key, c) => {
      const windows = TRACK_KEYS.includes(key) ? runs(key).map(w => ({ ...w, phases: phasesIn(w.from, w.to).map(p => p.label), peak: peakOf(key, w.hours) }))
        : c && c.from != null ? [{ from: c.from, to: c.to, hours: [], phases: phasesIn(c.from, c.to).map(p => p.label), peak: null }] : [];
      /* a phase rated for this hazard with no hour of its own that meets the hourly test: the phase is named, its timing is not */
      const phaseOnly = b.phases.filter(p => p.r && (p.levels[key] || 0) >= 1 && !windows.some(w => w.from < p.endMs && w.to > p.startMs)).map(p => p.label);
      const all = [...new Set([...windows.flatMap(w => w.phases), ...phaseOnly])];
      const order = b.phases.map(p => p.label);
      return { key, label: c ? c.label : S.HAZARDS[key].label, level: c ? c.level : 0, word: c ? c.word : null, tier: c ? c.tier : 'monitor',
        windows, phaseOnly, phases: all.sort((x, y) => order.indexOf(x) - order.indexOf(y)), limit: key === 'wind' ? limit : null,
        peak: TRACK_KEYS.includes(key) ? peakOf(key, b.custom ? hours.filter(x => inEv(x.ms, key)).map(x => ({ ...x, ms: x.ms - SH(key) })) : hours.filter(x => b.phases.some(p => x.ms < p.endMs && x.ms + H > p.startMs))) : null };
    };
    (b.concerns || []).forEach(c => { seen.add(c.key); items.push(build(c.key, c)); });
    /* a venue limit below the briefing's lowest gust rating still has to be shown when gusts reach it */
    if (!seen.has('wind') && runs('wind').length) items.push(build('wind', null));
    return { limit, hours, items, primary: items[0] || null, phases: b.phases, startMs: b.all.startMs, endMs: b.all.endMs, custom: !!b.custom, shift: SH };
  }
  const listWords = a => a.length <= 1 ? (a[0] || '') : a.length === 2 ? `${a[0]} and ${a[1]}` : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
  /* "Thu 2–4 PM" (both days when it crosses midnight); the time zone is added once per line */
  function hoursText(s, e, tz) {
    const wd = ms => new Date(ms).toLocaleDateString('en-US', {timeZone:tz, weekday:'short'});
    return dayKey(s,tz) === dayKey(e - 1,tz) ? `${wd(s)} ${clock(s,tz)}–${clock(e,tz)}` : `${wd(s)} ${clock(s,tz)}–${wd(e)} ${clock(e,tz)}`;
  }
  const phaseSpan = a => a.length > 2 ? `${a[0]} through ${a[a.length - 1].toLowerCase()}` : a.length === 2 ? `${a[0]} and ${a[1].toLowerCase()}` : (a[0] || 'Outside the schedule');
  /* one short line per concern: what, then which part of the event and when */
  function attentionText(it, tz, maxWin = 2) {
    const parts = it.windows.slice(0, maxWin).map(w => `${phaseSpan(w.phases)} · ${hoursText(w.from, w.to, tz)}`);
    if (it.windows.length > maxWin) parts.push(`${it.windows.length - maxWin} more`);
    const z = it.windows.length ? ` ${zone(it.windows[0].to, tz)}` : '';
    const when = [parts.join(', ') + z, ...it.phaseOnly.map(l => `${l} · exact time uncertain`)].filter(x => x.trim()).join('; ');
    const peak = it.windows.length ? Math.max(...it.windows.map(w => w.peak && fin(w.peak.v) ? w.peak.v : 0)) : it.peak && fin(it.peak.v) ? it.peak.v : null;
    let what;
    if (it.key === 'wind') what = it.windows.length ? `Gusts reach your ${it.limit} mph limit (up to ${Math.round(peak)} mph)` : (fin(peak) ? `Gusts up to ${Math.round(peak)} mph, below your ${it.limit} mph limit` : `No gust data, so your ${it.limit} mph limit can't be checked`);
    else if (it.key === 'rain') what = `Rain: ${it.word ? it.word.toLowerCase() : 'possible'}${fin(peak) && peak > 0 ? ` (up to ${Math.round(peak)}% chance)` : ''}`;
    else if (it.key === 'lightning') { const w = it.windows.map(x => x.peak).filter(Boolean); what = `Lightning potential ${(topLight(w, '') || 'possible').toLowerCase()} (a forecast, not detected lightning)`; }
    else what = `${it.label}${it.word ? `: ${it.word.toLowerCase()}` : ''}`;
    return { what, when: when || 'Exact time uncertain' };
  }
  /* Four aligned rows on one time axis. Kept deliberately plain: a bar per hour, darker where that hour needs
     attention (the briefing's own hourly rule; gusts at or above the venue limit), hatched where there is no data. */
  function attentionHtml(A, { tz, pageHours = null, idPrefix = 'at', interactive = false, defaultLimit = false } = {}) {
    const s = A.startMs, e = A.endMs, span = e - s, pr = idPrefix === 'pv'; // the printout keeps its established pv-time-* hooks
    if (!(span > 0)) return '';
    const pos = ms => 100 * (Math.max(s, Math.min(e, ms)) - s) / span;
    const box = (a, z) => `left:${pos(a).toFixed(3)}%;width:${Math.max(0, pos(z) - pos(a)).toFixed(3)}%`;
    const inView = A.hours.filter(x => x.ms + H > s && x.ms < e);
    const phases = A.phases.map(p => { const w = pos(p.endMs) - pos(p.startMs), main = p.key === 'event';
      return `<span class="at-phase${pr ? ' pv-time-phase' : ''}${main ? ' at-main' + (pr ? ' pv-time-main' : '') : ''}" style="${box(p.startMs, p.endMs)}" data-phase="${esc(p.key)}" title="${esc(p.label)} ${esc(windowText(p.startMs, p.endMs, tz))}">${w >= 9 ? esc(p.label) : ''}</span>`; }).join('');
    const gmax = Math.max(10, Math.ceil(Math.max(A.limit * 1.5, ...inView.map(x => fin(x.wind.v) ? x.wind.v : 0)) / 10) * 10);
    const LH = { Low: 22, Marginal: 48, Elevated: 74, High: 100 };
    const bars = key => (A.custom ? A.hours.map(x => ({ ...x, ms: x.ms - A.shift(key) })).filter(x => x.ms + H > s && x.ms < e) : inView).map(x => {
      const c = x[key], miss = c.v == null, t = esc(hourWindow(x.ms, tz));
      if (miss) return `<span class="at-hour at-gap${pr && key === 'rain' ? ' pv-time-hour pv-time-gap' : ''}" style="${box(x.ms, x.ms + H)}" data-ms="${x.ms}" title="${t} · no forecast data"></span>`;
      const hgt = key === 'rain' ? Math.min(100, Math.max(0, c.v)) : key === 'wind' ? Math.min(100, 100 * c.v / gmax) : LH[c.v] || 0;
      const label = key === 'rain' ? `${Math.round(c.v)}%` : key === 'wind' ? `${Math.round(c.v)} mph${c.signal ? ' · at or above your limit' : ''}` : c.v;
      return `<span class="at-hour${pr && key === 'rain' ? ' pv-time-hour' : ''}${c.signal ? ' at-hit' : ''}${key === 'lightning' ? ' at-l' + esc(c.v) : ''}" style="${box(x.ms, x.ms + H)};--h:${hgt.toFixed(1)}%" data-ms="${x.ms}" data-v="${esc(key === 'lightning' ? c.v : Math.round(c.v))}" title="${t} · ${esc(label)}"></span>`;
    }).join('');
    const limitPct = 100 * A.limit / gmax;
    const midnights = []; for (let m = Math.ceil(s / H) * H + H; m < e; m += H) if (dayKey(m, tz) !== dayKey(m - H, tz)) midnights.push(m);
    /* ticks: schedule changes, midnights and the end, thinned so labels never collide or run off the page */
    const cand = [...A.phases.map(p => ({ ms: p.startMs, pri: 2 })), ...midnights.map(m => ({ ms: m, pri: 1, day: true })), { ms: e, pri: 3 }].sort((a, b) => a.ms - b.ms || b.pri - a.pri);
    /* collisions are judged on each label's estimated extent, by its anchor (a start label runs right of its tick, an end
       label left, the rest are centered); about 0.9% of the axis per character at the printed size, plus a small gap */
    const ext = (c, first) => { const p = pos(c.ms), w = 0.9 * (c.day ? 11 : first ? 13 : 9), a = p >= 88 || c.ms === e ? 'end' : first || p <= 12 ? 'start' : 'mid';
      return a === 'start' ? [p, p + w] : a === 'end' ? [p - w, p] : [p - w / 2, p + w / 2]; };
    const kept = []; cand.forEach(c => { const prev = kept[kept.length - 1];
      if (prev && ext(c, false)[0] - ext(prev, kept.length === 1)[1] < 1.5) { if (c.pri > prev.pri && (kept.length > 1 || c.ms === e)) kept[kept.length - 1] = c; return; } kept.push(c); });
    const ticks = kept.map((c, k) => { const p = pos(c.ms), cls = k === kept.length - 1 || p >= 88 ? 'end' : k === 0 || p <= 12 ? 'start' : 'mid';
      const lab = c.day ? shortDay(c.ms, tz) : `${k === 0 || dayKey(c.ms, tz) !== dayKey(kept[k - 1].ms, tz) ? shortDay(c.ms, tz).replace(/^\w+, /, '') + ' ' : ''}${clock(c.ms, tz)}`;
      return `<span class="${cls}" style="left:${p.toFixed(3)}%">${esc(lab)}</span>`; }).join('');
    const day = midnights.map(m => `<span class="at-midnight" style="left:${pos(m).toFixed(3)}%"></span>`).join('');
    const page2 = pageHours && pageHours.clipped ? `<div class="at-row at-p2row"><b>Page 2</b><div class="at-track at-p2"><span style="${box(pageHours.from, pageHours.to)}">hours on page 2</span></div></div>` : '';
    const row = (key, name, sub, extra = '') => `<div class="at-row" data-track="${key}"><b>${name}<small>${sub}</small></b><div class="at-track at-${key}">${day}${bars(key)}${extra}</div></div>`;
    return `<figure class="at" id="${esc(idPrefix)}Tracks" aria-label="The event schedule with hourly rain chance, gusts against ${defaultLimit ? `the ${A.limit} mph default limit (no venue limit saved)` : `your ${A.limit} mph limit`}, and lightning potential on one time axis. What needs attention is listed after the graphic.">
      <div class="at-rows">
      <div class="at-row" data-track="schedule"><b>Schedule</b><div class="at-track at-sched${pr ? '' : ' sch-bar'}">${phases}</div></div>
      ${row('rain', 'Rain', 'chance')}
      ${row('wind', 'Gusts', `- - ${A.limit} mph ${defaultLimit ? 'default ' : ''}limit`, limitPct <= 100 ? `<span class="at-limit" data-limit="${A.limit}"${defaultLimit ? ' data-default=""' : ''} style="bottom:${limitPct.toFixed(1)}%"></span>` : '')}
      ${row('lightning', 'Lightning', 'forecast potential')}
      ${interactive ? `<div class="at-hitlayer"><span class="at-cursor" hidden></span>${inView.map((x) => `<button type="button" class="at-hb" data-hour="${x.ms}" style="${box(x.ms, x.ms + H)}" aria-label="${esc(hourWindow(x.ms, tz))}: rain ${x.rain.v == null ? 'no data' : Math.round(x.rain.v) + '%'}, gusts ${x.wind.v == null ? 'no data' : Math.round(x.wind.v) + ' mph'}, lightning potential ${x.lightning.v ? x.lightning.v.toLowerCase() : 'no data'}"></button>`).join('')}</div>` : ''}
      </div>
      ${page2}
      <div class="at-row"><span></span><div class="at-axis${pr ? '' : ' sch-ticks'}">${ticks}</div></div>
      <figcaption class="at-key"><span><i class="k-hit"></i>Needs attention</span><span><i class="k-val"></i>Forecast</span><span><i class="k-gap"></i>No data (not zero)</span></figcaption>
    </figure>`;
  }
  function attentionList(A, tz, max = 3, maxWin = 2) {
    if (!A.items.length) { const miss = A.hours.filter(x => x.rain.v == null || x.wind.v == null || x.lightning.v == null).length;
      return `<p class="at-none">Nothing in the schedule needs weather attention right now.${miss ? ` ${miss} hour${miss > 1 ? 's have' : ' has'} no forecast data (hatched), so that part is not an all-clear.` : ''}</p>`; }
    return `<ul class="at-list">${A.items.slice(0, max).map((it, k) => { const t = attentionText(it, tz, maxWin);
      return `<li data-item="${k + 1}" data-key="${esc(it.key)}"><div><b>${esc(t.what)}</b><span>${esc(t.when)}</span></div></li>`; }).join('')}${A.items.length > max ? `<li class="at-more">${A.items.length - max} more in the full briefing</li>` : ''}</ul>`;
  }
  /* Where a concern sits in the schedule, in a few words: "Mainly setup", "Across the planning window", or the phases.
     Counted from the hours that meet the briefing's own hourly rule; a rated phase without such an hour is named as such. */
  const unionMs = (phases) => { const w = phases.map((p) => [p.startMs, p.endMs]).sort((a, b) => a[0] - b[0]); let t = 0, cs = null, ce = null;
    w.forEach(([a, z]) => { if (ce == null || a > ce) { if (ce != null) t += ce - cs; cs = a; ce = z; } else ce = Math.max(ce, z); }); return ce == null ? 0 : t + ce - cs; };
  function focusOf(it, phases) {
    const hrs = it.windows.flatMap((w) => w.hours.length ? w.hours : [{ ms: w.from }]);
    if (!hrs.length) return it.phaseOnly.length ? { text: `${listWords(it.phaseOnly)} (exact time uncertain)`, from: null, to: null } : { text: '', from: null, to: null };
    const at = (ms) => phases.reduce((best, p) => { const o = Math.min(ms + H, p.endMs) - Math.max(ms, p.startMs); return o > 0 && (!best || o > best.o) ? { p, o } : best; }, null);
    const by = new Map(); hrs.forEach((x) => { const a = at(x.ms); if (a) by.set(a.p.label, (by.get(a.p.label) || 0) + 1); });
    const total = hrs.length, ranked = [...by].sort((a, b) => b[1] - a[1]), planH = Math.round(unionMs(phases) / H); // the planning window's own hours (gaps between slots not counted)
    const from = Math.min(...it.windows.map((w) => w.from)), to = Math.max(...it.windows.map((w) => w.to));
    if (!by.size) return { text: '', from, to }; // no counted hour falls inside a part of the schedule (e.g. one day of a multi-day event): the hours alone, no part named
    let text;
    if (by.size >= 3 || total >= planH * 0.7) text = 'Across the planning window';
    else if (by.size === 1) text = `During ${ranked[0][0].toLowerCase()}`;
    else if (ranked[0][1] / total >= 0.6) text = `Mainly ${ranked[0][0].toLowerCase()}`;
    else text = listWords(ranked.map((r) => r[0].toLowerCase())).replace(/^./, (c) => c.toUpperCase());
    return { text, from, to };
  }
  /* "1–5 PM", "5–7:30 PM", "11 PM–1 AM"; a time on another day than `day0Ms` names that weekday */
  function clockSpan(s, e, tz, day0Ms = s) {
    const parts = (ms) => { const t = clock(ms, tz), m = t.match(/^(.*?)\s*(AM|PM)$/); return m ? { t: m[1], ap: m[2] } : { t, ap: '' }; };
    const wd = (ms) => new Date(ms).toLocaleDateString('en-US', { timeZone: tz, weekday: 'short' });
    const a = parts(s), z = parts(e), d0 = dayKey(day0Ms, tz), lead = dayKey(s, tz) !== d0 ? `${wd(s)} ` : '', tail = dayKey(e - 1, tz) !== dayKey(s, tz) && dayKey(e, tz) !== d0 ? `${wd(e)} ` : '';
    return a.ap === z.ap && !tail ? `${lead}${a.t}–${z.t} ${z.ap}` : `${lead}${a.t} ${a.ap}–${tail}${z.t} ${z.ap}`;
  }
  /* "during setup", "during setup and early gates", "from setup through teardown": the phases a window touches, with
     "early"/"late" when it covers less than half of the first or last of them */
  function phaseWords(from, to, phases) {
    const hit = phases.filter((p) => p.startMs < to && p.endMs > from);
    if (!hit.length) return '';
    const name = (p, i) => { const mid = (p.startMs + p.endMs) / 2, low = PS(p.label), own = !PARTS.includes(p.label), early = own ? `early in ${low}` : `early ${low}`, late = own ? `late in ${low}` : `late ${low}`;
      if (hit.length > 1 && i === hit.length - 1 && to <= mid) return early;
      if (hit.length > 1 && i === 0 && from >= mid) return late;
      if (hit.length === 1 && to <= mid && from <= p.startMs) return early;
      if (hit.length === 1 && from >= mid && to >= p.endMs) return late;
      return low; };
    const w = hit.map(name);
    if (hit.length >= 3) return `from ${w[0]} through ${w[w.length - 1]}`;
    return `during ${w.join(' and ')}`;
  }
  /* page 1's "What to plan for": one plain line per concern, timed inside the planning window */
  function planLines(A, b, lightAll, tz, pct, incomplete = '') {
    const lo = b.all.startMs, hi = b.all.endMs, out = [];
    const clip = (it) => { const ws = rounds(it, b, A); return ws.length ? { from: ws[0].from, to: ws[ws.length - 1].to, ws } : null; };
    const one = (w) => `${phaseWords(w.from, w.to, b.phases)} (${clockSpan(w.from, w.to, tz, lo)})`;
    const when = (c) => (c.ws.length > 1 ? (({ text, note }) => text + (note ? `.${note.replace(/\.$/, '')}` : ''))(roundsText(c.ws, one, tz, lo)) : one(c));
    const uncertain = (it) => it.phaseOnly.length ? ` Exact time uncertain during ${listWords(it.phaseOnly.map((x) => PS(x)))}.` : '';
    A.items.forEach((it) => {
      const c = clip(it);
      if (it.key === 'rain') {
        const verb = it.level >= 3 ? 'Expect disruptive rain' : it.level === 2 ? 'Plan for rain' : 'Watch for rain';
        const pk = c ? Math.max(...c.ws.map((w) => (w.peak && Number.isFinite(w.peak.v) ? w.peak.v : 0))) : null;
        /* the timing and the chance are separate sentences: the number is the highest single-hour chance, not a chance of disruption */
        out.push({ key: 'rain', text: c ? `${verb} ${when(c)}.${pk ? ` Rain chance up to ${pct(pk)} in the likeliest hour.` : ''}${uncertain(it)}` : `${verb} during ${listWords(it.phaseOnly.map((x) => PS(x)))}; exact time uncertain.` });
      } else if (it.key === 'wind') {
        const pk = c ? Math.max(...c.ws.map((w) => (w.peak && Number.isFinite(w.peak.v) ? w.peak.v : 0))) : it.peak && it.peak.v;
        out.push({ key: 'wind', text: c ? `Gusts may reach the venue’s ${it.limit} mph limit ${when(c)}; up to ${Math.round(pk)} mph.` : `Gusts up to ${Math.round(pk)} mph, below the venue’s ${it.limit} mph limit.` });
      } else if (it.key === 'lightning') {
        const w = topLight((c ? c.ws : it.windows || []).map((x) => x.peak));
        out.push({ key: 'lightning', text: c ? `${w} lightning potential ${when(c)}. This is a forecast, not detected lightning.` : `${w} lightning potential during ${listWords(it.phaseOnly.map((x) => PS(x)))}. This is a forecast, not detected lightning.` });
      } else out.push({ key: it.key, text: `${it.label}: ${(it.word || '').toLowerCase()}${c ? ` ${when(c)}` : ''}.` });
    });
    if (!A.items.some((x) => x.key === 'lightning')) out.push({ key: 'lightning', text: lightAll.off ? 'Lightning guidance: not available. Follow NWS forecasts and your lightning policy.' : lightAll.state === 'missing' ? 'Lightning guidance is unavailable for these hours; follow NWS forecasts and your lightning policy.'
      : `Lightning potential is ${lightAll.base ? lightAll.base.toLowerCase() : 'low'}${lightAll.limited ? ', with some hours missing guidance' : ''}. This is a forecast, not detected lightning; low is not zero.` });
    /* rain not assessed alongside another concern: its own line, so it is never silently dropped (no level change) */
    if (A.items.length && b && b.unassessed) out.push({ key: 'unassessed', text: b.unassessed.text });
    if (!A.items.length) out.unshift({ key: 'none', text: b && b.unassessed ? (incomplete ? `${incomplete}. ${b.unassessed.text}` : b.unassessed.text) : incomplete ? `${incomplete}; no weather concern in the hours that have guidance.` : 'No weather concern for the event in the current forecast.' });
    return out;
  }
  /* page 2's "When to watch": up to three plain sentences a reader with no weather background can act on, each naming
     the hazard, the local time window and the part of the event, from the same attention model and plan windows as
     page 1 (nothing recomputed). An official alert in effect comes first, in its own NWS wording; precise per-hour
     numbers stay in the table below. With no concern: one short line. A forecast missing for the whole window is
     said in plain words ("Lightning forecast unavailable"), never shown as a value. */
  function watchLines({ A, b, V = null, T, lightAll, tz, official = [], incomplete = '', defaultLimit = false }) {
    const lo = b.all.startMs, hi = b.all.endMs, out = [], custom = !!b.custom;
    const clip = (it) => { const ws = rounds(it, b, A); return ws.length ? { from: ws[0].from, to: ws[ws.length - 1].to, ws } : null; };
    /* separate rounds (or rain in two slots with a gap between them) stay separate: never one span across a dry gap */
    const span1 = (w) => `${phaseWords(w.from, w.to, b.phases)}, ${clockSpan(w.from, w.to, tz, lo)}`;
    const when = (c) => (c.ws.length === 1 ? span1(c.ws[0]) : (({ text, note }) => text + (note ? `.${note.replace(/\.$/, '')}` : ''))(roundsText(c.ws, span1, tz, lo)));
    const only = (it) => `during ${listWords(it.phaseOnly.map((x) => PS(x)))}; the exact time is uncertain`;
    const top = (c) => Math.max(...c.ws.map((w) => (w.peak && Number.isFinite(w.peak.v) ? w.peak.v : 0)));
    official.slice(0, 3).forEach((a) => { const e = Date.parse(a.ends);
      out.push({ key: 'official', label: 'Official alert', text: `${a.event} in effect${Number.isFinite(e) ? ` until ${clock(e, tz)} ${new Date(e).toLocaleDateString('en-US', { timeZone: tz, weekday: 'short' })}` : ''}. Follow the National Weather Service.` }); });
    A.items.forEach((it) => {
      const c = clip(it);
      if (it.key === 'rain') {
        const word = it.level >= 3 ? 'Heavy rain expected' : it.level === 2 ? 'Likely' : 'Possible';
        const pk = T && T.peakQ && T.peakQ.ms >= lo && T.peakQ.ms <= hi ? T.peakQ : null, pa = pk ? (custom ? pk.ms - H : pk.ms) : null;
        /* the heaviest hour, unless the window is that one hour, or the rain is about the same every hour (then saying so) */
        const wet = c && V ? V.span.map((ms, i) => ({ ms: custom ? ms - H : ms, q: (V.hrs[i] || {}).qpf })).filter((x) => c.ws.some((w) => x.ms >= w.from && x.ms < w.to) && Number.isFinite(x.q)) : [];
        const steady = pk && wet.filter((x) => x.q >= 0.9 * pk.v).length >= 3, single = c && c.ws.length === 1 && c.to - c.from <= H;
        const heavy = !pk || single ? '' : steady ? ' About the same amount each hour.' : ` Heaviest ${custom ? `${clockSpan(pa, pa + H, tz, lo)}` : `around ${clock(pk.ms, tz)}`}${phaseWords(pa, pa + H, b.phases) ? ` ${phaseWords(pa, pa + H, b.phases)}` : ''}.`;
        out.push({ key: 'rain', label: 'Rain', text: c ? `${word} ${when(c)}.${heavy}` : `${word} ${only(it)}.` });
      } else if (it.key === 'wind') {
        const lim = defaultLimit ? `the ${it.limit} mph default limit` : `your ${it.limit} mph limit`;
        out.push({ key: 'wind', label: 'Wind', text: c ? `Gusts may reach ${lim} ${when(c)}, up to ${Math.round(top(c))} mph.`
          : it.peak && Number.isFinite(it.peak.v) ? `Gusts up to ${Math.round(it.peak.v)} mph, below ${lim}.` : `No gust forecast, so ${lim} can’t be checked.` });
      } else if (it.key === 'lightning') {
        const w = topLight((c ? c.ws : it.windows || []).map((x) => x.peak));
        out.push({ key: 'lightning', label: 'Lightning', text: `${w} chance ${c ? when(c) : only(it)}. This is a forecast, not detected lightning.` });
      } else out.push({ key: it.key, label: it.label, text: `${{ cold: 'Feels like freezing or colder', heat: '90°F or hotter' }[it.key] || (it.level >= 3 ? 'Expected' : it.level === 2 ? 'Likely' : 'Possible')} ${c ? when(c) : only(it)}.` });
    });
    if (out.some((l) => l.key !== 'official') && b && b.unassessed) out.push({ key: 'unassessed', label: 'Rain', text: b.unassessed.text });
    if (!out.some((l) => l.key !== 'official')) out.push({ key: 'none', label: '', text: b && b.unassessed ? (incomplete ? `${incomplete}. ${b.unassessed.text}` : b.unassessed.text) : incomplete ? `${incomplete}; no weather concern in the hours that have guidance.` : 'No weather concern for the event in the current forecast.' });
    if (lightAll && lightAll.state === 'missing' && !A.items.some((x) => x.key === 'lightning')) out.push({ key: 'nolightning', label: '', text: lightAll.off ? 'Lightning guidance: not available.' : 'Lightning forecast unavailable for these hours.' });
    return out;
  }
  /* page 2's phase column in plain words: "Setup", "Gates from 4:30", "Teardown until 11:30", "Setup until 4:30, then Gates" */
  function phaseCellText(cover, ms, tz) {
    if (!cover || !cover.length) return '';
    const mm = (min) => clock(ms + Math.round(min) * 60e3, tz);
    if (cover.length === 1) { const c = cover[0]; return c.starts && c.from > 0 ? `${c.label} from ${mm(c.from)}` : c.ends && c.to < 60 ? `${c.label} until ${mm(c.to)}` : c.label; }
    return cover.map((c, i) => (i === 0 ? `${c.label} until ${mm(c.to)}` : `then ${c.label}`)).join(', ');
  }
  /* Page 2 shows up to 24 hours: from the start, unless the most important window would fall outside them */
  function pageHours(A, V, n = 24) {
    const total = V.span.length;
    if (total <= n) return { start: 0, count: total, clipped: false, from: V.span[0], to: V.span[total - 1] + H, total };
    let start = 0; const p = A.primary, w = p && p.windows[0];
    if (w) { const i = V.span.indexOf(w.from); if (i >= n - 2) start = Math.max(0, Math.min(total - n, i - 2)); }
    return { start, count: n, clipped: true, from: V.span[start], to: V.span[start + n - 1] + H, total, fromStart: start === 0 };
  }
  /* Printed NWS block with a fixed footprint: at most two periods, the one covering the main event first, each
     summary cut at a word near 64 characters. A thunder mention is never lost to the cut. Nothing is reworded. */
  const NWS_TH = /thunder|t-?storm/i;
  function nwsPrint(periods, main, all, { max = 2, chars = 64 } = {}) {
    const inWin = (periods || []).filter(p => p.e > all.startMs && p.s < all.endMs);
    const ov = p => Math.max(0, Math.min(p.e, main.endMs) - Math.max(p.s, main.startMs));
    const lead = inWin.find(p => p.s <= main.startMs && p.e > main.startMs) || inWin.filter(p => ov(p) > 0).sort((a, b) => ov(b) - ov(a))[0] || inWin[0];
    const rest = inWin.filter(p => p !== lead).sort((a, b) => (Math.abs(a.s - (lead ? lead.e : 0)) - Math.abs(b.s - (lead ? lead.e : 0))) || ov(b) - ov(a));
    /* a later period that mentions thunder outranks a quieter neighbour */
    const pick = lead ? [lead, ...rest.filter(p => NWS_TH.test(p.short || '')), ...rest.filter(p => !NWS_TH.test(p.short || ''))].slice(0, max) : [];
    let cut = false;
    const shown = pick.sort((a, b) => a.s - b.s).sort((a, b) => (b === lead) - (a === lead)).map(p => {
      const full = String(p.short || '').trim(); let text = full;
      if (full.length > chars) { const sp = full.lastIndexOf(' ', chars); text = full.slice(0, sp > chars * 0.6 ? sp : chars).replace(/[\s,;.]+$/, '') + '…'; cut = true; }
      return { ...p, text, thunder: NWS_TH.test(full) && !NWS_TH.test(text) };
    });
    return { shown, total: inWin.length, omitted: inWin.length - shown.length, cut, lead };
  }
  /* The two-page printout. Page 1 is a handout anyone can read: the event, official alerts, one planning headline,
     what to plan for and when, the schedule, and the next weather check. Page 2 is the hour-by-hour reference.
     Values come from the same briefing as the screen; nothing here recalculates the forecast. Black-and-white safe. */
  /* the commercial winter rows ([source, snow, ice, type], beta-event.js noaaWinterData) in one line. The PDF gives every
     row ("NWS forecast grid: snow 0.7 in, ice 0.01 in, Snow 4–8 PM; NOAA NBM: …"); short, for the TV image, groups the amounts
     by element ("Snow: NWS ~0.7 in, NBM 0.8 in · Ice: NWS ~0.01 in · HRRR Sleet 4–8 PM"): icy types (sleet, freezing rain,
     mix) are always named, and snow's own ranges only when no source has an amount */
  /* a material difference between NBM guidance and the official NWS snow amount over the same hours: 1 inch or more apart,
     accumulating snow (0.5 in or more) against almost none (under 0.1 in), or one at least double the other from 1 inch up */
  function snowDiff(nbmTxt, nwsTxt) {
    const num = (t) => (t == null ? null : parseFloat(String(t).replace(/^about /, "")));
    const a = num(nbmTxt), b = num(nwsTxt);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    const hi = Math.max(a, b), lo = Math.min(a, b);
    return hi - lo >= 1 || (hi >= 0.5 && lo < 0.1) || (hi >= 1 && lo <= hi / 2) ? { nbm: nbmTxt, nws: nwsTxt } : null;
  }
  function winterLine(W, { short = false } = {}) {
    if (!W || !W.rows) return '';
    const quiet = (t) => !t || t === 'None' || t === 'Under 5%';
    /* the PDF: guidance first, each source named as guidance or official, and a material difference said (owner decision,
       heads-up#84 8136347406) */
    const role = (src, r) => `${src.replace(/^NWS forecast grid$/, 'NWS').replace(/^NOAA /, '')} ${r === 'official' ? 'official forecast' : 'guidance'}`;
    if (!short) { const t = W.rows.map(([src, snow, ice, type, r]) => { const bits = [snow && `snow ${snow}`, ice && `ice ${ice}`, quiet(type) ? null : type].filter(Boolean); return bits.length ? `${role(src, r)}: ${bits.join(', ')}` : ''; }).filter(Boolean).join('; ');
      return t && W.diff ? `${t}. They differ: NBM ${W.diff.nbm}, NWS ${W.diff.nws}; check the next update` : t; }
    const nm = (n) => n.replace(/^NWS forecast grid$/, 'NWS').replace(/^NOAA /, ''), amt = (v) => v.replace(/^about /, '~');
    const by = (k, label) => { const xs = W.rows.filter((r) => r[k]).map((r) => `${nm(r[0])} ${amt(r[k])}`); return xs.length ? `${label}: ${xs.join(', ')}` : ''; };
    const amounts = [by(1, 'Snow'), by(2, 'Ice')].filter(Boolean);
    /* with amounts shown, the icy types still are: each source's sleet, freezing rain or mix ranges and chances (snow is
       already in the amounts) */
    const icy = W.rows.filter((r) => !quiet(r[3])).map((r) => { const xs = String(r[3]).split(', ').filter((t) => !/^snow\b/i.test(t)).map((t) => t[0].toUpperCase() + t.slice(1));
      return xs.length ? `${nm(r[0])} ${xs.join(', ')}` : ''; }).filter(Boolean);
    if (amounts.length) return [...amounts, ...icy].join(' · ');
    const types = W.rows.filter((r) => !quiet(r[3])).map((r) => `${nm(r[0])} ${r[3]}`);
    return types.length ? `Type: ${types.join(', ')}` : '';
  }
  /* the PDF's snow-odds sentence: each published NBM 6 h period overlapping the event, as published, at 0.1, 1 and 4 in */
  function snowOddsLine(W) {
    const O2 = W && W.odds; if (!O2) return '';
    const ks = [0.1, 1, 4].map((i) => O2.keys.find((o) => o.inches === i)).filter(Boolean); if (!ks.length) return '';
    const p = (v) => (v == null ? '–' : v > 0 && v < 1 ? '<1' : String(Math.round(v)));
    return `NBM snow odds per 6-hour period, more than ${ks.map((o) => o.inches).join(' / ')} in: ${O2.rows.map((r) => `${W.oddsLabel(r)} ${r.v ? `${ks.map((o) => p(r.v[o.key])).join('/')}%` : 'not available'}`).join('; ')}`;
  }
  function printMarkup({ ev, res, view, S, U }) {
    const { b, V, lightAll, R, checks, top } = view, tz = ev.tz, now = res.ctx.now, name = res.sample ? ev.name : ev.name.replace(/ \(sample\)$/, ''); // a sample keeps "(sample)" in print
    const A = view.A || attention({ b, V, S, thr: { gust: ev.gust || 25 } }), PH = pageHours(A, V), off = PH.start, hours = V.span.slice(off, off + PH.count), clipped = PH.clipped;
    const issued = res.ctx.B.viewedAt || now, issue = `${date(issued, tz)} · ${clock(issued, tz)} ${zone(issued, tz)}`;
    /* a sample prints no issue time on either page: cropped or copied, it must still read as sample weather */
    const stamp = res.sample ? '<b>Sample weather</b><br>Not a forecast' : `<b>Forecast issued</b><br>${esc(issue)}`;
    const main = b.phases.find((p) => p.key === 'event') || b.all, area = !!(ev.loc && ev.loc.approximate), nextCk0 = view.next !== undefined ? view.next : checks[0];
    const LD = view.lead && root.EventLead ? view.lead : null; // the screen's lead (EventLead.model / why), when the page built one
    /* guidance that doesn't reach the event yet (readiness "pending") prints as pending, never as "no concern": the screen
       says "Weather briefing pending", and the browser's own Print can still print this page */
    const pend = !!(R && R.state === 'pending'),
      /* a day the hourly forecast doesn't reach yet: the next check that matters is when it starts to (R.firstAt), not the event morning */
      nextCk = pend && Number.isFinite(R.firstAt) && R.firstAt > now ? { at: R.firstAt, what: 'The hourly forecast starts covering the event' } : nextCk0, inRange = pend && Number.isFinite(R.firstAt) ? `${date(R.firstAt, tz)} · ${clock(R.firstAt, tz)} ${zone(R.firstAt, tz)}` : '';
    const decision = pend ? 'Weather briefing pending: the hourly forecast doesn’t reach this event yet.' : headline(b, !top && R && R.state === 'partial' ? `No weather concern so far for ${R.inRange}.` : S.decision(b).text, { limited: !!(LD && LD.L.gaps.limited), incomplete: LD ? LD.L.gaps.incomplete : '', partial: !!(R && R.state === 'partial'), windows: b.top ? rounds(A.items.find((x) => x.key === b.top.key), b, A) : null });
    const foot = (n) => `<footer class="pv-footer"><span class="pv-footer-l">${esc(name)}</span><span class="pv-policy">This is forecast planning guidance. For live decisions, follow official NWS warnings and your venue’s lightning and weather policy.</span><span>${n} / 2</span></footer>`;
    const gapTxt = LD ? LD.L.gaps.incomplete : '', lines = pend ? [{ key: 'none', label: '', text: `No forecast for the event hours yet (missing, not “no concern”).${inRange ? ` It should start covering the event around ${inRange}; print again then.` : ''}` }] : planLines(A, b, lightAll, tz, (v) => U.pct(v), gapTxt);
    /* amounts in plain words for readers without a weather background: event totals with the forecast range across
       models, and when the heaviest hour is (V.totals: one blend over setup through teardown; see hourly-views.js) */
    const T = V.totals || null, f2 = (v) => (Number.isFinite(v) ? Math.max(0, v).toFixed(2) : 'no data'), f1 = (v) => (Number.isFinite(v) ? Math.max(0, v).toFixed(1) : 'no data');
    const hr = (ms) => clock(ms, tz), lb = T && T.gap ? 'at least ' : 'about ';
    const rng = (r, f) => (r && Number.isFinite(r[0]) && Number.isFinite(r[1]) && r[1] - r[0] >= 0.01 ? ` (forecast range ${f(r[0])}–${f(r[1])} in.)` : '');
    const snowy = !!T && ((Number.isFinite(T.sn) && T.sn >= 0.05) || (T.peakSn && T.peakSn.v >= 0.02));
    const amounts = !T ? [] : [
      Number.isFinite(T.qpf) && T.qpf >= 0.005 ? `Rain: ${lb}${f2(T.qpf)} in. over ${b.spans && b.spans.length > 1 ? 'your slots (not the gaps between them)' : 'the event'}${rng(T.qpfR, f2)}${T.peakQ ? `; about ${f2(T.peakQ.v)} in. in the heaviest hour` : ''}.` : Number.isFinite(T.qpf) ? 'Rain: no measurable rain in the forecast for the event.' : '',
      snowy ? `Snow${V.snowFrom === 'NBM' ? ' (NOAA NBM guidance)' : V.snowFrom === 'NWS' ? ' (official NWS forecast)' : ''}: ${lb}${f1(T.sn)} in. could fall${rng(T.snR, f1)}${T.peakSn ? `, most around ${hr(T.peakSn.ms)}` : ''}. Forecast snowfall before melting; less may stay on the ground.` : '',
      T.types && T.types.some((k) => k !== 'rain') ? `Precipitation type: ${T.types.map((k) => ({ rain: 'rain', mix: 'a rain/snow mix', snow: 'snow' })[k]).join(', then ')}.` : '',
    ].filter(Boolean);
    const amountsHtml = amounts.length ? `<ul class="pv-amounts">${amounts.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : '';
    const watch = lines.filter((l) => l.key !== 'none' && !(l.key === 'lightning' && !A.items.some((x) => x.key === 'lightning')));
    /* winter read (what could stick), when the event page loaded one: the same levels and hours as the screen */
    const WR = view.winter && view.winter.status === 'snow' ? view.winter : null, LVW = { favored: 'favored', possible: 'possible', unlikely: 'unlikely', none: 'not expected' };
    if (WR) watch.push({ key: 'winter', text: `Snow could stick: on grass and elevated surfaces ${LVW[WR.grass.level] || WR.grass.level}; on paved roads and sidewalks ${LVW[WR.paved.level] || WR.paved.level}${WR.ranges.length ? `, mainly ${WR.ranges.map((r) => `${clock(r.s, tz)}–${clock(r.e + H, tz)}`).join(', ')}` : ''}. Bridges and untreated roads are not assessed.` });
    /* the commercial winter box (NWS grid and NOAA amounts and types), when the event is wintry: the same rows as the screen */
    if (!WR && view.winterNoaa) { const wl = winterLine(view.winterNoaa), ol = snowOddsLine(view.winterNoaa);
      watch.push({ key: 'winter', text: wl ? `Winter, event hours: ${wl}.${ol ? ` ${ol}.` : ''} Forecast snow before melting, not observed; whether it sticks isn't judged in this preview.${view.winterNoaa.sample ? ` NOAA values are sample data from ${view.winterNoaa.sample}, not current.` : ''}` : 'Winter: no snow or ice guidance reaches these hours yet.' }); }
    /* a practical gap, in one line, only when it changes what a reader can rely on */
    const f = res.feeds, total = f ? f.used.length + f.missing.length : 0;
    const gap = R && R.state === 'partial' ? `The forecast does not reach the whole event yet: ${R.line}. Check again for the rest.`
      : total && f.used.length / total < 0.7 ? 'Only part of the usual forecast data reaches these hours, so timing could shift. Check again at the next weather check.' : '';
    /* One set of hours for both pages: hourly values, the hour each covers (custom slots: the hour ending at the label) */
    const startOf = (j) => (V.hourStart ? V.hourStart[j] : V.span[j]);
    const row = (k) => V.rows.find((r) => r.key === k), cell = (k, j) => (row(k) && row(k).cells[j]) || null, cellText = (k, j) => { const c = cell(k, j); return c ? c.text || '' : ''; };
    const okAt = (j) => !!(V.hrs[j] && V.hrs[j].state === 'ok');
    const inEvent = (j) => startOf(j) < b.all.endMs && startOf(j) + H > b.all.startMs;
    const hourSpan = (j) => clockSpan(startOf(j), startOf(j) + H, tz, b.all.startMs);
    const lightStart = (j) => V.span[j]; // lightning potential is read at the hour's own time, as the plan lines and the screen read it
    const LW = { High: 4, Elevated: 3, Marginal: 2, Low: 1 };
    /* page 1 key numbers: the peak hourly rain chance and the forecast lightning potential, over the event hours */
    const evJ = V.span.map((_, j) => j).filter(inEvent);
    const popJ = evJ.filter((j) => okAt(j) && Number.isFinite(V.hrs[j].pop)), popMiss = evJ.length - popJ.length;
    const peakJ = popJ.reduce((m, j) => (m == null || V.hrs[j].pop > V.hrs[m].pop ? j : m), null);
    /* under 5% in every hour: no peak hour to name */
    const dry = peakJ != null && U.pctNone(V.hrs[peakJ].pop); /* the shared rule: "No rain expected" only when the hour shows 0% or <5% */
    const popSrcT = peakJ == null || dry || !(window.OpsCore && window.OpsCore.blend.popSource) ? null : window.OpsCore.blend.popSource(V.hrs[peakJ].popSrc);
    const peakTxt = peakJ == null ? 'no data for the event hours' : `${dry ? 'No rain expected' : `${U.pct(V.hrs[peakJ].pop)} (${hourSpan(peakJ)}${popSrcT ? `, ${popSrcT.text}` : ''})`}${popMiss ? `; ${popMiss} event hour${popMiss > 1 ? 's have' : ' has'} no data` : ''}`;
    const lc = evJ.map((j) => ({ j, c: cell('lightning', j) })), lcOk = lc.filter((x) => okAt(x.j) && x.c && x.c.state !== 'missing');
    const lcHi = lcOk.filter((x) => x.c.state === 'concern'), lcTop = lcHi.reduce((m, x) => Math.max(m, LW[x.c.text] || 2), 0);
    const lcWord = ['', '', 'Marginal', 'Elevated', 'High'][lcTop] || '';
    const lcHrs = lcHi.filter((x) => (LW[x.c.text] || 2) === lcTop).map((x) => x.j);
    const lightTxt = view.lightAll && view.lightAll.off ? 'not available' : !lcOk.length ? 'unavailable for the event hours' : lcWord
      ? `${lcWord}, ${clockSpan(lightStart(lcHrs[0]), lightStart(lcHrs[lcHrs.length - 1]) + H, tz, b.all.startMs)}${lcOk.length < lc.length ? '; some hours unavailable' : ''}`
      : `Low (not zero)${lcOk.length < lc.length ? '; some hours unavailable' : ''}`;
    /* commercial: the NBM's own peak chance, labelled model guidance (owner decision, heads-up #84 8195527006) */
    const nbmPk = view.lightAll && !view.lightAll.off && view.lightAll.nbm;
    const lightNbm = nbmPk ? ` · NBM thunder chance up to ${Math.round(nbmPk.v)}%${nbmPk.win ? ` (for a ${nbmPk.win} h window)` : ''}, model guidance` : '';
    /* the schedule once, as a small by-phase table: exact times (half hours kept) and that phase's weather */
    const phaseWx = (ph) => {
      const js = V.span.map((_, j) => j).filter((j) => startOf(j) < ph.endMs && startOf(j) + H > ph.startMs);
      const ok = js.filter(okAt), miss = js.length - ok.length;
      if (!js.length) return 'No hourly forecast for this part yet';
      if (!ok.length) return 'No data';
      const vals = (k) => ok.map((j) => V.hrs[j][k]).filter(Number.isFinite);
      const pops = vals('pop'), temps = vals('temp'), gusts = vals('gust'), qs = vals('qpf');
      const lj = V.span.map((_, j) => j).filter((j) => okAt(j) && lightStart(j) < ph.endMs && lightStart(j) + H > ph.startMs);
      const lw = lj.map((j) => cell('lightning', j)).filter((c) => c && c.state === 'concern').reduce((m, c) => Math.max(m, LW[c.text] || 2), 0);
      const t = temps.length ? (Math.round(Math.min(...temps)) === Math.round(Math.max(...temps)) ? `${Math.round(temps[0])}°F` : `${Math.round(Math.min(...temps))}–${Math.round(Math.max(...temps))}°F`) : 'temp no data';
      const rain = pops.length ? `${U.pctNone(Math.max(...pops)) ? 'rain chance under 5%' : `rain chance up to ${U.pct(Math.max(...pops))}`}${qs.length && Math.max(...qs) >= 0.005 ? ` (${qs.reduce((a, v) => a + v, 0).toFixed(2)} in.)` : ''}` : 'rain chance no data';
      const g = gusts.length ? `gusts to ${Math.round(Math.max(...gusts))} mph` : 'gusts no data';
      return [t, rain, g, lw ? `${lw >= 3 ? 'high' : 'moderate'} lightning potential` : '', miss ? `${miss} hour${miss > 1 ? 's' : ''} no data` : ''].filter(Boolean).join(' · ');
    };
    const phs = b.phases.length ? `<table class="pv-t pv-phs" data-pv="phases"><thead><tr><th>Part of the event</th><th>Time</th><th>Weather in that part</th></tr></thead><tbody>${b.phases.map((ph) => `<tr data-phase="${esc(ph.key)}"><td><b>${esc(ph.label)}</b></td><td class="pv-phs-t">${esc(clockSpan(ph.startMs, ph.endMs, tz, b.phases[0].startMs))}</td><td>${esc(phaseWx(ph))}</td></tr>`).join('')}</tbody></table>` : '';
    const p1 = `<section class="pv-page pv-p1">
      <header class="pv-head"><div><span class="pv-kicker">Event weather brief</span><h1 class="pv-title">${esc(name)}</h1><div class="pv-venue">${esc(ev.loc.name)}</div>
        <div class="pv-when">${esc(ev.slots && ev.slots.length > 1 ? dateSpan(b.all.startMs, b.all.endMs, tz) : dateSpan(main.startMs, main.endMs, tz))}</div>${area ? '<div class="pv-area">City-area forecast for planning, not a site-specific venue forecast.</div>' : ''}</div>
        <div class="pv-iss">${stamp}</div></header>
      ${LD ? root.EventLead.printLead(LD.L, { tz, next: nextCk, headline: decision }) : `<div class="pv-takeaway"><h2 class="pv-dec">${esc(decision)}</h2>
        <p class="pv-lead-next"><b>Next weather check:</b> ${nextCk ? `${esc(date(nextCk.at, tz))}, ${esc(clock(nextCk.at, tz))} ${esc(zone(nextCk.at, tz))} · ${esc(nextCk.what)}` : 'Now: use radar and lightning detection.'}</p></div>`}
      <p class="pv-keyline" data-pv="peaks"><span><b>Peak hourly rain chance:</b> ${esc(peakTxt)}</span><span><b>Lightning potential:</b> ${esc(lightTxt + lightNbm)}${res.ctx && res.ctx.th && res.ctx.th.placeholder ? ' (placeholder thresholds, preview)' : ''}</span></p>
      ${view.planner && view.planner.print && view.planner.print.length ? `<p class="pv-keyline pv-planner" data-pv="planner">${view.planner.print.map((x) => `<span data-pl="${esc(x.key)}"><b>${esc(x.label)}:</b> ${esc(x.text)}</span>`).join('')}</p>` : ''}
      <h2 class="pv-section">What to plan for</h2>
      <ul class="pv-plan">${lines.map((l) => `<li data-key="${esc(l.key)}">${esc(l.text)}</li>`).join('')}${watch.filter((l) => l.key === 'winter').map((l) => `<li data-key="winter">${esc(l.text)}</li>`).join('')}</ul>
      ${amountsHtml}
      ${gap && !LD ? `<p class="pv-gap">${esc(gap)}</p>` : ''}
      <h2 class="pv-section">Schedule and weather by part</h2>
      ${phs}
      ${view.daylight && root.EventDaylight ? root.EventDaylight.printLine(view.daylight) : ''}
      ${foot(1)}</section>`;
    /* page 2: the compact hourly table, setup through teardown; missing data is written out, never shown as zero */
    const nd = '<span class="pv-nd">No data</span>';
    const HZ = { rain: 'Rain', wind: 'Wind', lightning: 'Lightning', snow: 'Snow', heat: 'Heat', cold: 'Cold' };
    const body = hours.map((ms, i) => {
      const j = i + off, h = V.hrs[j] || {}, ok = h.state === 'ok', a = V.axis[j], x = A.hours[j] || {};
      /* the date only where the day changes; on a one-day page the "Hours shown" line above already names it (and a second
         line in the first cell made pdftotext read that time after the whole table) */
      const newDay = i === 0 ? dayKey(ms, tz) !== dayKey(hours[hours.length - 1], tz) : dayKey(ms, tz) !== dayKey(hours[i - 1], tz);
      const time = `${newDay ? `<span class="pv-day">${esc(shortDay(ms, tz))}</span>` : ''}${esc(a.hourText)}${a.showZone || i === 0 ? ` ${esc(a.zone)}` : ''}`;
      const rc = cell('hz-rain', j), lcj = cell('lightning', j);
      const rainHit = !!(rc && rc.state === 'concern'), lightHit = !!(lcj && lcj.state === 'concern'), windHit = !!(x.wind && x.wind.signal);
      const hz = V.rows.filter((r) => /^hz-/.test(r.key) && r.cells[j] && r.cells[j].state === 'concern').map((r) => HZ[r.key.slice(3)] || r.label);
      if (lightHit && !hz.includes('Lightning')) hz.push('Lightning');
      if (windHit && !hz.includes('Wind')) hz.push('Wind');
      const sig = !ok ? nd : hz.length ? `<b>${esc(hz.join(', '))}</b>` : '–';
      const pop = ok && Number.isFinite(h.pop) ? esc(cellText('pop', j)) : nd;
      const amt = (v, d) => (ok && Number.isFinite(v) ? (v < 0.005 ? '0 in.' : `${v.toFixed(d)} in.`) : nd);
      const out = !!(V.amountOut && V.amountOut[j]); // the amount's hour (ending at this time) falls before the event
      const tf = ok && Number.isFinite(h.temp) ? `${Math.round(h.temp)}°${Number.isFinite(h.feel) && Math.round(h.feel) !== Math.round(h.temp) ? ` / ${Math.round(h.feel)}°` : ''}` : nd;
      const wc = cell('wind', j), wind = ok && wc && wc.state === 'ok' ? `${esc(wc.text)}${wc.text === 'Calm' ? '' : ' mph'}` : nd;
      const gust = ok && Number.isFinite(h.gust) ? `${Math.round(h.gust)} mph${windHit ? `<small>Reaches ${A.limit} mph ${!ev.gust || ev.gustStd === true ? 'default' : 'venue'} limit</small>` : ''}` : nd;
      const light = !ok || !lcj || lcj.state === 'missing' ? nd : esc(lcj.state === 'concern' ? lcj.text : 'Low');
      return `<tr data-ms="${ms}"${rainHit || lightHit || windHit ? ' class="pv-watchrow" data-watch' : ''}><td class="pv-time">${time}</td><td>${esc(V.custom ? phaseCellText(V.cover[j], V.hourStart[j], tz) || (row('phase') && row('phase').cells[j] ? row('phase').cells[j].text : '') : phaseCellText(V.cover[j], ms, tz))}</td><td data-sig>${sig}</td><td data-pop${rainHit ? ' class="pv-hit"' : ''}>${pop}</td><td data-qpf${out ? ' class="pv-out" data-out' : rainHit ? ' class="pv-hit"' : ''}>${amt(h.qpf, 2)}</td>${snowy ? `<td data-sn${out ? ' class="pv-out" data-out' : ''}>${amt(h.sn, 1)}</td>` : ''}<td data-temp>${tf}</td><td data-wind>${wind}</td><td data-gust${windHit ? ' class="pv-over" data-over' : ''}>${gust}</td><td data-light${lightHit ? ' class="pv-hit"' : ''}>${light}</td></tr>`;
    }).join('');
    const span1 = hours.length ? dateSpan(hours[0], hours[hours.length - 1] + H, tz) : 'No hours available';
    const p2 = `<section class="pv-page pv-p2${hours.length > 16 ? ' pv-dense' : ''}">
      <header class="pv-head"><div><span class="pv-kicker">Hour-by-hour forecast</span><h2 class="pv-title">${esc(name)}</h2><div class="pv-venue">${esc(ev.loc.name)}</div></div><div class="pv-iss">${stamp}</div></header>
      <p class="pv-hours-window" data-page-hours="${PH.start}-${PH.start + PH.count}"><b>Hours shown:</b> ${esc(span1)}${clipped ? `<br><b>${PH.fromStart ? 'First 24 hours only' : `24 of ${PH.total} planning hours`}</b>${PH.fromStart ? ` (24 of ${PH.total})` : ', chosen to include the first concern on page 1'}; open the briefing for the rest.` : ''}</p>
      <table class="pv-t pv-hours pv-hours2${snowy ? ' pv-snowy' : ''}${hours.some((ms, i) => { const x = A.hours[i + off]; return x && x.wind && x.wind.signal; }) ? ' pv-gustnotes2' : ''}"><colgroup><col style="width:11%"><col style="width:${snowy ? 16 : 18}%"><col style="width:10%"><col style="width:8%"><col style="width:8%">${snowy ? '<col style="width:7%">' : ''}<col style="width:${snowy ? 9 : 10}%"><col style="width:${snowy ? 11 : 13}%"><col style="width:${snowy ? 10 : 12}%"><col style="width:10%"></colgroup><thead><tr><th>Local time</th><th>Phase</th><th>Signal</th><th>Rain chance</th><th>${V.custom ? 'Rain amount' : 'Prev. hour rain'}</th>${snowy ? `<th>${V.custom ? 'Snow' : 'Prev. hour snow'}</th>` : ''}<th>Temp / feels</th><th>Wind</th><th>Gusts</th><th>Lightning</th></tr></thead><tbody>${body}</tbody></table>
      <p class="pv-legend">Times are the venue's local time (${esc(tz)}). ${V.custom ? 'Rain chance, rain amount and gusts are for the hour ending at the time shown (4 PM: 3 to 4 PM); “Between slots” hours are not in the event totals.' : `Rain chance is for the time shown; rain amount${snowy ? ' and snow are' : ' is'} for the hour before it (4 PM: 3 to 4 PM).${V.amountOut && V.amountOut.some((x, j) => x && j >= off && j < off + hours.length) ? ' Grey amounts fall before the event and are not in its totals.' : ''}${V.tailHour ? ` Totals also count ${V.tailHour}, after the last row.` : ''}`}${snowy ? ' Snow is forecast snowfall in that hour, before melting.' : ''} Temp / feels: air temperature and feels-like (°F), one value when they match. Wind: direction it blows from and sustained speed. Signal names a hazard that meets the briefing’s attention rule in that hour. Lightning is forecast potential, not detected lightning; low is not zero. “No data” means no forecast for that hour, not zero.${gap && !(LD && LD.L.gaps.partial) ? ` ${esc(gap)}` : ''}</p>
      <p class="pv-src">${res.sample ? 'Sample weather to show how a briefing reads: not a forecast.' : res.commercial ? `Data: National Weather Service forecast grid${res.noaa && res.noaa.names ? ` and ${res.noaa.credit || 'NOAA ' + res.noaa.names}` : ''}${res.noaa && res.noaa.sample ? ` (NOAA sample data from ${res.noaa.sample}, not current)` : ''} (${(res.noaa && res.noaa.licence) || 'public domain'}).${res.noaa && res.noaa.ecmwf && typeof window !== 'undefined' && window.OpsData ? ` <span class="pv-ecmwf-terms" data-ecmwf-terms>${esc(window.OpsData.ECMWF_TERMS)}</span>` : ''}${res.noaa && res.noaa.runs ? ` ${res.noaa.runsLabel || 'NOAA runs'}: ${res.noaa.runs} (${res.noaa.from}).` : ''} Not an official forecast or warning.` : 'Personal profile, not for customers. Data: Open-Meteo (non-commercial use), National Weather Service, NOAA. Model guidance only, not an official forecast or warning.'}${area ? ' City-area forecast, not site-specific.' : ''}${res.credits ? ` <span class="pv-credits" data-credits>${esc(res.credits)}</span>` : ''}</p>
      ${foot(2)}</section>`;
    return p1 + p2;
  }
  /* Keep each printed page on its own sheet. Live content varies (long NWS wording, many hours at the venue's gust limit,
     each carrying "Reaches N mph venue limit" on a second line), so after the markup is built the pages are laid out once
     in a hidden 8.5in-wide frame that carries the print styles only (screen-only rules left out, "print" rules applied),
     measured against the US Letter content box (11in less the 0.52in @page margins) and, while one overflows, its
     layout steps in (pv-fit1: the gust column widens so a venue-limit note sits beside the value instead of under it;
     pv-fit2..3: tighter rows and margins; never below 9 pt table text, never dropping content).
     host.dataset.fit records the result per page ("ok", "fit1".."fit3", or "over"). */
  const PAGE_PX = (11 - 2 * 0.52) * 96; const FIT_ROOM = 32; // px kept free on each page (about 3%: CI fonts printed a page the frame measured at 930 px onto a third sheet)
  function printCss(doc) {
    const out = [], walk = (rs) => { for (const r of rs) {
      if (r.media && r.cssRules && r.conditionText !== undefined || (r.media && r.cssRules)) {
        const m = r.media.mediaText; if (/\bscreen\b/.test(m) && !/\bprint\b/.test(m)) continue; if (/not\s+print/.test(m)) continue;
        out.push(`@media ${/\bprint\b/.test(m) ? m.replace(/\bprint\b/g, 'all') : m} {${[...r.cssRules].map((x) => x.cssText).filter((t) => !/^@page/.test(t)).join('\n')}}`);
      } else if (!/^@(page|import)/.test(r.cssText)) out.push(r.cssText); } };
    for (const sh of doc.styleSheets) { let rs; try { rs = sh.cssRules; } catch (e) { continue; } const m = sh.media && sh.media.mediaText; if (rs && !(m && /\bscreen\b/.test(m) && !/\bprint\b/.test(m))) walk(rs); }
    return out.join('\n');
  }
  function fitPrint(host) {
    if (!host || !host.ownerDocument || !host.ownerDocument.body) return null;
    const doc = host.ownerDocument, pages = [...host.querySelectorAll('.pv-page')]; if (!pages.length) return null;
    pages.forEach((pg) => pg.classList.remove('pv-fit1', 'pv-fit2', 'pv-fit3'));
    const fr = doc.createElement('iframe'); fr.setAttribute('aria-hidden', 'true'); fr.tabIndex = -1;
    fr.style.cssText = 'display:block !important;position:fixed;left:-10000px;top:0;width:8.5in;height:11in;border:0;visibility:hidden;pointer-events:none';
    doc.documentElement.appendChild(fr); const result = [], heights = []; // outside <body>: the print rule that hides everything but the printout (it applies when beforeprint re-renders) must not hide the frame
    try {
      const d = fr.contentDocument; d.open();
      d.write(`<!doctype html><html><head><meta charset="utf-8"><style>${printCss(doc)}\nhtml,body{margin:0;background:#fff}#${host.id || 'printView'}{width:${8.5 - 2 * 0.55}in}</style></head><body class="${String(doc.body.className).replace(/"/g, '')}">${host.outerHTML}</body></html>`); // the page's body classes: print rules scoped to them apply here too d.close();
      const copies = [...d.querySelectorAll('.pv-page')];
      /* measured at its natural height (the page's min-height would hide how close it is to the edge), with a little room
         left for font metrics that differ between the measuring frame and the printer */
      const tall = (pg) => pg.getBoundingClientRect().height > PAGE_PX - FIT_ROOM;
      copies.forEach((pg, k) => { let step = 0; pg.style.minHeight = '0';
        while (tall(pg) && step < 3) { if (step) pg.classList.remove(`pv-fit${step}`); step++; pg.classList.add(`pv-fit${step}`); }
        if (step && pages[k]) pages[k].classList.add(`pv-fit${step}`);
        heights.push(Math.round(pg.getBoundingClientRect().height));
        result.push(pg.getBoundingClientRect().height > PAGE_PX + 0.5 ? 'over' : step ? `fit${step}` : 'ok'); });
    } catch (e) { result.length = 0; } finally { fr.remove(); }
    host.dataset.fit = result.join(' '); host.dataset.fitPx = `${heights.join(' ')} of ${Math.round(PAGE_PX)}`; // the measured page heights, for checks
    return result;
  }
  const api={winterLine,snowDiff,rounds,roundsText,anchored,date,dateSpan,hourWindow,windowText,headline,coverage,eventFeeds,sourceHtml,rainAmount,nwsPrint,focusOf,clockSpan,phaseWords,planLines,phaseCellText,attention,attentionText,attentionHtml,attentionList,watchLines,pageHours,printMarkup,fitPrint};
  if(typeof module!=='undefined'&&module.exports) module.exports=api;
  root.EventBriefingUI=api;
})(typeof globalThis!=='undefined'?globalThis:this);
