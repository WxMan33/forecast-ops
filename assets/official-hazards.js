/* Official hazards at the chosen location, for Model Blend and Severe (heads-up#76 7925575941).
   Pure (no DOM, no network): OfficialHazards.summarize(data, { venue, tz, now }) -> one list per local day.

   One answer across the site. `data` is exactly what the Threat Map's venue outlook uses (ThreatsLive.outlookFor: NWS alerts
   at the point, SPC Days 1-8, SPC fire Days 1-8, WPC excessive rainfall Days 1-5, WPC WSSI-P, NHC), and which items apply on
   which local day comes from ThreatsOutlook.build itself, so Blend, Severe and the Threat Map name the same category on the same
   day. This file only keeps the official items and adds what the pages show with them: issuer, product, original category,
   issued time, valid period, source link, and at the site or nearby.

   Rules kept from ThreatsOutlook (not changed here):
   - A convective outlook (SPC 12Z-12Z day) belongs to the local day of its afternoon (valid start + 6 h). A Day 3 valid 12Z Wed to
     12Z Thu is a Wednesday item, never also Thursday. Its valid period is shown as the outlook's period, never as storm timing:
     outlooks carry no hourly timing (`timing: null`), so pages tint no hours for them.
   - A source that did not answer is "not confirmed", never quiet.
   NWS alerts here come from a point query (they cover the location). They carry real start and end times (`timing`), and they
   are listed on every local day they cover, from now (or their start) to their last minute. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./threats-core.js"), require("./threats-outlook.js"));
  else root.OfficialHazards = factory(root.ThreatsCore, root.ThreatsOutlook);
})(typeof self !== "undefined" ? self : this, function (T, OL) {
  "use strict";
  const OFFICIAL = new Set(["severe", "rain", "fire", "winter", "tropical"]); // plus NWS alerts, built below with their timing
  const SPC_NAME = { TSTM: "General thunderstorms", MRGL: "Marginal risk (1 of 5)", SLGT: "Slight risk (2 of 5)", ENH: "Enhanced risk (3 of 5)", MDT: "Moderate risk (4 of 5)", HIGH: "High risk (5 of 5)" };
  const ISSUER = { spc: "NWS Storm Prediction Center", wpc: "NWS Weather Prediction Center", nhc: "National Hurricane Center" };
  const URL = {
    spc: (d) => "https://www.spc.noaa.gov/products/outlook/day" + d + "otlk.html",
    spc48: "https://www.spc.noaa.gov/products/outlook/day48otlk.html",
    fire: "https://www.spc.noaa.gov/products/fire_wx/",
    ero: "https://www.wpc.ncep.noaa.gov/qpf/excessive_rainfall_outlook_ero.php",
    wssi: "https://www.wpc.ncep.noaa.gov/wwd/pwssi/",
    nhc: "https://www.nhc.noaa.gov/",
    nws: (lat, lon) => "https://forecast.weather.gov/MapClick.php?lat=" + (+lat).toFixed(4) + "&lon=" + (+lon).toFixed(4)
  };
  const STALE_MIN = 20; // the venue outlook refreshes every 10 minutes; older than this, the strip says when it was checked
  const alertKind = (ev) => / Warning$/.test(ev) ? "warning" : / Watch$/.test(ev) ? "watch" : / Advisory$/.test(ev) ? "advisory" : "statement";
  const CONVECTIVE = /^(Tornado|Severe Thunderstorm|Extreme Wind) (Warning|Watch)$|^Particularly Dangerous Situation/;

  /* the product behind one ThreatsOutlook item (same day, same source), for its times, issuer and link */
  function productFor(it, data, date, tz, pt) {
    let m;
    if ((m = /^SPC Day (\d)$/.exec(it.source))) {
      const d = +m[1];
      if (d <= 3) {
        const ps = (data.spc || []).filter((p) => p.day === d);
        const at = it.near ? null : T.outlookAt(ps, pt), code = at ? at.category : Object.keys(SPC_NAME).find((c) => it.text.includes(SPC_NAME[c]));
        const p = at || ps.find((x) => x.category === code) || ps[0] || {};
        return { issuer: ISSUER.spc, product: "Day " + d + " Convective Outlook", category: code || null, categoryName: code ? SPC_NAME[code] : null,
          issued: p.issued || null, validStart: p.validStart || null, validEnd: p.validEnd || null, url: URL.spc(d), day: d };
      }
      const o = (data.spc48 || []).find((x) => x.day === d) || {}, pr = (/(\d+)%/.exec(it.text) || [])[1];
      return { issuer: ISSUER.spc, product: "Day " + d + " Severe Outlook (Days 4-8)", category: pr ? pr + "%" : null, categoryName: pr ? pr + "% chance of severe storms within 25 miles" : null,
        issued: o.issued || null, validStart: o.validStart || null, validEnd: o.validEnd || null, url: URL.spc48, day: d };
    }
    if ((m = /^WPC Day (\d)$/.exec(it.source))) {
      const d = +m[1], o = (data.ero || []).find((x) => x.day === d) || {}, name = (/(Marginal|Slight|Moderate|High) \(\d of 4\)/.exec(it.text) || [])[0] || null;
      const p0 = (o.products || [])[0] || {};
      return { issuer: ISSUER.wpc, product: "Day " + d + " Excessive Rainfall Outlook", category: name, categoryName: name ? "Excessive rainfall: " + name : null,
        issued: p0.issued || o.issued || null, validStart: o.validStart || p0.validStart || null, validEnd: p0.validEnd || o.validEnd || null, url: URL.ero, day: d };
    }
    if ((m = /^SPC fire Day (\d)$/.exec(it.source))) {
      const d = +m[1], ps = (data.fire || []).filter((p) => p.day === d), p = ps.find((x) => x.geometry && T.contains(x.geometry, pt)) || ps[0] || {};
      const name = it.text.replace(/^Fire weather: /, "");
      return { issuer: ISSUER.spc, product: "Day " + d + " Fire Weather Outlook", category: p.category || null, categoryName: name,
        issued: p.issued || null, validStart: p.validStart || null, validEnd: p.validEnd || null, url: URL.fire, day: d };
    }
    if (it.source === "WPC WSSI-P") {
      /* the 24-hour window this line's chance belongs to, as the Threat Map picked it (it.valid). WSSI-P windows overlap every
         6 hours, so several fall on one local day; looking one up again by date would pair the chance with another window */
      const v = Array.isArray(it.valid) && it.valid.every(isFinite) ? it.valid : null;
      return { issuer: ISSUER.wpc, product: "Probabilistic Winter Storm Severity Index (WSSI-P)", category: null, categoryName: it.text,
        issued: null, validStart: v ? new Date(v[0]).toISOString() : null, validEnd: v ? new Date(v[1]).toISOString() : null, url: URL.wssi, day: null };
    }
    if (it.source === "NHC") return { issuer: ISSUER.nhc, product: "Tropical outlook / forecast cone", category: null, categoryName: it.text, issued: null, validStart: null, validEnd: null, url: URL.nhc, day: null };
    return { issuer: it.source, product: it.source, category: null, categoryName: it.text, issued: null, validStart: null, validEnd: null, url: null, day: null };
  }

  function summarize(data, opt) {
    const venue = opt.venue, tz = opt.tz, now = opt.now, nDays = opt.days || 7, pt = [+venue.lon, +venue.lat];
    const b = OL.build({ ...data, now, tz, venue, days: nDays });
    const days = b.days.map((d) => ({ date: d.date, label: d.label, items: [], unknown: d.unknown.slice(), limits: d.limits.slice() }));
    const dayOf = new Map(days.map((d) => [d.date, d]));
    // outlooks (and NHC), exactly as the Threat Map places them
    b.days.forEach((d, i) => {
      for (const it of d.items) {
        if (!OFFICIAL.has(it.key)) continue;
        const p = productFor(it, data, d.date, tz, pt);
        /* catLevel: the area's own level (ThreatsOutlook ranks a nearby area one below it, for ordering only) */
        days[i].items.push({ kind: "outlook", key: it.key, level: it.level, catLevel: it.near ? it.level + 1 : it.level, near: !!it.near, text: it.text, source: it.source, date: d.date, dayLabel: d.label,
          ...p, nearText: it.near ? (/, (\d+ mi [a-z]+)$/.exec(it.text) || [])[1] || null : null, timing: null });
      }
    });
    // NWS alerts at the point, with their own start and end (the only items with hourly timing)
    const alerts = [];
    for (const a of data.alerts || []) {
      const start = Date.parse(a.onset || a.effective || a.sent), end = Date.parse(a.ends || a.expires);
      if (!isFinite(end) || end <= now) continue;
      const s = isFinite(start) ? start : now, kind = alertKind(a.event || "");
      const lv = OL.alertLevel(a.event || ""), x = { kind: "alert", alertKind: kind, key: "alert", level: lv, catLevel: lv, near: false, text: a.event, event: a.event, headline: a.headline || "",
        issuer: a.senderName || "National Weather Service", product: a.event, category: a.event, categoryName: a.event, issued: a.sent || a.effective || null,
        validStart: new Date(s).toISOString(), validEnd: new Date(end).toISOString(), url: URL.nws(venue.lat, venue.lon), source: "NWS", convective: CONVECTIVE.test(a.event || ""),
        timing: { start: new Date(s).toISOString(), end: new Date(end).toISOString() } };
      alerts.push(x);
      const first = OL.localDate(Math.max(s, now), tz), last = OL.localDate(end - 1, tz);
      for (const d of days) if (d.date >= first && d.date <= last) d.items.push({ ...x, date: d.date, dayLabel: d.label });
    }
    const order = (a, c) => (a.kind === "alert" ? 0 : 1) - (c.kind === "alert" ? 0 : 1) || (a.near ? 1 : 0) - (c.near ? 1 : 0) || c.level - a.level;
    for (const d of days) d.items.sort(order);
    const sd = spcDays(data, days, tz, now), st48 = sd.find((r) => r.state === "stale");
    const unknown = [...new Set([...days.flatMap((d) => d.unknown), ...(st48 ? ["SPC Days 4-8 outlook not current (SPC's latest file is past its valid period)"] : [])])], limits = [...new Set(days.flatMap((d) => d.limits))];
    const items = days.flatMap((d) => d.items);
    const checked = Date.parse(data.at), stale = !isFinite(checked) || now - checked > STALE_MIN * 60e3;
    const atSite = items.filter((x) => !x.near), quiet = !items.length && !unknown.length;
    /* the strip's one line: what leads (an alert in force first, then the highest at-site item, earliest on a tie) */
    let lead = null; for (const x of items) if (!x.near && (!lead || order(x, lead) < 0 || (order(x, lead) === 0 && x.date < lead.date))) lead = x;
    return { at: data.at || null, stale, quiet, tz, venue: { lat: +venue.lat, lon: +venue.lon }, days, items, atSite, alerts, unknown, limits, lead,
      spcDays: sd };
  }
  /* Severe: SPC convective Days 1-3 always, one row each (a category, none, or not confirmed), then Days 4-8 that carry an area
     or a stated limit. Each row keeps the product's own valid period and link. */
  function spcDays(data, days, tz, now) {
    const out = [];
    /* a day with no areas has no product to date it: SPC Day 1 is the convective day (12Z to 12Z) in progress, Day N follows */
    const u = new Date(now - 12 * 3600e3), day1 = Date.UTC(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), 12);
    /* its local day by its afternoon (start + 6 h); overnight, the convective day in progress started yesterday but is still in
       force, so it is today's, as the Threat Map places it (threats-outlook.js) */
    const dateOf = (startIso, endIso) => { const s = Date.parse(startIso), e = endIso ? Date.parse(endIso) : s + 864e5, date = OL.localDate(s + 6 * 3600e3, tz);
      return days.length && date < days[0].date && e > now ? days[0].date : date; };
    for (const d of [1, 2, 3]) {
      const st = ((data.states || {}).spc || {})[d], start = (data.spcDayStart || {})[d] || ((data.spc || []).find((p) => p.day === d) || {}).validStart || new Date(day1 + (d - 1) * 864e5).toISOString();
      const p0 = (data.spc || []).find((p) => p.day === d) || {};
      const date = start ? dateOf(start, p0.validEnd) : null, day = date && days.find((x) => x.date === date);
      const its = day ? day.items.filter((x) => x.source === "SPC Day " + d) : [];
      out.push({ day: d, date, dayLabel: day ? day.label : null, state: st === "ok" ? "ok" : "failed", site: its.find((x) => !x.near) || null, near: its.find((x) => x.near) || null,
        validStart: p0.validStart || start || null, validEnd: p0.validEnd || null, issued: p0.issued || null, url: URL.spc(d) });
    }
    /* SPC's Day 4-8 files can stop updating (on Dec 21, 2026 they still held the Dec 2 issuance, valid Dec 5-10): a file
       past its valid end is not current, said once with its issue time, and never shown as today's outlook */
    const old = (data.spc48 || []).filter((o) => !o.failed && o.validEnd && Date.parse(o.validEnd) <= now);
    if (old.length) out.push({ day: "4-8", date: null, dayLabel: null, state: "stale", site: null, near: null, validStart: null, validEnd: null,
      issued: old.map((o) => o.issued).filter(Boolean).sort().pop() || null, url: URL.spc48 });
    for (const o of data.spc48 || []) {
      if (old.includes(o)) continue;
      const date = o.validStart ? OL.localDate(Date.parse(o.validStart) + 6 * 3600e3, tz) : null, day = date && days.find((x) => x.date === date);
      const its = day ? day.items.filter((x) => x.source === "SPC Day " + o.day) : [];
      if (o.failed) { out.push({ day: o.day, date, dayLabel: day ? day.label : null, state: "failed", site: null, near: null, validStart: o.validStart || null, validEnd: null, issued: null, url: URL.spc48 }); continue; }
      if (!its.length && o.status !== "predictability-too-low") continue;
      out.push({ day: o.day, date, dayLabel: day ? day.label : null, state: "ok", site: its.find((x) => !x.near) || null, near: its.find((x) => x.near) || null,
        limit: o.status === "predictability-too-low" ? "Predictability too low" : null, validStart: o.validStart, validEnd: o.validEnd, issued: o.issued || null, url: URL.spc48 });
    }
    return out;
  }
  /* "7 AM Wed – 7 AM Thu EST": a valid period in the location's zone (the zone named once, at the end) */
  function period(startIso, endIso, tz) {
    const s = Date.parse(startIso), e = Date.parse(endIso); if (!isFinite(s) || !isFinite(e)) return null;
    const f = (ms) => new Date(ms).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: tz }).replace(":00", "").replace(/^(\w+),? (.+)$/, "$2 $1");
    const z = new Date(e).toLocaleString("en-US", { timeZoneName: "short", timeZone: tz }).split(" ").pop();
    return f(s) + " – " + f(e) + " " + z;
  }
  return { summarize, period, alertKind, SPC_NAME, URL, STALE_MIN };
});
