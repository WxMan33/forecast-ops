# Predictable basemap — design preview

Status: **local only, no push, no release.** Wired into the Threat Map (`assets/threats.js`, replacing its previous
third-party basemap); Live Venue, Severe and Event Manager are not wired yet.

Files:

| File | What it is |
|---|---|
| `assets/predictable-basemap.js` | The shared style. `PB.style({ theme: "light" \| "dark", tv })` returns a MapLibre v8 style; `PB.attachShields(map)` draws our own route badges. `PB.style({ counties: false })` leaves out the county lines for a page that draws its own (Threat Map); `PB.setCountyLines(map, on)` toggles them otherwise. |
| `basemap-preview.html` | Preview page. Query: `theme=light\|dark\|tv`, `view=conus\|tristate\|cincy\|venue`, `wx=quiet\|active`. |
| `tools/basemap-capture.js` | Playwright capture: 3 themes × 4 views × 2 weather states = 24 PNGs, plus `captures.json`. It fails the check if the credit is missing. |
| `docs/threats/basemap-captures/` | The 24 captures (256-colour PNG). Weather in them is **synthetic TEST data**, labelled as such on every image. |

Run locally:

```bash
python3 -m http.server 8770
```

```bash
node tools/basemap-capture.js http://127.0.0.1:8770 docs/threats/basemap-captures
```

## Design goals and how the style meets them

