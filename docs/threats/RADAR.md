# Threats radar: MRMS precipitation type and reflectivity

Branch `claude/threats-radar-style`. Not on shared beta or main.

## What it matches

Predictable (heads-up a6a83c1) draws MRMS with:
- `lib/mrms.ts`;
- `lib/mrmsComposite/{source,indexedPng,render}.ts`;
- `lib/level3/colorTable.ts`.

| | Predictable | Forecast Ops (this branch) |
|---|---|---|
| Source | IEM `lcref` (MRMS lowest-elevation composite reflectivity): `lcref.json` (scan time, product, units), `lcref.png` (indexed, the pixel values are the measurements), `lcref.wld` | the same three files, read by the browser (IEM sends `Access-Control-Allow-Origin: *`) |
| Values | dBZ = index × 0.5 − 32 | same |
| Colours | Reflectivity 2026, 14 bands from 5 to 70 dBZ, each with its own transparency; below 5 dBZ transparent; the source's own tRNS respected | green → yellow → orange → red (`assets/threats-radar.js` `STOPS`), with blue reserved for snow in Precipitation type |
| Sampling | nearest neighbour into 256 px web-mercator tiles | same; MapLibre `raster-resampling: nearest` |
| Opacity | 85% default | 70% to start; slider under Layers → Radar (20–100%), remembered in the browser |
| Refresh | scan time every 60 s; image only for a new scan; scan time re-read after download so a turnover is never mislabelled | same |
| Where it runs | Node server: decode in a worker thread, tiles over HTTP | the browser: decode and tiles in a Web Worker, tiles through a MapLibre `lcref://` protocol |

