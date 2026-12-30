'use strict';
/* The shared Model Blend path (assets/blend-path.js; forecast-ops #223, heads-up#76 8036986898). SYNTHETIC data only.
   1. Request parity: BlendPath.load sends exactly the Blend page's model, ensemble and NWS requests; an optional
      elevation is the only addition, and never on RRFS (native-cell rule).
   2. Recipe parity: BlendPath.recipe reproduces the Blend page's former W()/R() for every preset and stored profile.
   3. Read-only: nothing but the Blend page (write: true) changes saved weights.
   4. Blended temperature parity with the Blend page's hourly series (near and far hours, every preset).
   5. User weight changes reach the wet-bulb inputs; renormalization, mix changes and coverage ends are traced. */
const assert = require('node:assert/strict');
const C = require('../assets/ops-core.js');
const BP = require('../assets/blend-path.js');
const SPEC = C.config.blend, SOURCES = [...SPEC.extra, ...SPEC.models];

/* a store over a plain object that records writes */
function store(init = {}) { const m = Object.fromEntries(Object.entries(init).map(([k, v]) => [k, JSON.stringify(v)])), writes = [];
  return { writes, get(k, d) { return k in m ? JSON.parse(m[k]) : d; }, set(k, v) { writes.push(k); m[k] = JSON.stringify(v); } }; }
/* isobaric wet bulb over water (as tests/fixtures/snowmaking), only to exercise the path */
const es = (c) => 6.112 * Math.exp(17.62 * c / (c + 243.12));
function wetBulbF(tF, rh, p) { if (![tF, rh, p].every((x) => typeof x === 'number' && isFinite(x)) || rh <= 0) return null;
  const t = (tF - 32) * 5 / 9, e = Math.min(rh, 100) / 100 * es(t); let lo = -60, hi = t;
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (es(m) - 6.6e-4 * (1 + 0.00115 * m) * p * (t - m) - e > 0) hi = m; else lo = m; }
  return ((lo + hi) / 2) * 9 / 5 + 32; }

