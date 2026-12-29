/* Event Manager: the paid-export guard. On the commercial profile a printout (Print / PDF) or an image export (PNG) is
   made only when every model value behind it comes from a source cleared for commercial use: a fo-point/1 payload whose
   licence is on OpsPoint's commercial list (OpsPoint.COMMERCIAL_OK: public-domain, CC-BY-4.0 and the agency licences
   Etalab-2.0, ECCC-End-Use, GeoNutzV, each with the source fields it requires) and whose provider is not Open-Meteo. Anything else (an
   Open-Meteo model, a non-commercial licence, a model with no source record) refuses the export and names why; the page
   itself is left as it is. Sample events (made-up weather, labelled as such) and the personal profile (labelled "not for
   customers") are not paid briefs and are not judged here.

   Where each part of a paid brief comes from (commercial profile):
   - Hourly temperature, feels-like, rain chance, rain amount, wind and gusts, sky: the blend of the NWS forecast grid
     (api.weather.gov) with NOAA NBM, GFS and GEFS at our point sites (and RRFS at CVG), each a fo-point/1 payload.
   - Precipitation type: NWS grid weather, with NOAA HRRR where a site is in range (B.extra, not blended).
   - Snow and ice amounts: NOAA NBM snowfall labelled model guidance, NWS grid amounts labelled official, never blended.
   - Snow odds: NOAA NBM's published 6 h probabilities. Lightning: NOAA NBM thunder chance (placeholder tiers).
   - Official alerts and the NWS forecast wording: api.weather.gov. Sunrise and sunset: NOAA's solar formulas, run locally.
   - The event, venue and limits: the operator's own entries.
   Only the model values carry a licence to check; the guard checks every model the briefing holds, used or not.

   PaidExportGuard.check(res) -> { ok, profile, sources: [{ id, provider, license }], problems: [text], credits: [text], creditItems: [{ text, url }] }
   PaidExportGuard.creditLine(items) -> the plain "Credits: …" line a printout or image prints */
(function (root) {
  "use strict";
  const OM = /open[-_ ]?meteo/i; // "Open-Meteo", "open_meteo", "openmeteo"
  const NAMES = { nws_grid: "NWS forecast grid", ncep_nbm_conus: "NBM", gefs: "GEFS", gfs_native: "GFS", hrrr_point: "HRRR", ncep_rrfs_conus: "RRFS", rrfs_ens: "RRFS members" };
  const name = (id) => NAMES[id] || id;
  const cleared = () => (root.OpsPoint && root.OpsPoint.COMMERCIAL_OK) || new Set(["public-domain", "CC-BY-4.0"]);

  /* every model the briefing holds: B.models (blended) and B.extra (read for precipitation type only) */
  function sourcesOf(res) {
    const B = res && res.parts && res.parts.B, out = [];
    [["models", B && B.models], ["extra", B && B.extra]].forEach(([where, set]) => Object.entries(set || {}).forEach(([id, md]) => {
      const p = (md && md.provenance) || null;
      out.push({ id, where, provider: p ? p.provider || null : null, license: p ? p.license || null : null, source: p ? p.source || null : null, attribution: p ? p.attribution || null : null,
        terms: p || {} });
    }));
    return out;
  }

  function check(res) {
    if (!res || !res.ctx) return { ok: false, profile: null, sources: [], problems: ["The briefing hasn't loaded yet."] };
    if (!res.commercial) return { ok: true, profile: "personal", sources: [], problems: [] };
    if (res.sample) return { ok: true, profile: "sample", sources: [], problems: [] };
    const OK = cleared(), sources = sourcesOf(res), problems = [];
    /* nothing to vouch for is not a pass: a paid brief needs at least one cleared forecast source */
    if (!sources.length) problems.push("no forecast source was found for this briefing");
    sources.forEach((s) => {
      if (!s.provider || !s.license) problems.push(`the ${name(s.id)} values have no source record`);
      else if ([s.id, s.provider, s.source, s.attribution].some((x) => x && OM.test(x))) problems.push(`the ${name(s.id)} values come from Open-Meteo, which isn't cleared for paid briefings`);
      else if (!OK.has(s.license)) problems.push(`the ${name(s.id)} values carry a ${s.license} licence, which isn't cleared for paid briefings`);
      else if (/^CC-BY/.test(s.license) && !s.attribution) problems.push(`the ${name(s.id)} values are CC BY but carry no attribution`);
      else { const lack = root.OpsPoint && root.OpsPoint.missingTerms ? root.OpsPoint.missingTerms(s.terms) : [];
        if (lack.length) problems.push(`the ${name(s.id)} values carry a ${s.license} licence but no ${lack.join(", ")}`); }
    });
    /* the credit lines the export must print, one per source that needs one (OpsPoint.credit) */
    const creditItems = creditsOf(sources), credits = creditItems.map((c) => c.text);
    return { ok: !problems.length, profile: "commercial", sources: sources.map(({ id, provider, license }) => ({ id, provider, license })), problems, credits, creditItems };
  }
  /* the credits a page, printout or image must carry: one per source whose licence requires attribution (NOAA and NWS
     public-domain values need none), deduplicated, each with its licence link when it has one (ECCC's licenseUrl; the
     first link in a GeoNutzV legal notice). [{ text, url }] */
  function creditsOf(sources) {
    const OP = root.OpsPoint, out = [], seen = new Set();
    if (!OP || !OP.credit || !OP.LICENSES) return out;
    sources.forEach((s) => {
      const lic = OP.LICENSES[s.license]; if (!lic || !lic.requires.includes("attribution")) return;
      const text = OP.credit(s.terms); if (!text || seen.has(text)) return; seen.add(text);
      const m = String(s.terms.licenseUrl || s.terms.legalNotice || "").match(/https?:\/\/[^\s)]+/);
      out.push({ text, url: m ? m[0] : null });
    });
    return out;
  }
  /* one plain line for paper and images, where a link can't be clicked: "Credits: A; B (licence: https://…)." */
  const creditLine = (items) => (items && items.length ? `Credits: ${items.map((c) => c.url ? `${c.text} (licence: ${c.url})` : c.text).join("; ")}.` : "");
  /* the words shown instead of an export, plain and short */
  const refusal = (g) => `Not exported: ${g.problems[0]}${g.problems.length > 1 ? ` (and ${g.problems.length - 1} more)` : ""}.`;

  const api = { check, refusal, sourcesOf, creditsOf, creditLine };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.PaidExportGuard = api;
})(typeof self !== "undefined" ? self : globalThis);