The previous Forecast Ops radar (NOAA's pre-coloured MRMS base-reflectivity tiles at 60%) is kept only as a fallback when IEM can't be read. The source row and the legend say which one is shown.

## Earlier baseline checked against Predictable's own code

Before the Forecast Ops palette was changed to reserve blue for snow, on a real scan (2026-11-26 19:36Z), `assets/threats-radar.js` was run alongside Predictable's `decodeIndexedPng`, `mrmsPalette` and `renderMrmsTile`, taken from a6a83c1 and run under Node. Predictable's PNG encoder was replaced by a pass-through of the RGBA it would encode.
- **Grid:** 7000 × 3500; 0 index differences; tRNS identical.
- **Palette:** the 256-entry lookup is identical.
- **dBZ probes:** −10, 4.5, 5, 9.5, 10, 17, 20, 29.5, 30, 37, 45, 52, 58, 62, 66, 70 and 75 give the same RGBA.
- **Tiles around CVG** (z5/8/12, z6/17/24, z7/34/48, z8/68/97, z9/137/195): 0 differing bytes.

`tools/threats-radar-check.js` also compares a tile drawn in the browser with the reference renderer on the same scan.

## Cost

There is no new server, and no request to our `/api`.
- **Per viewer with radar on:** `lcref.json` (about 130 bytes) every 60 s, plus `lcref.png` (about 1.2 MB) and `lcref.wld` (36 bytes) once per new scan. IEM updates about every 2 minutes.
- **Tiles:** drawn locally, so there are no tile requests. The old fallback made one NOAA export request per tile per image.
- **Phone, 4× slower CPU:** about 100 ms to decode a scan and single-digit milliseconds per tile; see the check's results.

## Precipitation type (the default mode)

Layers → Radar → **Show: Precipitation type | Reflectivity**. The choice is remembered in the browser, and the opacity slider applies to both modes.

| | |
|---|---|
| Source | NOAA MRMS **PrecipFlag**: `https://mrms.ncep.noaa.gov/2D/PrecipFlag/MRMS_PrecipFlag.latest.grib2.gz`. GRIB2, NCEP centre 161, discipline 209, category 6, parameter 0. 7000 × 3500 at 0.01°, the same grid as lcref. PNG packing (template 5.41), 8-bit, value = byte − 3. |
| Browser access | NOAA sends no `Access-Control-Allow-Origin`, so browsers can't read it directly (checked). The page reads it through `functions/api/mrms`: `GET /api/mrms/precipflag/time` (about 100 bytes) every 60 s, and `GET /api/mrms/precipflag/latest` (about 230 KB) only for a new scan. The forwarder checks the file is PrecipFlag on that grid before serving it and sends our User-Agent. Failures return 502 and are never cached. |
| Sharing | Requests in one worker that arrive during a read join it. The workers in one Cloudflare data centre share a Cache API copy. Each worker's copy expires at 60 s plus its own random 0–15 s, so the first refresh is stored before the others look. Data centres don't share with each other, so NOAA sees at most about one read a minute from each data centre that has viewers. Measured at ORD on 2026-11-27: 5 NOAA reads in 5.5 minutes; 4 bursts of 30 simultaneous requests at expiry, 1 read each. Before the stagger: 3 reads at every expiry. |
| Cadence | A new scan about every 2 minutes; the file appears 2–3 minutes after its scan time. |
| Codes drawn | NOAA's documented codes only: 1 warm stratiform rain, 10 cool stratiform rain, 6 convective rain, 7 rain with hail, 3 snow, 91 tropical/stratiform rain mix, 96 tropical/convective rain mix. Each has its own colour (ours). |
| No precipitation | 0 is transparent. |
| No coverage | −3 is drawn as grey stripes, so outside radar coverage never looks dry: light grey on the dark basemap, dark grey on the light one. |
| Unknown codes | Any other code is drawn as a dark-and-light checker, and the legend adds "Code not in NOAA's table (n)". It can't pass for no precipitation or a category. The codes are counted in `ptypeStats.unknown`. |
| Not in the product | Sleet and freezing rain: PrecipFlag has no such class. They come from the HRRR model (next row). |
| Sleet and freezing rain | NOAA **HRRR** model precipitation type, from IEM's `refp` images: `https://mesonet.agron.iastate.edu/data/gis/images/4326/hrrr/refp_MMMM.{json,png,wld}` (CORS `*`; about 170 KB; 3050 × 1340 at 0.02°; one frame per 15 forecast minutes). IEM's encoding (`scripts/hrrr/hrrr_ref2raster.py`): index = 1 + group start + dBZ / 2.5, groups of 22 in the order rain, snow, freezing rain (45–66), ice pellets (67–88); 157 is no data. The page reads `refp_0000.json` for the latest run IEM has posted (usually about 2 hours behind), takes the frame nearest the radar scan, and uses it only if it is valid within 10 minutes of the scan. Where that frame has freezing rain or ice pellets **and MRMS measures an echo** (5 dBZ or more, inside coverage, a known code), the pixel is drawn pink (freezing rain) or purple (sleet/mix), shaded by MRMS's measured intensity from the shared palette's `FREEZING_RAIN` and `SLEET_MIX` ramps. HRRR never adds echo, and its rain and snow are ignored. A frame is downloaded once and kept while it stays the nearest. If IEM doesn't answer, or has no frame near the scan, rain and snow are drawn as before and the legend says sleet and freezing rain are unavailable. The legend names the run and valid time and says it is a model call, not observed; the map credit adds HRRR. |
| Rendering | Decoded in a Web Worker; nearest-neighbour into 256 px tiles through a `ptype://` protocol; the same `radar` layer, so the layer order is unchanged. |
| Fallback | A scan over 15 minutes old, or the forwarder failing, switches to the reflectivity layer. The map credit, the legend (reflectivity with its scan time), the source row and the Layers note all say "Precipitation type unavailable · showing reflectivity" and give the reflectivity scan time. The legend also gives the last precipitation-type scan. |
| Recovery | Precipitation type is retried every minute. When a fresh scan arrives the map switches back without a reload, keeping the saved opacity. |

The colour shows type, not intensity; Reflectivity shows intensity.

`tools/threats-ptype-check.js` checks all of this on a hosted page:
- live, on desktop;
- 360 and 390 px phones at 4× slower CPU on a throttled network;
- both fallbacks;
- a TEST REPLAY rain-to-snow transition at CVG in both modes, read pixel by pixel from tiles the page drew.

`tools/threats-ice-check.js` replays archived files, with the page clock set to the scan: Nov 25, 2026 22:20Z MRMS reflectivity and PrecipFlag, with the HRRR 20Z run's 135-minute frame (valid 22:15Z). HRRR's sleet falls under MRMS echo over southeast Missouri and southern Illinois. In this frame none of its freezing rain does, so freezing rain is covered by the unit tests. On desktop (both basemaps) and a 390 px phone, a tile the page drew must match this script's own render of the same files pixel for pixel. The legend, the credit and an HRRR outage are also checked.

`tools/precipflag-grib.js` builds PrecipFlag files for the tests and the replay.

Warning, watch and advisory polygon fills sit below the radar. Their outlines, labels and markers sit above it.

## Rain palette comparison (preview only)

Branch `claude/threats-radar-palette`. Layers → Radar → **Palette (preview): Current | Bright** shows only on branch previews (`claude-*.forecast-ops-beta.pages.dev`) or with `?radarPalette=current|bright` in the address. Production and shared beta always draw Current, whatever a browser saved.

| | Current | Bright (candidate) |
|---|---|---|
| Order | green → yellow → orange → red | the same; no blue (reserved for snow in Precipitation type) and no purple or pink (the sleet and freezing-rain report markers) |
| Steps | 14 flat 5 dBZ bands | smooth between its own stops (`BRIGHT_STOPS`), so 30 to 35 dBZ arrives near yellow with no band edge |
| Weak echoes (5–10 dBZ) | dark green | a brighter, more saturated green at about the same opacity |
| Cores | dark red to 70 dBZ | dark-red ring, then warm white at 65 dBZ and above |
| Snow (Precipitation type) | blue ramp (`SNOW_STOPS`) | unchanged |

Visibility at the default 70% opacity on CARTO's backgrounds (CIELAB ΔE between an echo and the bare map; road contrast kept under the echo):

| dBZ | Current dark / light | Bright dark / light | Roads keep (Current → Bright) |
|---|---|---|---|
| 5 | 34.8 / 31.8 | 53.6 / 41.9 | 59% → 56% |
| 10 | 50.3 / 43.8 | 60.1 / 49.4 | 49% → 49% |
| 15 | 66.5 / 56.4 | 69.7 / 58.0 | 41% → 42% |
| 20 | 77.8 / 63.7 | 78.4 / 64.4 | 36% → 37% |
| 25 | 83.9 / 66.5 | 83.9 / 66.6 | 34% → 34% |

Predictable's latest presets (heads-up `claude/radar-palette-presets`, c270162) were the reference for the approach: smooth gradients, translucent but visible weak returns, steady brightening from 20 to 34 dBZ, distinct cores. Its colours were not reused: its weak returns are blue and teal, and its cores magenta and violet, which Threats reserves for snow and report markers. The Bright stops are our own.

Switching palettes rebuilds the 256-entry colour table in the radar worker from the scan it already decoded. Nothing is downloaded again, and the threshold, opacity, layer order and snow colours stay the same. A new palette is a new tile URL, so the map redraws.

Checks:
- `tests/threats-radar.test.js` (offline):
  - Current unchanged;
  - Bright's hue order, with no blue, purple or pink;
  - weak-echo visibility and road contrast;
  - smoothness from 20 to 50 dBZ;
  - the legend matches the tiles;
  - the snow ramp untouched.
- `tools/threats-radar-palette-check.js` (hosted page) uses three real archived scans: weak rain (Nov 29 21:00Z, Missouri Ozarks), strong echoes (Nov 29 21:00Z, western Kentucky and Tennessee), and rain to snow (Nov 26 06:00Z, east-central Missouri, Precipitation type). Each runs on desktop (dark and light basemaps) and a 390 px phone, with side-by-side screenshots.

### Follow-ups (not in this change)
Velocity and correlation coefficient are out of scope for Threats (they belong to Predictable).
- **Cores at 65 dBZ and above:** none of the three scans reached 65 dBZ (strongest: 59). The warm-white cores are checked by unit tests only, and need a scan with hail cores for a visual check.

## Palette decisions (Nov 30, 2026)
- **Reflectivity direction:** the look of the "Base Reflectivity Z-STORM TWC" table on Noah's Weather World's GR2Analyst colour tables page (https://www.dgnoahwx.com/files/gr2analyst/gr2-color-tables). It's a visual reference only. The page states no licence, and the table is labelled as a recreation of another company's palette, so its values aren't copied. Threats will get its own table with its own name once reference data arrives. Until then, "Bright" stays a preview candidate and the default stays Current.
- **Precipitation type colours:**
  - **Rain:** for now the reflectivity ramp (green → yellow → orange → red). The MRMS rain colours trend toward the page's "Rain TWC" table (user decision, Nov 30), again as a visual reference only, with our own values once reference data arrives.
  - **Snow:** blue (`SNOW_STOPS`, unchanged).
  - **Sleet and mix:** purple, matching the observed-report markers.
  - **Freezing rain:** pink, matching the observed-report markers.
  - The page uses the opposite (purple for freezing rain, pink for mix); Threats keeps its own convention.
- **Velocity and CC:** Predictable only.

## Shared palette file and the TWC-style candidate (supersedes Bright)
`assets/radar-palettes.json` is the canonical radar palette file for all Forecast Ops products. Predictable (heads-up) copies it unchanged, with a checksum test. `tools/radar-palette-derive.js` builds it from the user's GR2Analyst reference tables (Nov 30, 2026). Those are a visual reference only and aren't committed: the page states no licence, and some tables are labelled recreations of commercial palettes. Each product uses our own stop positions, colours sampled from the reference's gradient, then our adjustments.

| Product | Reference look | Our adjustments |
|---|---|---|
| Reflectivity (both apps) | Z-Storm TWC: grey weak echoes, green, yellow, orange, red, magenta and purple cores, pale core | grey visible from 5 dBZ (the reference fades in from transparent); deep greens and reds floored so they don't vanish on the dark basemap; green to yellow spread over 33–36 dBZ; the 70 dBZ core pale lilac instead of white (white vanishes on the light basemap) |
| Rain (Threats Precipitation type; MRMS rain) | Rain TWC: light green deepening to dark green, yellow, orange, red deepening to dark red | translucent weak rain; greens and reds floored for the dark basemap (the reference runs to near black) |
| Snow | Snow Blue: cyan to navy | translucent light snow; navy lifted to a visible deep blue |
| Sleet and mix | the "ZR Purple" ramp | used for sleet and mix, Threats' convention (the GR2 tables use it for freezing rain) |
| Freezing rain | the "IP Pink" ramp | used for freezing rain, Threats' convention (the GR2 tables use it for sleet) |
| Velocity, SRV, spectrum width, CC, ZDR, KDP, echo tops, VIL, MEHS, POSH, NROT, PTDS | the GR2 "Enhanced" and related tables | sampled at our own positions; Predictable only, reviewed on its real scans |

In Threats the preview selector (Layers → Radar → Palette) now offers **Current | TWC style**:
- **Reflectivity mode:** draws `REFLECTIVITY`.
- **Precipitation type mode:** draws rain from `RAIN` and snow from `SNOW`.

`tests/threats-radar.test.js` checks:
- the file is well formed, and Threats' copy is identical to it;
- rain never uses blue, purple or pink;
- reflectivity is grey to 20 dBZ, with no blue, purple or pink below 60;
- the deliberate edges sit at 21, 60 and 70;
- 33–36 dBZ ramps rather than steps;
- snow is blue throughout;
- every colour is visible on both basemaps at 70%;
- the legends match the tiles.

Conflicts with Predictable's current rules, for the user and Predictable's review:
- **Darker as heavier:** in the TWC look, heavier rain gets darker green (21 → 33 dBZ in reflectivity, 5 → 30 in rain). Predictable's rule wants 20–34 dBZ to look steadily stronger on both basemaps.
- **Weak end:** reflectivity's weak end is grey, not Predictable's blue.

### Decisions, Nov 30 (afternoon)
- **Darker as heavier:** the TWC look wins over the "20–34 dBZ steadily stronger" rule. Heavier rain gets darker green, as in the reference.
- **Weak echoes (under 21 dBZ):** undecided between two options, both in the preview selector:
  - **TWC style:** translucent grey (5 dBZ at alpha 95 to 13 dBZ at alpha 120), held to the edge at 21. `REFLECTIVITY` in the palette file.
  - **TWC, green weak:** pale translucent green blending into the 21 dBZ green. `candidates.REFLECTIVITY_GREEN_WEAK`.

  Both are identical from 21 dBZ up. Both stay visible on both basemaps at 70% (ΔE ≥ 12). The user picks one, and it becomes `REFLECTIVITY`.

### Names (user, Nov 30)
The palettes are named under the Predictable programme, and the shipped file names no third-party source:
- **In the file:** `name` is "Predictable radar palettes", each product's label is "Predictable …", and `method` reads "original stops; a visual reference was consulted, values not copied". There's no reference field.
- **In Threats:** the preview selector reads **Current | Predictable | Predictable, green weak**.
- **Where the reference record lives:** only here (the table above) and in `tools/radar-palette-derive.js`. Neither ships in a product.

### Decisions, Nov 30 (later)
- **Weak echoes:** grey would be confusing, so pale green that grows more transparent as returns get lighter.
  - **Stops:** 5 dBZ (150,232,140) at alpha 55, 10 dBZ (120,222,110) at alpha 105, 15 dBZ (90,220,80) at alpha 160, blending into the 21 dBZ green.
  - **Visibility at 70%:** the lightest returns are faint on purpose (5 dBZ ΔE 17.9 on the dark basemap, 8.2 on the light one, with roads keeping 85% of their contrast). Visibility grows steadily with intensity.
  - **Grey option:** dropped, along with `candidates`.
- **Snow:** the user's Snow Blue table, already `SNOW`.
- **Family name:** "Predictable Color Palettes" (`name` in the file). Products are "Predictable …".

### Default (user, Nov 30)
**Predictable Color Palettes is the default radar palette everywhere** Threats runs (`DEFAULT_PALETTE = "twc"` in `assets/threats-radar.js`):
- **Reflectivity:** reflectivity mode.
- **Rain and snow:** precipitation type mode.
- **Legends:** follow the same palette.

The previous 14-band palette stays in the code as "current". On branch previews, the selector (Layers → Radar → Palette) offers **Predictable | Previous** for comparison. Everywhere else, including production and shared beta once merged, the palette is always Predictable. `tools/threats-radar-check.js` and `tools/threats-ptype-check.js` compute their expected colours from the default palette.