(async () => {
  /* ---- 1. request parity ---- */
  const urls = [];
  globalThis.fetch = async (u) => { urls.push(String(u)); return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ hourly: { time: [] }, timezone: 'UTC', utc_offset_seconds: 0 }) }; };
  const D = require('../assets/ops-data.js');
  const O = { Core: C, Data: D };
  const PN = { lat: 39.1472, lon: -84.8873 };
  urls.length = 0;
  await Promise.all([D.loadModels(SPEC, { ...PN, days: 7 }), D.loadNWS(PN).catch(() => null), D.loadEnsemble(C.config.blendEns, { ...PN, days: 7 }).catch(() => null)]);
  const before = urls.slice().sort(); urls.length = 0;
  await BP.load(O, { ...PN, days: 7 });
  const viaPath = urls.slice().sort();
  assert.deepEqual(viaPath, before, 'BlendPath.load sends exactly the Blend page requests');
  assert.ok(before.some((u) => /models=ecmwf_ifs025\b/.test(u)) && before.some((u) => /ensemble-api|ensemble/.test(u)), 'models and ensembles were requested');
  urls.length = 0;
  await BP.load(O, { ...PN, days: 7, elevation: 305 });
  const withElev = urls.slice();
  const om = withElev.filter((u) => /open-meteo\.com/.test(u) && !/models=ncep_rrfs/.test(u));
  assert.ok(om.length && om.every((u) => /[?&]elevation=305(&|$)/.test(u)), 'elevation reaches every Open-Meteo request');
  assert.ok(withElev.filter((u) => /models=ncep_rrfs/.test(u)).every((u) => /elevation=nan/.test(u)), 'RRFS keeps its native cell (elevation=nan)');
  const strip = (u) => u.replace(/&elevation=305/, '');
  assert.deepEqual(withElev.map(strip).sort(), before, 'elevation is the only change');

  /* ---- 2. recipe parity with the former blend.js W()/R() ---- */
  const oldWR = (preset, wp, custom) => ({ ws: preset === 'custom' ? C.blend.scopedWeights(wp).ws : C.blend.presetWeights(preset, SPEC, custom),
    rules: preset === 'custom' ? C.blend.scopedWeights(wp).rules : C.blend.presetRules(preset) });
  const custom = C.blend.defaultProfiles(SOURCES);
  custom.near.ecmwf_ifs025 = { on: true, w: 2.5 }; custom.far.gfs_hrrr = { on: false, w: 1.5 };
  for (const preset of ['preferred', 'near48', 'custom', 'equal', 'nbm']) for (const prof of [null, custom]) {
    const s = store({ ops_blend_cfg_v: 3, ops_blend_preset: preset, ...(prof ? { ops_blend_period_weights_v1: prof } : {}) });
    const r = BP.recipe(s, C);
    const wp = BP.profiles(store({ ops_blend_cfg_v: 3, ops_blend_preset: preset, ...(prof ? { ops_blend_period_weights_v1: prof } : {}) }), SOURCES, SPEC, C);
    const o = oldWR(preset, wp, {});
    assert.equal(r.preset, preset); assert.deepEqual(r.ws, o.ws, `weights match for ${preset}`); assert.deepEqual(r.rules, o.rules, `rules match for ${preset}`);
    assert.deepEqual(s.writes, [], `recipe(${preset}) never writes saved settings`);
  }
  /* first visit: same profiles as the Blend page built; only write:true saves them */
  const fresh = store({ ops_blend_cfg_v: 3, ops_blend_preset: 'near48' });
  const p1 = BP.profiles(fresh, SOURCES, SPEC, C);
  assert.deepEqual(fresh.writes, [], 'profiles() is read-only by default');
  assert.equal(p1.near.gfs_hrrr.w, C.blend.PREFERRED.weights.gfs_hrrr * 3, 'near48 first visit: HRRR near weight x3, as the Blend page');
  BP.profiles(fresh, SOURCES, SPEC, C, { write: true });
  assert.deepEqual(fresh.writes, ['ops_blend_period_weights_v1'], 'only the Blend page (write: true) saves first-visit profiles');
  /* old settings version: the effective preset without migrating */
  const old = store({ ops_blend_cfg_v: 2, ops_blend_preset: 'equal' });
  assert.equal(BP.preset(old, C), 'near48'); assert.deepEqual(old.writes, []);

  /* ---- 3-5. synthetic data: blended temperature parity, weights, trace ---- */
  const t0 = Date.parse('2026-12-24T23:00:00Z'), H = 3600e3, n = 96, ms = Array.from({ length: n }, (_, i) => t0 + i * H);
  const wave = (base, amp, ph) => ms.map((_, i) => +(base + amp * Math.sin((i + ph) / 24 * 2 * Math.PI)).toFixed(2));
  const mk = (T, Td, elev = 300) => ({ h: { temperature_2m: T, dew_point_2m: Td }, elev });
  const data = { ms, tz: 'America/New_York', viewedAt: t0, models: {
    ecmwf_ifs025: mk(wave(29, 4, 0), wave(24, 3, 0)), gfs_seamless: mk(wave(31, 5, 3), wave(25, 3, 3)), ncep_nbm_conus: mk(wave(30, 4, 1), wave(24, 3, 1)),
    gfs_hrrr: mk(wave(28, 4, -2).map((v, i) => (i < 48 ? v : null)), wave(23, 3, -2).map((v, i) => (i < 48 ? v : null))),
    ecmwf_aifs025_single: mk(wave(30, 3, 2), wave(25, 2, 2)),
    ncep_rrfs_conus: mk(wave(29, 4, -1).map((v, i) => (i < 60 ? v : null)), wave(24, 3, -1).map((v, i) => (i < 60 ? v : null))),
    ecmwf_ens: { kind: 'ens', h: { temperature_2m: wave(30, 3, 1) }, members: [] },
    nws: { kind: 'nws', h: { temperature_2m: wave(30, 4, 0), dew_point_2m: wave(24, 3, 0) }, iv: {} } } };
  /* the Blend page's own hourly temperature: O.blendSeries over active sources with C.blend.hourWeight */
  const pageSeries = (r, v) => { const ws = BP.present(r, data), act = SOURCES.filter((m) => C.blend.w(ws, r.rules, m.id, v) > 0 && data.models[m.id] && C.stats.hasData(data.models[m.id].h[v]));
    return C.stats.blendSeries(act.map((m) => ({ w: (i) => C.blend.hourWeight(data, ws, r.rules, m.id, v, i), data: data.models[m.id].h[v] })), n).mean; };
  for (const preset of ['preferred', 'near48', 'custom', 'equal']) {
    const r = BP.recipe(store({ ops_blend_cfg_v: 3, ops_blend_preset: preset, ops_blend_period_weights_v1: custom }), C);
    const out = BP.wetBulbInputs(data, r, { wetBulbF, C, now: t0 });
    const ref = pageSeries(r, 'temperature_2m'), refD = pageSeries(r, 'dew_point_2m');
    ref.forEach((v, i) => assert.ok(v == null ? out.blended.T[i] == null : Math.abs(out.blended.T[i] - v) < 1e-9, `${preset}: blended T hour ${i} equals the Blend page`));
    refD.forEach((v, i) => assert.ok(v == null ? out.blended.Td[i] == null : Math.abs(out.blended.Td[i] - v) < 1e-9, `${preset}: blended Td hour ${i} equals the Blend page`));
    assert.equal(out.trace.recipe.id, r.id); assert.equal(out.trace.recipe.preset, preset);
  }
  const base = BP.recipe(store({ ops_blend_cfg_v: 3, ops_blend_preset: 'custom', ops_blend_period_weights_v1: custom }), C);
  const a = BP.wetBulbInputs(data, base, { wetBulbF, C, now: t0 });
  /* per-source wet bulb from the source's own same-hour pair; the ensembles have no dew point and stay out */
  assert.ok(a.sources.ecmwf_ifs025.Tw.every((x, i) => Math.abs(x - wetBulbF(data.models.ecmwf_ifs025.h.temperature_2m[i], BP.rhOf(data.models.ecmwf_ifs025.h.temperature_2m[i], data.models.ecmwf_ifs025.h.dew_point_2m[i]), BP.pStd(300))) < 1e-9), 'per-source wet bulb from its own same-hour pair');
  assert.ok(a.trace.noDewPoint.includes('ecmwf_ens') && a.sources.ecmwf_ens.Tw.every((x) => x == null), 'ensembles without dew point never enter the wet bulb, and the trace names them');
  assert.ok(a.trace.hours.every((h) => !('ecmwf_ens' in h.weights)), 'no hour weights the ensemble in the wet bulb');
  /* ops-data hands back an aligned all-null array for a field the model lacks: still "no dew point" (ws3, RRFS native) */
  { const keep = data.models.ecmwf_ens.h.dew_point_2m; data.models.ecmwf_ens.h.dew_point_2m = ms.map(() => null);
    const z = BP.wetBulbInputs(data, base, { wetBulbF, C, now: t0 });
    assert.ok(z.trace.noDewPoint.includes('ecmwf_ens') && !z.sources.ecmwf_ens.hasDewPoint && z.trace.coverageEnds.ecmwf_ens.hasDewPoint === false, 'an all-null dew point array counts as no dew point');
    assert.ok(!z.trace.noDewPoint.includes('ecmwf_ifs025'), 'a source with dew point values is not named');
    data.models.ecmwf_ens.h.dew_point_2m = keep; }
  assert.ok(a.trace.hours.every((h) => Object.keys(h.weights).length === 0 || Math.abs(Object.values(h.weights).reduce((s, x) => s + x, 0) - 1) < 1e-3), 'per-hour wet-bulb weights renormalize to 1');
  assert.ok(a.trace.hours.every((h) => h.mixedBlendPair), 'the Blend page pair is flagged mixed (ensemble temperature without dew point)');
  /* HRRR ends at hour 48 and RRFS at 60: dropped, renormalized, a mix change, coverage ends */
  const h50 = a.trace.hours[50], h70 = a.trace.hours[70];
  assert.ok(!('gfs_hrrr' in h50.weights) && h50.dropped.includes('gfs_hrrr') === (C.blend.hourWeight(data, BP.present(base, data), base.rules, 'gfs_hrrr', 'temperature_2m', 50) > 0), 'after HRRR ends it is out of the hour (dropped only if still weighted)');
  assert.ok(h70.dropped.includes('ncep_rrfs_conus') && h70.renormalized, 'RRFS past its coverage: dropped and the rest renormalized');
  assert.ok(a.trace.mixChanges.some((c) => c.from.includes('ncep_rrfs_conus') && !c.to.includes('ncep_rrfs_conus') && c.ms === ms[60]), 'the source-mix change is traced at the hour RRFS ends');
  assert.equal(a.trace.coverageEnds.gfs_hrrr.lastPairHour, ms[47]); assert.equal(a.trace.coverageEnds.ncep_rrfs_conus.lastPairHour, ms[59]);
  /* a user weight change reaches the wet bulb */
  const heavier = JSON.parse(JSON.stringify(custom)); for (const sc of ['near', 'nearTemp', 'far']) heavier[sc].gfs_seamless = { on: true, w: 20 };
  const s2 = store({ ops_blend_cfg_v: 3, ops_blend_preset: 'custom', ops_blend_period_weights_v1: heavier });
  const b = BP.wetBulbInputs(data, BP.recipe(s2, C), { wetBulbF, C, now: t0 });
  const gfsShare = (o, i) => o.trace.hours[i].weights.gfs_seamless || 0;
  assert.ok(gfsShare(b, 10) > gfsShare(a, 10) + 0.3 && gfsShare(b, 80) > gfsShare(a, 80) + 0.3, 'raising GFS in the saved Blend weights raises its wet-bulb share, near and far');
  const moved = a.blended.Tw.map((x, i) => Math.abs(b.blended.Tw[i] - x)), gfsAbove = ms.map((_, i) => a.sources.gfs_seamless.Tw[i] - a.blended.Tw[i]);
  assert.ok(moved.some((d) => d > 0.3) && moved.every((d, i) => d < 1e-9 || Math.sign(b.blended.Tw[i] - a.blended.Tw[i]) === Math.sign(gfsAbove[i])), 'the blended wet bulb moves toward GFS');
  assert.deepEqual(s2.writes, [], 'reading the recipe for the wet bulb never writes the saved weights');
  /* the far window uses the far profile: GFS off in far only drops it after 48 h */
  const farOff = JSON.parse(JSON.stringify(custom)); farOff.far.gfs_seamless = { on: false, w: 0.5 };
  const c3 = BP.wetBulbInputs(data, BP.recipe(store({ ops_blend_cfg_v: 3, ops_blend_preset: 'custom', ops_blend_period_weights_v1: farOff }), C), { wetBulbF, C, now: t0 });
  assert.ok(gfsShare(c3, 10) > 0 && gfsShare(c3, 80) === 0, 'near and far profiles apply by lead, as on the Blend page');
  /* hour view for the resort screen: Blend's own wind/precip, nulls kept, absent sources absent */
  data.models.ecmwf_ifs025.h.wind_speed_10m = wave(8, 3, 0); data.models.gfs_seamless.h.wind_speed_10m = wave(12, 3, 0);
  data.models.ecmwf_ifs025.h.precipitation = ms.map(() => 0); data.models.gfs_seamless.h.precipitation = ms.map((_, i) => (i === 5 ? null : 0.02));
  const hv = BP.wetBulbInputs(data, base, { wetBulbF, C, now: t0, cycles: { gfs_seamless: { lastRunInit: '2026-12-24T18:00:00.000Z' } } });
  const pw = pageSeries(base, 'wind_speed_10m');
  assert.ok(hv.hours.every((h, i) => (pw[i] == null ? h.blend.windMph == null : Math.abs(h.blend.windMph - pw[i]) < 1e-9)), 'hour view: blended wind equals the Blend page');
  assert.ok(hv.hours[50].sources.gfs_hrrr === undefined && hv.hours[10].sources.gfs_hrrr.wbF != null, 'hour view: a source without its pair that hour is absent, not zero');
  assert.equal(hv.hours[5].sources.gfs_seamless.precipIn, null, 'hour view: a missing value stays null, never 0');
  assert.ok(hv.hours.every((h) => h.blend.rainIn === null) && /no separate rain field/.test(hv.trace.rain), 'hour view: no rain field in Blend, said so');
  assert.equal(hv.trace.cycles.gfs_seamless, '2026-12-24T18:00:00.000Z'); assert.equal(hv.trace.recipeId, base.id);
  assert.ok(hv.trace.segments.length >= 2 && hv.trace.segments[0].from === ms[0] && hv.trace.segments.at(-1).to === ms[n - 1], 'weight segments cover the forecast');
  /* threshold crossings: interpolated start/stop per source, gaps never bridged, earliest and latest start */
  const toy = { ms: [0, 1, 2, 3, 4, 5, 6].map((k) => t0 + k * H), sources: {
    a: { Tw: [30, 28, 26, 26, 29, 29, 29] }, b: { Tw: [32, 31, 30, 27, 26, null, 26] }, c: { Tw: [31, 31, 31, 31, 31, 31, 31] }, e: { Tw: [null, null, null, null, null, null, null] } },
    blended: { Tw: [31, 29.5, 28, 26.5, 27.5, 29, 28] } };
  const x = BP.crossings(toy, { startF: 27, stopF: 28 });
  assert.deepEqual(x.bySource.a.map((c) => c.kind), ['start', 'stop']);
  assert.equal(x.bySource.a[0].t, t0 + 1.5 * H, 'start interpolated: 28 -> 26 crosses 27 halfway');
  assert.equal(x.bySource.a[1].t, t0 + 3 * H + Math.round(2 * H / 3), 'stop interpolated: 26 -> 29 passes 28 two thirds of the way');
  assert.deepEqual(x.bySource.b.map((c) => c.kind), ['start', 'gap', 'start'], 'a missing hour ends the run and is never bridged');
  assert.ok(!('e' in x.bySource) && x.firstStart.noStart.includes('c'), 'no data is not "no start"; a source that never qualifies is listed');
  assert.deepEqual([x.firstStart.earliest.id, x.firstStart.latest.id], ['a', 'b'], 'earliest and latest first start by source');
  assert.throws(() => BP.crossings(toy, {}), /startF/);
  /* retained weight, eligible sources and heavy-dropout flags (ChatGPT science review, heads-up#76 8038592728) */
  const sh = (id, i) => C.blend.hourWeight(data, BP.present(base, data), base.rules, id, 'temperature_2m', i);
  for (const i of [10, 50, 70]) {
    const h = a.trace.hours[i], cfg = SOURCES.map((m) => m.id).filter((id) => sh(id, i) > 0), wAll = cfg.reduce((x, id) => x + sh(id, i), 0);
    const kept = h.eligible.reduce((x, id) => x + sh(id, i), 0);
    assert.ok(Math.abs(h.retainedWeight - kept / wAll) < 1e-4, `hour ${i}: retained weight = eligible weight / configured weight`);
    assert.deepEqual(h.heavyDropped, cfg.filter((id) => !h.eligible.includes(id) && sh(id, i) / wAll >= BP.HEAVY_SHARE), `hour ${i}: heavy dropouts by share`);
  }
  assert.ok(a.trace.hours[10].retainedWeight < 1 && a.trace.hours[10].dropped.includes('ecmwf_ens'), 'the ensemble temperature weight is not retained in the wet bulb');
  /* make one heavily weighted source lose its dew point for six hours: flagged, renormalized, traced */
  const heavyProf = JSON.parse(JSON.stringify(custom)); for (const sc of ['near', 'nearTemp', 'far']) heavyProf[sc].ecmwf_ifs025 = { on: true, w: 30 };
  const hr = BP.recipe(store({ ops_blend_cfg_v: 3, ops_blend_preset: 'custom', ops_blend_period_weights_v1: heavyProf }), C);
  const savedTd = data.models.ecmwf_ifs025.h.dew_point_2m; data.models.ecmwf_ifs025.h.dew_point_2m = savedTd.map((v, i) => (i >= 20 && i < 26 ? null : v));
  const hd = BP.wetBulbInputs(data, hr, { wetBulbF, C, now: t0 });
  data.models.ecmwf_ifs025.h.dew_point_2m = savedTd;
  assert.ok(hd.trace.hours.slice(20, 26).every((h) => h.heavyDrop && h.heavyDropped.includes('ecmwf_ifs025') && h.retainedWeight < 0.5), 'a heavily weighted source without its pair is flagged and retained weight falls');
  assert.ok(!hd.trace.hours[19].heavyDrop && !hd.trace.hours[26].heavyDrop && hd.trace.heavyDrops.length === 6, 'flag only for those hours; trace lists them');
  assert.ok(hd.hours[22].blend.heavyDrop && hd.hours[22].sources.ecmwf_ifs025 === undefined, 'hour view carries the flag; the source is absent that hour');
  /* pressure: sensitivity near the start/stop cutoffs, standard atmosphere vs a model's own surface pressure */
  /* measured sensitivity by elevation must match the disclosed table to rounding (neither under- nor overstated) */
  { let lo = 0;
    for (const row of BP.PRESSURE_SENSITIVITY) { let dry = 0, moist = 0;
      for (const z of [lo, (lo + row.upToM) / 2, row.upToM]) { const ps = BP.pStd(z);
        for (let t = 15; t <= 45; t += 0.5) for (let rh = 10; rh <= 100; rh += 5) { const w0 = wetBulbF(t, rh, ps); if (w0 < 22 || w0 > 30) continue;
          const d = Math.max(Math.abs(wetBulbF(t, rh, ps + 30) - w0), Math.abs(wetBulbF(t, rh, ps - 30) - w0)); if (rh >= 50) moist = Math.max(moist, d); else dry = Math.max(dry, d); } }
      assert.ok(dry <= row.dryF + 0.005 && dry > row.dryF - 0.015, `up to ${row.upToM} m dry: measured ${dry.toFixed(3)} vs disclosed ${row.dryF}`);
      assert.ok(moist <= row.moistF + 0.005 && moist > row.moistF - 0.015, `up to ${row.upToM} m moist: measured ${moist.toFixed(3)} vs disclosed ${row.moistF}`);
      lo = row.upToM; } }
  assert.ok(/30 hPa/.test(BP.PRESSURE_METHOD) && /0\.27 °F/.test(BP.PRESSURE_METHOD) && /0\.43 °F/.test(BP.PRESSURE_METHOD) && !/under 0\.1/.test(BP.PRESSURE_METHOD), 'disclosure states the measured figures, including altitude');
  const pTest = BP.pStd(300) + 30, savedSP = data.models.gfs_seamless.h.surface_pressure;
  data.models.gfs_seamless.h.surface_pressure = ms.map(() => pTest);
  const pa = BP.wetBulbInputs(data, base, { wetBulbF, C, now: t0 });
  delete data.models.gfs_seamless.h.surface_pressure; if (savedSP) data.models.gfs_seamless.h.surface_pressure = savedSP;
  const i0 = 12, gS = a.hours[i0].sources.gfs_seamless, gA = pa.hours[i0].sources.gfs_seamless;
  assert.equal(gA.pressureSource, 'model'); assert.equal(gS.pressureSource, 'standard'); assert.equal(gA.pressureHpa, pTest);
  assert.ok(Math.abs(gA.wbF - gS.wbF) > 0 && Math.abs(gA.wbF - gS.wbF) <= gS.wbPressureBandF + 1e-9, 'a model surface pressure 30 hPa off moves Tw within the reported band');
  assert.ok(a.hours.every((h) => h.blend.wbF == null || (h.blend.wbPressureBandF > 0 && h.blend.wbPressureBandF < 0.3)), 'every hour reports a pressure band');
  { const T = data.models.gfs_seamless.h.temperature_2m[i0], rh = BP.rhOf(T, data.models.gfs_seamless.h.dew_point_2m[i0]), p0 = BP.pStd(300), w0 = wetBulbF(T, rh, p0);
    const exact = Math.max(Math.abs(wetBulbF(T, rh, p0 + 30) - w0), Math.abs(wetBulbF(T, rh, p0 - 30) - w0));
    assert.ok(Math.abs(gS.wbPressureBandF - exact) < 1e-3, 'per-source band = larger wet-bulb change for +/-30 hPa');
    const h = a.hours[i0], wsum = Object.entries(a.trace.hours[i0].weights).reduce((x, [id, w]) => x + w * a.hours[i0].sources[id].wbPressureBandF, 0);
    assert.ok(Math.abs(h.blend.wbPressureBandF - wsum) < 2e-3, 'blended band = weighted mean of source bands'); }
  /* wind direction: Blend's own vector mean at the hour's wind weights; per-source raw direction; nulls kept */
  const dirs = { ecmwf_ifs025: 350, gfs_seamless: 10, ncep_nbm_conus: 20, gfs_hrrr: 340, ecmwf_aifs025_single: 0, ncep_rrfs_conus: 5 };
  for (const [id, d] of Object.entries(dirs)) { data.models[id].h.wind_direction_10m = ms.map((_, i) => (id === 'ncep_nbm_conus' && i === 7 ? null : d)); data.models[id].h.wind_speed_10m = ms.map(() => 10); }
  const wd = BP.wetBulbInputs(data, base, { wetBulbF, C, now: t0 });
  const exp = C.blend.windDirection(data, SOURCES.map((m) => m.id).filter((id) => data.models[id]), (id) => C.blend.hourWeight(data, BP.present(base, data), base.rules, id, 'wind_speed_10m', 3), [3]);
  assert.equal(wd.hours[3].blend.dirDeg, Math.round(exp.deg)); assert.ok(wd.hours[3].blend.dirDeg <= 15 || wd.hours[3].blend.dirDeg >= 345, 'north winds average near north, never near 180');
  assert.equal(wd.hours[3].sources.ecmwf_ifs025.dirDeg, 350); assert.equal(wd.hours[7].sources.ncep_nbm_conus.dirDeg, null, 'missing direction stays null');
  assert.ok(wd.hours[3].blend.dirAgree && wd.hours[3].blend.dirSpreadDeg <= 25 && wd.hours[3].blend.dirAgreement > 0.95, 'winds 340-20 agree');
  data.models.gfs_seamless.h.wind_direction_10m = ms.map(() => 200); data.models.ncep_nbm_conus.h.wind_direction_10m = ms.map(() => 220);
  const dis = BP.wetBulbInputs(data, base, { wetBulbF, C, now: t0 }).hours[3].blend;
  assert.ok(dis.dirDeg != null && !dis.dirAgree && dis.dirSpreadDeg > 90, 'sources split north vs south-southwest: a direction exists but they do not agree');
  { const one = (a, b) => { data.models.gfs_seamless.h.wind_direction_10m = ms.map(() => a); data.models.ncep_nbm_conus.h.wind_direction_10m = ms.map(() => b); return BP.wetBulbInputs(data, base, { wetBulbF, C, now: t0 }).hours[3].blend; };
    const out1 = one(65, 20); assert.ok(out1.dirAgreement >= 0.8 && out1.dirSpreadDeg > 45 && !out1.dirAgree, 'one source more than an octant off: no agreement even with a high vector agreement');
    { const split = { ecmwf_ifs025: 318, gfs_seamless: 42, ncep_nbm_conus: 318, gfs_hrrr: 42, ecmwf_aifs025_single: 318, ncep_rrfs_conus: 42 };
      for (const [id, d] of Object.entries(split)) data.models[id].h.wind_direction_10m = ms.map(() => d);
      const sp = BP.wetBulbInputs(data, base, { wetBulbF, C, now: t0 }).hours[3].blend;
      assert.ok(sp.dirSpreadDeg <= 45 && sp.dirAgreement < 0.8 && !sp.dirAgree, `two camps within an octant of the mean but 84 degrees apart: no agreement (spread ${sp.dirSpreadDeg}, agreement ${sp.dirAgreement})`);
      for (const [id, d] of Object.entries(dirs)) data.models[id].h.wind_direction_10m = ms.map(() => d); }
    const in1 = one(30, 20); assert.ok(in1.dirSpreadDeg <= 45 && in1.dirAgreement >= 0.8 && in1.dirAgree, 'all within an octant: agree'); }
  for (const [id, d] of Object.entries(dirs)) data.models[id].h.wind_direction_10m = ms.map(() => d);
  for (const id of Object.keys(dirs)) data.models[id].h.wind_speed_10m = ms.map(() => 0);
  const calm = BP.wetBulbInputs(data, base, { wetBulbF, C, now: t0 }).hours[3].blend;
  assert.ok(calm.dirDeg === null && calm.dirCalm, 'calm has no direction');
  /* elevation fallback (physics validation finding 2): a source without its own elevation uses the point elevation the
     others report (median), so it keeps its wet bulb; the trace names it; a caller value wins */
  { const savedE = data.models.ncep_rrfs_conus.elev; data.models.ncep_rrfs_conus.elev = null;
    const fb = BP.wetBulbInputs(data, base, { wetBulbF, C, now: t0 });
    assert.ok(fb.hours[10].sources.ncep_rrfs_conus && fb.hours[10].sources.ncep_rrfs_conus.wbF != null, 'RRFS without an elevation keeps its wet bulb');
    assert.equal(fb.sources.ncep_rrfs_conus.elevationSource, "point (other sources' median)"); assert.equal(fb.sources.gfs_seamless.elevationSource, 'own');
    assert.equal(fb.trace.pointElevationM, 300); assert.deepEqual(fb.trace.elevationFallback.slice().sort(), ['ecmwf_ens', 'ncep_rrfs_conus', 'nws']);
    assert.ok(fb.hours[10].sources.nws && fb.hours[10].sources.nws.wbF != null && fb.sources.nws.elevationSource !== 'own', 'NWS (no elevation in Blend data) now has a wet bulb from the point elevation');
    assert.equal(fb.sources.ncep_rrfs_conus.pressureHpa, BP.pStd(300));
    const given = BP.wetBulbInputs(data, base, { wetBulbF, C, now: t0, fallbackElevation: 450 });
    assert.equal(given.sources.ncep_rrfs_conus.pressureHpa, BP.pStd(450)); assert.equal(given.sources.gfs_seamless.pressureHpa, BP.pStd(300), 'a caller elevation fills gaps only');
    for (const id of Object.keys(data.models)) if (data.models[id].elev != null) data.models[id]._e = data.models[id].elev, data.models[id].elev = null;
    const none = BP.wetBulbInputs(data, base, { wetBulbF, C, now: t0 });
    assert.ok(none.hours.every((h) => h.blend.wbF == null) && none.trace.pointElevationM === null, 'no elevation anywhere: no wet bulb, never a sea-level default');
    for (const id of Object.keys(data.models)) if ('_e' in data.models[id]) data.models[id].elev = data.models[id]._e, delete data.models[id]._e;
    /* median, not min or max: three different elevations among the sources that have one */
    { const keep = {}; for (const id of Object.keys(data.models)) keep[id] = data.models[id].elev;
      for (const id of Object.keys(data.models)) data.models[id].elev = null;
      data.models.ecmwf_ifs025.elev = 200; data.models.gfs_seamless.elev = 350; data.models.ncep_nbm_conus.elev = 900;
      const med = BP.wetBulbInputs(data, base, { wetBulbF, C, now: t0 });
      assert.equal(med.trace.pointElevationM, 350, 'point elevation is the median of 200, 350 and 900 m');
      data.models.gfs_hrrr.elev = 500;
      assert.equal(BP.wetBulbInputs(data, base, { wetBulbF, C, now: t0 }).trace.pointElevationM, 425, 'even count: mean of the middle two (350, 500)');
      for (const id of Object.keys(data.models)) data.models[id].elev = keep[id]; }
    data.models.ncep_rrfs_conus.elev = savedE; }
  /* ---- count once (heads-up#76 8070348525): GFS repeating HRRR adds no wet-bulb weight at those hours ---- */
  { const F = ['temperature_2m', 'dew_point_2m', 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m'];
    const hr = Object.fromEntries(F.map((v, k) => [v, wave(28 + k, 4, -2).map((x, i) => (i < 46 ? x : null))]));
    const gf = Object.fromEntries(F.map((v, k) => [v, wave(28 + k, 4, -2).map((x, i) => (i < 42 ? x : x + 3))]));
    const D2 = { ms, tz: data.tz, viewedAt: t0, models: { gfs_hrrr: { h: hr, elev: 300 }, gfs_seamless: { h: gf, elev: 300 }, ecmwf_ifs025: mk(wave(29, 4, 0), wave(24, 3, 0)) } };
    D2.models.ecmwf_ifs025.h.wind_speed_10m = ms.map(() => 8); D2.models.ecmwf_ifs025.h.wind_direction_10m = ms.map(() => 200);
    C.blend.addSources(D2, null, null);
    const r = BP.recipe(store({ ops_blend_cfg_v: 3, ops_blend_preset: 'preferred' }), C), o2 = BP.wetBulbInputs(D2, r, { wetBulbF, C, now: t0 });
    const w = (i, id) => o2.trace.hours[i].weights[id] || 0;
    assert.ok([0, 20, 41].every((i) => w(i, 'gfs_seamless') === 0 && w(i, 'gfs_hrrr') > 0), 'count once: GFS has no wet-bulb weight where it repeats HRRR');
    assert.ok([42, 43, 50].every((i) => w(i, 'gfs_seamless') > 0), 'count once: GFS keeps its weight where it differs and after HRRR ends');
    const T = (i) => (1.5 * hr.temperature_2m[i] + 1.25 * D2.models.ecmwf_ifs025.h.temperature_2m[i]) / 2.75;
    assert.ok(Math.abs(o2.blended.T[10] - T(10)) < 1e-9, 'count once: blended temperature renormalizes over HRRR and IFS at a duplicate hour');
    assert.equal(o2.sources.gfs_seamless.Tw[10] == null, true, 'count once: GFS adds no blended wet bulb at a duplicate hour');
    const g = o2.sources.gfs_seamless;
    assert.ok(g.countedOnce[10] && !g.countedOnce[42] && g.sameAs === 'gfs_hrrr', 'count once: duplicate hours marked, with the source it repeats');
    assert.ok(Math.abs(g.own.Tw[10] - o2.sources.gfs_hrrr.Tw[10]) < 1e-9 && g.own.T[10] === hr.temperature_2m[10], 'count once: its own wet bulb is kept for the per-source rows (same as HRRR), not blank');
    const h10 = o2.trace.hours[10];
    assert.ok(h10.countedOnce.includes('gfs_seamless') && !h10.dropped.includes('gfs_seamless') && !h10.renormalized && !h10.heavyDrop, 'count once: not reported as dropped or renormalized');
    assert.ok(o2.trace.hours[43].countedOnce.length === 0, 'count once: no marker where GFS differs');
    const r10 = o2.hours[10].sources.gfs_seamless, r43 = o2.hours[43].sources.gfs_seamless;
    assert.ok(r10 && r10.countedOnce === true && r10.sameAs === 'gfs_hrrr' && Math.abs(r10.wbF - o2.hours[10].sources.gfs_hrrr.wbF) < 1e-9 && r10.windMph === hr.wind_speed_10m[10], 'count once: the hourly per-source row is present, marked, with its delivered values');
    assert.ok(r43 && !r43.countedOnce, 'count once: an ordinary row where GFS differs'); }
  console.log(`ok - blend path: request parity (${before.length} requests; elevation only on non-RRFS), recipe parity for 5 presets, read-only, blended T/Td parity, weight changes, renormalization and coverage traced`);
})().catch((e) => { console.error(e); process.exit(1); });
