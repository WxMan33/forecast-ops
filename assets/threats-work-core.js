/* Work outlook (contractor pilot, PROTOTYPE): pure rules shared by the page and the Node tests. No DOM, no network.

   Question it answers: "Which days could disrupt my routes over the next 7 days, why, and which sites should I watch
   first?" Days 8-10 are a broad planning trend only, never a day-by-day call.

   Inputs (all labelled by source; nothing here is measured unless it says so):
     sites:  [{ id, name, lat, lon, group, tags: ["steep"|"ramp"|"shaded"|"exposed"|"flat"], tagSource: "contractor" }]
             Tags are what the contractor told us about the site. We never infer a driveway's grade or known ice.
     crew:   { plowIn, pretreat, mowDryHours, rainStopIn, sprayMaxRainIn } user-set triggers.
     days:   [{ date: "YYYY-MM-DD", snowIn: [lo, hi], rainIn, popPct, minF, maxF, type, timing, wssi }]
             Forecast guidance for the area (the same for every site in a group: the site difference comes from the
             contractor's tags, not from a different forecast).
     trend:  optional { text, confidence: "low" } for days 8-10.
     observed: optional { rain72hIn | null } observed rainfall before day 1 (null = missing, said so).

   Output: per day a status for each site and for the day as a whole, with a one-line reason a non-meteorologist can
   act on. Status order: "staff" (plan a crew) > "watch" (check before sending crews) > "work" (usable work window)
   > "quiet" (nothing for these triggers) > "unknown". */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ThreatsWork = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const RANK = { staff: 4, watch: 3, work: 1, quiet: 0, unknown: -1 };
  const LABEL = { staff: "Plan a crew", watch: "Watch", work: "Work window", quiet: "Nothing expected", unknown: "Not known" };
  const SENSITIVE = ["steep", "ramp", "shaded", "exposed"];
  const TAG_WORDS = { steep: "steep approach", ramp: "exposed ramp", shaded: "shaded area", exposed: "exposed spot", flat: "flat lot" };

  const fmtIn = (r) => { const [lo, hi] = r; const f = (v) => (v < 1 ? String(Math.round(v * 10) / 10) : String(Math.round(v * 10) / 10)) ; return lo === hi ? f(hi) + " in" : (lo <= 0.05 ? "up to " + f(hi) + " in" : f(lo) + "–" + f(hi) + " in"); };
  const dayName = (iso, ref) => { const d = new Date(iso + "T12:00:00Z"); const n = Math.round((d - new Date(ref + "T12:00:00Z")) / 864e5);
    const wd = d.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }); return n === 0 ? "Today" : n === 1 ? "Tomorrow" : wd; };
  const longDay = (iso) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" });
  const sensitiveTags = (s) => (s.tags || []).filter((t) => SENSITIVE.includes(t));
  // Confidence from lead time and the spread of the amount range; never higher than the guidance supports.
  function confidence(day, lead) {
    const spread = day.snowIn ? day.snowIn[1] - day.snowIn[0] : 0;
    if (lead <= 2 && spread <= 1.5) return "higher";
    if (lead <= 4 && spread <= 3) return "medium";
    return "lower";
  }
  // Rain then a freeze: rain (or melting snow) on this day and the next night at or below freezing.
  const refreeze = (d, next) => (d.rainIn >= 0.05 || (d.snowIn && d.snowIn[1] > 0 && d.maxF > 34)) && ((next && next.minF <= 32) || d.minF <= 32 && d.rainIn >= 0.05 && d.maxF > 32);

  function siteDay(site, d, next, prev, crew, obs) {
    const tags = sensitiveTags(site), words = tags.map((t) => (/^[aeiou]/.test(TAG_WORDS[t]) ? "an " : "a ") + TAG_WORDS[t]),
      tagText = words.length > 1 ? words.slice(0, -1).join(", ") + " and " + words[words.length - 1] : words[0] || "";
    const snowHi = d.snowIn ? d.snowIn[1] : 0, snowLo = d.snowIn ? d.snowIn[0] : 0;
    if (d.unknown) return { status: "unknown", reason: "Forecast not available for this day" };
    // Winter: forecast amount first, site impact second.
    if (snowLo >= crew.plowIn || (snowHi >= crew.plowIn && d.popPct >= 50))
      return { status: "staff", kind: "snow", reason: "Snow " + fmtIn(d.snowIn) + " reaches your " + crew.plowIn + " in plow trigger" };
    if (snowHi >= 0.1 && tags.length)
      return { status: "staff", kind: "light-snow-site", reason: "Light snow (" + fmtIn(d.snowIn) + ") is below your plow trigger, but this site has " + tagText + ": even a coating can make it slick" };
    if (refreeze(d, next)) {
      const wd = (iso) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
      const when = next && next.minF <= 32 ? wd(d.date) + " night into " + wd(next.date) + " morning" : wd(d.date) + " night";
      return tags.length
        ? { status: "staff", kind: "refreeze-site", reason: "Wet surfaces may refreeze " + when + " (low " + (next ? next.minF : d.minF) + "°F air temperature); this site has " + tagText }
        : { status: "watch", kind: "refreeze", reason: "Wet surfaces may refreeze " + when + " (low " + (next ? next.minF : d.minF) + "°F air temperature)" };
    }
    if (snowHi >= 0.1) return { status: "watch", kind: "light-snow", reason: "Light snow (" + fmtIn(d.snowIn) + ") stays below your " + crew.plowIn + " in plow trigger on a flat lot" };
    // Warm season: rain work windows and wet-ground recovery (rain only; no soil or application safety claim).
    if (d.season === "warm") {
      if (d.rainIn >= crew.rainStopIn || d.popPct >= 60) return { status: "watch", kind: "rain", reason: "Rain " + d.rainIn + " in (" + d.popPct + "% chance): plan indoor or rain-tolerant work" };
      const wet = prev ? prev.rainIn >= crew.rainStopIn : obs && obs.rain72hIn != null ? obs.rain72hIn >= crew.rainStopIn : null;
      if (wet === null) return { status: "work", kind: "dry-unknown-ground", reason: "Dry forecast; recent rain at the site not observed, so check the ground before mowing" };
      if (wet) return { status: "watch", kind: "wet-ground", reason: "Dry, but " + (prev ? prev.rainIn + " in of rain the day before" : obs.rain72hIn + " in observed in the last 3 days") + ": ground may still be soft (your " + crew.mowDryHours + " h dry rule)" };
      return { status: "work", kind: "dry", reason: "Dry: " + d.popPct + "% chance of rain, " + (d.rainIn || 0) + " in" + (d.rainIn <= crew.sprayMaxRainIn ? "; within your spraying limit" : "") };
    }
    return { status: "quiet", reason: "Nothing for your triggers" };
  }

  /** The whole outlook for one site group. Returns { days, top, watchFirst, windows, trend, notes }. */
  function outlook({ sites, crew, days, trend, observed, start }) {
    const ref = start || days[0].date;
    const out = days.slice(0, 7).map((d, i) => {
      const per = sites.map((s) => Object.assign({ site: s }, siteDay(s, d, days[i + 1], days[i - 1], crew, observed)));
      const worst = per.reduce((a, b) => (RANK[b.status] > RANK[a.status] ? b : a), per[0]);
      const status = worst.status, n = per.filter((p) => p.status === status).length;
      const anyFlag = per.some((p) => p.status === "staff" || p.status === "watch");
      const summary = status === "unknown" ? "Forecast not available" : status === "work" && !anyFlag ? "Work window" : worst.kind === "light-snow-site"
        ? "Light snow: sensitive sites only (" + n + " of " + sites.length + ")" : worst.kind === "snow" ? "Snow " + fmtIn(d.snowIn) + ": all sites"
        : /refreeze/.test(worst.kind) ? "Possible refreeze" + (n < sites.length && status === "staff" ? ": sensitive sites first" : "")
        : worst.kind === "rain" ? "Rain " + d.rainIn + " in" : worst.kind === "wet-ground" ? "Dry, ground may be soft" : worst.kind === "light-snow" ? "Light snow, below plow trigger" : LABEL[status];
      return { date: d.date, name: dayName(d.date, ref), long: longDay(d.date), lead: i, status, label: LABEL[status], summary, timing: d.timing || null,
        confidence: confidence(d, i), sites: per.sort((a, b) => RANK[b.status] - RANK[a.status]), guidance: d };
    });
    // Top one to three disruption days, earliest first among the worst.
    const top = out.filter((d) => d.status === "staff" || d.status === "watch").sort((a, b) => RANK[b.status] - RANK[a.status] || a.lead - b.lead).slice(0, 3).sort((a, b) => a.lead - b.lead);
    // Which site to watch first: the earliest staff-level flag, then the most sensitive tags.
    const first = [];
    for (const d of out) for (const p of d.sites) if (p.status === "staff" && !first.some((f) => f.site.id === p.site.id)) first.push({ site: p.site, day: d, reason: p.reason });
    const windows = out.filter((d) => d.status === "work").map((d) => d.name);
    /* The first call for the top of the screen: which day needs attention, which site comes first on it, and why (the
       site's own reason). The earliest crew-level day wins, then the earliest watch day. */
    const callDay = out.find((d) => d.status === "staff") || out.find((d) => d.status === "watch") || null;
    const same = callDay && callDay.sites.every((p) => p.status === callDay.sites[0].status && p.kind === callDay.sites[0].kind);
    const firstCall = callDay ? { day: callDay, site: same ? null : callDay.sites[0].site, allSites: !!same, why: callDay.sites[0].reason, status: callDay.status } : null;
    /* Rain gaps (warm season): runs of dry, workable days between or after rain days, and a dry morning before a rain day
       whose rain is timed for the afternoon or evening (the timing can shift, and the line says so). */
    const gaps = [];
    if (out.some((d) => d.guidance.season === "warm")) {
      const mid = (n) => (n === "Today" || n === "Tomorrow" ? n.toLowerCase() : n); // mid-sentence
      const rainy = (d) => d && d.sites.some((p) => p.kind === "rain");
      for (let i = 0; i < out.length; i++) {
        if (out[i].status !== "work") continue;
        let j = i; while (j + 1 < out.length && out[j + 1].status === "work") j++;
        const before = rainy(out[i - 1]) ? out[i - 1] : null, after = rainy(out[j + 1]) ? out[j + 1] : null;
        if (before || after) gaps.push({ kind: "dry", from: out[i].name, to: out[j].name, days: j - i + 1,
          text: (i === j ? out[i].name : out[i].name + "–" + out[j].name) + " dry" + (before && after ? ", between " + mid(before.name) + "'s and " + mid(after.name) + "'s rain" : before ? ", after " + mid(before.name) + "'s rain" : ", before " + mid(after.name) + "'s rain") });
        i = j;
      }
      for (const d of out) if (rainy(d) && /\b(afternoon|evening)\b/i.test(d.timing || "") && !/\bmorning\b/i.test(d.timing || ""))
        gaps.push({ kind: "morning", from: d.name, to: d.name, days: 0, text: d.name + " morning, before rain timed for the " + (/afternoon/i.test(d.timing) ? "afternoon" : "evening") + " (timing could shift)" });
    }
    const notes = [];
    if (days.some((d) => d.minF != null)) notes.push("Temperatures are air-temperature guidance, not pavement temperature. Pavement temperature at your sites is not measured here.");
    if (sites.some((s) => sensitiveTags(s).length)) notes.push("Steep, ramp and shaded flags come from your site list. We don't measure a site's grade or detect ice.");
    if (observed && observed.rain72hIn == null) notes.push("Recent rainfall at the sites was not observed (missing), so ground wetness on day 1 is unknown.");
    return { days: out, top, watchFirst: first.slice(0, 3), windows, firstCall, gaps, trend: trend ? { text: trend.text, confidence: "low", days: "Days 8–10" } : null, notes };
  }

  return { outlook, siteDay, confidence, RANK, LABEL, TAG_WORDS, fmtIn };
});
