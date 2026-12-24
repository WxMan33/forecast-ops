# Snowmaking Outlook: wet-bulb inputs and validation (forecast-ops #223)

Prototype. Nothing here is a production forecast.

## Wet bulb
- **Definition:** isobaric wet bulb over liquid water, from same-hour 2 m temperature, relative humidity and **surface pressure** (not sea-level pressure). Below 32 °F it still uses saturation over water, as snowmaking charts do.
- **Reference:** `tests/fixtures/snowmaking/wetbulb-ref.json`, built offline by `tools/snowmaking/wetbulb_ref.py`. It has 150 cases (14–40 °F, 20–100% RH, 960–1013 hPa) and 5 edge cases.
  - MetPy's adiabatic wet bulb agrees within 0.18 °F.
  - Stull (2011) reproduces its paper's example, but is up to 2.4 °F off in cold, dry air. Don't use it.
- **Test:** `tests/snowmaking-wetbulb.test.js` checks `wetBulbF` from `assets/snowmaking-core.js`:
  - within 0.3 °F of every reference case;
  - null for any missing input or RH 0;
  - never above the air temperature;
  - rising with humidity.
- **Pressure matters little:** 960 vs 1013 hPa moves the wet bulb by under 0.1 °F at 30 °F and 60%. Missing pressure still means unavailable rather than a guessed value, so the method stays stated.
- **Provenance:** store it per hour as `{ method, model, run, tempF, rh, pressureHpa, gridElevation_m }`.

## Sites and grid points
`tests/fixtures/snowmaking/sites.json` lists the public demo points and their nearby ASOS stations.
- **Pending:** each model's grid-cell elevation (Open-Meteo with `elevation=nan`) against the downscaled elevation. That shows whether base and upper zones share one grid point. Fetch it once the Open-Meteo quota resets.

## Scoring plan (before any operational claim)
1. **Observed wet bulb:** compute it hourly from the ASOS temperature, dew point and station pressure, using the same function.
   - Perfect North: KCVG (22 km, similar elevation) is primary. KLUK is the valley floor, so expect a cold/fog bias.
   - Snow Trails: KMFD (17 km).
   - Label it "nearest airport, not on the slope".
2. **Wet-bulb error:** archived forecasts (issued at 00Z/12Z) against observed wet bulb for hours 1–72. Report bias and MAE in °F for:
   - all hours;
   - hours where the observed wet bulb is ≤ 30 °F, where the decision is made;
   - hours where it's 26–30 °F (the marginal band).
3. **Window timing:** using the demo profile, compare forecast windows with "observed" windows (same rules, applied to observed wet bulb). Score:
   - hit or miss, and false windows;
   - start and end error in hours;
   - error in the window's length.
   Nights 4–7 are scored separately.
4. **Sample size:** at least one winter season (Nov–Mar) per site before claiming skill. Always report n.
5. **Separate from crew decisions:** don't score against when the crew actually ran guns or what they produced, unless a resort shares logs with permission. The outlook rates conditions, not decisions.
6. **Sealed data:** 2025 is sealed (the Severe holdout). Use 2022–2024 and 2026 for development and keep a later season for the final check, subject to Brad's ruling on the holdout.
