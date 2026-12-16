# Predictable basemap — design preview

Status: **local design preview only.** Nothing here is wired into Live Venue, Threat Map, Severe or Event Manager yet.
No push, no release.

Files:

| File | What it is |
|---|---|
| `assets/predictable-basemap.js` | The shared style. `PB.style({ theme: "light" \| "dark", tv })` returns a MapLibre v8 style; `PB.attachShields(map)` draws our own route shields. |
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
| Route shields | Original canvas drawings, by network: Interstate (blue body, red crown), US highway (white shield, black outline), state route (white rounded box). Interstates sort first. |
| Street zoom | Buildings from z14 in a tone just off the land colour, plus stadium and park landuse. Street labels from z13; POI labels (stadium, park, hospital, school, college) from z15. |
| Light / dark / TV | One code path. TV uses the dark palette with type ×1.4 and fewer labels: no villages, no minor streets, no POIs except stadiums, Interstate shields only. Major streets and neighbourhoods still show at street zoom. |
| Credit kept | `OpenFreeMap © OpenMapTiles Data from OpenStreetMap`, linked. It is set on the source, so MapLibre's AttributionControl always shows it. `PB.ATTRIBUTION_TEXT` is there for exports: draw it onto any PNG or PDF we generate. |

Design references (looked at, **not copied**): Google Maps, Apple Maps and Axis Maps' cartography notes, for hierarchy and
restraint only. No tiles, sprites, fonts, colours or label rules were taken from them.

## Capture results (24 views)

| View | Zoom | Labels (light) | Shields (light) | TV labels / shields |
|---|---|---|---|---|
| CONUS | 3.55 | 58 | 0 (shields start at z6) | 58 / 0 |
| Tri-State | 7.6 | 23 | 21 | 26 / 15 |
| Cincinnati | 11 | 151 | 16 | 14 / 16 |
| Venue (TQL Stadium) | 15.6 | 72 | 4 | 25 / 2 |

The credit was present in all 24 captures, and there were no page errors.

Known items to settle before wiring this into the apps:

- The Tri-State venue pin overlaps the "Cincinnati" city label. In the apps, pass the venue as a symbol layer with collision, or hide the city label under the pin.
- Synthetic radar is shown at street zoom as large solid blocks. Real MRMS or NEXRAD tiles will look different, and apps may want radar opacity to drop with zoom.
- Hazard fills fade from 0.22 to 0.10 between z10 and z15, so street detail stays readable under a warning.

## Licence and credit table

| Component | Source | Licence / terms | Commercial use | Credit we must show | Notes |
|---|---|---|---|---|---|
| Vector tiles | OpenFreeMap (`tiles.openfreemap.org/planet`) | Free public instance with no key and no usage limits stated. Self-hosting is possible (open source). | Yes, per OpenFreeMap's terms | "OpenFreeMap" | Re-check their terms before launch. Self-host if we need an SLA. |
| Tile schema | OpenMapTiles | Schema: CC-BY 4.0 | Yes | "© OpenMapTiles" | Included in the credit line. |
| Map data | OpenStreetMap contributors | ODbL 1.0 | Yes, with attribution | "Data from OpenStreetMap", linked to openstreetmap.org/copyright | The credit must be visible on the map **and on exports** (screenshots, PDFs, TV slates). |
| Fonts (glyphs) | Noto Sans Regular / Bold / Italic, served by OpenFreeMap | SIL Open Font License 1.1 | Yes | None required on the map | — |
| Renderer | MapLibre GL JS 4.7.1 (vendored) | BSD-3-Clause | Yes | Licence notice in our third-party notices | Already vendored in forecast-ops. |
| Route shields | Our own canvas drawings (`PB.attachShields`) | Ours | Yes | — | **Question for Brad:** the Interstate shield design is a registered mark associated with AASHTO and FHWA. Showing it on a map for wayfinding is common practice, but please confirm you are comfortable with it in a commercial product, or we switch to a generic blue badge. |
| **Current Threat Map basemap** | CARTO Voyager / Dark Matter (`assets/threats.js:688`) | CARTO basemap terms: free for non-commercial use. Commercial use requires a CARTO licence. | **Flag: no, not without a CARTO licence** | "© CARTO, © OpenStreetMap contributors" | **Replace with this style before a commercial launch**, or obtain a CARTO licence. |
| Live Venue basemap (heads-up) | OpenFreeMap positron / dark (`lib/basemapStyle.ts`) | As OpenFreeMap above | Yes | Same credit line | It can move to this shared style once it is approved. |

Not used: Google, Apple, Mapbox, Esri, Stadia or MapTiler tiles, styles or sprites. There is no API key and no signup.
