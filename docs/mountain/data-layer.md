# Mountain Operations preview: data layer

Test area: the **Berthoud Pass corridor, Colorado**. This is a public test area with no resort affiliation. Spec: forecast-ops #223, comment 8046943148.
Code: `assets/mountain-ops-data.js` (pure functions, no fetching). Tests: `tests/mountain-ops-data.test.js`.
Everything here is a weather input. Nothing declares a lift open, a slope safe or a closure, and no thresholds are built in. No production weights change: the module does not blend.

## Points (public elevations)

| | Point | Elevation | Source | HRRR cell (model ground) | NWS cell (model ground) |
|---|---|---|---|---|---|
| Base | Winter Park (Fraser River at Winter Park) | 9,094 ft | IEM CO_DCP FRWC2 (USGS gage site) | 664,592 (9,187 ft) | BOU/36,71 (9,226 ft) |
| Mid | Berthoud Summit SNOTEL | 11,299 ft | IEM BTSC2; NRCS site 335 lists 11,300 ft | 664,588 (11,523 ft) | BOU/36,67 (10,397 ft) |
| Summit (ridge) | Berthoud Pass AWOS, Colorado Mines Peak | 12,441 ft | IEM CO_ASOS 0CO | **664,588, shared with Mid** | BOU/36,66 (11,749 ft) |

- **Shared-grid check:** HRRR (3 km) puts Mid and Summit in one cell, so their HRRR forecasts are identical. The data flags this (`sharedCells`). NWS (2.5 km) separates them.
- **Elevation gap:** the ridge is about 900 ft above its HRRR cell's ground and about 700 ft above its NWS cell's ground. Target vs model elevation is reported per point. No elevation adjustment is applied.

## Fields

