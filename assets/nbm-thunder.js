/* NOAA NBM thunder chance at our fixed point sites, for the public pages (Storm timing, Severe, Home) and Event Manager.
   Owner approval (heads-up #84 8195527006): NBM thunder probability is the lightning guidance, shown as a percentage with
   the tiers in assets/nbm-thunder-tiers.js (10 / 25 / 50 %), labelled model guidance, never a warning or an all-clear.
   Beyond the NBM's hourly steps its values cover 3 h or 6 h windows: a window value is the chance of thunder at any time
   in that window, so it is shown as one row for the window and never split into hours.

   The NBM reaches a page only through our point files (feeds/points/nbm-sites.json, ws2's collector), so it covers a venue
   within RADIUS_KM of a site and nowhere else; everywhere else the page says it is not covered here. Pure: no DOM, no
   fetch; the page loads the file and passes it in. */
(function (root) {
  "use strict";
  const H = 3600e3, RADIUS_KM = 3, MAX_AGE_H = 18;
  const fin = (x) => typeof x === "number" && Number.isFinite(x);
  const tiers = () => root.NbmThunderTiers || (typeof require === "function" ? require("./nbm-thunder-tiers.js") : null);
  const km = (a, b) => Math.hypot((a.lat - b.lat) * 111.2, (a.lon - b.lon) * 111.2 * Math.cos((a.lat * Math.PI) / 180));
  /* the site within RADIUS_KM of the venue, or null */
  const near = (file, where) => (file && Array.isArray(file.points) ? file.points : []).find((p) => fin(p.lat) && fin(p.lon) && km(where, p) <= RADIUS_KM) || null;
  const fresh = (file, now) => { const c = Date.parse(file && file.cycle); return Number.isFinite(c) && c <= now && now - c <= MAX_AGE_H * H; };

  /* file: the parsed nbm-sites.json (or null when it did not load). Returns
       { state: "ok", site, cycle, rows: [{ s, e, v, window }] }   rows in time order: the hourly steps (each the hour ending
                                                                  at e), then the 3 h / 6 h windows after the last hour
       { state: "not-covered" | "unavailable" | "stale" | "sample" | "no-field", why } */
  function read(file, where, { now = Date.now(), sampleOk = false } = {}) {
    if (!file || file.error || !Array.isArray(file.points)) return { state: "unavailable", why: "the NOAA NBM point file didn't load" };
    const site = near(file, where);
    if (!site) return { state: "not-covered", why: "no NOAA NBM point file covers this location" };
    if (file.sample && !sampleOk) return { state: "sample", why: "only a sample NBM run is available" };
    if (!file.sample && !fresh(file, now)) return { state: "stale", why: "the NBM point file is older than allowed" };
    const det = site.members && site.members.deterministic, unit = file.units && file.units.thunder_probability;
    if (unit != null && !/^(%|percent)$/.test(unit)) return { state: "no-field", why: `thunder chance in unexpected units (${unit})` };
    const hv = (det && det.hourly && det.hourly.thunder_probability) || [], iv = (det && det.intervals && det.intervals.thunder_probability) || [];
    const times = Array.isArray(file.times) ? file.times.map(Date.parse) : hv.map((_, i) => Date.parse(file.cycle) + i * H);
    const rows = [];
    hv.forEach((v, i) => { const e = times[i]; if (fin(v) && Number.isFinite(e) && (i === 0 || e - times[i - 1] === H)) rows.push({ s: e - H, e, v, window: false }); });
    const lastE = rows.length ? rows[rows.length - 1].e : -Infinity;
    iv.forEach((x) => { const s = Date.parse(x.s), e = Date.parse(x.e); if (fin(x.v) && e > s && s >= lastE) rows.push({ s, e, v: x.v, window: true }); });
    rows.sort((a, b) => a.s - b.s);
    if (!rows.length) return { state: "no-field", why: "this NBM run has no thunder chance here" };
    return { state: "ok", site, cycle: file.cycle, rows };
  }

  /* the rows that overlap [from, to) */
  const between = (r, from, to) => (r && r.rows ? r.rows.filter((x) => x.e > from && x.s < to) : []);
  /* tier key (normal / monitor / prepare / action) for a chance; null when not a number */
  const tierOf = (v) => { const T = tiers(); return T ? T.tierOf(v) : null; };
  /* the highest chance over [from, to), with the row it came from */
  function peak(r, from, to) {
    const xs = between(r, from, to);
    return xs.length ? xs.reduce((a, b) => (b.v > a.v ? b : a)) : null;
  }
  /* plain words for a row's span: a window says it is a window */
  const spanNote = (x) => (x.window ? `in this ${Math.round((x.e - x.s) / H)} h window` : "in the hour");
  const LABEL = "NBM thunder chance · NOAA model guidance";
  const NOT_ALL_CLEAR = "Model guidance, not a warning. A low chance is not zero: follow NWS forecasts and your lightning policy.";
  const Nbm = { RADIUS_KM, MAX_AGE_H, near, read, between, peak, tierOf, spanNote, LABEL, NOT_ALL_CLEAR };
  root.NbmThunder = Nbm;
  if (typeof module !== "undefined" && module.exports) module.exports = Nbm;
})(typeof window !== "undefined" ? window : globalThis);
