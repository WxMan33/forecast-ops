/* Forecast verification (BETA), pure helpers: no DOM, no network. Node: require('./severe-verify-core.js').
   Inputs follow the severe-verification-v1 contract (ws4's scoring engine writes it; tests use SYNTHETIC fixtures).

   Rules the page relies on (each has a test in tests/severe-verify.test.js):
     - Only cases with status "scored" enter any total. "pending" and "unavailable" are counted and listed, never scored
       as zero: a missing or not-yet-final report file is not a no-storm outcome.
     - Totals are rebuilt from per-case additive terms (n_points, sum_forecast, events, brier_sum, brier_clim_sum,
       comparator brier_sum), so any subset (common Day 1/Day 2 dates, one week, one region) is scored the same way.
     - A comparator is scored only on dates where it exists ("paired" dates); its count is always shown with it.
     - Uncertainty: 95% intervals from a bootstrap that resamples whole dates (seeded, so the page and tests agree).
     - With fewer than MIN_EVENT_DATES storm days, the page says it is too early to judge instead of naming a lean. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SevereVerifyCore = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const MIN_EVENT_DATES = 5, LOW_SAMPLE_DATES = 10, REPS = 1000;
  const HAZARD = { wind: "damaging wind", hail: "severe hail", tornado: "tornado" };
  const KIND = {
    issued: { label: "Issued runs", note: "Forecasts scored exactly as they were published, before each window began." },
    replay: { label: "Research replay", note: "Historical cases rerun by a research model after the fact. Not forecasts anyone saw at the time." },
  };
  const REPORTS = {
    "spc-filtered-preliminary": { label: "Preliminary reports", note: "SPC preliminary (filtered) storm reports. They can still change; final NOAA data comes months later." },
    "spc-preliminary": { label: "Preliminary reports", note: "SPC preliminary storm reports. They can still change; final NOAA data comes months later." },
    "ncei-final": { label: "Final reports", note: "NOAA NCEI Storm Events (final)." },
  };
  const STATUS = { scored: "Scored", pending: "Pending", unavailable: "Unavailable", superseded: "Superseded", ineligible: "Ineligible" };
  const REGION_LABEL = { all: "Whole domain", sw: "Southwest quadrant", se: "Southeast quadrant", nw: "Northwest quadrant", ne: "Northeast quadrant" };

  /* ws4's severe-verification-v1 index -> one cohort per (cohort, region), cases carrying that region's terms.
     Sensitivity cohorts (sensitivity_of) are kept aside, never mixed into a selection. */
  function normalize(ix) {
    if (!ix || ix.schema !== "severe-verification-v1" || !Array.isArray(ix.cohorts)) throw Error("Unrecognized verification data format.");
    if (ix.cohorts.every((c) => c.base_id)) return ix;   // already one cohort per region
    const regionIds = [], cohorts = [], comps = new Map();
    for (const co of ix.cohorts) {
      for (const k of (co.comparators || [])) if (k && k.id && !comps.has(k.id)) comps.set(k.id, { id: k.id, label: k.label || k.id, available_before_model: !!k.available_before_model });
      const regs = Object.keys(co.regions || { all: null });
      for (const rg of regs) {
        if (!regionIds.includes(rg)) regionIds.push(rg);
        const ref = (co.regions && co.regions[rg]) || (rg === "all" ? co.metrics || null : null);
        cohorts.push({ ...co, id: `${co.id}@${rg}`, base_id: co.id, domain: co.region || null, region: rg, ref, refComparators: rg === "all" ? co.comparators || [] : (ref && ref.comparators) || [],
          comparators: (co.comparators || []).map((k) => k.id),
          cases: (co.cases || []).map((c) => { const t = c.terms && c.terms[rg]; return { ...c, terms: t || null, comparators: (t && t.comparators) || {}, hit_any: c.hit_any }; }) });
      }
    }
    const given = Array.isArray(ix.regions) ? ix.regions : [];
    const regions = [...given.filter((r) => regionIds.includes(r.id)), ...regionIds.filter((id) => !given.some((r) => r.id === id)).map((id) => ({ id, label: REGION_LABEL[id] || id }))];
    return { ...ix, regions, comparators: [...comps.values()], cohorts };
  }
  const primary = (cohorts) => (cohorts || []).filter((c) => !c.sensitivity_of);

  const isNum = (x) => typeof x === "number" && Number.isFinite(x);
  const scored = (cases) => (cases || []).filter((c) => c && c.status === "scored" && c.terms && isNum(c.terms.n_points) && c.terms.n_points > 0);

  function counts(cases) {
    const out = { issued: 0, scored: 0, pending: 0, unavailable: 0, superseded: 0, ineligible: 0, event_dates: 0 };
    for (const c of cases || []) {
      out.issued += (c.status === "unavailable" && c.never_issued) || c.status === "superseded" ? 0 : 1;   // a replaced version is the same run
      if (c.status in STATUS) out[c.status] = (out[c.status] || 0) + 1;
      if (c.status === "scored" && c.terms && c.terms.events > 0) out.event_dates++;
    }
    const s = (cases || []).filter((c) => c.status === "scored").map((c) => c.valid_start).sort();
    out.first = s[0] || null; out.last = s[s.length - 1] || null;
    return out;
  }

  /* What's scored: one row per product the Severe page shows (regional box and lower 48, Day 1/2, three hazards),
     whether or not the verification data has a cohort for it. Primary cohorts only, whole-area terms; no verdicts. */
  const COVERAGE_DOMAINS = [{ id: "regional-box", label: "Regional box" }, { id: "conus", label: "Lower 48" }];
  function coverage(index) {
    const C = primary((index && index.cohorts) || []), rows = [];
    for (const d of COVERAGE_DOMAINS) for (const day of [1, 2]) for (const hazard of ["wind", "hail", "tornado"]) {
      const mine = C.filter((c) => c.domain === d.id && c.day === day && c.hazard === hazard);   // whole area: "all", or the domain's own key
      const co = mine.find((c) => c.region === "all") || mine.find((c) => c.region === d.id) || null;
      rows.push({ domain: d.id, domainLabel: d.label, day, hazard, cohort: co, kind: co ? co.kind : null,
        region: co ? co.region : null, state: co ? "scored" : "not-scored", n: co ? counts(co.cases) : null });
    }
    return rows;
  }

  /* totals over scored cases; comparators only over the dates each one has */
  function aggregate(cases, comparatorIds) {
    const S = scored(cases);
    const t = { n_dates: S.length, n_points: 0, sum_forecast: 0, events: 0, brier_sum: 0, brier_clim_sum: 0, event_dates: 0 };
    for (const c of S) {
      const x = c.terms; t.n_points += x.n_points; t.sum_forecast += x.sum_forecast; t.events += x.events;
      t.brier_sum += x.brier_sum; t.brier_clim_sum += x.brier_clim_sum; if (x.events > 0) t.event_dates++;
    }
    const r = { ...t, mean_forecast: null, observed_rate: null, brier: null, brier_clim: null, bss: null, ratio: null, comparators: {} };
    if (t.n_points > 0) {
      r.mean_forecast = t.sum_forecast / t.n_points; r.observed_rate = t.events / t.n_points;
      r.brier = t.brier_sum / t.n_points; r.brier_clim = t.brier_clim_sum / t.n_points;
      r.bss = t.brier_clim_sum > 0 ? 1 - t.brier_sum / t.brier_clim_sum : null;
      r.ratio = t.events > 0 ? t.sum_forecast / t.events : null;
    }
    for (const id of comparatorIds || []) {
      let n = 0, pts = 0, bm = 0, bc = 0;
      for (const c of S) {
        const v = (c.comparators && c.comparators[id]) || (id === "climatology-nov-dec" && isNum(c.terms.brier_clim_season_sum) ? { brier_sum: c.terms.brier_clim_season_sum } : null);
        if (!v || !isNum(v.brier_sum)) continue;
        n++; pts += c.terms.n_points; bm += c.terms.brier_sum; bc += v.brier_sum;
      }
      r.comparators[id] = n ? { paired_dates: n, n_points: pts, brier_model: bm / pts, brier_comparator: bc / pts, diff: (bm - bc) / pts, skill_vs: bc > 0 ? 1 - bm / bc : null }
        : { paired_dates: 0, n_points: 0, brier_model: null, brier_comparator: null, diff: null, skill_vs: null };
    }
    return r;
  }

  function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function quantile(sorted, q) { if (!sorted.length) return null; const i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i); return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo); }
  /* 95% interval of stat(aggregate(resampled dates)); null when it cannot be formed */
  function bootstrap(cases, stat, { reps = REPS, seed = 7, comparatorIds = [] } = {}) {
    const S = scored(cases); if (S.length < 2) return null;
    const rand = rng(seed), vals = [];
    for (let k = 0; k < reps; k++) {
      const pick = []; for (let i = 0; i < S.length; i++) pick.push(S[Math.floor(rand() * S.length)]);
      const v = stat(aggregate(pick, comparatorIds)); if (isNum(v)) vals.push(v);
    }
    if (vals.length < reps * 0.5) return null;
    vals.sort((a, b) => a - b); return [quantile(vals, 0.025), quantile(vals, 0.975)];
  }

  /* which way the probabilities leaned: total forecast vs reported events, judged by its interval */
  function lean(agg, ci) {
    if (!agg || !agg.n_dates) return { key: "none", text: "No scored forecasts yet." };
    if (agg.event_dates < MIN_EVENT_DATES) return { key: "early", text: `Too early to say: only ${agg.event_dates} of ${agg.n_dates} scored days had ${agg.event_dates === 1 ? "a report" : "reports"} nearby.` };
    if (!isNum(agg.ratio)) return { key: "early", text: "Too early to say." };
    const r = agg.ratio, x = r >= 1 ? `${fmtRatio(r)} times` : `${fmtRatio(1 / r)} times`;
    if (ci && ci[0] > 1) return { key: "high", text: `Probabilities ran high: they added up to about ${x} the reported events.` };
    if (ci && ci[1] < 1) return { key: "low", text: `Probabilities ran low: reported events were about ${x} what they added up to.` };
    return { key: "even", text: "No clear lean: probabilities and reported events were within the uncertainty of each other." };
  }

  function verdict(ci, better, worse, even) { if (!ci) return { key: "unknown", text: even }; if (ci[0] > 0) return { key: "better", text: better }; if (ci[1] < 0) return { key: "worse", text: worse }; return { key: "even", text: even }; }
  function skillVerdict(agg, ci) {
    if (!agg || agg.event_dates < MIN_EVENT_DATES) return { key: "early", text: "Too few storm days to compare with climatology yet." };
    return verdict(ci, "Better than climatology.", "Worse than climatology.", "Not clearly different from climatology.");
  }
  function comparatorVerdict(c, ci, label) {
    if (!c || !c.paired_dates) return { key: "none", text: `${label}: no matching dates.` };
    if (c.paired_dates < LOW_SAMPLE_DATES) return { key: "early", text: `${label}: only ${c.paired_dates} matching days, too few to compare.` };
    // diff = model Brier minus comparator Brier: below zero means the model scored better
    if (ci && ci[1] < 0) return { key: "better", text: `Scored better than ${label} on the same ${c.paired_dates} days.` };
    if (ci && ci[0] > 0) return { key: "worse", text: `${label} scored better on the same ${c.paired_dates} days.` };
    return { key: "even", text: `Not clearly different from ${label} on the same ${c.paired_dates} days.` };
  }

  /* plain labels for the engine's comparator ids (times are EST, valid Nov-Feb); the base SPC variant's
     outside-the-lines fill is read from the engine's own label so it is never guessed */
  const SPC_PLAIN = { "spc-0600": "SPC's 1 AM ET Day 1 outlook", "spc-0700": "SPC's 2 AM ET Day 2 outlook", "spc-1730": "SPC's 12:30 PM ET Day 2 outlook" };
  function plainLabel(id, label) {
    const base = id.replace(/-outside0$/, "");
    if (id === "climatology") return "climatology";
    if (id === "climatology-nov-dec") return "Nov-Dec climatology (2022-23 only)";
    if (!SPC_PLAIN[base]) return label || id;
    if (id.endsWith("-outside0")) return `${SPC_PLAIN[base]}, outside its lines as 0%`;
    const m = /outside contours\s*=\s*(0?\.\d+|\d+(?:\.\d+)?)/i.exec(label || "");
    return m ? `${SPC_PLAIN[base]}, outside its lines as ${+(parseFloat(m[1]) * 100).toFixed(1)}%` : SPC_PLAIN[base];
  }

  /* SPC comparisons come in pairs: as issued, and with areas outside SPC's lines scored as 0% ("-outside0").
     When the two disagree, the comparison depends on that choice and stays out of the headline. */
  const SIBLING = "-outside0";
  function pairOf(id, ids) { return id.endsWith(SIBLING) ? null : (ids || []).includes(id + SIBLING) ? id + SIBLING : null; }
  function headlineComparator(list) {
    const base = (list || []).find((x) => x.meta.available_before_model && /^spc-/.test(x.meta.id) && !x.meta.id.endsWith(SIBLING));
    if (!base) return null;
    const sib = list.find((x) => x.meta.id === base.meta.id + SIBLING);
    if (!sib || sib.verdict.key === base.verdict.key) return base.verdict;
    const name = base.meta.label.replace(/, outside its lines as .*$/, "");
    return { key: "split", text: `The comparison with ${name} depends on how areas outside SPC's lines are scored (as 0% or as a small background chance), so it is not summarized here.` };
  }

  /* one plain-language sentence for the top of the page */
  function finding(sel) {
    const { day, hazard, agg, counts: n, leanV, skillV, spcV } = sel;
    const what = `Day ${day} ${HAZARD[hazard] || hazard}`;
    if (!agg || !agg.n_dates) {
      return n && n.pending ? `No ${what} forecasts are scored yet: ${n.pending} ${n.pending === 1 ? "is" : "are"} waiting for the window to close or for report files.` : `No ${what} forecasts are available to score.`;
    }
    const span = n && n.first ? ` (${fmtDay(n.first)} to ${fmtDay(n.last)})` : "";
    const parts = [`Across ${agg.n_dates} scored ${what} forecast${agg.n_dates === 1 ? "" : "s"}${span}`, leanV.text.replace(/\.$/, "")];
    if (skillV && skillV.key !== "early") parts.push(skillV.text.replace(/\.$/, ""));
    if (spcV && (spcV.key === "better" || spcV.key === "worse" || spcV.key === "even")) parts.push(spcV.text.replace(/\.$/, ""));
    return parts[0] + ". " + parts.slice(1).join(". ") + ".";
  }

  /* valid dates scored in both cohorts (for a direct Day 1 vs Day 2 comparison) */
  function commonDates(a, b) {
    const sa = new Set(scored(a && a.cases).map((c) => c.valid_start));
    return scored(b && b.cases).map((c) => c.valid_start).filter((v) => sa.has(v)).sort();
  }
  const onDates = (cases, dates) => { const s = new Set(dates); return (cases || []).filter((c) => s.has(c.valid_start)); };
  /* the 7 valid days ending on `end` (YYYY-MM-DD, inclusive) */
  function week(cases, end) {
    const e = Date.parse(end + "T12:00:00Z"), s = e - 6 * 864e5;
    return (cases || []).filter((c) => { const t = Date.parse(c.valid_start); return t >= s && t <= e; });
  }
  function latestValidDay(cases) { const s = (cases || []).map((c) => c.valid_start).sort(); return s.length ? s[s.length - 1].slice(0, 10) : null; }

  /* report pairing: in the case window [valid_start, valid_end), with magnitude known or not */
  function reportSummary(c) {
    const R = (c && c.reports) || [];
    const inW = R.filter((r) => inWindow(r.time, c.valid_start, c.valid_end));
    return { total: R.length, in_window: inW.length, outside: R.length - inW.length, known: inW.filter((r) => r.magnitude_known).length, unknown: inW.filter((r) => !r.magnitude_known).length };
  }
  function inWindow(t, s, e) { const x = Date.parse(t); return isNum(x) && x >= Date.parse(s) && x < Date.parse(e); }

  /* the selection the page shows: one cohort, or its common-date subset */
  function select(index, { kind = "issued", day, hazard, region, common }) {
    const C = primary((index && index.cohorts) || []).filter((c) => c.kind === kind);
    const cohort = C.find((c) => c.day === day && c.hazard === hazard && c.region === region) || null;
    if (!cohort) return { cohort: null, cases: [], common: false };
    if (!common) return { cohort, cases: cohort.cases || [], common: false };
    const other = C.find((c) => c.day === (day === 1 ? 2 : 1) && c.hazard === hazard && c.region === region && c.product_set === cohort.product_set);
    if (!other) return { cohort, cases: [], common: true, other: null, dates: [] };
    const dates = commonDates(cohort, other);
    return { cohort, cases: onDates(cohort.cases, dates), common: true, other, dates };
  }
  function options(index, kind = "issued") {
    const all = primary((index && index.cohorts) || []), C = all.filter((c) => c.kind === kind), uniq = (f) => [...new Set(C.map(f))];
    return { kinds: ["issued", "replay"].filter((k) => all.some((c) => c.kind === k)), days: uniq((c) => c.day).sort(), hazards: ["wind", "hail", "tornado"].filter((h) => C.some((c) => c.hazard === h)),
      regions: ((index && index.regions) || []).filter((r) => C.some((c) => c.region === r.id)) };
  }

  /* formatting (times to readers in ET) */
  const ET = "America/New_York";
  function fmtDay(iso) { return new Date(iso).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" }); }
  function fmtWindow(s, e) {
    const o = { timeZone: ET, weekday: "short", month: "short", day: "numeric", hour: "numeric" };
    return `${new Date(s).toLocaleString("en-US", o)} to ${new Date(e).toLocaleString("en-US", o)} ET`;
  }
  function fmtTime(iso) { return iso ? new Date(iso).toLocaleString("en-US", { timeZone: ET, month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }) : "—"; }
  function leadHours(published, start) { const h = (Date.parse(start) - Date.parse(published)) / 36e5; return isNum(h) ? h : null; }
  function pct(x, d) { if (!isNum(x)) return "—"; const v = x * 100; return (d != null ? v.toFixed(d) : v < 1 ? v.toFixed(2) : v < 10 ? v.toFixed(1) : v.toFixed(0)) + "%"; }
  function num(x, d = 3) { return isNum(x) ? x.toFixed(d) : "—"; }
  function signed(x, d = 3) { return isNum(x) ? (x > 0 ? "+" : x < 0 ? "−" : "") + Math.abs(x).toFixed(d) : "—"; }
  function ci(c, f = num) { return c ? `${f(c[0])} to ${f(c[1])}` : "—"; }
  function fmtRatio(r) { return r >= 10 ? r.toFixed(0) : r.toFixed(1); }
  function lowerFirst(s) { return s ? s[0].toLowerCase() + s.slice(1) : s; }

  /* the sensitivity line for a primary cohort (same region), if the engine published one */
  function sensitivity(index, cohort) { return cohort ? ((index && index.cohorts) || []).find((c) => c.sensitivity_of === cohort.base_id && c.region === cohort.region) || null : null; }
  /* the issued file the page may fetch: our own repository at a full commit, or (synthetic fixtures only) a feed-relative path */
  function forecastUrl(ref, { synthetic = false, which = "forecast" } = {}) {
    if (!ref) return null;
    const p = which === "grid" ? ref.grid_path : which === "mask" ? ref.mask_path : ref.repo_path, c = which === "grid" ? ref.grid_commit : which === "mask" ? ref.mask_commit : ref.commit;
    const local = which === "grid" ? ref.grid_local : which === "mask" ? ref.mask_local : ref.local;
    if (synthetic && local && /^[\w./-]+$/.test(local) && !local.includes("..")) return { rel: local };
    if (!/^[0-9a-f]{40}$/.test(c || "") || !/^[\w./-]+$/.test(p || "") || p.includes("..")) return null;
    return { abs: `https://raw.githubusercontent.com/WxMan33/forecast-ops/${c}/${p}` };
  }
  return { coverage, COVERAGE_DOMAINS, plainLabel, pairOf, headlineComparator, SIBLING, normalize, sensitivity, forecastUrl, REGION_LABEL, MIN_EVENT_DATES, LOW_SAMPLE_DATES, HAZARD, KIND, REPORTS, STATUS, scored, counts, aggregate, bootstrap, lean, skillVerdict, comparatorVerdict, finding,
    commonDates, onDates, week, latestValidDay, reportSummary, inWindow, select, options, fmtDay, fmtWindow, fmtTime, leadHours, pct, num, signed, ci };
});