| Field | Source | Note |
|---|---|---|
| New snow, liquid, peak rate to the operator's cutoff | HRRR ASNOW ("Total Snowfall" in NOAA's HRRR GRIB2 inventory; the RUC land-surface model's snow, with temperature-dependent fresh-snow density, Smirnova et al. 2016) and APCP; NWS snowfallAmount | Cutoff is an operator setting in local time (default 6 AM). DST-safe: a period is 23, 24 or 25 h. A period not fully covered is marked incomplete, with the reason. NWS intervals split by a cutoff are prorated and flagged. |
| Implied snow-to-liquid ratio | HRRR ASNOW ÷ HRRR liquid | Shown only at 0.10 in of liquid or more (the view's floor). Derived from the forecast, labelled as not an observed density. Only from model-native snow: never from Open-Meteo `snowfall`, which is liquid × 7 (a fixed ratio). |
| Snow level | NWS grid `snowLevel` | Labelled separately from the freezing level. Values at or below the grid ground are flagged (snow all the way down). Crossings of each point are listed. |
| Freezing level | HRRR 0 °C height | A height below the model ground means the whole column is below freezing: no number, flagged. Crossings of each point are listed. |
| Zone wind | HRRR 10 m; NWS wind, gust and direction | The point's grid cell. |
| Ridge wind | HRRR 700 hPa | A fixed pressure level, labelled as not a ridge or lift-tower reading. NWS transport wind is technical detail only. |
| Ridge observations | Berthoud Pass AWOS via IEM | A public station, labelled as not a lift anemometer. |
| Snowpack trend | Berthoud Summit SNOTEL via IEM | Depth and SWE change per report period, labelled as a station trend, not a new-snow or storm total. Gap-safe: each end uses a reading within 1 h of it, otherwise the nearest one inside the period, marked partial with the gap in hours. |
| Station vs forecast | AWOS vs HRRR and NWS summit cells; SNOTEL vs HRRR mid cell | Only for fields that exist at both. A pair set with no overlapping hours is listed as unavailable, not shown as a number. |
| Source status | all | ok / partial (fields missing from the response) / stale (NWS > 12 h; stations > 3 h) / unavailable, with the reason. |

**Visibly unavailable:** observed new snow (needs an authorized snow stake or crew report), snow density, summit visibility forecast, powder totals, lift anemometers (resort consent needed), and the regional avalanche bulletin's issue and expiry times. The bulletin is linked as "Regional backcountry forecast (CAIC)". The patrol copy is fixed: "Weather inputs for resort patrol. Use your patrol assessment and procedures for inbounds decisions."

## For the view

`MountainOpsData.toBands(build(case, {C}), case)` returns the band shape the Mountain Operations view reads (`assets/mountain-cases.js`):
- `area.bands[]`: id, name, place, lat, lon, elevFt, elevSource, `verified: true`, modelElevFt, gridId, sharedWith, nwsGrid, nwsModelElevFt, prov, toCutoff, periods and totals.
- `hours[]`: **hour-starting** records. HRRR precipitation and snow are moved back one hour from hour-ending. Each record carries tempF, tdF, pressureHpa (for the wet bulb), windMph, gustMph, dirDeg, wind700Mph, precipIn, snowIn, ptype, freezingLevelFt, snowLevelFt (NWS, only when present) and a per-hour `nws` block.
- `stations[]`: SNOTEL 335 (`band: mid`) and the public ridge AWOS (`kind: anemometer`, `public: true`, labelled as not a lift anemometer), with stale, lastAgeH and the SNOTEL trends.
- Incomplete totals: every period, `toCutoff` and `totals` carry `complete` / `stormComplete` and `incompleteReason`. Show a total as incomplete when the flag is false.
- `bulletin`: CAIC link with issued/expires `null` and the reason they are unavailable.
- `sources`, `status`, `comparisons`, `unavailable`, `labels`.

## Fixtures (real archived data, no 2025 data)

| Case | Forecast | Observations | What it shows |
|---|---|---|---|
| `storm-2026-12-03` | HRRR 18Z Dec 2 run, 30 h, from NOAA's public archive | SNOTEL and AWOS | Storm totals to the 6 AM cutoff, shared cell, freezing level falling below the pass. NWS unavailable (no archive). |
| `quiet-2026-12-24` | HRRR 12Z Dec 24 run, 36 h, plus a live NWS snapshot (21:46Z) | SNOTEL and AWOS | Cold and quiet; snow level and freezing level below ground; the **summit AWOS silent since Dec 23 09:15Z**, shown as stale with its last report; SNOTEL lagging. |

**Storm, to 6 AM MST Dec 3 (18 h from the run):**
- HRRR forecast 11.3 in of snow at the pass (0.76 in liquid, peak 2.5 in/h) and 5.8 in at Winter Park.
- The SNOTEL trend over the same 24 h report period: depth +6 in, SWE +0.6 in. A trend, not a measurement, but it suggests the model ran high.
- Ridge (31 h): HRRR 10 m wind −2.7 mph mean bias (MAE 5.2) vs the AWOS; 700 hPa −5.1 mph (MAE 7.3); gusts −10.9 mph vs the hour's peak gust (19 h); ridge temperature +2.5 °F.

**Rebuild:**
```
python3 tools/mountain/hrrr_points.py 2026120218 30 hrrr-storm.json
python3 tools/mountain/build_fixtures.py storm-2026-12-03 "…" 2026-12-02T18:00Z 2026-12-04T00:00Z hrrr-storm.json none tests/fixtures/mountain/storm-2026-12-03.json
```
`hrrr_points.py` reads only the needed GRIB messages by byte range (ecCodes) from `noaa-hrrr-bdp-pds`. `build_fixtures.py` adds NWS (live, or recorded as unavailable) and the IEM observations. Neither runs in the site.

## Limits

- One archived storm and one quiet case are a demonstration, not a verification. Paired hindcasts come before any weight change.
- NWS snow-level crossings need a live snapshot of a warm event: the NWS API keeps no archive.
- The base point is a stream-gage site, chosen because its elevation is published. It has no weather sensor.
- No resort sensors, no paid or new data collection. Open-Meteo is not used here.
