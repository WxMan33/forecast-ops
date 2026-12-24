# Snowmaking physics validation

For the science gate on forecast-ops #223 (comment 8041044228). Covers **computation** (does the number match the liquid-water wet-bulb definition gun charts use?) and a **field-validation plan**. Agreeing with a reference is not forecast skill. Only the field step below can show skill.

## Sources and assumptions

| Item | What the preview uses | Source / provenance | Status |
|---|---|---|---|
| Wet-bulb definition | Psychrometric wet bulb over **liquid water** at all temperatures (no ice below 32 °F), as gun charts use | `assets/snowmaking-core.js`: e = es(Tw) − 6.6×10⁻⁴(1 + 0.00115·Tw)·p·(T − Tw), Magnus 17.62 / 243.12 | Verified below against two independent definitions |
| Temperature, dew point | Same-hour 2 m values from each Blend source, °F | Open-Meteo hourly (instantaneous at the valid time); NWS grid; the BlendPath trace names each source | Units and hour axis checked |
| Relative humidity | From the source's own T and Td, Magnus 17.62 / 243.12 | `assets/blend-path.js` `rhOf`; the core inverts it with the same constants, so the round trip is exact | Checked |
| Surface pressure | Standard atmosphere at each source's grid elevation, or the model's own surface pressure if supplied. **Never sea level.** | BlendPath `pStd(elev)`; `elev` is Open-Meteo's reported elevation (the height its temperature is adjusted to) | Band disclosed per hour; see the findings |
| Blending | Each source's own wet bulb at the user's Blend temperature weights, renormalized over sources with both T and Td. Ensembles have no dew point and are left out. | BlendPath `wetBulbInputs`; retained weight and heavy dropouts are traced per hour | Covered by tests |
| Wind direction | Blend's own vector mean. A sector rule resolves only when the models agree (all within 45°, agreement ≥ 0.8); calm means no wind from any sector. | BlendPath `dirAgree`; core `zonePlan` | Covered by tests |
| Precipitation timing | Open-Meteo precipitation and snowfall at hour t are the totals for the **hour ending at t**; temperature is the value at t | Open-Meteo convention | See the findings |
| Water temperature, nozzles, nucleators, additives | **Not modelled.** No offset or window extension. Resorts enter their own observed limits. | Science gate (additive effect not modelled) | Test: water temperature never changes the wet bulb or the call |
| Start/stop limits | Demo profile 27 / 29 °F (fan), 25 / 27 °F (lance), labelled illustrative | `DEMO_PROFILE` | Operator-set in practice |

## Verification results (numerical agreement)

**Independent references.** `tools/snowmaking/wetbulb_indep.py` generates `tests/fixtures/snowmaking/wetbulb-indep.json`.
- **Saturation:** Murphy and Koop (2005) over liquid water (supercooled included), with a Buck (1981) enhancement factor. Neither the core nor the first fixture set uses it.
- **Thermodynamic:** isobaric wet bulb from a full enthalpy balance.
- **WMO psychrometer:** ventilated psychrometer, WMO-No. 8 (6.53×10⁻⁴(1 + 0.000944·Tw)).
- **Cross-checks only:** MetPy's adiabatic wet bulb (a different method) and Stull (2011), which is sea level only.

**Coverage.** 2,268 grid cases (10 to 45 °F, RH 20 to 100%) at 1013, 960, 900, 800, 700, **662.4 hPa (3,444 m, Berthoud Summit)** and 620 hPa. Plus 540 near-limit cases within 0.5 °F of 25, 27 and 29 °F, at 985 and 662.4 hPa.

| Comparison (core minus reference) | Plausible nights (15 to 40 °F, RH ≥ 30%) | Whole grid |
|---|---|---|
| vs thermodynamic wet bulb | max 0.18 °F, mean +0.06 °F | max 0.24 °F |
| vs WMO psychrometer | max 0.08 °F | max 0.10 °F |
| MetPy adiabatic vs thermodynamic | max 0.18 °F | |
| First fixture set (150 cases) vs thermodynamic | max 0.03 °F | |

- **Direction:** the core reads slightly warm of **both** references in most plausible cases. That is the cautious direction: it can delay a start, never bring one forward. The two references differ from each other by up to 0.11 °F on plausible nights.
- **Test tolerances** are the core's own measured offset plus a little headroom: 0.20 / 0.10 °F on plausible nights, 0.25 / 0.12 °F on the whole grid. They are not the spread between the two definitions.
- **Altitude does not degrade agreement.** The worst cases are the same at 620 hPa as at sea level.
- **Near the limits:** the core's call differs from the thermodynamic reference only when the reference is within the formulation gap of the limit (52 of 540 cases, all 0.05 °F from a limit). At 0.2 °F or more from a limit, the call always matches.
- **Wrong definitions are caught.** Computing saturation over ice below 32 °F, or using sea-level pressure in the psychrometer term, fails the test. Swapping Magnus 17.62 for 17.27 changes Tw by hundredths of a degree, well inside the gap between the two definitions, and is not flagged (an equivalent variant).
- **Edge cases tested** (`tests/snowmaking-physics.test.js`):
  - 3,444 m dry air: sea-level pressure would read 1.5 °F or more warm;
  - missing T, RH or pressure gives no value, never a default;
  - water temperature does not change the wet bulb or the call;
  - a heavily weighted model missing its dew point is absent that hour, flagged, and retained weight falls below half;
  - split wind does not resolve a sector rule;
  - calm has no direction;
  - pressure source and band are reported at altitude.

