/* Snowmaking Outlook: equipment and additive profiles (forecast-ops #223 8041044228, Brad's science gate).
   Three records stay apart: the weather estimate (the page above), the resort's equipment profile (operator-set limits per gun),
   and an additive profile (none / operator-verified named product or configuration / unknown), each versioned with who and when.
   Hard rules: no automatic temperature offset, window extension, quality uplift, recommendation or dosage. An additive changes
   nothing unless the resort enters its own observed limits, and then the page shows a separate, labelled comparison using exactly
   those limits. Everything else reads "Additive effect not modeled". Demo values are labelled illustrative.
   Pure functions (no DOM); the page passes the Snowmaking core (S). */
(function (root) {
  "use strict";
  const TYPES = ["fan", "lance"], MODES = ["none", "verified", "unknown"], QUALITY = ["dry", "medium", "wet", ""];
  const MODE_LABEL = { none: "No additive", verified: "Operator-verified product or configuration", unknown: "Additive in use, details unknown" };
  const num = (x, lo, hi) => { const v = x === "" || x == null ? NaN : +x; return Number.isFinite(v) && v >= lo && v <= hi ? Math.round(v * 10) / 10 : null; };
  const txt = (x, n) => [...String(x == null ? "" : x)].map((c) => (c < " " ? " " : c)).join("").trim().slice(0, n); // control characters become spaces
  const day = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(String(x || "")) ? x : "");

  /* one gun (or gun group) as the operator has set it up; every number optional, all operator-entered */
  function cleanGun(g, i) {
    g = g || {};
    const out = { id: txt(g.id, 12) || `g${i + 1}`, zone: txt(g.zone, 12), make: txt(g.make, 40), model: txt(g.model, 40), type: TYPES.includes(g.type) ? g.type : "fan",
      nucleator: txt(g.nucleator, 60), startWbF: num(g.startWbF, -20, 32), continueWbF: num(g.continueWbF, -20, 34), stopWbF: num(g.stopWbF, -20, 34),
      waterTempF: num(g.waterTempF, 32, 60), pressurePsi: num(g.pressurePsi, 0, 1500), flowGpm: num(g.flowGpm, 0, 2000), airCfm: num(g.airCfm, 0, 5000),
      windSector: txt(g.windSector, 30), quality: QUALITY.includes(g.quality) ? g.quality : "" };
    return out;
  }
  const META = (m) => ({ version: Math.max(1, Math.round(+((m || {}).version) || 1)), date: day((m || {}).date), by: txt((m || {}).by, 60), illustrative: (m || {}).illustrative === true });
  function cleanEquipment(e) { e = e || {}; return { ...META(e), guns: (Array.isArray(e.guns) ? e.guns : []).slice(0, 24).map(cleanGun) }; }
  function cleanAdditive(a) {
    a = a || {};
    const mode = MODES.includes(a.mode) ? a.mode : "none", limits = { startWbF: num((a.limits || {}).startWbF, -20, 32), stopWbF: num((a.limits || {}).stopWbF, -20, 34) };
    if (limits.startWbF != null && limits.stopWbF != null && limits.stopWbF < limits.startWbF) limits.stopWbF = limits.startWbF;
    return { ...META(a), mode, product: txt(a.product, 80), limits, evidence: txt(a.evidence, 200), validatedBy: txt(a.validatedBy, 60), validatedOn: day(a.validatedOn) };
  }
  /* a saved change: the version goes up by one and carries the date and who saved it; demo values stop being "illustrative" once edited */
  function bump(prev, next, by, date) { return { ...next, version: (prev ? prev.version : 0) + 1, date, by: txt(by, 60) || next.by, illustrative: false }; }

  const DEMO_EQUIPMENT = { version: 1, date: "2026-12-24", by: "Demo", illustrative: true, guns: [
    { id: "g1", zone: "a", make: "Example", model: "Fan gun", type: "fan", nucleator: "Built-in nucleator ring", startWbF: 27, continueWbF: 28, stopWbF: 29, waterTempF: 35, pressurePsi: 300, flowGpm: 60, windSector: "", quality: "medium" },
    { id: "g2", zone: "b", make: "Example", model: "Fan gun", type: "fan", nucleator: "Built-in nucleator ring", startWbF: 27, continueWbF: 28, stopWbF: 29, waterTempF: 35, pressurePsi: 300, flowGpm: 60, windSector: "avoid SE", quality: "dry" },
    { id: "g3", zone: "c", make: "Example", model: "Lance", type: "lance", nucleator: "Head nucleator", startWbF: 25, continueWbF: 26, stopWbF: 27, waterTempF: 34, pressurePsi: 400, flowGpm: 25, airCfm: 150, windSector: "", quality: "medium" }] };
  const DEMO_ADDITIVE = { version: 1, date: "2026-12-24", by: "Demo", illustrative: true, mode: "none", product: "", limits: {}, evidence: "", validatedBy: "", validatedOn: "" };

  /* what the additive record allows the page to say. modeled = false unless the resort entered its own observed limits for a
     verified product, with an evidence note, a date and a validating crew; even then it is the resort's limits, not this tool's. */
  function additiveStatus(a) {
    a = cleanAdditive(a);
    if (a.mode === "none") return { modeled: false, line: "No additive in this profile.", missing: [] };
    const missing = [];
    if (a.mode === "verified") {
      if (!a.product) missing.push("product or configuration name");
      if (a.limits.startWbF == null || a.limits.stopWbF == null) missing.push("start and stop wet bulb observed by the crew");
      if (!a.evidence) missing.push("evidence (logs, matched runs)");
      if (!a.validatedBy || !a.validatedOn) missing.push("validating crew and date");
    }
    if (a.mode === "unknown" || missing.length) return { modeled: false, line: "Additive effect not modeled.", missing };
    return { modeled: true, line: `Resort-entered limits for ${a.product}: start at or below ${a.limits.startWbF}°F, stop above ${a.limits.stopWbF}°F (validated by ${a.validatedBy}, ${a.validatedOn}). Not validated by this tool.`, missing: [] };
  }
  /* the same forecast hours with the resort's own entered limits (and nothing else) swapped in; null when the additive isn't modeled */
  function compare(hours, profile, a, o, S) {
    const st = additiveStatus(a); if (!st.modeled) return { status: st, base: S.nextUsable(S.classify(hours, profile), profile, o), alt: null };
    const A = cleanAdditive(a), P2 = S.cleanProfile({ ...profile, startWbF: A.limits.startWbF, stopWbF: A.limits.stopWbF });
    return { status: st, base: S.nextUsable(S.classify(hours, profile), profile, o), alt: S.nextUsable(S.classify(hours, P2), P2, o), profile: P2 };
  }
  /* the two labelled examples behind Details: an unverified additive (same forecast, no lift) and hypothetical crew-entered limits */
  const EXAMPLES = {
    unverified: { mode: "verified", product: "Example nucleating additive (unverified)", limits: {}, evidence: "", validatedBy: "", validatedOn: "", illustrative: true },
    hypothetical: { mode: "verified", product: "Hypothetical additive configuration", limits: { startWbF: 28, stopWbF: 29.5 }, evidence: "Hypothetical: crew log of matched runs (example only)", validatedBy: "Example crew", validatedOn: "2026-12-01", illustrative: true },
  };
  /* sources behind the profile (#223 8041044228): what each supports, and what it does not */
  const SOURCES = [
    { ref: "Wex et al. (2015)", url: "https://acp.copernicus.org/articles/15/1463/2015/", supports: "Snomax ice nucleation measured in laboratory instruments", not: "Any transferable change to a resort's operating wet bulb, density, output or snow survival" },
    { ref: "Swiss slope-preparation handbook", url: "https://www.stnet.ch/app/uploads/2025/10/PDF.pdf#page=59", supports: "Nucleation is distinct from the cooling needed to reach it (wet bulb, water temperature)", not: "Site-specific limits" },
    { ref: "TechnoAlpin, marginal operation", url: "https://www.technoalpin.com/en/sustainability/snow-output-and-limit-temperatures/", supports: "Water temperature, nozzles and nucleators affect marginal operation", not: "Independent validation (vendor material, equipment-specific)" },
    { ref: "Spandre et al. (2017)", url: "https://tc.copernicus.org/articles/11/891/2017/", supports: "A template for recording water flow, local wet bulb, wind and deposited snow", not: "Universal production or loss factors (one site and gun)" },
    { ref: "Stull (2011)", url: "https://journals.ametsoc.org/doi/full/10.1175/JAMC-D-11-0143.1", supports: "An empirical sea-level wet bulb used here only as a cross-check", not: "The page's calculation, which is pressure-aware (verification: ws2)" },
  ];

  const api = { TYPES, MODES, MODE_LABEL, QUALITY, cleanGun, cleanEquipment, cleanAdditive, bump, DEMO_EQUIPMENT, DEMO_ADDITIVE, additiveStatus, compare, EXAMPLES, SOURCES };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.SnowmakingEquipment = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
