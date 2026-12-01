# Forecast Ops: commercial-licensing audit

- **Repository:** WxMan33/forecast-ops, checkout at `/home/user/fo-audit2`
- **Code reviewed:** the worktree's HEAD is `7bfaf66` on `claude/phase3-review`. That is one commit after the briefed `4521ed6e` (beta-previews). The extra commit adds only `tools/threats-scenario-review.js`, and `tools/threats-heat-cold-check.js` is untracked. Neither file adds a runtime service, so the findings apply to `4521ed6e`.
- **Reviewed on:** 2026-12-01. Every "Reviewed" date below is this date.
- **Changes made:** none. No code or services were modified.

> **Source-verification caveat (read first).** This session's network allowlist blocked several publishers' own sites, including open-meteo.com, operations.osmfoundation.org and weather-gov.github.io. After repeated blocks I stopped requesting new hosts. Each source is therefore marked with one of three labels:
> - **[F]**: fetched first-hand from the publisher's page, or from the publisher's own source repository on GitHub. That covers OpenFreeMap, Open-Meteo's website source, Open-Meteo's README, IEM's site source, Natural Earth and the Archivo OFL.
> - **[S]**: wording taken from search-engine excerpts of the publisher's official page. Each [S] item cites the official URL, but its exact wording needs a first-hand check.
> - **[R]**: read from the licence files in the repository.
>
> **Re-run with these hosts allowed:** open-meteo.com, operations.osmfoundation.org, locationiq.com, docs.airnowapi.org, rcc-acis.org, aa.usno.navy.mil, weather.gov, aviationweather.gov, developers.cloudflare.com, docs.github.com and developers.google.com. That would turn every [S] into [F].

---

## 1. Inventory: what is actually called

Calls are split three ways:

- **Runtime (browser):** `fetch` or tile requests made from each visitor's browser. Traffic grows with every end user.
- **Runtime (server):** Cloudflare Pages Functions under `functions/api/*`. These forward and cache upstream requests with the User-Agent `(forecast-ops, github.com/WxMan33/forecast-ops)`, so upstream load is roughly bounded by cache TTLs rather than by the number of users.
- **Build/CI:** `tools/*` and `.github/workflows/*`, which run on a schedule or by hand. Upstream load is fixed and does not grow with users.

### 1a. Data services and APIs called at runtime