## Does pressure or model spread change the call? (real observations)

`tools/snowmaking/flip-obs.js` on hourly observations, Dec 1 to 23, 2026. These are observations, not forecasts. Each row counts hours whose call at a limit (Tw ≤ limit) changes.

| Perturbation | KCVG, 267 m (525 h; station pressure from the altimeter, 16 hPa below to 13 hPa above standard) | Berthoud Summit SNOTEL, 3,444 m (536 h) |
|---|---|---|
| Standard atmosphere instead of station pressure | ≤ 0.04 °F; 0 changed | (base) |
| ±30 hPa | ≤ 0.20 °F; 0 at 27 °F, 2 at 29 °F | ≤ 0.32 °F; 2 at 27 °F |
| Thermodynamic instead of core formula (computed with the wetbulb_indep.py solver; not produced by flip-obs.js) | ≤ 0.23 °F; 0 changed | ≤ 0.18 °F; 1 at 27 °F |
| **Sea-level pressure used by mistake** | ≤ 0.19 °F; 2 at 29 °F | **≤ 2.70 °F; 6 at 27 °F** |
| **Temperature ±1 °F at fixed RH (stand-in for model spread; dew point moves with it)** | **7 to 9 at 27 °F, 14 to 44 at 29 °F** | 2 to 3 at 27 °F |
| Temperature +2 °F | 14 at 27 °F, 23 at 29 °F | 7 at 27 °F |

**Conclusion.** Pressure choice and formulation change at most a few hours. Model spread of about 1 °F changes many more. So the calculation isn't the weak point; the forecast is. That's why each model's crossings, the spread and the retained weight are shown, and why hours within about 1 °F of a limit should read as marginal. At altitude, a sea-level pressure would be a real error (up to 2.7 °F), and the preview never uses one.

## Findings to act on

1. **RRFS has no wet bulb at CVG.** The native RRFS feed carries temperature, precipitation and snowfall but no dew point. RRFS is therefore left out of the wet bulb there, and the trace shows it as dropped. It is shown correctly, not hidden.
2. **RRFS pressure elsewhere is unverified.** At other points RRFS comes from Open-Meteo with height adjustment off (`elevation=nan`). Whether that response includes an elevation, which BlendPath needs for pressure, is unverified because Open-Meteo has rate-limited this machine since Dec 23. If it doesn't, RRFS drops out of the wet bulb the same way. Proposed fix (needs (1)): fall back to the point elevation the other sources report. The temperature error from that is far below the reported band.
3. **Precipitation timing.** Precipitation and snowfall at hour t cover the hour **ending** at t. The resort screen should treat them as the previous hour's when deciding whether an hour is dry.
4. **Pressure disclosure at altitude.** BlendPath's text gives "up to about 0.25 °F" for a 30 hPa error, measured up to 600 m. At 3,444 m it reaches 0.32 °F (observed). The per-hour band is computed correctly; the summary sentence should say the figure grows with altitude.

## Field-validation plan (forecast skill)

Keep three records separate, per the science gate: **weather suitability** (this forecast), **equipment limits** (the resort's gun and zone profile) and **observed production and quality**.

- **Truth, per resort and zone:** hourly time-matched wet bulb from an on-hill station at gun height, ventilated psychrometer or calibrated T/RH plus station pressure, with siting recorded. Where a resort has no station, use the nearest SNOTEL or ASOS, flagged as off-site.
- **Pairs:** the forecast issued before the decision time (for example 15:00 local for that night), the observed wet bulb at each hour, and each model's and the blend's crossings. Use no information from after the decision time.
- **Operations log:** gun logs (actual start and stop per zone, water flow and temperature, nucleator or additive mode), crew decisions and accepted quality. **No-run reasons are separate**: staff, water, power, wind, snow quality, trail closure, cost. A no-run for a non-weather reason is not a missed forecast.
- **Scores**, per lead time (tonight, tomorrow night):
  - wet-bulb bias and MAE;
  - start and stop timing error in minutes (median and 90th percentile);
  - hit, false and missed qualifying windows, defined by the resort's own limits and minimum run;
  - the same for each model and for the blend.
- **Strata:**
  - marginal nights (observed wet bulb within 2 °F of a limit for at least 3 hours) separately from clear-cut nights;
  - altitude bands (base, mid, upper zones; under 1,000 m, 1,000 to 2,500 m, above 2,500 m);
  - eastern and western resorts.
- **Independence:** count nights, not hours (hours within a night are correlated). Hold out whole weeks for checking any tuning, and keep a season-sealed holdout before proposing new defaults.
- **Sample size:** report counts with every number. Make no claim about a stratum until it has at least 30 independent nights. Show missing-data rates.
- **Additives:** only operator-approved matched runs, with and without the configuration, on comparable equipment and weather, recording wet bulb, water temperature and flow, wind, actual start and stop, accepted quality and yield where measured. No effect is modelled or shown until such runs exist for that resort.
- **Decision gate:** a default changes, or a production estimate is offered, only after independent-night validation in that stratum, with Brad's approval.
