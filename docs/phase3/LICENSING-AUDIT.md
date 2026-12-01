# Forecast Ops: commercial-licensing audit (revision 2)

- **Repository:** WxMan33/forecast-ops, checkout at `/home/user/fo-audit2`.
- **Code reviewed:** the worktree's HEAD is `7bfaf66` on `claude/phase3-review`. That is one commit after the briefed `4521ed6e` (beta-previews). The extra commit adds only `tools/threats-scenario-review.js`, and `tools/threats-heat-cold-check.js` is untracked. Neither changes runtime services, so the findings apply to `4521ed6e`.
- **Reviewed:** 2026-12-01. Every "reviewed" date below is this date.
- **Changes made:** none. No code or services were changed.

## 0. Evidence rules

- **Verified** means I read the publisher's own page or document first-hand. The route is named:
  - **live**: the publisher's live URL.
  - **source**: the publisher's own source repository for that page, e.g. the Open-Meteo website repo or the OSMF operations website repo.
  - **API metadata**: the publisher's own service metadata, e.g. ArcGIS item `licenseInfo`.
  - **repo licence file**: a licence file inside this repository.
- **Provisional (unverified)** means anything else: search-engine excerpts, third-party summaries, my own inference, or estimates. Search excerpts are never treated as evidence of rights.
- Verdicts that rest on provisional evidence carry the word **Provisional**.
- Archived copies: web.archive.org could not be reached from this session, so no archived copy was used.
- **Costs** are marked **(verified price)** only where I read the publisher's pricing page or pricing source first-hand. All other figures are **(estimate)**.

---

## 1. Inventory: what is actually called

This section is unchanged from revision 1, with small corrections. Calls fall into three groups:

- **Browser:** called from every visitor's browser, so load grows with page views.
- **Server:** called through the Cloudflare Pages Functions in `functions/api/{nws,spc,wpc,awc,faa,smoke,mrms,gtg,ifi}`. These send User-Agent `(forecast-ops, github.com/WxMan33/forecast-ops)` and cache results, so upstream load is bounded by cache TTLs.
- **Build:** called by `tools/` scripts and GitHub Actions.

**Runtime calls.** The "Where" column shows the main code file(s) or path; it is not a complete list of callers.