| Service | Where in code | Mode |
|---|---|---|
| NWS API `api.weather.gov` (points, gridpoints, alerts, products CLI/PNS, zones) | `assets/ops.js`, `ops-data.js`, `almanac.js`, `beta-ui.js`, `threats-live.js`, `threats-feeds.js`, `climate-station.js`; `functions/api/nws` | Browser (direct) **and** server (forwarder) |
| SPC (`www.spc.noaa.gov`): outlooks, MDs, watches, fire wx, storm-report CSV | `threats-feeds.js`, `threats-live.js`; `functions/api/spc` | Browser + server |
| WPC ERO GeoJSON (`www.wpc.ncep.noaa.gov`) | `functions/api/wpc`, `threats-live.js` | Server (browser fallback) |
| NOAA `mapservices.weather.noaa.gov` (radar base reflectivity, MRMS QPE, NDGD smoke, NHC summary, WPC QPF/precip hazards/WSSI-P, SPC MD) | `threats-feeds.js` | Browser |
| MRMS PrecipFlag GRIB (`mrms.ncep.noaa.gov`) | `functions/api/mrms`, `threats-radar.js` | Server |
| NOMADS DAFS GTG/IFI GRIB (`nomads.ncep.noaa.gov`) | `functions/api/gtg`, `functions/api/ifi` | Server (byte ranges) |
| NWPS gauges (`api.water.noaa.gov/nwps/v1`) | `threats-feeds.js` | Browser |
| NESDIS HMS smoke KML (`satepsanone.nesdis.noaa.gov`) | `functions/api/smoke`, `threats-feeds.js` | Server |
| AWC Data API METAR/TAF (`aviationweather.gov/api/data`) | `functions/api/awc` | Server |
| FAA NAS Status (`nasstatus.faa.gov/api/airport-events`, `operations-plan`) | `functions/api/faa` | Server |
| AirNow `files.airnowtech.org` reportingarea.dat | `functions/api/smoke`, `threats-live.js` | Server (browser fallback) |
| AirNow on ArcGIS Online (`services.arcgis.com/cJ9YHowT8TU7DUyn/...` "Air Now Current Monitor Data Public", "AirNow National AQI Forecast") | `threats-feeds.js` | Browser |
| NIFC WFIGS perimeters/incidents (`services3.arcgis.com/T4QMspbfLg3qTGWY/...`) | `threats-feeds.js` | Browser |
| IEM (Iowa State): MRMS `lcref` and HRRR `refp_` radar PNG composites; LSR GeoJSON; `p.php` product text | `threats-radar.js`, `threats-feeds.js` | Browser |
| ACIS `data.rcc-acis.org/StnData` | `almanac.js`, `record-watch.js`, `climate-station.js` | Browser |
| Open-Meteo forecast, ensemble, geocoding and `/data/.../meta.json` | `ops-core.js`, `ops-data.js`, `ops.js`, `blend.js` (via ops-core), `broadcast-pop.js`, `airport-visibility.js`, `almanac.js` | Browser. This is the core of Model Blend, Event Manager hourly and Almanac timezone. |
| Nominatim `nominatim.openstreetmap.org/search` | `venue-search.js` (fallback provider), `ops.js` | Browser, user-initiated, at most 1 req per 1.1 s per browser, 30-day local cache |
| LocationIQ `us1.locationiq.com/v1/search` (token `pk.373d…` restricted to `forecast-ops-beta.pages.dev`) | `venue-search.js`, `beta-config.js` | Browser, user-initiated, 48 h cache |
| OpenFreeMap styles/tiles (`tiles.openfreemap.org`, Positron/Dark) | `threats.js`, `street-basemap.js`, `venue-search.js`, `severe-research.js` | Browser |
| USNO API (`aa.usno.navy.mil/api/rstt/oneday`, `/api/moon/phases/date`) | `almanac.js` | Browser |
| Google Fonts CSS (Archivo, Archivo Black) | every `*.html` | Browser |
| Google Identity Services and Calendar API v3 (`calendar.events.readonly`, `calendar.calendarlist.readonly`) | `calendar-import.js`, `beta-config.js` | Browser, opt-in |
| Google Apps Script web app (owner's beta analytics collector) | `beta-config.js`, `beta-analytics.js` | Browser |
| Owner-hosted data: `raw.githubusercontent.com/WxMan33/forecast-ops/main/feeds/*.json` and `assets/severe-daily/`; `wxman33.github.io/forecast-ops-maps/data`; `pub-d40aeef…r2.dev/data` (Cloudflare R2 dev URL) | `ops-data.js`, `skywatch.js`, `severe-research.js`, `threats-live.js`, `maps.js`, `maps-conus.js`, `trend-archive-ui.js` | Browser |
| GitHub REST `api.github.com/repos/.../contents` | `verify-ui.js` | Browser (verify page) |

**Third-party content inside owner-hosted data:**

- `feeds/iss-cincinnati.json`: NASA ISS sightings, scraped by `tools/refresh-astronomy.js`.
- `feeds/rrfs-cvg.json`: NOAA RRFS via NODD/AWS.
- `feeds/insights/*`: ACIS and NCEI.
- `assets/severe-daily/*`: products derived from HRRR and NCEI.
- `forecast-ops-maps` and R2 data: HRRR, RRFS and NBM from NOAA NODD, plus **ECMWF IFS open data**. These are produced in a separate repository that this audit did not cover.

### 1b. Build/CI-only fetches (GitHub Actions and tools)

| Fetch | Used by |
|---|---|
| NOAA NODD on AWS S3 (`noaa-hrrr-bdp-pds`, `noaa-rrfs-ops-pds`, `noaa-nbm-grib2-pds`) | `tools/severe/*` in the severe-* workflows; `tools/rrfs-point.py` in `rrfs-point.yml` (every 2 h) |
| NCEI Storm Events CSV and NCEI Access Data Service | `tools/severe/labels.py`, `tools/build-insights.js` |
| NASA `iss-sts.hqmce.nasa.gov` city sightings HTML | `tools/refresh-astronomy.js` in `astronomy.yml` (4×/day) |
| NHC GIS archive, NIFC, SPC fire shapefiles, WPC WSSI-P, HMS, AirNow archives | `tools/capture-*.py` (manual test fixtures) |
| IEM `mtarchive.geol.iastate.edu` and other `mesonet.agron.iastate.edu` endpoints | `tools/threats-*-check.js` (test fixtures) |
| Private GitHub release archives (owner's) | `tools/severe/guidance_archive.py`, `stage_report_source.py` |

### 1c. Hyperlinks only (opened by the user; nothing fetched or embedded)

- forecast.weather.gov, alerts.weather.gov, airquality.weather.gov, www.weather.gov/iln/* event pages
- www.weather.gov/images/iln/wxhistory/*.PNG (these are link targets in `cincinnati-weather-history.js`, **not** `<img>` sources), NHC, OSPO HMS, water.noaa.gov, mrms.nssl.noaa.gov, airnow.gov, data-nifc.opendata.arcgis.com, aviationweather.gov GFA pages
- `http://data.nadocast.com/viewer.html` (severe.html), nasa.gov/spot-the-station
- History links: cincinnatilibrary (apps/digital), ohiomemory.org, oregonnews.uoregon.edu, wcpo.com, wlwt.com, bengals.com, nkyviews.com, storymaps.arcgis.com, archives.nd.edu, archive.newportbeachlibrary.org, pubs.usgs.gov, repository.library.noaa.gov, mrcc.purdue.edu, loc.gov, imo.net, calendar.google.com (an "add to calendar" link)

**Not in shipped runtime code:** `googletagmanager`, `facebook`, `bootstrapcdn`, `fox19`, `local12` and `gray.tv` appear only in `docs/`, `tests/` and `verify/` fixtures.

### 1d. Shipped third-party assets

| Asset | Licence / rights | Licence file shipped? |
|---|---|---|
| `assets/vendor/maplibre-gl-4.7.1.js/.css` | BSD-3-Clause | Yes: `maplibre-gl-LICENSE.txt`; JS banner retained [R] |
| `assets/vendor/chart.umd-4.4.1.js` | MIT | Yes: `chart.js-LICENSE.md`; banner retained [R] |
| d3-array 3.2.4, d3-contour 4.0.2, d3-delaunay 6.0.4 (+ delaunator ISC, robust-predicates Unlicense) | ISC / Unlicense | Yes: four LICENSE files [R] |
| `assets/maps/fonts/open-sans-v1/Open Sans Semibold/0-255.pbf` (MapLibre demotiles glyphs from openmaptiles/fonts) | Apache-2.0 | Yes: `LICENSE.txt` plus provenance README [R] |
| `assets/maps/basemap*.json`, `conus-detail.geojson.gz`, `tristate-boundaries.json`, `assets/geo/county-*.json` | us-atlas 3.0.1 (ISC; US Census boundaries, public domain); Natural Earth (public domain [F]); GeoNames cities via all-the-cities 3.1.0 (**CC BY 4.0**) | `us-atlas-LICENSE` yes [R]. No GeoNames/Natural Earth file, but on-map credit is shown (`maps.js:154`, `maps-conus.js:652`). |
| `assets/history/cincinnati-flood-1913-bain.jpg` | Library of Congress, Bain News Service, 1913: "No known restrictions on publication" [S] | Credit shown in caption (`almanac.js:152`) |
| `assets/icon.svg` | Owner's own (no third-party markers) | n/a |
| Google Fonts Archivo / Archivo Black (loaded remotely, not shipped) | SIL OFL 1.1 [F] | n/a |
| `assets/radar-palettes.json` | Derived by `tools/radar-palette-derive.js` from IEM/NWS imagery | n/a. Colour scales are not generally copyrightable. Low risk. |

**Dev/CI-only (not distributed to users):**

- Playwright 1.48.2 (`npm install --no-save` in workflows; Apache-2.0)
- Python: numpy, scipy, shapely, scikit-learn, joblib, threadpoolctl (BSD-family); eccodes (Apache-2.0)

There is no `package.json`. These licence identifiers are from upstream package metadata and were not re-fetched in this review. None of these tools is shipped, so none needs an in-app notice.

**Not covered:** the repository has **no top-level LICENSE** for the owner's own code. That is the owner's decision; it is relevant when sharing the code with customers.

---

## 2. At-a-glance table

**Column meanings:**

- **Free commercial?** answers "free for commercial use" (a licence question) separately from "free access with usage limits" (an operational question).
- **Scales?** means: does the current set-up scale to a growing commercial customer base? Browser-side calls multiply with every end-user browser.

| # | Service | Used for / where | Runtime or link | Commercial use | Attribution | Redistribution / caching | Rate limits / key / subscription | Scales? | Verdict | Source (reviewed 2026-12-01) |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | **Open-Meteo** forecast/ensemble/geocoding API | Model Blend, Event Manager hourly, Almanac TZ, broadcast PoP, airport visibility (`ops-core.js` etc.) | Browser | **No on free API.** "Websites or apps that have subscriptions or display advertisements" and "Commercial products" are commercial [F] | CC BY 4.0 with a link next to the data [F]. Footer has it (`ops.js:151`); briefing/event panels say "Open-Meteo (CC BY 4.0)" | CC BY 4.0 data, redistributable with credit | Free: <10,000/day, 5,000/h, 600/min per IP and app; 300k/month [F]. Paid needs an API key | **Only with paid plan or self-hosting** | **Not OK for commercial** | github.com/open-meteo/open-meteo-website `src/routes/en/terms`, `pricing`, `licence` [F]; open-meteo.com/en/terms (blocked) |
| 2 | **Nominatim** (OSMF public server) | Venue search fallback (`venue-search.js`) | Browser, user-initiated | Policy text not fetched; it governs *use of the server*, data is ODbL | "© OpenStreetMap contributors" shown (`venue-search.js` attribution) | Caching of results expected | **Absolute max 1 req/s per application (all users combined)**, identifying Referer/UA; heavy use forbidden [S] | **No.** A per-application cap shared across all customers | **Not OK at commercial scale** (OK for a demo) | operations.osmfoundation.org/policies/nominatim/ [S] |
| 3 | **LocationIQ** free plan | Venue search on beta origin | Browser, user-initiated | **Yes, "limited commercial use"**, conditional on a prominent link back [S] | "Search by LocationIQ.com" link: present | Cache ≤48 h on free plan (third-party summaries; official clause not verified) [S] | 5,000 req/day, 2/s, 60/min per token (sources disagree: 5k vs 10k/day) [S]; token visible in client JS (referrer-restricted) | **Only with paid plan** beyond the daily cap | **OK with conditions / Ambiguous (limits unverified)** | locationiq.com/pricing; help.locationiq.com article 36000216093 [S] |
| 4 | **OpenFreeMap** | Street basemap (Threat Map, venue picker, severe research) | Browser | **Yes**: "Commercial use: Yes" [F] | "Attribution is required"; MapLibre adds it automatically from the style [F]. Code keeps an `AttributionControl` | OSM data ODbL; offline downloads ≤3,000 tiles/50 MB, ≤4 parallel [F] | "no limits on the number of map views or requests"; no keys; **no SLA** [F]. ToS updated 24 Nov 2026 [F] | **Yes** (no limits), but best-effort | **OK with conditions** | openfreemap.org; openfreemap.org/tos/ [F] |
| 5 | **NWS API** api.weather.gov | Points, gridpoints, alerts, CLI/PNS products | Browser direct (ops/almanac/beta-ui) + server forwarder | Yes: public domain, "free to use for any purpose" [S] | Not required; **no implied endorsement**; do not present edited content as official; name/logo protected [S] | Free | **User-Agent required**; unpublished rate limit (~1 req/s suggested by third parties); abusive clients blocked [S] | **Yes via the cached forwarder.** Direct browser calls rise with users and cannot set UA | **OK with conditions** | weather.gov/documentation/services-web-api; weather.gov/disclaimer [S] |
| 6 | SPC, WPC, NHC, `mapservices.weather.noaa.gov`, MRMS (NCEP/NSSL), NWPS API, NESDIS HMS, NCEI | Threat Map layers, ptype, gauges, smoke | Browser + server | Yes (US Gov works, 17 USC 105; NWS/NOAA disclaimer) [S] | No endorsement; NOAA requests attribution | Free | No published limits for most. NWPS API has no published terms (contact `nwps.webmaster@noaa.gov`) [S] | Yes with forwarder caching. **Browser calls to mapservices/NWPS grow per user** | **OK with conditions** | weather.gov/disclaimer; water.noaa.gov/about/api [S] |
| 7 | NOMADS (DAFS GTG/IFI) | Turbulence/icing en-route | Server | Yes (US Gov) | – | Free | **120 hits/min per IP** across NCEP sites (2021 SCN); IP blocks [S] | Yes, if caching holds. Cloudflare egress IPs are shared | **OK with conditions** | weather.gov/media/notification/pdf2/scn21-32nomad_changes.pdf [S] |
| 8 | AWC Data API | METAR/TAF | Server | Yes (US Gov) | – | Free | ~100 req/min per IP reported (third-party; official page not fetched) [S] | Yes with caching | **OK with conditions** | aviationweather.gov/data/api/ [S] |
| 9 | FAA NAS Status | Airport events, ops plan | Server | Federal data; **no published API terms**; endpoint undocumented [S] | – | – | Unknown; could change or block without notice | Unknown | **OK with conditions** (operational risk) | nasstatus.faa.gov; faa.gov FAA_DATA_DISCLAIMER [S] |
| 10 | **AirNow** (files.airnowtech.org + EPA ArcGIS layers) | AQI monitors, reporting areas, smoke | Server + browser | US Gov data; guidelines found say nothing explicit on commercial use | **Must label data "preliminary"** (done: "EPA AirNow (preliminary data)"); later guideline versions mention **notifying** agencies of products relying on the data [S] | – | AirNow API needs a key; file/ArcGIS feeds need none | ArcGIS browser calls grow per user | **Ambiguous** (guideline PDF not fetched) | docs.airnowapi.org/docs/DataUseGuidelines.pdf [S] |
| 11 | **NIFC WFIGS** (ArcGIS) | Fire perimeters/incidents | Browser | Likely public domain (federal interagency), but **no licence field confirmed** [S] | Disclaimer: user responsible | – | ArcGIS Online public service | Grows per user; NIFC pays hosting | **Ambiguous (low risk)** | data-nifc.opendata.arcgis.com dataset page (not fetched); nwcg.gov PMS936 [S] |
| 12 | **IEM** (Iowa State Univ.) | Radar/HRRR composites, LSRs, product text | Browser | **Yes**: "any lawful purpose (including commercial…)"; materials "in the public domain" [F] | "would be appreciated" [F]. App credits LSRs "via Iowa Environmental Mesonet" | Free | No published limits; download service has throttling; as-is, no warranty [F] | **Yes, as a courtesy.** A university server with tile requests per user browser; no SLA | **OK with conditions** | github.com/akrherz/iem `htdocs/disclaimer.php`, `htdocs/api/index.php` (live: mesonet.agron.iastate.edu/disclaimer.php) [F] |
| 13 | **ACIS** (Regional Climate Centers) | Almanac records, record watch, climate station | Browser | **Terms not found** [S] | Unknown | Unknown | Unknown | Unknown | **Ambiguous** | rcc-acis.org / docs.rcc-acis.org (not fetched) [S] |
| 14 | **USNO API** | Sun/moon times, moon phases | Browser | US Navy (federal work), likely public domain; "Public Use" page not fetched [S] | – | – | Not published | Grows per user | **OK with conditions** (verify) | aa.usno.navy.mil/data/api [S] |
| 15 | NASA ISS sightings (scraped HTML → `feeds/iss-cincinnati.json`) | Skywatch | Build (4×/day) | Generally not copyrighted; **no NASA insignia or endorsement**; no scraping terms found [S] | Source credited; NASA name used only factually | Re-published as JSON in repo | Fixed load | Yes | **OK with conditions** | nasa.gov/nasa-brand-center/images-and-media [S] |
| 16 | NOAA NODD (AWS: HRRR, RRFS, NBM) | Model maps, severe research, RRFS point feed | Build/CI and separate maps repo | **Yes**: CC0-1.0, "can be used as desired" [S] | NOAA **requests** attribution; **no implied endorsement** (app shows "Not endorsed by NOAA") | Free | Free egress (AWS-sponsored) | Yes | **OK** | registry.opendata.aws/noaa-hrrr-pds; registry.opendata.aws/collab/noaa/ [S] |
| 17 | **ECMWF IFS open data** (in R2 maps) | CONUS ECMWF maps (r2-only) | Runtime via owner data (produced in `forecast-ops-maps`) | **Yes**: whole real-time catalogue CC BY 4.0 since 1 Oct 2025 [S] | **Mandatory** credit; app shows "© ECMWF, CC BY 4.0 … cropped and encoded by Forecast Ops" and "Not endorsed by ECMWF" | Allowed with credit | ECMWF Terms of Use also apply | Yes (served from R2) | **OK with conditions** | ecmwf.int/en/forecasts/datasets/open-data; forum.ecmwf.int attribution post [S] |
| 18 | Google Fonts (Archivo, Archivo Black) | Display type on every page | Browser | **Yes**: OFL 1.1 allows commercial use and bundling [F] | Keep OFL notice if self-hosted | Self-hosting allowed | None; Google logs visitor IP (GDPR consideration in the EU) [S] | Yes | **OK** (privacy note) | raw.githubusercontent.com/google/fonts/main/ofl/archivo/OFL.txt [F]; developers.google.com/fonts/faq/privacy [S] |
| 19 | **Google Calendar API / Identity Services** | Opt-in calendar import | Browser (OAuth) | Allowed (Google API ToS + User Data Policy) | – | Data handling bound by Google API Services User Data Policy | **Sensitive scope: unverified app capped at 100 users for the life of the project**; verification needs a privacy policy and demo video [S] | **No until verified** | **OK with conditions** | support.google.com/cloud/answer/7454865; developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification [S] |
| 20 | Google Apps Script (beta analytics collector) | Usage analytics | Browser → owner's script | Owner's own service; Google quotas apply | – | Personal data: needs a privacy notice | Apps Script quotas (not verified) | Probably not at scale | **OK with conditions** | (Google Apps Script quotas page not fetched) |
| 21 | **GitHub Pages** (wxman33.github.io main site and `forecast-ops-maps` data) | Hosting | Runtime host | **Not for commercial SaaS**: "not intended for or allowed to be used as a free web-hosting service to run your online business … or providing commercial software as a service (SaaS)" [S] | – | 100 GB/month soft bandwidth; 1 GB site [S] | Soft limits | **No** for a commercial SaaS | **Not OK for commercial** | docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits [S] |
| 22 | `raw.githubusercontent.com` (runtime JSON feeds), `api.github.com` (verify page) | Feeds, severe daily, ISS | Browser | GitHub ToS; not a CDN | – | – | Unauthenticated API: 60 req/h per IP (general GitHub knowledge, not re-fetched) | **No** (not a production CDN) | **OK with conditions** (move for production) | docs.github.com (not fetched) |
| 23 | **Cloudflare R2 `r2.dev` public URL** | ECMWF/RRFS map data | Browser | Allowed, but r2.dev "is rate-limited and should only be used for development purposes" [S] | – | No caching/WAF on r2.dev [S] | 429 when throttled [S] | **No.** Use a custom domain | **OK with conditions** (dev-only URL) | developers.cloudflare.com/r2/buckets/public-buckets/ [S] |
| 24 | Cloudflare Pages + Functions | Beta host and 9 forwarders | Server | Commercial OK | – | Static assets free and unlimited [S] | Functions share the Workers Free quota: **100,000 req/day**; Workers Paid $5/month min, 10M req included, then $0.30 per extra million [S] | **Only with paid plan** at volume | **OK with conditions** | developers.cloudflare.com/pages/functions/pricing; /workers/platform/pricing [S] |
| 25 | raw.githack.com | Demo host only | Host (demo) | Third-party free proxy, no terms reviewed | – | – | – | No | **OK for demo only** | – |
| 26 | Basemap data: us-atlas/Census, Natural Earth, GeoNames (all-the-cities) | Model maps, outline maps | Shipped asset | Yes: ISC [R], public domain [F], CC BY 4.0 [S] | GeoNames credit required, and shown on map/PNG export | Yes | – | Yes | **OK** | assets/maps/us-atlas-LICENSE; github.com/nvkelso/natural-earth-vector LICENSE.md [F]; geonames.org/export [S] |
| 27 | Vendored libraries (MapLibre, Chart.js, d3-*), Open Sans glyphs | All maps and charts | Shipped asset | Yes (BSD-3, MIT, ISC, Apache-2.0) | Keep notices: done | Yes | – | Yes | **OK** | `assets/vendor/*LICENSE*`, `assets/maps/fonts/open-sans-v1/LICENSE.txt` [R] |
| 28 | LOC Bain 1913 photo (embedded) | Almanac history card | Shipped image | "No known restrictions on publication"; 1913 publication, so US public domain by age [S] | Credit shown: "Bain News Service / Library of Congress" | Yes | – | Yes | **OK** | loc.gov/item/2014691624/; loc.gov/pictures/collection/ggbain/about.html [S] |
| 29 | Nadocast | Link plus "interface inspired by" note | Link only | Nothing copied (repo code MIT [F]); no terms for data.nadocast.com | – | Not fetched or embedded | – | n/a | **OK** (link). Do not embed its data without permission | github.com/brianhempel/nadocast [F] |
| 30 | News and archive sites (WCPO, WLWT, Bengals, nkyviews, StoryMaps, Cincinnati Library, Ohio Memory, Oregon News, ND archives, Newport Beach Library, USGS, NOAA repository) | Almanac "more" links | Link only | No licence needed to link | – | Not embedded | – | n/a | **OK** | – |
| 31 | Dev/CI tools (Playwright, numpy, scipy, shapely, scikit-learn, eccodes, …) | Tests, research | CI only | Yes (Apache-2.0/BSD) | Not distributed | – | GitHub Actions minutes | n/a | **OK** | upstream package metadata (not re-fetched) |

**Verdict counts (31 rows):**

| Verdict | Count | Rows |
|---|---|---|
| OK | 8 | 16, 18, 26, 27, 28, 29, 30, 31 |
| OK with conditions | 16 | 3, 4, 5, 6, 7, 8, 9, 12, 14, 15, 17, 19, 20, 22, 23, 24 |
| OK for demo only | 1 | 25 |
| Ambiguous | 3 | 10, 11, 13 |
| Not OK for commercial | 3 | 1, 2, 21 |

LocationIQ (row 3) is counted as OK with conditions, but its limits are unverified.

---

## 3. Items that need action: not OK or ambiguous

### 3.1 Open-Meteo: Not OK for commercial use on the free API (highest impact)

**Terms** (Open-Meteo website source, `src/routes/en/terms` [F]):

- Non-commercial: "Private or non-profit websites or apps that do not have subscriptions or advertising."
- Commercial: "Websites or apps that have subscriptions or display advertisements." / "Commercial products or promotional activities." / "Undisclosed research at commercial entities."
- Free limits: "Less than 10'000 API calls per day, 5'000 per hour and 600 per minute." / "Rate limits are applied by IP addresses and application." / "300.000 calls / month".
- "The data obtained through the API is provided under the terms of the CC-BY 4.0 licence". Licence page: "You must include a link next to any location Open-Meteo data are displayed".

**Paid plans and self-hosting:**

- Pricing page source [F]: "A subscription grants a commercial use licence and an API key". Plans are API Standard (1M calls/month), API Professional (5M) and API Enterprise (>50M).
- Prices are rendered by an embedded Stripe table, so they are not in the page source. Open-Meteo's own Substack announcement gives **Standard $29/month** and **Professional $99/month** [S]. Confirm on open-meteo.com/en/pricing.
- README [F]: "Open-Meteo APIs are free for open-source developers and non-commercial use." / "For commercial use of Open-Meteo APIs, please contact us." / "You can self-host Open-Meteo with Docker or the prebuilt package for Ubuntu 22.04." Server code is **AGPLv3**.

**Underlying model data** (licence page [F]):

- CC-BY: DWD (ICON), ECMWF, MetNO, KNMI, DMI, BOM, CMA, MeteoSwiss
- **CC-BY-SA**: UK Met Office (share-alike)
- Licence type not stated: NOAA NCEP, CMC (GEM), Météo-France, JMA
- GeoNames geocoding: CC-BY

The app enables ECMWF IFS/AIFS, GFS, HRRR, ICON, GEM, UKMO, Météo-France and JMA (`ops-core.js:144-190`). UKMO and Météo-France are off by default.

**Risk:**

- A subscription or advertising product on the free API breaches the terms, and the app can be blocked.
- Every page view from every customer browser counts against limits applied per IP *and per application*.

**Cheapest compliant paths** (no new infrastructure first):

1. **API Standard, $29/month** (1M calls/month, commercial licence, API key) [S]. Recurring cost: about $29/month.
   - The key would be exposed in browser code. Either route the calls through a Cloudflare Function, which reuses the existing forwarder pattern, or accept a restricted key.
   - Measure calls per page view: Model Blend issues several model and ensemble calls. That number determines when you outgrow 1M.
2. **Self-host the AGPLv3 server.** There is no licence fee and the data stays CC BY 4.0.
   - Rough infrastructure (my estimate, not a published price): one VPS with 4 to 8 vCPU, 16 GB RAM and 200 to 500 GB disk for the models you use, about **$25 to $80/month**, plus data-sync and operations time.
   - AGPL obligations apply if you modify the server and offer it over a network.
3. **Replace with free US Government sources** for US-only output: NWS gridpoints/NBM via the existing `/api/nws` forwarder, HRRR/RRFS/GFS/NBM from NOAA NODD (CC0), and ECMWF open data (CC BY 4.0). This is free, but it is a large re-engineering effort, because you would have to build the multi-model point time-series and ensemble processing yourself.

### 3.2 Nominatim (public OSMF server): Not OK at commercial scale

**Terms** (search excerpts of operations.osmfoundation.org/policies/nominatim/ [S]; page blocked):

- "an absolute maximum of 1 request per second"
- Limits are per application, summed across all its users.
- Provide a valid HTTP Referer or User-Agent; stock library UAs are not accepted.
- Not for heavy use or client-side autocomplete.
- The policy covers only the OSMF server, not self-run instances.

The app already limits searches to user-started ones, 1 per 1.1 s **per browser**, with a 30-day cache. With many customers the combined rate will exceed 1/s.

**Alternatives:**

1. Make LocationIQ the only provider in production (see 3.3).
2. **US Census Geocoder** for street addresses: free, no key, US Government [S]. It does **not** find venue or POI names, so it cannot replace venue search on its own.
3. Self-host Nominatim (US extract): roughly a 64 GB RAM / 1 TB SSD class server, about $80 to $150/month by my estimate. This is not "no new infrastructure".

### 3.3 LocationIQ free plan: OK with conditions; limits unverified

**Terms** [S]: "You can use our free plan in commercial projects if you spread the love by adding a prominent link back to us on your website or app." The help centre calls this "limited commercial use".

- Free quota: 5,000 requests/day, 2/s, 60/min. Some listings say 10,000/day.
- Cache ≤48 h (third-party summaries; official clause not verified).
- The app shows "Search by LocationIQ.com" and caches for 48 h, which matches.

**Risk:**

- The daily cap is shared across all customers.
- The token is visible in client JS, but restricted by referrer.
- The token covers only `forecast-ops-beta.pages.dev`, so a production domain needs its own token.

**Path:** stay on the free plan while under the cap, then move to the cheapest paid plan. Reported entry prices range from **$45 to $100/month** ("Developer $100/month" appears in an official-page snippet) [S]. **Confirm on locationiq.com/pricing.**

### 3.4 GitHub Pages as the production host: Not OK for commercial SaaS

**Terms** [S]: "GitHub Pages is not intended for or allowed to be used as a free web-hosting service to run your online business, e-commerce site, or any other website that is primarily directed at either facilitating commercial transactions or providing commercial software as a service (SaaS)." There is also a 100 GB/month soft bandwidth limit.

- The main site `wxman33.github.io` and the map data at `wxman33.github.io/forecast-ops-maps/data` are both on GitHub Pages.
- Runtime JSON also comes from `raw.githubusercontent.com`.

**Path:** serve production from **Cloudflare Pages**, which already hosts the beta, plus R2 on a custom domain.

- Static asset requests are free and unlimited [S].
- Recurring cost: $0 for hosting, plus a domain (typically about $10 to $15/year; not verified here).
- Functions: free up to 100k/day, then Workers Paid at **$5/month minimum** (10M requests included, $0.30 per extra million) [S].

### 3.5 Cloudflare `r2.dev` URL: development only

**Terms** [S]: r2.dev public access "is rate-limited and should only be used for development purposes". There is no caching or WAF on it. Fix: attach a custom domain to the bucket at no extra cost. R2 storage is billed per GB above the free tier and egress is free (verify current R2 pricing).

### 3.6 AirNow: Ambiguous

**Terms:**

- [S] "AirNow observational data are not fully verified or validated … should be considered preliminary." Displays "must indicate that these data are preliminary". The app does this.
- A later version of the Data Exchange Guidelines says products relying on the data "must be made known to the relevant … air quality agencies and the EPA AirNow program".
- No explicit commercial-use clause was found.

**Risk:** low on licensing (EPA data), but there may be a notification obligation. The ArcGIS org `cJ9YHowT8TU7DUyn` is presumed to be EPA/AirNow's; verify the owner.

**Action:** read docs.airnowapi.org/docs/DataUseGuidelines.pdf first-hand, and send the notification email if it is required. For validated historical data, EPA AQS is public domain [S].

### 3.7 NIFC WFIGS: Ambiguous, low risk

- No explicit licence was found; the metadata access constraint reads "otherRestrictions" [S].
- The disclaimer says "NIFC shall not be held liable for improper or incorrect use of the data" [S].
- **Action:** check the licence field on the WFIGS dataset pages at data-nifc.opendata.arcgis.com.
- **Alternative:** NOAA HMS fire points or the NWS fire-weather layers already in use.

### 3.8 ACIS: Ambiguous

- No terms page could be reached or found by search [S]. ACIS is run by the NOAA Regional Climate Centers and is free and unauthenticated.
- **Risk:** unknown commercial position. The RCCs are university-hosted and NOAA-funded.
- **Action:** email the ACIS/RCC contact (via rcc-acis.org) to ask about commercial use and expected volume.
- **Free alternatives:**
  - The NWS CLI products already pulled via `api.weather.gov/products/types/CLI` cover daily climate.
  - The NCEI Access Data Service (GHCN-Daily) covers records and history. It is public domain NOAA data and is already used in `tools/build-insights.js`.

### 3.9 Other conditions worth noting (OK, but act on them)

- **Direct browser calls to api.weather.gov** (`ops.js`, `almanac.js`, `beta-ui.js`): browsers cannot set the required User-Agent, and the calls multiply per user. Route them through the existing `/api/nws` forwarder.
- **Google Calendar import:** the sensitive scope caps an unverified app at 100 users for the lifetime of the project [S]. Verification (privacy policy, homepage, demo video) is free but can take weeks to months.
- **IEM:** commercial use is explicitly allowed, but it runs on a university server with no SLA, and radar PNGs are fetched per browser. Tell IEM about commercial use and expected volume. Fallback: the NOAA `mapservices` radar already wired in `threats-feeds.js`.
- **Google Fonts:** OK. For EU visitors, self-hosting Archivo removes the IP transfer to Google [S]. OFL permits self-hosting; keep OFL.txt.
- **FAA NAS Status:** the endpoints are undocumented with no published terms. Expect breakage, and keep the fallback messaging.

---

## 4. Attribution and credit lines the app must show

1. **Open-Meteo:** "Weather data by Open-Meteo.com (CC BY 4.0)", linked, next to every place its data is shown. The footer does this now; also cover Blend, Event and Almanac panels where they are shown standalone or exported.
2. **OpenStreetMap / OpenMapTiles / OpenFreeMap:** on every street basemap. MapLibre adds it from the style; never set `attributionControl:false` without re-adding the control. Print and PNG exports need it added manually.
3. **OpenStreetMap search:** "© OpenStreetMap contributors" (Nominatim). This is present.
4. **LocationIQ:** "Search by LocationIQ.com", a prominent link wherever its results appear. This is present.
5. **ECMWF:** "© ECMWF, CC BY 4.0. Cropped and encoded by Forecast Ops. Not endorsed by ECMWF." This is present.
6. **GeoNames:** "GeoNames (CC BY 4.0)", plus credit for US Census (us-atlas) and Natural Earth on model maps and exports. This is present.
7. **NOAA/NWS:** source credit, plus "Not endorsed by NOAA" and "Model guidance, not an official forecast". This is present on maps. Do not use NWS/NOAA logos. Do not present edited NWS text as official.
8. **AirNow:** "EPA AirNow (preliminary data)". This is present.
9. **IEM** (requested, not required): "via Iowa Environmental Mesonet". Present for LSRs; add it for the radar and HRRR composite layers.
10. **Library of Congress:** "Bain News Service / Library of Congress". This is present. LoC's suggested form is "Library of Congress, Prints & Photographs Division, [reproduction number]".
11. **Open-source notices:** keep `assets/vendor/*LICENSE*`, the Open Sans `LICENSE.txt` and the us-atlas licence deployed. An "Open-source licences / Data sources" page linking them would make this explicit.

---

## 5. Open questions for the owner

1. What is the commercial model: subscription, ads, or B2B? Open-Meteo, GitHub Pages and LocationIQ all turn on this.
2. Expected users and page views per month? This decides Open-Meteo Standard ($29) vs Professional ($99) vs self-hosting.
3. Will the production domain be on Cloudflare? Is a custom domain available for the R2 bucket?
4. Are you willing to proxy Open-Meteo through a Cloudflare Function, so the paid key is not exposed in the browser?
5. Is venue search required at scale, or are street addresses enough? If addresses suffice, the Census Geocoder is free.
6. Do you need UKMO (CC-BY-SA) in the commercial blend? Share-alike may attach to derived outputs.
7. Should Calendar import ship to customers? If so, start Google OAuth verification now.
8. Do EU visitors matter? If so, self-host fonts and add a privacy notice for the Apps Script analytics.
9. `forecast-ops-maps` (the HRRR/RRFS/NBM/ECMWF pipeline) was outside this checkout. Should it be audited next?
10. Licence for your own code: there is no top-level LICENSE.

---

## 6. Prioritised remediation plan

| Pri | Item | Risk if left | Recommended action | Effort | Recurring cost |
|---|---|---|---|---|---|
| 1 | Open-Meteo free API in a commercial product | Terms breach; blocking; core Model Blend fails | Subscribe to API Standard and move calls behind a Cloudflare Function with the key. Revisit self-hosting if volume exceeds 1M/month | M | ~$29/month [S] (Professional $99/month); self-host ~$25–80/month (est.) |
| 2 | Production hosted on GitHub Pages / raw.githubusercontent | GitHub ToS prohibits commercial SaaS; bandwidth soft limits | Serve production and feeds from Cloudflare Pages; publish feeds into the Pages build or R2 | M | $0 hosting + domain ~$10–15/year (unverified) |
| 3 | Nominatim fallback | Per-app 1 req/s cap breached at scale; IP or app blocked | Use LocationIQ (with a production-origin token) as the only provider in production; keep Nominatim for the demo only | S | $0 under the free cap; ~$45–100/month paid (unverified) |
| 4 | r2.dev data URL | Throttling (429), no caching | Attach a custom domain to the R2 bucket | S | $0 (R2 storage above free tier per Cloudflare pricing) |
| 5 | Cloudflare Functions on Free plan | 100k req/day ceiling, then errors | Move to Workers Paid when traffic nears the cap | S | $5/month min + $0.30 per extra 1M [S] |
| 6 | Direct browser api.weather.gov calls | No User-Agent; per-user load; possible blocks | Route all NWS calls through `/api/nws` | S | Covered by item 5 |
| 7 | Google Calendar OAuth unverified | Hard 100-user lifetime cap | Submit sensitive-scope verification (privacy policy, demo video) | M | $0 |
| 8 | ACIS terms unknown | Unclear commercial position | Email ACIS/RCC; fall back to NWS CLI or NCEI if refused | S | $0 |
| 9 | AirNow guidelines (notification) | Possible guideline non-compliance | Read the guidelines PDF; send the notification if required; keep the "preliminary" label | S | $0 |
| 10 | IEM radar per-browser load | Throttling; no SLA on a university server | Notify IEM; cache tiles via a Function, or use the NOAA mapservices radar fallback | S–M | $0 (within Workers usage) |
| 11 | NIFC WFIGS licence | Low | Confirm the dataset licence field | S | $0 |
| 12 | UKMO CC-BY-SA in the blend | Share-alike on derived output | Leave it off by default for commercial use, or accept SA terms on the derived data | S | $0 |
| 13 | Google Fonts / analytics privacy | GDPR exposure in the EU | Self-host Archivo (OFL); publish a privacy notice | S | $0 |
| 14 | Credits page | Attribution gaps in exports and print | Add a "Data sources & licences" page; add OSM/OFM credit to exports | S | $0 |
| 15 | Re-verify [S] items first-hand | Wording drift | Re-run this audit with the blocked hosts allowed | S | $0 |

**Minimum recurring cost for a compliant commercial launch at modest scale:**

- About **$29/month** (Open-Meteo Standard)
- **+ $5/month** (Workers Paid, once the Functions cap is reached)
- **+ a domain**
- **+ LocationIQ**: $0 while under the free cap, about $45–100/month after that (unverified)

---

### Sources consulted (reviewed 2026-12-01)

**[F] fetched first-hand:**

- https://openfreemap.org/
- https://openfreemap.org/tos/
- https://github.com/open-meteo/open-meteo
- https://raw.githubusercontent.com/open-meteo/open-meteo-website/main/src/routes/en/terms/+page.svelte
- https://raw.githubusercontent.com/open-meteo/open-meteo-website/main/src/routes/en/pricing/+page.svelte
- https://raw.githubusercontent.com/open-meteo/open-meteo-website/main/src/routes/en/licence/+page.svelte
- https://github.com/akrherz/iem/blob/main/htdocs/disclaimer.php
- https://github.com/akrherz/iem/blob/main/htdocs/api/index.php
- https://github.com/nvkelso/natural-earth-vector/blob/master/LICENSE.md
- https://raw.githubusercontent.com/google/fonts/main/ofl/archivo/OFL.txt
- https://github.com/brianhempel/nadocast

**[S] search excerpts of official pages:**

- https://open-meteo.com/en/terms, https://open-meteo.com/en/pricing, https://openmeteo.substack.com/p/api-subscriptions-for-commercial
- https://operations.osmfoundation.org/policies/nominatim/
- https://locationiq.com/pricing, https://help.locationiq.com/support/solutions/articles/36000216093-what-is-limited-commercial-use-
- https://www.weather.gov/documentation/services-web-API, https://www.weather.gov/disclaimer
- https://www.weather.gov/media/notification/pdf2/scn21-32nomad_changes.pdf
- https://aviationweather.gov/data/api/
- https://docs.airnowapi.org/docs/DataUseGuidelines.pdf
- https://nwcg.gov/publications/pms936/national-incident-feature-services/public-distribution
- https://aa.usno.navy.mil/data/api
- https://www.nasa.gov/nasa-brand-center/images-and-media/
- https://registry.opendata.aws/noaa-hrrr-pds, https://registry.opendata.aws/collab/noaa/
- https://www.ecmwf.int/en/forecasts/datasets/open-data
- https://developers.google.com/fonts/faq/privacy
- https://support.google.com/cloud/answer/7454865, https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification
- https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits
- https://developers.cloudflare.com/r2/buckets/public-buckets/
- https://developers.cloudflare.com/pages/functions/pricing/, https://developers.cloudflare.com/workers/platform/pricing/
- https://www.loc.gov/pictures/collection/ggbain/about.html
- https://www.geonames.org/export/
- https://census.gov/data/developers/terms-of-service.html
- https://water.noaa.gov/about/api
- https://www.faa.gov/air_traffic/flight_info/aeronav/FAA_DATA_DISCLAIMER/