| Goal | How |
|---|---|
| Weather always reads first | Low-chroma base: grey land, muted blue water, neutral white or grey roads with no yellow or orange motorways. NWS warning colours, radar dBZ and NWPS gauge colours keep their meaning. |
| Predictable layer order | Two empty marker layers ("slots") hold the order. Radar goes before `pb-slot-radar` (above land and water, under roads and labels). Warnings, watches and outlooks go before `pb-slot-hazards` (above roads and boundaries, under place labels). Pins, rings and gauges are added last, on top. |
| State names | Uppercase, letter-spacing 0.32, soft grey, z3–8. They fade out once cities take over. |
| Ranked places | Cities by OSM rank, stepped by zoom (rank ≤3 to z5, ≤6 to z7, then all). Towns from z7.5. Villages from z10. Neighbourhoods (small caps) from z12. |
| Route badges | One original rounded label, drawn on a canvas and sized to its text (`icon-text-fit`), with an explicit prefix so the kind of road reads at a glance without relying on colour (heads-up#76 7785613862): **"I-75"** blue with white text, **"US 50"** white with a dark outline, **"SR 32"** grey (OpenMapTiles does not say which state, so state routes use the generic SR). No highway-sign shapes: the earlier drawn Interstate shield and the US shield outline are gone. Interstates sort first. |
| County lines | Live Venue's look (heads-up#76 7784930350): thin, subdued, no names, fading in over regional zoom (opacity 0 at z5.5 to 0.55 at z7; width 0.45 to 1), always under state lines and fainter than them. On by default. Threat Map keeps its own US Census county lines (faint even at the national view, its County lines toggle), so it builds the style with `counties: false`: lines are never doubled and the toggle hides them all (`tools/threats-county-lines-check.js`). |
| Street zoom | Buildings from z14 in a tone just off the land colour, plus stadium and park landuse. Street labels from z13; POI labels (stadium, park, hospital, school, college) from z15. |
| Light / dark / TV | One code path. TV uses the dark palette with type ×1.4 and fewer labels: no villages, no minor streets, no POIs except stadiums, Interstate badges only. Major streets and neighbourhoods still show at street zoom. |
| Credit kept | `OpenFreeMap © OpenMapTiles Data from OpenStreetMap`, linked. It is set on the source, so MapLibre's AttributionControl always shows it. `PB.ATTRIBUTION_TEXT` is there for exports: draw it onto any PNG or PDF we generate. |

Design references (looked at, **not copied**): Google Maps, Apple Maps and Axis Maps' cartography notes, for hierarchy and
restraint only. No tiles, sprites, fonts, colours or label rules were taken from them.

## Capture results (24 views)

| View | Zoom | Labels (light) | Shields (light) | TV labels / shields |
|---|---|---|---|---|
| CONUS | 3.55 | 58 | 0 (shields start at z6) | 58 / 0 |
| Tri-State | 7.6 | 22 (Cincinnati hidden under the venue pin) | 21 | 25 / 15 |
| Cincinnati | 11 | 151 | 16 | 14 / 16 |
| Venue (TQL Stadium) | 15.6 | 72 | 4 | 25 / 2 |

The credit was present in all 24 captures, and there were no page errors.

Known items to settle before wiring this into the apps:

- Venue pin vs place names: fixed. The pin and its name reserve their space with an invisible, always-placed symbol, so base-map place names under them are hidden. In the Threat Map, this is the `venue-block` layer sized to the HTML marker.
- Radar at street zoom: the Threat Map fades radar from 0.6 (zoom 9) to 0.32 (zoom 15). The preview's synthetic radar is a stand-in.
- Hazard fills fade from 0.22 to 0.10 between z10 and z15, so street detail stays readable under a warning.

## County lines in both apps (reconciled with workspace 1, 2026-12-17)

One look, two implementations that never overlap:

- **Live Venue (heads-up):** its own layer `heads-up-reference-county` (workspace 1, 0cd04af), on by default, minzoom 5.5,
  fading in over zoom 5.5–7 to 0.55, #737D87 light / #929DA8 dark; `withoutCountyLevel` keeps the upstream boundary layers
  to admin level 5 and above, so the street map's own county lines never draw.
- **Shared style:** `PB.COUNTY_LAYER` (`pb-boundary-county`) mirrors those paint values, so any page that uses the shared
  style with `counties: true` (the default) looks the same. `PB.setCountyLines(map, on)` toggles it.
- **Threat Map:** builds the style with `counties: false` and draws its own Census county lines (`cnty-lines`, `cnty-labels`,
  the County lines switch), so it never has two sets. Checked by `tools/threats-county-lines-check.js`.

Nothing to implement twice: Live Venue keeps its layer, the Threat Map keeps its Census lines, and the shared layer is for new pages.

## Credit on every capture and export

The credit is in every capture in this folder and in the comparison set. The Threat Map shows it on desktop, on phones (one line
above the sheet, since 2026-12-17; before that it was hidden on phones on main too), in the Overview embed and in print
(checked at 1440 and 390 px, standalone and embedded). Screenshots for decks or TV slates must keep the map's credit line in frame.

## Licence and credit table

| Component | Source | Licence / terms | Commercial use | Credit we must show | Notes |
|---|---|---|---|---|---|
| Vector tiles | OpenFreeMap (`tiles.openfreemap.org/planet`) | Free public instance with no key and no usage limits stated. Self-hosting is possible (open source). | Yes, per OpenFreeMap's terms | "OpenFreeMap" | Re-check their terms before launch. Self-host if we need an SLA. |
| Tile schema | OpenMapTiles | Schema: CC-BY 4.0 | Yes | "© OpenMapTiles" | Included in the credit line. |
| Map data | OpenStreetMap contributors | ODbL 1.0 | Yes, with attribution | "Data from OpenStreetMap", linked to openstreetmap.org/copyright | The credit must be visible on the map **and on exports** (screenshots, PDFs, TV slates). |
| Fonts (glyphs) | Noto Sans Regular / Bold / Italic, served by OpenFreeMap | SIL Open Font License 1.1 | Yes | None required on the map | — |
| Renderer | MapLibre GL JS 4.7.1 (vendored) | BSD-3-Clause | Yes | Licence notice in our third-party notices | Already vendored in forecast-ops. |
| Route badges | Our own canvas drawings (`PB.attachShields`) | Ours | Yes | — | A plain rounded label with an "I-", "US" or "SR" prefix. No sign shapes (the Interstate shield design is a registered mark associated with AASHTO and FHWA, so it is not drawn). |
| Previous Threat Map basemap | A third-party vector style whose terms needed a paid licence for commercial use | — | — | — | **Removed.** The Threat Map now uses this style. No URL, style or credit from it remains in the code, checks or docs. |
| Live Venue basemap (heads-up) | OpenFreeMap positron / dark (`lib/basemapStyle.ts`) | As OpenFreeMap above | Yes | Same credit line | It can move to this shared style once it is approved. |
| Threat Map captures | `tools/threats-basemap-captures.js` | — | — | — | Light and dark at CONUS, Tri-State and venue zoom (synthetic TEST Flood Warning and gauges). `--wx` adds a synthetic TEST radar field in the radar slot and opens the Legend; `--current-carto` lets the CURRENT page (main) load its CARTO tiles for a current-vs-proposed comparison. |

Not used: Google, Apple, Mapbox, Esri, Stadia or MapTiler tiles, styles or sprites. There is no API key and no signup.