| Service | Where | Mode |
|---|---|---|
| NWS API `api.weather.gov` | `ops.js`, `ops-data.js`, `almanac.js`, `beta-ui.js`, `threats-live.js`, `threats-feeds.js`, `climate-station.js`; `/api/nws` | Browser (direct) and server |
| SPC outlooks, MDs, watches, fire weather, storm-report CSV | `threats-feeds.js`, `threats-live.js`; `/api/spc` | Browser and server |
| WPC ERO GeoJSON | `/api/wpc` (browser fallback) | Server |
| NOAA `mapservices.weather.noaa.gov` (radar, MRMS QPE, NDGD smoke, NHC, WPC QPF/WSSI-P, SPC MD) | `threats-feeds.js` | Browser |
| MRMS PrecipFlag (`mrms.ncep.noaa.gov`) | `/api/mrms` | Server |
| NOMADS DAFS GTG/IFI | `/api/gtg`, `/api/ifi` | Server |
| NWPS (`api.water.noaa.gov/nwps/v1`) | `threats-feeds.js` | Browser |
| NESDIS HMS smoke KML | `/api/smoke` | Server |
| AWC Data API METAR/TAF | `/api/awc` | Server |
| FAA NAS Status `/api/airport-events`, `/api/operations-plan` | `/api/faa` | Server |
| AirNow `files.airnowtech.org/airnow/today/reportingarea.dat` | `/api/smoke` (browser fallback) | Server |
| AirNow EPA ArcGIS layers (owner `OAR_OSAP_EPA`) | `threats-feeds.js` | Browser |
| NIFC WFIGS ArcGIS layers (owner `NIFC_Authoritative`) | `threats-feeds.js` | Browser |
| IEM radar/HRRR PNG composites, LSR GeoJSON, `p.php` text | `threats-radar.js`, `threats-feeds.js` | Browser |
| ACIS `data.rcc-acis.org/StnData` | `almanac.js`, `record-watch.js`, `climate-station.js` | Browser |
| Open-Meteo forecast (6 deterministic models per Blend view), **ensemble** (ECMWF ENS, GEFS, RRFS ens; Winter), geocoding, meta | `ops-core.js`, `ops-data.js`, `ops.js`, `broadcast-pop.js`, `airport-visibility.js`, `almanac.js` | Browser |
| Nominatim search (fallback) | `venue-search.js`, `ops.js` | Browser, user-started, ≤1 per 1.1 s per browser, 30-day cache |
| LocationIQ search (token restricted to `forecast-ops-beta.pages.dev`) | `venue-search.js`, `beta-config.js` | Browser, user-started, 48 h cache |
| OpenFreeMap Positron/Dark | `threats.js`, `street-basemap.js`, `venue-search.js`, `severe-research.js` | Browser |
| USNO API (`rstt/oneday`, `moon/phases/date`) | `almanac.js` | Browser |
| Google Fonts CSS (Archivo, Archivo Black) | all `*.html` | Browser |
| Google Identity Services and Calendar API (read-only scopes) | `calendar-import.js` | Browser, opt-in |
| Google Apps Script (owner's analytics collector) | `beta-analytics.js`, `beta-config.js` | Browser |
| Owner data: `raw.githubusercontent.com/WxMan33/forecast-ops/main/...`, `wxman33.github.io/forecast-ops-maps/data`, `pub-…r2.dev/data` | `ops-data.js`, `skywatch.js`, `severe-research.js`, `threats-live.js`, `maps*.js`, `trend-archive-ui.js` | Browser |
| `api.github.com` contents | `verify-ui.js` | Browser (verify page only) |

**Build/CI calls:**

- NOAA NODD on S3 (HRRR, RRFS, NBM): `tools/severe/*`, `tools/rrfs-point.py`
- NCEI Storm Events and Access Data Service
- NASA `iss-sts.hqmce.nasa.gov` (4×/day, republished as `feeds/iss-cincinnati.json`)
- `tools/capture-*.py` fixtures: NHC, NIFC, SPC, WPC, HMS, AirNow
- IEM `mtarchive` test fixtures
- The separate `forecast-ops-maps` pipeline (HRRR, RRFS, NBM, **ECMWF open data**) was not in this checkout.

**Links only.** These are opened by the user; nothing is fetched or embedded:

- weather.gov event pages and `wxhistory/*.PNG`. These are link targets in `cincinnati-weather-history.js`, not `<img>` sources.
- data.nadocast.com, nasa.gov/spot-the-station.
- WCPO, WLWT, Bengals, nkyviews, StoryMaps, Cincinnati Library, Ohio Memory, Oregon News, ND archives, Newport Beach Library, USGS, NOAA repository, MRCC, loc.gov, imo.net, calendar.google.com.

**Shipped assets:**

- MapLibre GL 4.7.1 (BSD-3), Chart.js 4.4.1 (MIT), d3-array, d3-contour and d3-delaunay (ISC; delaunator ISC; robust-predicates Unlicense). LICENSE files are in `assets/vendor`.
- Open Sans Semibold glyph PBF (Apache-2.0; `LICENSE.txt` and provenance README shipped).
- Basemap JSON from us-atlas 3.0.1 (ISC, licence file shipped), Natural Earth, and GeoNames via all-the-cities.
- `assets/history/cincinnati-flood-1913-bain.jpg`, a Library of Congress Bain photo. This is the only embedded third-party image.
- `assets/icon.svg` is the owner's own.
- Dev/CI only: Playwright and Python packages (numpy, scipy, shapely, scikit-learn, joblib, threadpoolctl, eccodes). These are not distributed.
- The repository has no top-level LICENSE for the owner's code.

---

## 2. At-a-glance table

**Column notes:**

- "Free commercial?" is the licence question.
- "Usage limits" covers access limits: rate limits, caps, fair use and revocable keys.
- **Scales?** asks: does the current set-up scale to a growing commercial customer base? Browser-side calls grow with every end-user browser.

| # | Service | Runtime / link | Free for commercial use? | Attribution / redistribution / caching | Usage limits / key / subscription | Scales? | Evidence | Verdict | Source URL (reviewed 2026-12-01) |
|---|---|---|---|---|---|---|---|---|---|
| 1 | **Open-Meteo** (forecast, **ensemble**, geocoding) | Browser | **No** on the free API: "You may only use the free API services for non-commercial purposes." Commercial examples include "Websites or apps that have subscriptions or display advertisements." | CC BY 4.0; "You must include a link next to any location Open-Meteo data are displayed" | Free: "Less than 10'000 API calls per day, 5'000 per hour and 600 per minute"; "Rate limits are applied by IP addresses and application"; 300,000/month. **"Historical, climate, ensemble, and satellite radiation APIs require the Professional API Plan or higher."** | **Only with paid plan or self-hosting** | **Verified** (source + README); prices Provisional | **Not OK for commercial** (free API) | github.com/open-meteo/open-meteo-website `src/routes/en/{terms,pricing,licence}/+page.svelte`; github.com/open-meteo/open-meteo |
| 2 | **Nominatim** (OSMF server) | Browser, user-started | Not forbidden, but the policy warns that "the service runs on donated servers and has a very limited capacity. Commercial applications should keep that in mind when relying on this API for serving paying customers." | "Clearly display attribution as suitable for your medium" (shown); "Results must be cached on your side" (30-day cache) | "an absolute maximum of 1 request per second" per application; valid Referer/UA; no client-side autocomplete; "you might have your access withdrawn"; "may change without notice" | **No** for paying customers at scale | **Verified** (source) | **OK with conditions**: low volume only, not as the sole provider | github.com/openstreetmap/owg-website `policies/nominatim.md` (live: operations.osmfoundation.org/policies/nominatim/) |
| 3 | **LocationIQ** free plan | Browser, user-started | Reportedly "limited commercial use" with a prominent link back | "Search by LocationIQ.com" is shown; ≤48 h cache (reported) | 5,000/day, 2/s (reported; some sources say 10,000/day); token in client JS, restricted by referrer | Only with paid plan beyond the cap | Provisional | **Provisional: OK with conditions** | locationiq.com/pricing (not reachable) |
| 4 | **OpenFreeMap** | Browser | **Yes**: "Commercial use: Yes" | "Attribution is required"; MapLibre adds it from the style | "no limits on the number of map views or requests"; no keys; no SLA ("I don't offer SLA guarantees"); ToS dated 24 Nov 2026 | **Yes** (best effort) | **Verified** (live) | **OK with conditions** | openfreemap.org; openfreemap.org/tos/ |
| 5 | **NWS API** | Browser (direct) + server | **Yes**: "open data, free to use for any purpose" | No endorsement; no editing then presenting as official; NWS name and logo protected; caching encouraged ("cache-friendly") | "A User Agent is required to identify your application"; "The rate limit is not public information" | Yes via the cached forwarder. Direct browser calls (no custom UA) grow per user | **Verified** (live) | **OK with conditions** | weather.gov/documentation/services-web-api; weather.gov/disclaimer |
| 6 | NWS/NCEP web services: SPC, WPC, NHC, `mapservices.weather.noaa.gov`, MRMS (NCEP), NWPS | Browser + server | **Yes**: "The information on National Weather Service (NWS) Web pages are in the public domain, unless specifically noted otherwise, and may be used without charge for any lawful purpose". NHC: "The information on government servers are in the public domain, unless specifically annotated otherwise, and may be used freely by the public." | Same conditions as row 5; "Third-party information and imagery are used under license by the individual third-party provider." | No published limits. NWPS Swagger lists only a contact (`nws.nwc.ops@noaa.gov`) | Yes with caching; browser calls to mapservices and NWPS grow per user | **Verified** (live) | **OK with conditions** | weather.gov/disclaimer; nhc.noaa.gov/disclaimer.shtml; api.water.noaa.gov/nwps/v1/docs/swagger.json |
| 7 | NOMADS (GTG/IFI) | Server | Yes (as row 6) | – | "restrict individual user access to 120 hits/minute … applied as a sum of hits per user Internet Protocol (IP) address" (SCN 21-32, effective 20 Apr 2021) | Yes if the cache holds; Cloudflare egress IPs are shared | **Verified** (live PDF) | **OK with conditions** | weather.gov/media/notification/pdf2/scn21-32nomad_changes.pdf |
| 8 | AWC Data API | Server | Yes (AWC is an NWS/NCEP centre, row 6) | "consider using cache files for larger requests" | "All requests are rate limited to 100 requests per minute"; "Exceeding request limits will result in access being blocked"; "Cross-origin resource sharing is not permitted"; custom UA advised | Yes via the cached forwarder | **Verified** (live) | **OK with conditions** | aviationweather.gov/data/api/ |
| 9 | FAA NAS Status | Server | No published terms found | – | Undocumented endpoints; could change or block | Unknown | Provisional | **Provisional: Ambiguous** | nasstatus.faa.gov (single-page app; no terms visible) |
| 10 | AirNow EPA ArcGIS layers (monitors, AQI forecast) | Browser | **Yes**: "Use constraints: None." | "Acknowledgement of the EPA would be appreciated." airnow.gov: data "are not subjected to the full validation" (app labels it "preliminary") | ArcGIS Online public service | Grows per user; EPA hosts it | **Verified** (API metadata + live) | **OK with conditions** | arcgis.com items `2d718d2733a74d1689d72b922c0ac4f4`, `ec63f6f7f7b4460792ce83764c131c7a` (`licenseInfo`); airnow.gov/about-the-data/ |
| 11 | AirNow `files.airnowtech.org` reportingarea.dat | Server | Data Exchange/Use Guidelines PDF not read | Reportedly: label data preliminary; possibly notify agencies of products | None seen | Yes (cached) | Provisional | **Provisional: Ambiguous** | docs.airnowapi.org/docs/DataUseGuidelines.pdf (not reachable) |
| 12 | NIFC WFIGS (perimeters, incidents) | Browser | No restriction stated. `licenseInfo` is a disclaimer only: "shall not be held liable for improper or incorrect use … It is the responsibility of the data user to use the data appropriately" | No credit required; app cites NIFC | Public ArcGIS service | Grows per user | **Verified** (API metadata) | **OK with conditions** | arcgis.com items `d1c32af3212341869b3c810f1a215824`, `4181a117dc9e43db8598533e29972015` |
| 13 | NESDIS HMS smoke | Server | NESDIS/OSPO page not read | – | – | Yes (cached) | Provisional | **Provisional: OK with conditions** | ospo.noaa.gov (not reachable) |
| 14 | **IEM** (Iowa State) | Browser | **Yes**: "in the public domain and may be used freely by anyone for any lawful purpose"; API page: "any lawful purpose (including commercial whereby your company makes lots of money using these)" | "Attributing the Iowa Environmental Mesonet of Iowa State University would be appreciated." | No published limits; "provided as-is and without warranty" | Yes as a courtesy; university server, no SLA, per-browser radar tiles | **Verified** (live + source) | **OK with conditions** | mesonet.agron.iastate.edu/disclaimer.php; github.com/akrherz/iem `htdocs/api/index.php` |
| 15 | ACIS | Browser | Terms not read | – | – | Unknown | Provisional | **Provisional: Ambiguous** | rcc-acis.org/docs_webservices.html (not reachable) |
| 16 | USNO API | Browser | Terms not read; US Navy | – | – | Unknown | Provisional | **Provisional: OK with conditions** | aa.usno.navy.mil/data/api (not reachable) |
| 17 | NASA ISS sightings (scraped, republished as JSON) | Build | Terms not read | No NASA insignia; no endorsement (reported) | Fixed load | Yes | Provisional | **Provisional: OK with conditions** | nasa.gov/nasa-brand-center/images-and-media (not reachable) |
| 18 | NOAA NODD (HRRR, RRFS, NBM) | Build + owner data | **Yes**: "can be used as desired". RRFS entry: "CC0-1.0 … There are no restrictions on the use of the data." | "NOAA requests attribution … not permissible to state or imply endorsement … If you modify NOAA data, you may not state or imply that it is original" (app says "Not endorsed by NOAA") | Free | Yes | **Verified** (NOAA-managed registry entries, source) | **OK** | github.com/awslabs/open-data-registry `datasets/noaa-{hrrr-pds,rrfs,nbm}.yaml` |
| 19 | NCEI (Storm Events, Access Data Service) | Build | NCEI page not read | – | – | Yes | Provisional | **Provisional: OK** | ncei.noaa.gov (not reachable) |
| 20 | ECMWF IFS open data | Owner R2 data | "By downloading data from the ECMWF open data dataset, you agree to the terms: Attribution 4.0 International (CC BY 4.0)." | Credit shown: "© ECMWF, CC BY 4.0 … Not endorsed by ECMWF". ECMWF general terms page not read | – | Yes | **Verified** (ECMWF's own repo README); ToS page Provisional | **OK with conditions** | github.com/ecmwf/ecmwf-opendata README; apps.ecmwf.int/datasets/licences/general/ (not reachable) |
| 21 | Google Fonts (Archivo, Archivo Black) | Browser | **Yes**: SIL OFL 1.1 | Keep OFL notice if self-hosted. Google's privacy/IP-logging details are Provisional | None | Yes | **Verified** (licence file in google/fonts repo) | **OK** | raw.githubusercontent.com/google/fonts/main/ofl/archivo/OFL.txt |
| 22 | Google Calendar API / OAuth | Browser, opt-in | Allowed under Google API terms (not read) | Google User Data Policy (not read) | Reportedly: unverified apps using sensitive scopes are capped at 100 users for the life of the project | No until verified | Provisional | **Provisional: OK with conditions** | support.google.com/cloud/answer/7454865 (not reachable) |
| 23 | Google Apps Script analytics | Browser | Owner's own; quotas not read | Personal data: needs a privacy notice | Quotas unknown | Probably not at scale | Provisional | **Provisional: OK with conditions** | developers.google.com/apps-script/guides/services/quotas (not reachable) |
| 24 | **GitHub Pages** (main site and maps data) | Host | **No** for commercial SaaS: "not intended for or allowed to be used as a free web-hosting service to run your online business, e-commerce site … or providing commercial software as a service (SaaS)" | – | "soft bandwidth limit of 100 GB per month"; site ≤1 GB | **No** | **Verified** (source) | **Not OK for commercial** | github.com/github/docs `content/pages/getting-started-with-github-pages/github-pages-limits.md` |
| 25 | `raw.githubusercontent.com` feeds; `api.github.com` | Browser | GitHub ToS not read | – | API: "The primary rate limit for unauthenticated requests is 60 requests per hour" (Verified). raw.githubusercontent.com limits not documented | No (not a CDN) | Provisional (API limit Verified) | **Provisional: OK with conditions** (move for production) | github.com/github/docs `data/reusables/rest-api/primary-rate-limit-unauthenticated-users.md` |
| 26 | Cloudflare R2 `r2.dev` URL | Browser | Allowed for development only | "These capabilities [caching, WAF…] are not available when using the r2.dev development url" | "rate-limited and should only be used for development purposes"; "intended for non-production traffic" | **No**; use a custom domain | **Verified** (source) | **OK with conditions** | github.com/cloudflare/cloudflare-docs `src/content/docs/r2/buckets/public-buckets.mdx` |
| 27 | Cloudflare Pages / Functions / Workers / R2 pricing | Host + server | Yes | "requests to static assets are free and unlimited" | Free: "100,000 per day" (shared with Functions). Paid: "$5 USD per month", "10 million included per month", "+$0.30 per additional million", "30 million CPU milliseconds included". R2: 10 GB-month, 1M Class A, 10M Class B free; egress free; $0.015/GB-month, $4.50/M Class A, $0.36/M Class B | Only with paid plan at volume | **Verified** (source) | **OK with conditions** | cloudflare-docs `pages/functions/pricing.mdx`, `workers/platform/pricing.mdx`, `r2/pricing.mdx` |
| 28 | raw.githack.com | Demo host | Not read | – | – | No | Provisional | **Provisional: demo only** | – |
| 29 | us-atlas (Census boundaries) and Natural Earth | Shipped | Yes: ISC (us-atlas); Natural Earth: "Everything here is public domain." | Credit shown | – | Yes | **Verified** (repo licence file + Natural Earth source) | **OK** | `assets/maps/us-atlas-LICENSE`; github.com/nvkelso/natural-earth-vector LICENSE.md |
| 30 | GeoNames (via all-the-cities) | Shipped | Reported CC BY 4.0 | "GeoNames (CC BY 4.0)" is shown on maps and exports | – | Yes | Provisional | **Provisional: OK with conditions** | geonames.org/export (not reachable) |
| 31 | Vendored libraries; Open Sans glyphs | Shipped | Yes: BSD-3, MIT, ISC, Apache-2.0 | Notices shipped; banners retained | – | Yes | **Verified** (repo licence files) | **OK** | `assets/vendor/*LICENSE*`; `assets/maps/fonts/open-sans-v1/LICENSE.txt` |
| 32 | LoC Bain 1913 photo (embedded) | Shipped | Reported "No known restrictions on publication" | Credit shown | – | Yes | Provisional | **Provisional: OK** | loc.gov/item/2014691624/ (not reachable) |
| 33 | Nadocast | Link only | Code is MIT; nothing copied or fetched | – | – | n/a | **Verified** (repo) | **OK** | github.com/brianhempel/nadocast |
| 34 | News and archive sites | Link only | No licence needed to link; nothing embedded | – | – | n/a | **Verified** (code inspection) | **OK** | – |
| 35 | Dev/CI tools | CI only | Apache-2.0 / BSD (package metadata, not re-read) | Not distributed | – | n/a | Provisional | **Provisional: OK** | – |

**Verdict counts (35 rows):**

| Evidence | Total | OK | OK with conditions | Demo only | Ambiguous | Not OK for commercial |
|---|---|---|---|---|---|---|
| **Verified** | **20** | 6 (rows 18, 21, 29, 31, 33, 34) | 12 (rows 2, 4, 5, 6, 7, 8, 10, 12, 14, 20, 26, 27) | 0 | 0 | 2 (rows 1, 24) |
| **Provisional** | **15** | 3 (rows 19, 32, 35) | 8 (rows 3, 13, 16, 17, 22, 23, 25, 30) | 1 (row 28) | 3 (rows 9, 11, 15) | 0 |

**What changed from revision 1:**

- Nominatim and NIFC are now verified, and both moved to OK with conditions.
- AirNow is split into two rows: the ArcGIS layers are verified OK with conditions; the file feed is provisional and ambiguous.
- The key new verified fact: **Open-Meteo's ensemble API needs the Professional plan or higher**, so the $29 Standard plan is not enough for this app.

---

## 3. Verified problems in detail

### 3.1 Open-Meteo (Verified: not OK for commercial use on the free API)

**Quoted terms** (`terms/+page.svelte`, `pricing/+page.svelte`, `licence/+page.svelte`, main branch, read 2026-12-01):

- "You may only use the free API services for non-commercial purposes."
- "Websites or apps that have subscriptions or display advertisements." / "Commercial products or promotional activities." (examples of commercial use)
- "We reserve the right to block applications and IP addresses that misuse our service without prior notice."
- "A subscription grants a commercial use licence and an API key for the dedicated customer endpoint at customer-api.open-meteo.com."
- Plan table: Standard "1M calls / month"; Professional "5M calls / month"; Enterprise ">50M calls / month".
- **"Historical, climate, ensemble, and satellite radiation APIs require the Professional API Plan or higher."**
- "Requests for data covering more than 10 weather variables or extending over a period of more than 2 weeks for a single location are considered multiple API calls."
- "A usage statistics portal is under development. Until it is available, monthly limits are not enforced."
- "For workloads in the billions, self-hosting the open-source server is the practical path." The server code is AGPLv3 (README).
- "Commercial plans add a dedicated endpoint, an API key, and a 99.9% uptime target."

**Prices: Provisional.** The pricing page renders prices from Stripe pricing tables (`prctbl_1NL5gcLNZMSyEuRUSx6dv3vF`, `prctbl_1MJg0iLNZMSyEuRUvpoeTHOb`), which could not be read. Open-Meteo's own blog post, seen only as a search excerpt, gives Standard $29/month and Professional $99/month. Treat both as **estimates** until open-meteo.com/en/pricing is opened in a browser.

**What this app uses.** Model Blend, Winter, broadcast PoP and the Event Manager use `ensemble-api.open-meteo.com` (ECMWF ENS, GEFS, RRFS ensemble). The minimum compliant plan is therefore **Professional**, or Standard if every ensemble feature is removed.

**Underlying data** (licence page, Verified):

- CC-BY: ECMWF, DWD, KNMI, DMI, MetNO, BOM, CMA, MeteoSwiss.
- **UK Met Office: CC-BY-SA.**
- No licence type stated: NOAA NCEP, CMC, Météo-France, JMA.

### 3.2 GitHub Pages (Verified: not OK for commercial)

Quoted in row 24. The fix is to serve production from Cloudflare Pages, which already hosts the beta. Static requests there are "free and unlimited" (verified).

### 3.3 Nominatim (Verified: OK with conditions)

The policy permits low-volume use with caching and attribution. It explicitly warns commercial apps serving paying customers about limited capacity and possible withdrawal of access. Keep it as a fallback only, and never in an autocomplete flow.

### 3.4 Verified operating conditions to keep

- **NWS:** the forwarder sends a User-Agent, but the direct browser calls cannot.
- **AWC:** 100 requests/minute and no CORS. The forwarder is required.
- **NOMADS:** 120 hits/minute per IP.
- **r2.dev:** development only.
- **Cloudflare Workers Free:** 100,000 requests/day.
- **IEM, NWS and EPA:** no endorsement, plus attribution where requested.

---

## 4. Unresolved providers

### Per-page-view assumptions

These are estimates from reading the code; no traffic was measured.

- **Page mix:** 30% forecast pages (Model Blend, Winter, Severe, Thunder); 40% Threat Map and Event Manager; 30% Almanac, Maps and other.
- **Open-Meteo:**
  - A Blend view makes about 9 requests (6 deterministic + 3 ensemble). An event view makes about 2 to 6. Almanac makes 1.
  - Averaged over the mix, with the browser's 15 to 60 minute caches, that is about **4 Open-Meteo requests per page view, 1 of them ensemble**.
  - Each request is about 1 weighted call: 10 hourly variables for 7 days stays inside Open-Meteo's published 10-variable / 14-day unit.
  - Sensitivity: a code comment in `ops-data.js:189` says an ensemble call "costs Open-Meteo ~9–15 times a plain one". That weighting is **not** in Open-Meteo's published rules. If it applies, multiply the ensemble share by about 12, giving roughly 15 weighted calls per view.
- **Geocoder (LocationIQ or Nominatim):** 0.02 user searches per view.
- **ACIS:** 0.3 requests per view. **USNO:** 0.1 per view.
- **Server-side providers (FAA, AirNow files, HMS) and NASA:** bounded by cache TTLs or the fixed schedule, so they do not scale with views.
- **Cloudflare Functions:** about 8 requests per view, including Threat Map refreshes.
- **R2 reads:** about 1.5 per view. **raw.githubusercontent.com:** about 1 per view.
- **Google Calendar sign-ins:** about 1 per customer, not per view.
- **Analytics events:** about 3 per view.

### Volume levels

| Level | Customers | Page views/month | Open-Meteo calls/month (4/view; ensemble-weighted 15/view) | Geocoder searches/month | Functions requests/month |
|---|---|---|---|---|---|
| (a) Pilot | ~25 | ~5k | 20k (75k) | ~100 | ~40k (~1.3k/day) |
| (b) Growth | ~250 | ~100k | 400k (1.5M) | ~2k | ~800k (~27k/day) |
| (c) Scale | ~2,500 | ~2M | 8M (30M) | ~40k (~1.3k/day) | ~16M (~530k/day) |

### Per provider

**Open-Meteo: pricing unresolved (licence terms verified).**

- Terms URLs: open-meteo.com/en/terms, /en/pricing, /en/licence. Verified via the source repository.
- Still unverified: the dollar prices (Stripe table), whether ensemble calls carry extra weight, and the Enterprise price.
- Restrictions: commercial use needs a plan; ensembles need Professional or higher; UK Met Office data is CC-BY-SA.
- Free commercial alternatives: NWS gridpoints/NBM, NOAA NODD (HRRR, RRFS, GFS, NBM, GEFS; CC0) and ECMWF open data (CC BY 4.0). All are free, but you would need your own point-extraction service, which is new infrastructure.
- Self-hosting: the AGPLv3 Open-Meteo server on a VPS with about 8 vCPU, 32 GB RAM and 0.5 to 1 TB disk is **about $60–150/month (estimate)**, plus operations time.
- Cost by level:
  - (a) Pilot: **Professional, about $99/month (estimate)**. The free tier's volume would be enough, but it cannot be used commercially.
  - (b) Growth: 0.4M to 1.5M calls fits Professional's 5M, so **about $99/month (estimate)**.
  - (c) Scale: 8M to 30M calls exceeds Professional. Enterprise is ">50M" and its price is unpublished. Options:
    - Self-host at about $60–150/month (estimate).
    - **Proxy and cache server-side** by location. 200 distinct locations, deterministic refresh every 15 minutes and ensembles every 60 minutes, come to about 200 × (6×96 + 3×24) ≈ 130k calls/day, or about 3.9M/month. That fits Professional at **about $99/month (estimate)**.

**LocationIQ.**

- Terms URLs: locationiq.com/pricing, locationiq.com/tos, help.locationiq.com.
- Still unverified: the free-plan commercial clause, the daily cap (5k or 10k), the 48 h caching limit, and all paid prices.
- Restrictions: a link-back is required; the cap may be hard; the token is visible in client code.
- Free alternatives:
  - US Census Geocoder: street addresses only, no venues. Its terms are also provisional.
  - Nominatim (verified): low volume, as a fallback.
- Cost by level: (a) **$0**; (b) **$0**; (c) **$0** while under about 1.3k/day against the reported 5k/day cap. If the free plan is not usable commercially, the cheapest paid plan is **about $45–100/month (estimate)**.

**ACIS (Regional Climate Centers).**

- Terms URLs: rcc-acis.org/docs_webservices.html, rcc-acis.org.
- Still unverified: everything — the commercial position, attribution, and limits.
- Restrictions: unknown. The RCCs are university-hosted and NOAA-funded, and tolerance for automated browser traffic is unknown.
- Free alternatives: NWS CLI products via api.weather.gov (verified free for any purpose) for daily climate. NCEI GHCN-Daily via the Access Data Service for records; its terms are provisional.
- Cost by level: **$0 / $0 / $0** (estimate; no published fees). At 600k requests/month in the scale case, contact ACIS first.

**AirNow file feed (files.airnowtech.org).**

- Terms URL: docs.airnowapi.org/docs/DataUseGuidelines.pdf.
- Still unverified: the exact labelling and notification obligations, and the commercial wording.
- Restrictions: possibly a duty to notify agencies of products built on the data.
- Free alternative: the EPA ArcGIS layers (verified "Use constraints: None") already in use.
- Cost by level: **$0 / $0 / $0**. It is server-cached, so it does not scale with views.

**FAA NAS Status.**

- Terms URLs: nasstatus.faa.gov; faa.gov data disclaimer pages.
- Still unverified: whether any terms exist for the JSON endpoints.
- Restrictions: undocumented API; risk of change or blocking.
- Free alternatives: the FAA SWIM services (registration required; terms not read).
- Cost by level: **$0 / $0 / $0** (server-cached).

**USNO API.**

- Terms URLs: aa.usno.navy.mil/data/api and its "Public Use" page.
- Still unverified: the terms text, any request ID, and limits.
- Restrictions: probably none (federal), but unconfirmed.
- Free alternative: compute sun and moon times locally. `almanac-core.js` already implements the NOAA solar algorithm. Moon phases are computable without a service.
- Cost by level: **$0 / $0 / $0**. The local alternative is a one-off development cost only.

**NASA ISS sightings.**

- Terms URLs: nasa.gov/nasa-brand-center/images-and-media; spotthestation.nasa.gov.
- Still unverified: reuse and scraping terms.
- Restrictions: probably no NASA insignia or endorsement allowed.
- Free alternatives: compute passes from public TLEs with an open-source library (licence to be checked).
- Cost by level: **$0 / $0 / $0** (fixed 4 fetches/day).

**NESDIS HMS smoke.**

- Terms URL: ospo.noaa.gov.
- Still unverified: NESDIS's own data-use statement.
- Restrictions: probably none (federal).
- Free alternative: the NDGD smoke layer on `mapservices.weather.noaa.gov` (verified NWS) already in use.
- Cost by level: **$0 / $0 / $0** (server-cached).

**Google Calendar OAuth.**

- Terms URLs: support.google.com/cloud/answer/7454865; Google API Services User Data Policy.
- Still unverified: the 100-user cap and the verification requirements.
- Restrictions: the cap blocks growth until the app is verified.
- Free alternative: ICS file or URL import, with no OAuth.
- Cost by level: (a) **$0**, under 100 users; (b) and (c) **$0** in fees but verification work is needed (estimate). Verification may take weeks or months.

**Google Apps Script analytics.**

- Terms URL: Apps Script quotas page.
- Still unverified: quotas and terms for this use.
- Restrictions: quota exhaustion at scale.
- Free alternative: log to the owner's Cloudflare Workers and R2. This is within the plan costs already listed (estimate).
- Cost by level: (a) **$0**; (b) **$0**; (c) **$0–5/month (estimate)** if moved to Workers.

**GeoNames.**

- Terms URL: geonames.org/export.
- Still unverified: the CC BY 4.0 text itself.
- Restrictions: attribution, which is already shown.
- Free alternative: Natural Earth populated places (verified public domain).
- Cost by level: **$0 / $0 / $0**.

**Library of Congress Bain photo.**

- Terms URL: loc.gov/item/2014691624/.
- Still unverified: the rights advisory text.
- Restrictions: probably none. A 1913 publication is public domain in the US by age, but that is my inference, not a verified source.
- Free alternative: none needed.
- Cost by level: **$0**.

**raw.githubusercontent.com and raw.githack.com.**

- Terms URL: GitHub Terms of Service; githack.com.
- Still unverified: GitHub's raw-content limits and the githack terms.
- Restrictions: not production CDNs.
- Free alternative: serve the feeds from Cloudflare Pages static hosting (verified free and unlimited).
- Cost by level: **$0**.

**NCEI.**

- Terms URL: ncei.noaa.gov.
- Still unverified: NCEI's data-use text.
- Restrictions: probably none (federal).
- Free alternative: none needed.
- Cost by level: **$0** (build-time only).

### Verified-price infrastructure at the three levels

| Item | (a) Pilot | (b) Growth | (c) Scale |
|---|---|---|---|
| Cloudflare Pages static hosting | $0 | $0 | $0 |
| Pages Functions | $0 (free, 100k/day) | $0 (~27k/day average; move to paid if peak days approach 100k) | $5 + 6M × $0.30 = **$6.80/month (verified prices; volume estimate)** + CPU above 30M ms at $0.02/M ms |
| R2 reads (~1.5/view) | $0 | $0 | $0 (3M < 10M free Class B) |
| R2 storage (5–20 GB, estimate) | $0–0.15 | $0–0.15 | $0–0.15 |
| Domain for production and the R2 custom domain | ~$10–15/year (estimate) | same | same |
| **Infrastructure total** | **about $0/month + domain** | **about $0–5/month + domain** | **about $7–10/month + domain** |

**Total recurring cost** (infrastructure + Open-Meteo Professional + LocationIQ free; all estimates):

| Level | Monthly total | Open-Meteo assumption |
|---|---|---|
| (a) Pilot | about $99 | Professional |
| (b) Growth | about $99–105 | Professional |
| (c) Scale | about $105–110 | Professional, with server-side cache |
| (c) Scale | about $70–160 | Self-hosting instead |

---

## 5. Attribution and credit lines the app must show

**Verified requirement:**

- **Open-Meteo:** "Weather data by Open-Meteo.com (CC BY 4.0)", with a link, next to the data.
- **OpenFreeMap / OpenMapTiles / OpenStreetMap:** credit on every street map and on exports.
- **Nominatim:** "© OpenStreetMap contributors".
- **ECMWF:** "© ECMWF, CC BY 4.0, modified (cropped and encoded) by Forecast Ops. Not endorsed by ECMWF".
- **NOAA/NWS:** no endorsement, no logo, and never present edited material as official. Keep "Not endorsed by NOAA" and "Model guidance, not an official forecast".

**Verified request (not mandatory):**

- NOAA NODD attribution.
- "Iowa Environmental Mesonet of Iowa State University". Add this credit to the radar/HRRR layers.
- "Acknowledgement of the EPA" on the AirNow layers, plus the "preliminary" label (keep it).

**Provisional:**

- "Search by LocationIQ.com"
- "GeoNames (CC BY 4.0)"
- "Bain News Service / Library of Congress"

**Licence files:** keep `assets/vendor/*LICENSE*`, the Open Sans `LICENSE.txt` and `us-atlas-LICENSE` deployed. If Archivo is self-hosted, ship its OFL.txt with it.

---

## 6. Open questions for the owner

1. What is the business model: subscriptions, ads or B2B? Open-Meteo, GitHub Pages and LocationIQ depend on it.
2. Must the ensemble features stay? Keeping them means Open-Meteo Professional; dropping them allows Standard.
3. Will you route Open-Meteo through a cached Cloudflare Function? That hides the key and caps the number of calls.
4. Is a production domain on Cloudflare available, for the site and the R2 custom domain?
5. Is venue search essential, or are street addresses enough?
6. Should UK Met Office (CC-BY-SA) data be in commercial outputs?
7. Should Calendar import ship to customers? If so, start Google verification.
8. Should the `forecast-ops-maps` pipeline be audited next?
9. What licence applies to your own code? There is no top-level LICENSE.

---

## 7. Prioritised remediation plan (updated)

| Pri | Item | Evidence | Risk if left | Recommended action | Effort | Recurring cost |
|---|---|---|---|---|---|---|
| 1 | Open-Meteo free API in a commercial product, including the **ensemble API** | Verified | Breach of terms; blocking without notice; core pages fail | Subscribe to **Professional**, or Standard only if ensembles are dropped. Proxy calls through a cached Cloudflare Function holding the key. Re-assess self-hosting at scale | M | ~$99/month (estimate; price unverified) |
| 2 | Production on GitHub Pages, plus feeds on raw.githubusercontent.com | Verified (Pages) | GitHub prohibits commercial SaaS on Pages; 100 GB/month soft limit | Serve the site and feeds from Cloudflare Pages | M | $0 (verified) + domain ~$10–15/year (estimate) |
| 3 | r2.dev data URL | Verified | Throttling; no cache or WAF | Attach a custom domain to the bucket | S | $0 within the R2 free tier (verified) |
| 4 | Nominatim as a provider for paying customers | Verified | Access may be withdrawn | Use LocationIQ in production with a production-origin token; keep Nominatim as a rare fallback | S | $0 at all three levels if LocationIQ's free plan holds (provisional) |
| 5 | Cloudflare Functions quota | Verified | Errors after 100k requests/day | Move to Workers Paid when nearing the cap (about the scale level) | S | $5/month + $0.30 per extra million (verified) |
| 6 | Direct browser calls to the NWS API | Verified | No User-Agent; per-user load | Route all NWS calls through `/api/nws` | S | covered by item 5 |
| 7 | ACIS terms | Provisional | Unknown commercial position | Email ACIS; plan a fallback to NWS CLI or NCEI | S | $0 |
| 8 | AirNow file-feed guidelines | Provisional | Possible notification duty | Read the guidelines PDF; notify if required | S | $0 |
| 9 | Google Calendar OAuth | Provisional | Reported 100-user cap | Start verification, or offer ICS import | M | $0 |
| 10 | FAA NAS Status | Provisional | Undocumented API | Keep fallbacks; ask FAA, or evaluate SWIM | S | $0 |
| 11 | IEM per-browser radar | Verified | Courtesy and load on a university server | Notify IEM; cache through a Function, or use the NOAA mapservices radar | S–M | within item 5 |
| 12 | USNO and NASA ISS | Provisional | Low | Compute locally, or confirm their terms | S–M | $0 |
| 13 | UK Met Office CC-BY-SA in the blend | Verified (Open-Meteo licence page) | Share-alike may apply to derived outputs | Keep it off by default in the commercial product | S | $0 |
| 14 | Google Fonts and analytics privacy | Partly provisional | GDPR exposure | Self-host Archivo (OFL, verified); publish a privacy notice | S | $0 |
| 15 | Credits page | – | Missing credits on exports and print | Add a "Data sources and licences" page; add OSM, OFM and IEM credits to exports | S | $0 |
| 16 | Finish verification | – | Provisional findings | Allow the hosts below and re-run this audit | S | $0 |

### Hosts that must be reachable to finish verification

These failed DNS resolution from this session's network policy on 2026-12-01:

| Host | Needed for |
|---|---|
| open-meteo.com | Live terms and pricing; prices also need the Stripe pricing-table embed, so a real browser is required |
| locationiq.com, help.locationiq.com | LocationIQ plan terms and limits |
| docs.airnowapi.org | AirNow Data Use Guidelines |
| www.rcc-acis.org | ACIS terms |
| aa.usno.navy.mil | USNO API terms |
| www.nasa.gov, spotthestation.nasa.gov | NASA reuse terms |
| www.faa.gov | FAA data terms |
| www.ospo.noaa.gov, www.nesdis.noaa.gov | HMS smoke data-use statement |
| www.ncei.noaa.gov, www.noaa.gov | NCEI and NOAA policies |
| www.geonames.org | GeoNames licence |
| www.loc.gov | Bain photo rights advisory |
| developers.google.com, support.google.com | Google Fonts privacy, OAuth verification, Apps Script quotas |
| www.ecmwf.int, apps.ecmwf.int, forum.ecmwf.int | ECMWF terms of use and attribution guidance |
| creativecommons.org | CC BY 4.0 and CC-BY-SA legal code |
| operations.osmfoundation.org | Live Nominatim policy (the source copy was verified) |
| www.census.gov, geocoding.geo.census.gov | Census geocoder terms |
| registry.opendata.aws | Live NODD entries (the source copy was verified) |
| docs.github.com | Live GitHub docs (the source copy was verified) |
| web.archive.org | Archived copies of any of the above |

---

### Sources read first-hand (Verified), 2026-12-01

**Publisher source repositories:**

- https://raw.githubusercontent.com/open-meteo/open-meteo-website/main/src/routes/en/terms/+page.svelte, `…/pricing/+page.svelte`, `…/licence/+page.svelte`; https://github.com/open-meteo/open-meteo
- https://raw.githubusercontent.com/openstreetmap/owg-website/master/policies/nominatim.md
- https://github.com/akrherz/iem/blob/main/htdocs/api/index.php
- https://raw.githubusercontent.com/awslabs/open-data-registry/main/datasets/noaa-hrrr-pds.yaml, `noaa-rrfs.yaml`, `noaa-nbm.yaml`
- https://raw.githubusercontent.com/ecmwf/ecmwf-opendata/main/README.md
- https://raw.githubusercontent.com/github/docs/main/content/pages/getting-started-with-github-pages/github-pages-limits.md; https://raw.githubusercontent.com/github/docs/main/data/reusables/rest-api/primary-rate-limit-unauthenticated-users.md
- https://raw.githubusercontent.com/cloudflare/cloudflare-docs/production/src/content/docs/r2/buckets/public-buckets.mdx, `…/pages/functions/pricing.mdx`, `…/workers/platform/pricing.mdx`, `…/r2/pricing.mdx`
- https://raw.githubusercontent.com/google/fonts/main/ofl/archivo/OFL.txt
- https://github.com/nvkelso/natural-earth-vector/blob/master/LICENSE.md
- https://github.com/brianhempel/nadocast

**Live publisher pages:**

- https://openfreemap.org/, https://openfreemap.org/tos/
- https://www.weather.gov/documentation/services-web-api, https://www.weather.gov/disclaimer
- https://www.nhc.noaa.gov/disclaimer.shtml
- https://www.weather.gov/media/notification/pdf2/scn21-32nomad_changes.pdf
- https://aviationweather.gov/data/api/
- https://api.water.noaa.gov/nwps/v1/docs/swagger.json
- https://mesonet.agron.iastate.edu/disclaimer.php
- https://www.airnow.gov/about-the-data/

**ArcGIS Online item metadata** (`https://www.arcgis.com/sharing/rest/content/items/<id>?f=json`):

- `d1c32af3212341869b3c810f1a215824`, `4181a117dc9e43db8598533e29972015` (NIFC)
- `2d718d2733a74d1689d72b922c0ac4f4`, `ec63f6f7f7b4460792ce83764c131c7a` (EPA AirNow)

**Repository licence files:** `assets/vendor/*LICENSE*`, `assets/maps/us-atlas-LICENSE`, `assets/maps/fonts/open-sans-v1/LICENSE.txt`.
