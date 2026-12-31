/* Event Manager: the lead of the briefing. One plain-language event concern, the parts of the event it could affect,
   what it means in practice, and links to the evidence (hourly charts and forecast radar at that hour). Three kinds of information stay visibly apart:
     Forecast concern   from the model blend (BetaStory.eventBrief: its hazards, tiers and timing)
     Official alert     NWS products for the venue (shown in their own block, never as "no threats")
     Missing guidance   a source or coverage gap that limits confidence (sources, hours, an alert check that failed)
   Presentation only: every value is read from what the page already computed (the brief, the attention model, the
   hourly view, the feeds, run metadata and briefing history). No forecast value, weight, rule or threshold is changed
   or added here; the tier rules below are the briefing's own rules written out in words (tests/event-lead.test.js
   holds them to BetaStory.HAZARDS). */
(function (root) {
  'use strict';
  const H = 3600e3, fin = Number.isFinite;
  /* part names in sentences: the fixed parts (Setup, Gates, Event, Teardown) read as before, in lower case; a planner's
     own slot keeps its name as typed (PW: "Outdoor ceremony"), with an article after "during" or "for" (PS: "the Outdoor ceremony") */
  const PARTS = ['Setup', 'Gates', 'Event', 'Teardown'];
  const PW = (l) => (PARTS.includes(l) ? String(l).toLowerCase() : String(l == null ? '' : l));
  const PS = (l) => (PARTS.includes(l) ? String(l).toLowerCase() : /^(the|a|an|our|my|day\b|mon|tue|wed|thu|fri|sat|sun)/i.test(String(l).trim()) ? String(l).trim() : `the ${String(l).trim()}`);
  const esc = (x) => String(x == null ? '' : x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clock = (ms, tz) => new Date(ms).toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).replace(':00', '');
  const zone = (ms, tz) => new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date(ms)).find((x) => x.type === 'timeZoneName').value;
  const wd = (ms, tz) => new Date(ms).toLocaleDateString('en-US', { timeZone: tz, weekday: 'short' });
  const dayKey = (ms, tz) => new Date(ms).toLocaleDateString('en-CA', { timeZone: tz });
  const at = (ms, tz) => `${clock(ms, tz)} ${wd(ms, tz)}`;
  const listWords = (a) => (a.length <= 1 ? a[0] || '' : a.length === 2 ? `${a[0]} and ${a[1]}` : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
  const cap = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);
  /* "6–9 AM", "11 AM–1 PM" */
  const span = (s, e, tz) => { const a = clock(s, tz), b = clock(e, tz), ma = a.match(/^(.*) (AM|PM)$/), mb = b.match(/^(.*) (AM|PM)$/);
    return ma && mb && ma[2] === mb[2] && dayKey(s, tz) === dayKey(e - 1, tz) ? `${ma[1]}–${b}` : `${a}–${b}`; };

  /* the hours a gapped schedule covers: "1–3 PM, 4–4:30 PM, 5–10 PM"; with the weekday when they fall on different days */
  const slotSpans = (sp, tz) => { const multi = new Set(sp.map((x) => dayKey(x.s, tz))).size > 1; return sp.map((x) => `${multi ? wd(x.s, tz) + ' ' : ''}${span(x.s, x.e, tz)}`).join(', '); };
  /* what the main part of the event is called, from its name ("race", "game", …); otherwise "event" */
  const eventWord = (name) => { const m = String(name || '').match(/\b(race|run|marathon|walk|game|match|concert|show|festival|parade|ceremony|tournament)\b/i); return m ? m[1].toLowerCase() : 'event'; };
  /* The briefing's tier rules (BetaStory.HAZARDS[k].level), in words, per level 1..3. Wording only. */
  const TIER_RULE = {
    rain: [null, 'at least a 20% chance or 0.02″ of rain in a part of the event', 'at least a 50% chance or 0.10″ of rain in a part of the event', 'at least a 70% chance and 0.25″ of rain in a part of the event'],
    wind: [null, 'a peak gust of 25 mph or more in a part of the event', 'a peak gust of 35 mph or more', 'a peak gust of 45 mph or more'],
    lightning: [null, 'a marginal thunder signal in the guidance', 'an elevated thunder signal', 'a high thunder signal'],
    snow: [null, '0.05″ or more of model snowfall in a part of the event', '0.3″ or more of model snowfall', '1″ or more of model snowfall'],
    heat: [null, 'a high of 90° or more', 'a high of 95° or more'],
    cold: [null, 'a feels-like temperature of 32° or colder', 'a feels-like temperature of 20° or colder'],
  };
  /* what it means in practice, per hazard and level (1 watch, 2 plan for it, 3 likely disruptive) */
  const IMPLICATION = {
    rain: [null, 'Keep rain gear and covers handy.', 'Cover gear and protect power.', 'Plan for wet footing and keep check-in and equipment covered.'],
    wind: [null, 'Check that tents, banners and signage are secured.', 'Secure or lower tents, banners and signage.', 'Expect wind to limit tents, staging and signage.'],
    lightning: [null, 'Know where people would shelter.', 'Have shelter ready; detected lightning on the day matters most.', 'Expect thunderstorms to interrupt outdoor activity; have shelter ready.'],
    snow: [null, 'Have snow clearing on call.', 'Plan snow clearing and salt for walkways.', 'Expect snow to slow setup and access.'],
    heat: [null, 'Plan water and shade.', 'Plan shade, water and cooling.'],
    cold: [null, 'Plan warm layers for long shifts.', 'Plan warming areas for staff outdoors.'],
  };
  const URGENT = /Warning$/i; // NWS warning-level products (Tornado, Severe Thunderstorm, Flash Flood, Winter Storm, High Wind Warning, …)

  /* where the guidance is missing or thin, from what the page already has */
  function gaps({ b, V, R, feeds, alertsAvailable, now, tz }) {
    const f = feeds || { used: [], missing: [] }, total = f.used.length + (f.missing || []).length;
    const thin = total > 0 && f.used.length / total < 0.7; // the briefing's own "material gap" rule (gapFlag)
    /* planner-defined slots: an hour's guidance is event guidance when its hour (ending at the label) meets a slot */
    const inEvent = (ms) => (b.custom ? b.phases.some((p) => p.startMs < ms && p.endMs > ms - H) : b.phases.some((p) => ms + H > p.startMs && ms < p.endMs));
    const missingHours = (V ? V.span : []).filter((ms, i) => inEvent(ms) && ms + H > now && V.hrs[i] && V.hrs[i].state !== 'ok' && V.hrs[i].state !== 'beyond');
    const partial = R && R.state === 'partial' ? R.line : null;
    const hoursText = missingHours.length ? `${missingHours.length === 1 ? `the ${clock(missingHours[0], tz)} hour has` : `${missingHours.length} event hours (${span(missingHours[0], missingHours[missingHours.length - 1] + H, tz)}) have`} no forecast data` : '';
    const why = [thin ? `only ${f.used.length} of ${total} model sources reach these hours (missing ${f.missing.length > 3 ? `${f.missing.slice(0, 3).map((m) => m.name).join(', ')} and ${f.missing.length - 3} more` : listWords(f.missing.map((m) => m.name))})` : '', hoursText, partial ? partial.replace(/\.$/, '').replace(/^./, (c) => c.toLowerCase()) : ''].filter(Boolean);
    const limited = why.length > 0;
    /* missing hours inside the schedule: name the window and the part of the event it falls in ("the 9–11 AM race window").
       Hours with no value for any variable ("nodata") are forecast guidance; hours that have other values but neither a
       rain chance nor an amount are rain guidance only. The Rain chance row always uses the rain wording. */
    const windowOf = (hs) => { if (!hs.length) return ''; const a = hs[0], z = hs[hs.length - 1] + H, ph = b.phases.find((p) => a + H > p.startMs && a < p.endMs);
      return `${span(a, z, tz)} ${ph && (ph.key !== 'event' || ph.slot) ? PW(ph.label) : eventWord(b.ev && b.ev.name)} window`; };
    const rainHours = (V ? V.span : []).filter((ms, i) => { const h = V.hrs[i]; return inEvent(ms) && ms + H > now && h && h.state !== 'beyond' && (h.state !== 'ok' || (!fin(h.pop) && !fin(h.qpf))); });
    const incompleteRain = rainHours.length ? `Rain guidance is incomplete for the ${windowOf(rainHours)}` : '';
    const incomplete = missingHours.length ? `Forecast guidance is incomplete for the ${windowOf(missingHours)}` : incompleteRain;
    const brief = [thin ? `${f.used.length} of ${total} model sources` : '', missingHours.length ? `${missingHours.length} hour${missingHours.length > 1 ? 's' : ''} without data` : '', partial ? 'part of the event not covered yet' : ''].filter(Boolean);
    return { thin, used: f.used.length, total, missing: f.missing || [], missingHours, partial, alertsOff: alertsAvailable === false, limited,
      why, incomplete, incompleteRain, short: limited ? `Confidence is limited: ${why.join('; ')}.` : '', brief: limited ? `Confidence is limited: ${brief.join(', ')}.` : '' };
  }

  /* the official alerts at the venue: urgent (warning-level) ones lead; an empty set is said only when the check succeeded */
  function official(alerts, alertsAvailable, now) {
    const list = Array.isArray(alerts) ? alerts : [], t = fin(now) ? now : Date.now();
    return { state: alertsAvailable === false ? 'unchecked' : list.length ? 'active' : 'none', urgent: list.filter((a) => URGENT.test(a.event || '')), other: list.filter((a) => !URGENT.test(a.event || '')), all: list,
      wwa: inEffect(list, t), later: list.filter((a) => WWA.test(a.event || '') && Date.parse(a.starts) > t && !(Date.parse(a.ends) <= t)) };
  }
  /* the venue's watches, warnings and advisories in effect now (a product starting later, an expired one, and statements
     or outlooks are left out), each product once (the latest expiration of repeated issuances), most urgent first:
     warnings, then watches, then advisories; within a level the more dangerous hazard first, then the NWS's own order */
  const WWA = /\b(Warning|Watch|Advisory)$/i;
  const LEVEL = (e) => (/Warning$/i.test(e) ? 0 : /Watch$/i.test(e) ? 1 : 2);
  const HAZARD_ORDER = [/Tornado/i, /Extreme Wind/i, /Hurricane|Storm Surge/i, /Severe Thunderstorm/i, /Flash Flood/i, /Blizzard|Ice Storm/i, /Winter Storm|Excessive Heat|Extreme Heat|High Wind|Extreme Cold|Wind Chill/i];
  const hazardRank = (e) => { const i = HAZARD_ORDER.findIndex((r) => r.test(e)); return i < 0 ? HAZARD_ORDER.length : i; };
  function inEffect(list, t) {
    const by = new Map(), end = (a) => (fin(Date.parse(a.ends)) ? Date.parse(a.ends) : Infinity);
    list.forEach((a, i) => { const e = String(a.event || '');
      if (!WWA.test(e) || Date.parse(a.starts) > t || end(a) <= t) return;
      const k = e.toLowerCase(), o = by.get(k); if (!o) by.set(k, { a, i }); else if (end(a) > end(o.a)) by.set(k, { a, i: o.i }); });
    return [...by.values()].sort((x, y) => LEVEL(x.a.event) - LEVEL(y.a.event) || hazardRank(x.a.event) - hazardRank(y.a.event) || x.i - y.i).map((x) => x.a);
  }

  /* One concern for the lead. o: { b, A, R, S, V, ctx, feeds, alerts, alertsAvailable, tz, now, limit, recipe, names, update, mapOk, hrrrEnd, BUI } */
  function model(o) {
    const { b, A, S, tz } = o, top = b.top, item = top ? A.items.find((x) => x.key === top.key) || A.items[0] : null;
    const G = gaps(o), OF = official(o.alerts, o.alertsAvailable, o.now);
    const kind = top ? 'forecast' : G.limited ? 'missing' : 'none';
    const evp = b.phases.find((p) => p.key === 'event') || b.phases[0] || b.all;
    const hit = top ? b.phases.filter((p) => (item && item.phases.includes(p.label)) || top.phases.includes(p.label)) : [];
    const phases = b.phases.map((p) => ({ key: p.key, label: p.label, startMs: p.startMs, endMs: p.endMs, time: span(p.startMs, p.endMs, tz), hit: hit.includes(p) }));
    const focus = top && fin(top.from) ? top.from : Math.floor(evp.startMs / H) * H;
    /* separate rounds of the same concern (the attention model's windows, EventBriefingUI.rounds) are named one by one, so a
       dry gap between them is never printed as part of one span: "Thu 1–3 PM and 7–9 PM" */
    const BU = o.BUI || root.EventBriefingUI, ws = top && item && item.key === top.key && BU && BU.rounds ? BU.rounds(item, b, A) : [];
    const spans = ws.length > 1 ? `${ws.slice(0, 2).map((w) => span(w.from, w.to, tz)).join(' and ')}${ws.length > 2 ? ` and ${ws.length - 2} more` : ''}` : '';
    const when = top && fin(top.from) ? `${wd(spans ? ws[0].from : top.from, tz)} ${spans || span(top.from, top.to, tz)}` : ''; // the headline names the hazard; times are venue-local (zone in the header)
    const implication = top ? (IMPLICATION[top.key] || [])[top.level] || '' : kind === 'missing' ? 'Treat it as unconfirmed until the guidance returns.' : b.unassessed ? b.unassessed.text : 'no weather change needed.'; // never an all-clear when rain wasn't assessed
    /* no ranked concern and no gap, but rain wasn't assessed (b.unassessed): the chip says so, never "No forecast concern" */
    const unassessed = kind === 'none' && !!b.unassessed;
    return { kind, unassessed, top, item, gaps: G, official: OF, phases, hit, focus, when, implication, watch: watchFor(o, { top, hit, G }), changes: changes(o, { top, hit, evp, G, spans, ws }), evidence: evidence(o, focus) };
  }
  /* heavier rain at the busiest moment: the heaviest hour(s) of the blend's hourly rain amounts (V.hrs qpf; ties at the
     two decimals the page shows) falling in gates ("lineup" for a race or run) and/or within an hour of the event start.
     Read from the existing hourly values only; no new threshold. Null when the timing doesn't support it. */
  function heavier(o) {
    const { b, V, tz } = o, ev = b.phases.find((p) => p.key === 'event'), gates = b.phases.find((p) => p.key === 'gates');
    if (!V || !ev) return null;
    const hrs = V.span.map((ms, i) => ({ ms, q: V.hrs[i] && V.hrs[i].state === 'ok' && fin(V.hrs[i].qpf) ? Math.round(V.hrs[i].qpf * 100) : null })).filter((x) => x.q != null && (b.custom ? b.phases.some((p) => p.startMs < x.ms && p.endMs > x.ms - H) : x.ms + H > b.all.startMs && x.ms < b.all.endMs)).map((x) => (b.custom ? { ...x, ms: x.ms - H } : x)); // slots: an amount's hour ends at its label
    const top = Math.max(0, ...hrs.map((x) => x.q)); if (!(top > 0)) return null;
    const peak = hrs.filter((x) => x.q === top), word = /^(race|run|marathon|walk)$/.test(eventWord(b.ev && b.ev.name)) ? 'lineup' : 'gates';
    const inGates = !!gates && peak.some((x) => x.ms < gates.endMs && x.ms + H > gates.startMs), nearStart = peak.some((x) => Math.abs(x.ms - ev.startMs) <= H);
    const at = ev.slot && ev.label !== 'Event' ? `the ${clock(ev.startMs, tz)} ${ev.label}` : `the ${clock(ev.startMs, tz)} start`;
    return inGates && nearStart ? `heavier rain during ${word} and around ${at}.` : inGates ? `heavier rain during ${word} (${span(gates.startMs, gates.endMs, tz)}).` : nearStart ? `heavier rain around ${at}.` : null;
  }
  /* a cold or heat concern present from the first hour: "it getting colder toward teardown (feels like 25° by 8 PM)."
     when the coldest hour is at least 2° below the first; otherwise null (no "Watch for" line) */
  function trendFor(o, top) {
    const k = top.key === 'cold' ? 'feel' : top.key === 'heat' ? 'temp' : null, hs = (o.b.hours || []).filter((h) => k && fin(h[k]) && h.ms < o.b.all.endMs);
    if (!k || hs.length < 2) return null;
    const w = hs.reduce((a, h) => (k === 'feel' ? h[k] < a[k] : h[k] > a[k]) ? h : a), d = k === 'feel' ? hs[0][k] - w[k] : w[k] - hs[0][k];
    if (w === hs[0] || d < 2) return null;
    const p = o.b.phases.find((x) => w.ms >= x.startMs && w.ms < x.endMs), where = p ? (p.key === 'event' && !p.slot ? ' during the event' : ` toward ${PS(p.label)}`) : '';
    return k === 'feel' ? `it getting colder${where} (feels like ${Math.round(w[k])}° by ${clock(w.ms, o.tz)}).` : `it getting hotter${where} (near ${Math.round(w[k])}° by ${clock(w.ms, o.tz)}).`;
  }
  /* "Watch for": one short line for the first screen. The organizer's own threshold where the event has one (its gust
     limit); otherwise what to watch in the next update, with no implied delay or cancellation rule. */
  function watchFor(o, { top, hit, G }) {
    const tz = o.tz, first = hit[0], during = first ? ` during ${PS(first.label)}` : '';
    if (top && top.key === 'wind') { const pk = Math.round(o.b.phases.reduce((m, p) => Math.max(m, p.r && fin(p.r.gust) ? p.r.gust : 0), 0));
      return `gusts at or above your ${o.limit || 25} mph limit${during} (now up to ${pk} mph).`; }
    if (top && top.key === 'lightning') return `the thunder signal${during} holding or fading.`;
    if (top && top.key === 'rain') { const h = heavier(o); if (h) return h; }
    /* already there at setup: nothing "arrives"; name the change that matters (colder or hotter later on), or nothing */
    if (top && fin(top.from) && o.b.all && top.from <= o.b.all.startMs) return trendFor(o, top);
    if (top && fin(top.from)) return `the ${top.noun} arriving earlier or later than ${clock(top.from, tz)}.`;
    if (top) return `whether the ${top.noun}${during} firms up in the next update.`;
    if (G.limited) return G.incomplete ? 'the gap filling in.' : 'the missing guidance returning.';
    return 'any new rain, wind or thunder signal.';
  }

  /* "What would change the plan": a concrete trigger tied to the affected part of the event. It uses the event's own
     decision criteria where the organizer set one (the gust limit) and the briefing's tier rules otherwise; it never
     implies a delay or cancellation policy the venue may not have. */
  function changes(o, { top, hit, evp, G, spans = '', ws = [] }) {
    const { b, S, tz } = o, out = [];
    const firstHit = hit[0], evLabel = evp.key === 'event' && !evp.slot ? 'event' : PW(evp.label);
    if (top) {
      const t = top.timing || {};
      if (top.key === 'rain') {
        /* each source's own onset (the same per-source timing the briefing's certainty uses) */
        const s0 = Math.max(b.all.startMs, Math.floor(o.now / H) * H), all = S.precipTiming ? (b.spans && S.precipTimingIn ? S.precipTimingIn(o.ctx, b.spans, s0, b.all.endMs) : S.precipTiming(o.ctx, s0, b.all.endMs)).rows.filter((r) => r.status === 'wet') : [];
        const rows = all.filter((r) => fin(r.onset) && !r.onsetClipped), under = all.filter((r) => r.onsetClipped);
        const name = (id) => ((o.names && o.names[id]) || id).replace(/ \(.*\)$/, ''), early = rows.slice().sort((a, c) => a.onset - c.onset)[0], late = rows.slice().sort((a, c) => c.onset - a.onset)[0];
        const range = early && late ? (late.onset - early.onset >= H ? `sources now start it between ${clock(early.onset, tz)} (${name(early.id)}) and ${clock(late.onset, tz)} (${name(late.id)})` : `sources agree on about ${clock(early.onset, tz)}`)
          : fin(t.first) && fin(t.last) ? (t.last - t.first >= H ? `sources now start it between ${clock(t.first, tz)} and ${clock(t.last, tz)}` : `sources agree on about ${clock(t.first, tz)}`) : '';
        const already = under.length ? `${listWords(under.map((r) => name(r.id)))} ${under.length > 1 ? 'have' : 'has'} it falling by ${clock(s0, tz)}` : '';
        /* separate rounds that all miss the main slot (it sits in a dry gap): the change to watch is a round moving onto it */
        if (spans && !ws.some((w) => w.from < evp.endMs && w.to > evp.startMs)) out.push(`Watch whether either rain window (now ${spans}) moves onto the ${clock(evp.startMs, tz)} ${evLabel} in the next update${range ? `; ${range}` : ''}${already ? `${range ? ', and ' : '; '}${already}` : ''}.`);
        else if (fin(top.from) && top.from <= evp.startMs) out.push(`Watch whether the rain window${spans ? 's' : ''} (now ${spans || span(top.from, top.to, tz)}) ${spans ? 'shift' : 'shifts'} clear of the ${clock(evp.startMs, tz)} ${evLabel} start in the next update${range ? `; ${range}` : ''}${already ? `${range ? ', and ' : '; '}${already}` : ''}.`);
        else if (fin(top.from) && top.from < evp.endMs) out.push(`Watch whether the rain moves earlier than ${clock(top.from, tz)} or holds off until after the ${clock(evp.endMs, tz)} finish in the next update${range ? `; ${range}` : ''}.`);
        else if (fin(top.from)) out.push(`Watch whether the rain moves earlier than ${clock(top.from, tz)}, into the ${evLabel} itself (it ends ${clock(evp.endMs, tz)}).`);
      } else if (top.key === 'wind') {
        const pk = Math.round(b.phases.reduce((m, p) => Math.max(m, p.r && fin(p.r.gust) ? p.r.gust : 0), 0)), lim = o.limit || 25;
        out.push(`Your event’s gust limit is ${lim} mph and gusts reach up to ${pk} mph${firstHit ? ` during ${PS(firstHit.label)} (${span(firstHit.startMs, firstHit.endMs, tz)})` : ''}. Watch whether they stay at or above ${lim} mph in the next update.`);
      } else if (top.key === 'lightning') {
        out.push(`Watch whether the thunder signal${firstHit ? ` during ${PS(firstHit.label)} (${span(firstHit.startMs, firstHit.endMs, tz)})` : ''} holds in the next update. It is forecast potential, not detected lightning.`);
      } else if (fin(top.from)) out.push(`Watch whether the ${top.noun} moves earlier or later than ${span(top.from, top.to, tz)} in the next update.`);
      const rule = (TIER_RULE[top.key] || [])[top.level], below = top.level > 1 ? S.LEVEL_WORD[top.level - 1] : null;
      if (rule) out.push(`It is rated ${top.word.toLowerCase()} by the briefing’s ${top.label.toLowerCase()} rule (${rule}).${below ? ` If the next update falls below that, it would be “${below.toLowerCase()}”.` : ' If the next update falls below that, it would drop off the list.'}`);
    } else if (G.limited) {
      if (G.thin) out.push(`If ${listWords(G.missing.slice(0, 3).map((m) => m.name))} answer at the next check, the assessment could change.`);
      if (G.missingHours.length) out.push(`The ${span(G.missingHours[0], G.missingHours[G.missingHours.length - 1] + H, tz)} hours have no forecast data yet; a concern there would not show here.`);
      if (G.partial) out.push('The rest of the event fills in as the date gets closer.');
    } else {
      const nu = S.nextUpdates ? S.nextUpdates(o.ctx, o.names)[0] : null;
      out.push(`No part of the event reaches a planning threshold. A new rain, wind or thunder signal in the next update${nu ? ` (${nu.name} about ${clock(nu.at, tz)})` : ''} would change that.`);
    }
    return out.slice(0, 2);
  }

  /* evidence one tap away, at the concern's hour; the forecast radar says plainly when it does not reach that hour */
  function evidence(o, focus) {
    const tz = o.tz, label = at(focus, tz);
    const radar = !o.mapOk ? { ok: false, note: 'Forecast radar isn’t available for this venue; the charts use the model blend.' }
      : !fin(o.hrrrEnd) || focus > o.hrrrEnd ? { ok: false, note: `Forecast radar doesn’t reach ${label} yet; the charts use the model blend.` } : { ok: true, note: '' };
    return { at: focus, label, radar };
  }

  /* ---- screen ---- */
  const KIND = { forecast: 'Forecast concern', none: 'No forecast concern', unassessed: 'Rain not assessed', missing: 'Missing guidance', official: 'Official alert' };
  const tag = (k, extra = '') => `<span class="ev-kind" data-kind="${k}">${esc(KIND[k])}</span>${extra}`;
  const alertLine = (a, tz, lat, lon) => `<div class="bx-alert${URGENT.test(a.event || '') ? ' ev-urgent' : ''}" role="alert" data-official="${URGENT.test(a.event || '') ? 'urgent' : 'active'}">${tag('official')}<b>${esc(a.event)} in effect</b>${a.ends ? `<span class="bx-note">until ${esc(clock(Date.parse(a.ends), tz))} ${esc(wd(Date.parse(a.ends), tz))}</span>` : ''}<a href="https://forecast.weather.gov/MapClick.php?lat=${esc(lat)}&lon=${esc(lon)}" target="_blank" rel="noopener">NWS ↗</a></div>`;
  /* the lead's top part: kind, then (with #decision placed between by the page) when, phases, implication, urgent alerts */
  function leadKind(L) { return tag(L.kind === 'none' && L.unassessed ? 'unassessed' : L.kind); }
  function leadHtml(L, { tz, lat, lon }) {
    const hit = L.phases.filter((p) => p.hit), all = L.phases.length > 1 && hit.length === L.phases.length, P = L.phases;
    const whole = P.length ? (P.length === 1 ? PW(P[0].label) : `${PW(P[0].label)} through ${PW(P[P.length - 1].label)}`) : 'the event'; // one part: named once
    let text;
    /* the implication now sits with the tier word in the concern's callout row just below ("Likely disruptive. Plan …") */
    if (L.kind === 'forecast') text = `<b>${esc(L.when || cap(L.top.noun))}</b>, ${all ? esc(whole) : hit.length ? listWords(hit.map((p) => `<span class="ev-ph">${esc(PW(p.label))} ${esc(p.time)}</span>`)) : 'exact time uncertain'}.${L.gaps.limited ? ` <span class="ev-lead-gap" data-lead="gap">${esc(L.gaps.brief)}</span>` : ''}`;
    /* missing guidance: the headline names the window; one short line says why (the missing sources are named under
       the Missing guidance block below), with "Watch for" in the same paragraph */
    else if (L.kind === 'missing') { const G = L.gaps, w = [G.thin ? `Only ${G.used} of ${G.total} model sources reach these hours.` : '', G.partial ? `${G.partial.replace(/\.$/, '')}.` : '',
        !G.incomplete && G.missingHours.length ? `${cap(G.why.find((x) => /no forecast data/.test(x)) || '')}.` : ''].filter((x) => x && x !== '.');
      text = `<span data-lead="gap">${esc(w.join(' ') || 'Treat it as unconfirmed until the guidance returns.')}</span>${L.watch ? ` <span class="ev-lead-watch" data-lead="watch"><b>Watch for:</b> ${esc(L.watch)}</span>` : ''}`; }
    else text = `Checked ${esc(whole)}${P.length ? `, ${esc(span(P[0].startMs, P[P.length - 1].endMs, tz))}` : ''}: ${esc(L.implication.replace(/^./, (c) => c.toLowerCase()))}`;
    return `<p class="ev-lead-when" data-lead="when">${leadKind(L)} ${text}</p>${L.kind === 'missing' || !L.watch ? '' : `<p class="ev-lead-watch" data-lead="watch"><b>Watch for:</b> ${esc(L.watch)}</p>`}`;
  }
  /* the banner above the site: every watch, warning and advisory in effect at the venue (official(…).wwa), most urgent first,
     each once, with its name, expiration and the official bulletin. Nothing at all when none is in effect: no box, no
     "none" line. A failed check is not shown here (see alertsStatusHtml, in Sources). */
  const bulletin = (a, lat, lon) => (/^https:\/\/api\.weather\.gov\/alerts\//.test(a.url || '') ? a.url : `https://forecast.weather.gov/MapClick.php?lat=${lat}&lon=${lon}`);
  function bannerHtml(list, { tz, lat, lon }) {
    if (!list || !list.length) return '';
    return list.map((a) => { const lv = ['warning', 'watch', 'advisory'][LEVEL(a.event)], ends = Date.parse(a.ends);
      return `<div class="bx-alert ev-wwa ev-wwa-${lv}${lv === 'warning' ? ' ev-urgent' : ''}" role="alert" data-wwa="${lv}" data-official="${lv === 'warning' ? 'urgent' : 'active'}">${tag('official')}<b>${esc(a.event)} in effect</b>${fin(ends) ? `<span class="bx-note" data-expires="${ends}">until ${esc(clock(ends, tz))} ${esc(wd(ends, tz))}</span>` : ''}<a href="${esc(bulletin(a, lat, lon))}" target="_blank" rel="noopener">Official bulletin ↗</a></div>`; }).join('');
  }
  /* in Sources and model details: whether the alert check worked, so a failed check is never read as "none" */
  function alertsStatusHtml(O, { tz, checkedAt }) {
    const at = checkedAt ? ` (${esc(clock(checkedAt, tz))})` : '';
    if (O.state === 'unchecked') return `<p class="bx-note ev-alerts-status" data-alerts="unavailable"><b>Official alerts could not be checked${at}.</b> No banner above does not mean none is in effect; check <a href="https://www.weather.gov/" target="_blank" rel="noopener">weather.gov</a>.</p>`;
    const later = O.later.length ? ` Issued, not yet in effect: ${O.later.map((a) => `${esc(a.event)} from ${esc(clock(Date.parse(a.starts), tz))} ${esc(wd(Date.parse(a.starts), tz))}`).join('; ')}.` : '';
    return `<p class="bx-note ev-alerts-status" data-alerts="${O.wwa.length ? 'active' : 'none'}"><b>Official alerts checked${at}:</b> ${O.wwa.length ? `${O.wwa.length} in effect at the venue, shown at the top of the page.` : 'no watch, warning or advisory in effect at the venue.'}${later}</p>`;
  }
  /* the official alerts block: its own section, after the forecast concern; empty only when the check succeeded */
  /* "Outlooks and other official products": the page's own threats section when it has one (#secThreats), otherwise
     the Threats page for this venue (outlooks: its address, with the venue's lat, lon and name) */
  const outlooksLink = (url) => (url ? `<a class="bx-link" href="${esc(url)}">Outlooks and other official products →</a>` : '<a class="bx-link" href="#secThreats">Outlooks and other official products ↓</a>');
  function officialHtml(L, { tz, lat, lon, checkedAt, outlooks = null }) {
    const O = L.official, rest = O.all.filter((a) => !URGENT.test(a.event || ''));
    if (O.state === 'unchecked') return `<div class="bx-alert-off ev-official" role="status" data-alerts="unavailable" data-official="unchecked">${tag('missing')} <b>Official alerts could not be checked${checkedAt ? ` (${esc(clock(checkedAt, tz))})` : ''}</b>. NWS alerts could not be checked just now. No alert shown here does not mean none is in effect; check <a href="https://www.weather.gov/" target="_blank" rel="noopener">weather.gov</a>.</div>`;
    /* no forecast concern (L.kind "none"): the card ends with the alert check itself, since there is no concern above to
       point to; with limited guidance the caution stays, without claiming a concern above; otherwise as before */
    if (O.state === 'none') { const head = `<p class="ev-official ev-official-none" data-official="none">${tag('official')} <span><b>No active official alerts</b> for your site right now${checkedAt ? ` (checked ${esc(clock(checkedAt, tz))})` : ''}.`;
      if (L.kind === 'none') return `${head}</span></p>`;
      return `${head} ${L.kind === 'missing' ? 'This doesn’t mean no weather concern.' : 'This doesn’t mean no weather concern: the forecast concern is above.'} ${outlooksLink(outlooks)}</span></p>`; }
    return `${rest.map((a) => alertLine(a, tz, lat, lon)).join('')}${O.urgent.length ? `<p class="bx-note ev-official-more" data-official="urgent-above">${O.urgent.length === 1 ? 'The warning in effect is shown' : `${O.urgent.length} warnings in effect are shown`} with the forecast concern above.</p>` : ''}`;
  }

  /* ---- slot coverage notes: which hours the totals cover when slots have gaps, and which partly covered hours are
     counted with which slot (hourly guidance can't split an hour). Library only: the checks read this wording. ---- */
  function slotNotes(o) {
    const { b, V, tz } = o, out = [];
    if (b.spans && b.spans.length > 1) out.push(`Totals cover your slots: ${slotSpans(b.spans, tz)}; rain that falls between them is not counted.`);
    if (b.custom && V && V.totals && V.totals.partial && V.totals.partial.length) out.push(`Hourly data: ${V.totals.partial.slice(0, 3).map((x) => `${span(x.s, x.e, tz)} counted with ${listWords(x.labels.map((l) => PS(l)))}`).join('; ')}; the forecast can’t separate parts of an hour.`);
    return out.join(' ');
  }

  /* ---- printout: page 1's weather overview (concern, timing and event part, watch for, next check) and missing
     guidance. Official alerts are not printed in any state (active, none or unchecked): a printout goes stale, and live
     warnings stay on the screen. ---- */
  function printLead(L, { tz, next, headline }) {
    const nextTxt = next ? `${wd(next.at, tz)} ${clock(next.at, tz)} ${zone(next.at, tz)} · ${next.what}` : 'Now: use radar and lightning detection.';
    /* page 1 is a handout: the gap in plain words, with no model names or counts */
    const G = L.gaps, plain = [G.thin ? 'Only part of the usual forecast data reaches these hours, so timing could shift.' : '', G.missingHours.length ? `${cap(G.missingHours.length === 1 ? `the ${clock(G.missingHours[0], tz)} hour has` : `${span(G.missingHours[0], G.missingHours[G.missingHours.length - 1] + H, tz)} (${G.missingHours.length} hours) have`)} no forecast data: missing, not zero.` : '', G.partial ? `${String(G.partial).replace(/[.\s]*$/, '.')} Check again for the rest.` : ''].filter(Boolean);
    const gap = plain.length ? `<p class="pv-gap" data-pv="missing"><b>Missing guidance:</b> ${esc(plain.join(' '))}</p>` : '';
    const P = L.phases, hit = P.filter((p) => p.hit), all = P.length > 1 && hit.length === P.length;
    const thru = () => (P.length === 1 ? PW(P[0].label) : `${PW(P[0].label)} through ${PW(P[P.length - 1].label)}`); // one part: named once
    const where = L.kind === 'forecast' ? (all ? thru() : hit.map((p) => `${PW(p.label)} ${p.time}`).join(', ') || 'exact time uncertain')
      : `checked ${P.length ? thru() : 'the event'}`;
    const lead = `<div class="pv-takeaway pv-takeaway-lead"><div class="pv-lead" data-pv="lead" data-kind="${esc(L.kind)}"><h2 class="pv-dec">${esc(headline)}</h2>
      <p class="pv-lead-when">${L.when ? `<b>${esc(L.when)}</b>, ${esc(where)}. ` : `${esc(cap(where))}: `}${L.top && L.top.word ? `<b>${esc(L.top.word)}.</b> ` : ''}${esc(L.when || (L.top && L.top.word) ? cap(L.implication) : L.implication)}</p>
      ${L.watch ? `<p class="pv-lead-watch"><b>Watch for:</b> ${esc(L.watch)}</p>` : ''}
      <p class="pv-lead-next"><b>Next weather check:</b> ${esc(nextTxt)}</p></div></div>`;
    return `${lead}${gap}`;
  }

  const api = { bannerHtml, alertsStatusHtml, inEffect, eventWord, watchFor, heavier, TIER_RULE, IMPLICATION, URGENT, gaps, official, model, changes, evidence, slotNotes, leadKind, leadHtml, officialHtml, printLead, span };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.EventLead = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
