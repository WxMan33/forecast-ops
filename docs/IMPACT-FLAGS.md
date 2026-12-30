# Daily blend investigation flags

One quiet disclosure under the calendar date opens inline supporting guidance (see Daily display below). Existing temperature record badges remain in the low/high cells. These screens change no forecasts, weights or verification records. The optional IFS 9 km visibility request is separate from blend contributors. HRRR visibility uses its existing request; CVG RRFS visibility comes from the same native GRIB run as its point forecast.

- **AM fog? / AM vis↓**: 03:00–08:59 local; at least one named model at the selected point or a local airport must predict ≤3 statute miles at two consecutive upcoming hourly samples. Only dry/trace hours qualify: liquid precipitation ≤0.001 in., no snowfall >0.001 in. and no rain/snow weather code (51–99). Missing precipitation cannot qualify. AM fog? additionally requires 0–3.6°F temperature/dew-point spread in that same model at two consecutive qualifying samples. Otherwise AM vis↓ identifies non-precipitation low visibility with uncertain cause. Humidity/light wind alone never creates either flag.
- **Frost?**: 00:00–08:59 local; air temperature ≤36°F, temperature minus dew point 0–8°F, wind 0–5 mph, total cloud cover 0–50%. Same-source persistence and two-source requirements as fog. Surface, soil and valley temperatures are not diagnosed.
- **Freeze?**: 00:00–08:59 local; air temperature ≤32°F in at least two consecutive hourly samples in at least two sources. Replaces the frost badge when this temperature screen qualifies. Not an official advisory or a claim about frost formation, vegetation or growing season.
- **G:20+, G:30+, …**: upcoming blended peak hourly gust in mph, grouped into 10-mph bands from 20 mph. Uses the same weights and aggregation as the daily table; for today, only the remaining hourly window is aggregated, so an earlier gust peak cannot create this cue. Not an NWS advisory threshold.

Fog flags require the named visibility sources; frost/freeze screens inspect loaded deterministic and NWS sources independently of slider settings. Ensemble hourly means are excluded because joint conditions in their average need not occur in any individual member. Inputs must be finite numbers; missing variables cannot become zero, calm, clear or saturated. Sample pairs must be exactly one hour apart on the UTC axis, including across DST. Only the current hour onward is considered when rendered. Each flagged date refers to that date's morning, not the following morning. Refresh updates the assessment. There is no background notification timer.

Details name supporting sources and qualifying hourly samples, explain the thresholds, report the number of sources with at least a usable two-sample segment, and disclose incomplete coverage. This denominator is not full-morning coverage or a probability. Different sources can support different hours. Longer-lead flags are preliminary, and no flag is not an all-clear. Thresholds are provisional project screening choices, not calibrated event probabilities.

