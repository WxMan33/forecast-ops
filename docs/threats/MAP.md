# Weather Threats map: how it behaves now (combined preview, 2026-11-24)

Preview: `https://claude-threats-em-combined.forecast-ops-beta.pages.dev/threats` (branch `claude/threats-em-combined`).
Shared beta, production and navigation are unchanged. Sources are listed in `SOURCES.md`; the NWS forwarder in `NWS-FUNCTION.md`.

## Next 7 days: the dashboard (the first view on a fresh visit)

A fresh live visit (no `layers`, `view`, selection or aviation in the link) opens on **Next 7 days at <venue>**: a headline naming
the highest threat ahead (with its day and source), NWS alerts at the venue now or scheduled, then one card per local day. Map
layers stay off until chosen; the dashboard loads only its own sources (about 45 requests, 3–4 s), and refreshes every 10 minutes.

| Line | Source (at the venue's point) |
|---|---|
| NWS alerts now and scheduled | `api.weather.gov/alerts/active?point=` (through `/api/nws`) |
| Severe storms | SPC Days 1–3 categorical (highest at the venue) and Days 4–8 15%/30%; Days 6–8 "predictability too low" shown as a limit |
| Excessive rainfall | WPC Days 1–5 |
| Winter | WPC WSSI-P (highest level with at least a 30% chance) |
| Fire weather | SPC fire Days 1–8 |
| Tropical | NHC cone or 7-day formation area over the venue |
| River | NOAA gauges within 25 mi forecast or observed at minor flooding or worse |
| Gusts, heat index, feels-like, rain chance | NWS forecast grid (7 days) |
| Air quality | AirNow forecast |
| Nearby | a higher SPC or WPC area within 100 mi, with distance and direction, one level lower |

Levels (Low, Moderate, High, Extreme) only order and colour; each line keeps the source's wording. A source that doesn't answer
makes that day "not confirmed", never quiet. Each line opens the map on its view and layer. Logic: `assets/threats-outlook.js`
(`tests/threats-outlook.test.js`).

## Opening the map

- **A fresh live visit** opens the panel on the 7-day dashboard with the map behind it showing **radar and the current NWS
  warnings, watches and advisories**: Severe storms (with storm reports and MDs), Flooding, Winter, Heat & cold, Wind & visibility,
  Tropical and Coastal. Fire, Smoke & air and Aviation stay off until chosen (the heaviest feeds). `?layers=none` opens with
  nothing on (nothing downloaded for the map), `?radar=0` without radar.
- **Links keep their selection:** `layers=` (and `view`, `scope`, `sel`, venue, airports, altitude, radar, `pin`) restore as sent. A Planner
  "View on map" link opens its own layer. Demo and archived samples open with every layer on.
- A venue link without `tz=` uses the venue's own time zone (looked up), not Eastern.

## Layers and their feeds

Each layer's feeds load when it is turned on and stop refreshing when it is off; turning it back on within its refresh interval reuses
what it has. Opening the picker downloads nothing.

| Layer | Feeds |
|---|---|
| Severe storms | NWS alerts, SPC MDs (NOAA map service), SPC Day 1–3 outlooks, SPC storm reports (preliminary, last 24 h) |
| Flooding | NWS alerts (Flash Flood, and river/areal Flood Warning, Watch and Advisory), WPC excessive rainfall Days 1–3, NOAA river gauges in view at regional zoom |
| Winter | NWS alerts (WSSI-P in the Winter view) |
| Fire | NWS alerts, SPC fire outlooks Days 1–8, NIFC incidents |
| Smoke & air | NOAA HMS smoke, AirNow monitors (venue observations and forecast) |
| Tropical | NWS alerts, NHC |
| Coastal | NWS alerts |
| Heat & cold | NWS alerts: Extreme Heat, Heat Advisory, Extreme Cold, Cold Weather Advisory, Wind Chill, Freeze, Frost |
| Wind & visibility | NWS alerts: High Wind, Wind Advisory, Extreme Wind, Dust, Lake Wind, Dense Fog, Dense Smoke |
| Aviation | airports, pilot reports and advisories, GTG and IFI on request |

- **Zone outlines** (alerts issued by county or zone) are downloaded only for the hazards on, at most 6 at a time, and kept in the
  browser's Cache Storage for 7 days.
- **What changed** fetches the earlier message only when that alert is opened.
- **Fully contained fires** are hidden unless **Fully contained fires** is ticked in the legend (or a link points to one).
- **Layers picker:** three things first: **Radar**, **NWS warnings, watches and advisories** (all the hazards that open by default, on or off
  together) and **Labels** (none at national zoom, names where they fit closer in). Then two one-tap overlays: **River gauges at flood
  stage** and **Excessive rainfall outlook** (WPC Days 1–3). Hazard-by-hazard layers, aviation, SPC/NHC/reports/observations,
  county lines, the venue pin, all gauges and All on / All off sit under **More layers and options** (closed, with a count of what is on there).
- **Show on map** (venue view): at most two suggestions, each with its reason and one button.
  - **River gauges** when a Flash Flood or Flood Warning, Advisory or Statement covers or is near the venue (live, Active now or
    Today). The note says that gauges show the observed river stage and crests, not flooding at the venue.
  - **A gauge's detail** (click or tap the dot, even inside a warning; or choose it from "Under your click"): the gauge's own
    hydrograph drawn inline from NWPS stageflow (3 days observed, NWS forecast, flood-stage bands), a station-specific
    "Hydrograph for <LID> on water.noaa.gov" link, and "Also at this gauge" listing any warning or outlook covering it. If the
    series fails or has no readings it says **Graph unavailable** (never a quiet or empty chart). Archived and demo data have no
    live series and say so. Check: `node tools/threats-gauge-hydrograph-check.js http://host` (desktop, phone, Overview embed).
  - **WPC excessive rainfall, Day N** when the venue is inside a Day 1–3 area. It opens that day, and the note says it is a risk, not
    a warning.
  - None from a feed that is stale or down. A choice made in Layers stands. "Not now" hides the suggestion until Reset to defaults.
  - Check: `tools/threats-simplify-check.js` (quiet, active flood, forecast-only, busy, feeds down; desktop, phone, Overview).
  - Next candidates: `NEXT-LAYERS.md`.
- **Radar** (Layers › On the map; live only): NOAA MRMS base reflectivity under the hazards at 60%, with the image
  time and age in the source list; refreshed every 5 minutes only while on.
- **Storm reports** (with Severe storms, Active now and Day 1): SPC's preliminary tornado (red), wind damage (blue) and hail (green)
  reports from the last 24 hours, refreshed every 5 minutes. The national panel counts them and lists the strongest few; the venue view
  lists those within 25 miles; each opens its report (time, place, magnitude, comments, reporting office), marked preliminary.
  Replay: `?scenario=archive-reports-delaware` (Nov 12, Delaware Valley tornadoes and hail).
- **County lines** (Layers › More layers and options; on by default; turning them off is remembered on this device under `threats_counties_v2`, and an "off" stored before they became the default (`threats_counties`) is dropped; `?counties=0` / `?counties=1`; Reset to defaults turns them back on; All off leaves them, as basemap context): US Census county lines inside each state at every zoom, faint at the national view and stronger closer in (the lines file loads with the map; county names load from zoom 7)
  (4.5), county names from zoom 7.5 (below the basemap's town names). Our own files (`assets/geo/`, about 200 KB compressed, built from
  us-atlas 10m), fetched on the first zoom-in, so the national first visit doesn't download them.
- **Venue marker** (Layers › On the map): off hides the pin, label and 15-mile ring and the venue strip, for just the map; remembered on
  this device; choosing the Venue view turns it back on.

## Reading it

- **Quiet wording follows the layers on:** "No severe storm or winter warning, watch or advisory is in effect at the venue"; with no
  warning layer on, "No warning layer on". SPC MDs are mentioned only with Severe storms on.
- **Never a false all-clear:** an SPC outlook that hasn't answered reads "Risk unknown · SPC Day N outlook not responding" (or Loading);
  WPC's quiet-day "None Expected" reads as no rainfall risk, not an outage.
- **Clicks:** one thing under the pointer (a dot or an advisory, with nothing else there) opens its details. Several overlapping things
  open **At this spot**: what was under the click first (pilot reports, SIGMETs, G-AIRMETs, CWAs, fires, monitors, airports, storm points),
  then the areas covering the spot (warnings, the highest SPC category, smoke areas, fire perimeters). Each row opens its details; Back
  returns to the list. Dots have a larger hit area on phones.
- **Alerts on this map** (heads-up#76 7662492329): a chip on the map ("5 alerts on this map") and a row in the Active now panel open
  a list of the NWS warnings, watches, advisories and statements whose outlines reach into the visible map (on a phone, the part above
  the sheet's handle), one row per alert ID. Full names, the outline's own swatch, areas and expiration; warnings, then watches, then
  advisories and statements, the most urgent type first; repeated types grouped (the venue's alert first, tagged "Covers the venue");
  the venue's status stays at the top. It is built from what the map drew (hazards on in Layers, current only) and recomputed after
  every pan, zoom, resize, Layers change and feed update. Hovering or selecting a row outlines that alert above every other area, so an
  advisory under another advisory still shows which outline is its own; a row opens the alert's details and NWS text, Back returns to
  the list. A tap on the map still lists everything at that spot. A source that is stale or not responding says so ("not an
  all-clear"); only a fresh answer reads "No NWS warnings, watches or advisories are drawn in this map view". Alerts for hazards off
  in Layers are counted in a note, not listed.
- **WWA map labels default off** (same comment): the coded labels (WIY, SUY…) could sit nearer a neighbouring outline than their own
  where advisories overlap; the list above replaces them. The labels checkbox in Layers still turns them on; Reset to defaults
  turns them off again. The cleanup and label-study checks turn them on, as a person would, for the scenes about label placement.
- **Next 12 hours at the venue** (venue view, and in the no-layers panel): on request, the NWS hourly forecast grid for the venue:
  gust, heat index (or feels-like), rain chance per hour, the peak of each, and the grid's office and update time.

## Basemap

The Predictable street map (`assets/predictable-basemap.js`, design in `BASEMAP-DESIGN.md`): our own light and dark style on
OpenFreeMap vector tiles (OpenMapTiles schema, OpenStreetMap data): streets, towns, water, state and county lines and place names,
zoom to 16. Weather keeps a fixed order: radar goes in the style's radar slot (under roads and names) and fades at street zoom
(0.6 to zoom 9, 0.32 by zoom 15); warnings, watches, outlooks and other fills go in its hazard slot (above roads and boundaries, under
place names); our labels, pins and gauges sit on top. The venue marker reserves its space, so the street map's place names never draw
under the pin or its name. Route badges are our own rounded labels with an explicit prefix: "I-75" (blue), "US 50" (white), "SR 32" (grey); no
highway-sign shapes. County lines are ours (below), so the street map is built without its own county layer: never two sets, and
County lines off hides them all. Switching the page theme swaps the style and keeps the layers. If the tiles' TileJSON doesn't answer in 6 s,
the built-in outline map (states, lakes, major cities, locally drawn labels); the street map is tried again every 5 minutes, and when it
answers the map switches to it and keeps every overlay. If the TileJSON answers but the tiles don't (a third or more of the tiles
in view fail), the outline map's state lines, lakes and cities show under the street map, so the weather never sits on a blank
map; they hide again only once no tile in view is failing, and are re-checked every 60 s. The street map's fonts (Noto Sans,
OFL 1.1) are hosted with the site (`assets/maps/fonts/noto-sans-v1`), so a tile-host outage leaves the labels alone; if even
those don't answer (6 s), our labels and the style switch to the bundled Open Sans, so warning labels and the venue name still draw. A theme change
or a retry starts both checks afresh. No API key. **Licence:** free for commercial use; the credit "OpenFreeMap
© OpenMapTiles Data from OpenStreetMap" (OSM data is ODbL) stays visible on the map, on phones too (one line just above the
sheet; it was hidden on phones before 2026-12-17), in print, and must go on any export.

## Speed (busy live day, 2026-11-23/24: 565–912 products)

- National grouping compares two areas only inside their common box, keeps each pair's answer, and is reused until the active list
  changes. Zone-listed alerts keep their dissolved outline; each product's relation to the venue is kept per outline.
- A full redraw takes about 0.2 s (was 8–12 s); a layer toggle with all 8 on 0.65–1.1 s on a headless machine without a GPU
  (was 25–34 s). Map ready with Severe storms on a phone: about 1.9 s.

## Checks (`tools/`, all against the hosted preview)

| Tool | What it covers | Last result |
|---|---|---|
| `threats-planner-check.js` | Full Threats regression | 102/102 on `3f633ee` |
| `threats-fixes-check.js` | Audit fixes, presets, radar, venue forecast, clicks (overlapping aviation), venue marker, basemap failover and retry, Watch 705 replay | 44/44 on `afe084e` |
| `threats-feeds-check.js` | Threat-feed request counts: fresh visit and picker 0; one layer only its feeds; off stops refreshes; links | 14/14 |
| `threats-ux-check.js` | Layout at desktop, 390 and 360 px | 39/39 |
| `threats-point-check.js` | At this spot (SPC highest category) | 6/6 |
| `threats-maplist-check.js` | Alerts on this map: TEST REPLAY of overlapping coastal Wind and High Surf Advisories (Mobile to Panama City), a warning and a watch for priority, a Wind Advisory pair (grouping); order, names, areas, venue tags, outline association (hover, select, overlap tap), pan off and back, partial views, Layers and feed changes, failed and empty feeds, resize; both advisories by name in the phone sheet and a phone overlap tap; desktop, phone, narrow Overview embed | 43/43 (local); 43/43 on the hosted preview at 6e4fb728 (its /api/nws proxy answers carry the fixture with an upstream time) |
| `threats-county-lines-check.js` | County lines on the street map (heads-up#76): the street map's own county layer is left out (never two sets of lines), our county lines show by default, the route badges are sized to their text, and County lines off hides every county line layer; light and dark at zoom 9 | 10/10 (local); 6 fail on a41eaade, where the street map's county lines stayed on |
| `threats-basemap-check.js` | Street-map outages (TEST REPLAY of the Dec 6 scene; OpenFreeMap requests intercepted): normal; TileJSON blocked or timed out (outline map, retry every 5 min); every tile failing; the whole tile host down (tiles fail, outline map; the street map's Noto Sans is hosted with the site so labels keep it, warning labels still drawn); tiles failing only in part; one tile failing; NWS and radar down; recovery (the street map is taken back, camera, time, layers and weather kept, nothing drawn twice, credit restored, the outline kept hidden for a later outage, a theme change after recovery). Standalone and Overview embed | 202/202 (101 standalone, 101 Overview embed); 32 fail on 28d10f29 (before the outage handling: a blank map under the weather when tiles fail, no warning labels when the tile host is down) |
| `threats-live-gauge-check.js` | Live river gauges (NWS + NWPS, no fixture): picks an active Flood Warning with NWPS gauges (or `--at=lat,lon`), clicks the highest-category real gauge: its own detail, hydrograph or "Graph unavailable", its water.noaa.gov link, the map credit, no page errors; then that gauge's flood-stage request fails: "Flood stages unavailable", never "No flooding", category kept. Standalone and Overview embed | 22/22 live on 2026-12-17 (SERI3, East Fork White River near Seymour, Minor; NWS Indianapolis Flood Warning) |
| `threats-basemap-hosted-check.js` | Hosted (live feeds; only the outage scenes abort OpenFreeMap requests in the test browser): served `?v=` stamps (`--expect=`), street map and fonts in use, the credit shown, complete, inside the map and (phone) above the sheet clear of the chips and Legend, the Legend naming only drawn types, standalone and Overview embed, desktop and phone; tiles failing → outline map, the whole tile host failing → the street map's fonts still load (hosted with the site), recovery; print at 1440 and 390 px; `--gauges` runs the live gauge check too | 70/70 (local); on main with the credit fix (CARTO) it fails only the 10 OpenFreeMap-specific checks |
| `threats-pin-gauge-check.js` | Gauges under the venue pin (live NWS + NWPS; `--at=lat,lon`, or the venue is put on a gauge at an active Flood Warning): on desktop (mouse) and phone (touch) every gauge drawn under the pin's dot or name label opens its own detail when tapped there; a tap on the pin where no dot is still opens the venue view from National; Enter on the pin opens the venue view, never a dot. Before the pass-through fix every under-pin tap opened nothing. Keep `threats-live-gauge-check.js --at=` (a gauge away from the pin) as the release regression; this one covers the near-pin case. | 14/14 live on 2026-12-18 at the DeSoto FL Flood Warning (`--at=27.2117,-81.8867`: ARCF1, NOCF1 and ARHF1 under the pin) and 10/10 at the Lake/Volusia warning (DLAF1); the live site before the fix fails exactly the 6 under-pin taps |
| `threats-basemap-captures.js` | Comparison captures (findings, not a gate): CONUS, Tri-State, Cincinnati and venue; light and dark; `--device=phone`; `--wx` synthetic TEST radar and an open Legend; `--current-carto` for main | 32 frames (current and proposed), 0 page errors, the credit in every frame |
| `threats-legend-check.js` | The Legend keys only what is drawn in view (heads-up#76 7678033459): TEST REPLAY of a CVG-like mix (three Flood Warnings, a Wind Advisory under a Winter Weather Advisory, a Severe Thunderstorm Warning; a Flood Watch, a Heat Advisory and a Winter Storm Warning outside the view). The Legend itself is opened and compared with the alerts the map draws in view (type, count, colour as drawn); overlap hover; pan out and back; Flooding off and on; Day 1, Day 2, Next 7 days; an empty view; resize; phone tap; on the phone the open Legend sits above the chips, has no row lit without a touch, scrolls, and closes on a map touch; dimming of the other alerts while a type (Legend hover, keyboard focus, tap) or one alert (list row, selection) is in focus, cleared on leave, a second tap, Back or a map tap; a picked type also cleared by a view change, a scope change, or the type expiring (heads-up#76 7679703940 S1); county lines drawn at the national view (fresh profile, an old stored "0", a deliberate off, All off, Reset to defaults, phone, Overview embed); Overview embed | 85/85 (local, under Inter and under DejaVu Sans as on CI); 72/72 on the hosted preview at 4ad8a88b |
| `threats-audit.js` | Layer-by-layer audit (findings, not a gate) | `docs/threats/audit/` |
| `threats-live-warning-check.js` | Checklist sections 1–3 against whatever is live (exit 3 when nothing is); `LIVE_REPLAY=archive-lox` dry run | dry run 6/6; live pending |

Unit tests: `tests/threats-core.test.js`, `tests/threats-feeds.test.js` (rainfall placeholder, NWS grid, radar time),
`tests/threats-match.test.js`, `tests/threats-functions.test.mjs` (gridpoints route).

## Open

- **Live severe warning** (checklist section 1): no TOR/SVR warning has been active in a usable spot. The live check runs from Wednesday
  Nov 25 19Z (SPC's Marginal risk) hourly through Thursday 09Z, and is what shared-beta navigation waits on.
- **Basemap licence** decision before any paid or high-traffic launch.
- Live FAA status stays explicitly unavailable (the FAA blocks Cloudflare); SLD (SIPD) stays out until its source codes are verified.
- Not planned: a venue forecast in Event Planner (Event Manager's "Hour by hour" already charts rain, temperature and gusts against the
  venue limit); a radar loop only if wanted (more clutter and downloads).