Physical background: [NWS frost formation](https://www.weather.gov/arx/why_frost) and [NWS dew/frost training](https://www.weather.gov/source/zhu/ZHU_Training_Page/fog_stuff/Dew_Frost/Dew_Frost.htm) explain the roles of clear skies, light wind, moisture and surface cooling below shelter-level temperature. These sources support the ingredients, not the project's exact thresholds or skill.

Validation: `node tests/impact-flags.test.js`; existing planning-clock/weights and record-watch tests; `tests/forecast-focus-browser.py` exercises inline expansion, keyboard activation and 360/390/1440-pixel layouts with synthetic flag-producing guidance. The browser cases run in CI with the existing dashboard tests.

## Visibility support

For the upcoming 3–9 AM window, details compare HRRR, deterministic RRFS and separately loaded ECMWF IFS 9 km visibility at the selected forecast point. Stored values are metres, explicitly normalized from the provider's reported units (imperial Open-Meteo requests return feet). Unknown units, negative values, nulls and out-of-range values remain unavailable; zero is valid. Display uses statute miles. The IFS 0.25° and AIFS feeds returned no visibility in real CVG probes, so neither is substituted for IFS 9 km.

A single named visibility model can add a heads-up with at least two consecutive upcoming hourly samples ≤3 statute miles. Rain/snow hours are excluded before applying the visibility gate. At dry qualifying hours, 0–3.6°F temperature/dew-point spread provides additional fog support without imposing a wind limit on advection fog. Without moisture support, use AM vis↓ instead of claiming fog. The former two-source humidity/light-wind fallback is removed: neither a fog nor limited-visibility badge appears without qualifying visibility. Fog ingredients must occur in the same visibility source and at the same qualifying hours; humidity in another model cannot change a rain-obscured visibility forecast into a fog diagnosis. This does not diagnose smoke, snow, rain or other obscurations and is not a calibrated probability or advisory. Provider hourly samples can be interpolated from coarser output, especially at longer leads.

Each source lists the morning minimum and its sample times, sustained ≤3-mile hours, fog-supporting hours, available/expected upcoming samples, retrieval time and confirmed native cycle when available. A decrease of at least 1 mile from a known earlier value in the prior six model-forecast hours is shown within that same series. Earlier values are forecasts, not observations or comparisons with a previous model run. Missing data never becomes good visibility or a claimed change. Cincinnati's default CVG point is not an area-wide minimum and does not represent every valley.

Native RRFS VIS is optional: validate GRIB discipline/category/number 0/19/0, surface level 0, instantaneous start/end step matching the requested forecast hour, hourly step units and metres. Failure leaves an unknown visibility hour while temperature, precipitation and ensemble collection continue. Existing complete same-cycle feeds are upgraded with deterministic VIS only, preserving their other forecast values and carrying their prior checksum evidence forward. Subsequent cycles collect VIS with the deterministic fields; ensemble visibility is not claimed.

Live probes on Nov 5, 2026 confirmed HRRR/provider RRFS visibility with feet units, IFS 0.25° null visibility and IFS 9 km numeric visibility. A native NOAA RRFS 18Z f001 CVG sample decoded 33,994.17 metres with exact parameter/time validation and retained GRIB byte-range checksum. See captured visibility fixtures and unit/screen regression tests.

References: https://open-meteo.com/en/docs/ecmwf-api (9 km native visibility, unlike 0.25°); https://open-meteo.com/en/docs/gfs-api (NOAA visibility); https://repository.library.noaa.gov/view/noaa/72271/noaa_72271_DS1.pdf (HRRR/RRFS visibility diagnostics). The ≤3-mile/persistence screen is a project investigation threshold, not a documented skill claim.

Regression: the reported HRRR 8.5 mi, RRFS 8.7 mi and IFS 9 km 17.4 mi morning minima produce no fog/visibility flag even with multiple moist, calm sources. Node and browser tests cover this case, missing visibility, a single isolated low sample, the inclusive 3-mile boundary, and retaining independent frost screening.

## Cincinnati airport comparison

When the selected point is within 80 km of CVG, also screen CVG, LUK (Lunken Field), HAO (Butler County Regional) and MWO (Middletown/Hook Field). A site within 3 km of the selected point is not fetched twice; custom points remain separately identified. NWS station coordinates: https://api.weather.gov/stations/KLUK, https://api.weather.gov/stations/KHAO, https://api.weather.gov/stations/KMWO. CVG retains the existing pilot coordinates.

Three batched requests, one per named visibility model, cover the other airports for three forecast days. Each batch validates response count, location identity/order, grid proximity and unit metadata before alignment on true UTC instants. Cache and retrieval times use the existing loader. Failed sources remain absent rather than inheriting CVG conditions. Outside the Cincinnati pilot region no local-airport requests are made. Airport series do not enter blend weights, forecast rows, or verification archives. Native CVG RRFS remains the preferred same-run feed at the selected CVG point; other airports use explicitly named provider point guidance with no confirmed run claim.

Flags identify qualifying airport codes, e.g. AM fog? · LUK while CVG stays clear. More than two sites are compacted to the first two codes plus a count; the hover/detail lists qualifying location names and each airport/model value. All samples represent model grid cells, not observations, exact valley minima or spatial coverage. Coarser grids may still miss valley fog.

Tests reproduce a clear CVG with fog only at LUK, remove flags when that LUK low visibility is accompanied by rain/snow or missing precipitation, and keep the independent frost screen. Browser tests exercise the actual batch loader, source labels, positive/negative flags and 360/390/1440-pixel details. A captured real three-airport HRRR response validates units and geographic identity.

## Compact airport presentation

The expanded heads-up groups qualifying guidance by airport. Each airport lists only models with sustained qualifying low visibility, their minimum across qualifying hours and the supporting sample window. Airports without a qualifying signal appear on a single coverage-qualified line. Full morning minima, source/run metadata and unavailable values remain in a closed “Full values & source details” disclosure. Screening thresholds and blend calculations are unchanged.

## Official cold alerts and the next 48 hours

The Nov 7, 2026 missing-frost report was reproduced with captured CVG guidance. The conservative model screen returned no flag because only GEM had two consecutive samples meeting all frost conditions; other sources were too warm/windy or lacked joint fields. The point-matched NWS Frost Advisory explicitly covered midnight–9 AM EST despite that disagreement. See `tests/fixtures/impact/frost-advisory-cvg-2026-11-07.json`.

Point-matched Actual NWS Frost Advisories and Freeze Watches/Warnings now create a distinct **NWS** tag on the affected morning, independent of model thresholds. Official alert tags take precedence over model-only cold badges for that morning. Model-only criteria are unchanged. Effective time, onset, hazard end, product expiration, cancellation status and the local morning window are checked. Product expiration is not treated as hazard ending time. The shared alert state is scoped to coordinates, rejects late responses for the previous point, refreshes every five minutes while visible and reports failures. Alert-bar times use the forecast point's NWS time zone.

A compact **Next 48 hours** line sits below the Model Blend summary. It collects the official cold tags, model frost/freeze cues, airport-first low-visibility/fog cues, upcoming blended gust bands and potential temperature records. Each chip opens evidence in an inline disclosure with keyboard access and a close control. Official alert text stays separate from model evidence. Fog still requires sustained dry-hour visibility and is not relaxed by this feature.

The line clips evidence to the moving 48-hour window: cold/visibility persistence must remain inside it, wind is reaggregated over only the upcoming portion of each date and record signals require both a full-day record comparison and supporting upcoming hourly temperatures. Record data use the existing CVG cache and requests; elapsed-only extrema do not produce a chip. Missing records or alert checks remain visibly incomplete. Official alerts can still appear if model guidance fails. No new notification permission, browser push or forecast-weight change is involved.

The strip refreshes its horizon every minute without rebuilding the forecast table; alert and record updates preserve expanded daily/impact details. Unit tests cover the captured regression, official state and timing, DST, escaping, 48-hour clipping, airport fog, wind bands and cached record handling. Browser tests cover official tags with warm model data, keyboard/tap operation, cancellation, failed checks and phone/desktop widths.

## Daily display (Dec 8, 2026)

Display only; the screens below, their thresholds and the flag labels used by the Next 48 hours line are unchanged.

Under each date the table shows one disclosure: a single line of plain-language items and one control that opens
all of that day's details. Order: NWS alerts (with the NWS tag), fog or low visibility, model frost or freeze,
gusts. Wording: "AM fog" or "Low AM visibility" when the selected point qualifies, with "nearby" when only a
nearby airport does; "Frost possible" or "Freeze possible" for the model screens; "Gusts 41 mph" for the blended peak, rounded to
the nearest mph. Fog and low-visibility cues merge into one item on the closed line; the details keep them
apart ("Fog ingredients with low visibility" and "Low visibility, cause uncertain", each with the airport name).
When the selected point has low visibility of uncertain cause and a nearby airport has fog, the point's own cue
leads ("Low AM visibility") and "AM fog nearby" follows it; the nearby fog never replaces the site cue. The closed line never shows airport codes, question marks or band shorthand. Wide screens show two items on one line, phones
one, and the rest collapse into +N. On a phone the item wraps at normal word breaks, up to three lines (the longest label,
"Low AM visibility nearby", needs three with a wider system font at 360 to 375 px); it is never cut short with an ellipsis, and the line never widens the table past the screen (checked at 360, 375 and 390 px with
both Inter and the wider DejaVu Sans fallback). Missing data and rain-obscured visibility show no item, which is not an
all-clear. Tests: `node tests/impact-disclosure.test.js` (also confirms the flag screens return the same results
as main); fixture screenshots: `python tests/impact-disclosure-shots.py`.

The Next 48 hours line uses the same plain wording: "Fog" or "Low visibility" (with "nearby" when only a nearby
airport qualifies; the day label already says AM), "Frost possible" or "Freeze possible", "Gusts 29 mph" and
"Record high possible". Which chips appear, their order and their time windows are unchanged; the new test
compares them with main.
