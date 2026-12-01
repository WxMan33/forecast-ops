# Phase 3 findings: real-world threat testing (step 2), with the licensing summary (step 1)

Review date: 2026-12-01. Build tested: shared beta, `beta-previews` 4521ed6e (threats.js?v=863c99c129). Hosts: raw.githack.com (main runs) and
forecast-ops-beta.pages.dev (targeted probes). No app, production or beta changes; no GitHub Actions runs.

## How it was tested

| Run | What | Result |
|---|---|---|
| Scenario review (`tools/threats-scenario-review.js`) | 35 cases × desktop/phone: severe, flood, winter, fire, smoke/AQ, tropical, coastal, heat/cold, multi-hazard, overlap, quiet, expired, outage, live | 70/70 captured, layer stack correct 70/70, no page errors |
| Heat and cold (`tools/threats-heat-cold-check.js`) | SYNTHETIC, labelled "TEST REPLAY" alerts (no archived event exists): Extreme Heat Warning + Heat Advisory (Phoenix), Extreme Cold Warning + Cold Weather Advisory (Minneapolis), venue outside (Miami), alerts feed 503 | 8/8 pass. Synthetic only: heat and cold are NOT validated against a real event |
| Data integrity (`tools/threats-data-integrity-check.js`) | each of 18 feeds fails (abort or 503) while the rest stays live; desktop and phone | 30 pass, 4 fail (2 real, 2 test false alarm), 2 not exercised |
| Targeted probes | Day 1/Day 2 buttons with SPC down; gauges down on the flood replay | 1 release blocker confirmed; gauge failure not exercisable |
| Regression rerun | 6 older tools that failed on githack's interstitial, rerun with notice handling | see "Regression rerun" |

## Release blockers

| # | Finding | Evidence | Kind |
|---|---|---|---|
| B1 | **"Later at the venue / Forecast for later" says "Day 1 · No severe or thunder area" when the SPC outlook is down or was never loaded.** `laterButtons()` (assets/threats.js ~1243) prints that text whenever no outlook polygon is found, without checking source status. With SPC blocked, the same panel's source list says "SPC Day 1 outlook · Not responding" while the button says no area. With only the heat layer on, SPC is never requested (0 requests) and the button still says "No severe or thunder area". This is also the user-reported "outlook summary doesn't match the selected hazard". | later-*-spcdown.png, later-sev-*.png | App defect |
| B2 | **Phone summary line says "No fire weather area at the venue" when the SPC fire outlook fails.** `peek()` fire branch (~1501) ignores source status; the panel body itself correctly says "Not confirmed". The desktop panel is right; the collapsed phone sheet, the first thing a phone user reads, is wrong. | integrity fire-outlook desktop/phone | App defect |

Both are small fixes (use the existing `olUnknown()` / source-status checks, as the Day-view peek already does) — est. 1–2 h including tests.

## High priority

| # | Finding | Kind |
|---|---|---|
| H1 | **Expiration times with no day.** "Until 5:00 AM EST · 39 h 30 min left" (Coastal Flood Warning), "Until 7:00 PM EST · 6 h left" (watch), heat "30 h left". Anything that does not expire today needs the weekday ("until Mon 5:00 AM EST"). Found in 40 of 70 captures. `fmtTime` already supports `{day:true}`. ~1–2 h. | App (communication) |
| H2 | **Redundant messaging, worst on phone.** The venue alert is repeated 2–3 times in the sheet (venue card, "Most urgent now" list, collapsed peek); multi-zone warnings show as several identical rows ("Coastal Flood Warning … 1 zone", "Coastal Flood Warning … 5 zones"), and Flash Flood Warning ×5 in the live list. Group identical event + expiry into one row with the zone count. ~3–5 h. | App (communication) |
| H3 | **Hazard mismatch in summaries.** Besides B1, the Day-view peek always says "No severe risk area"/"Highest: …" (SPC) even when the selected layers are flood/winter/heat. Summaries should follow the hazards on. ~2–3 h (with B1). | App (communication) |
| H4 | **Upcoming warning shown on demand has no "FROM …" map label** (alertlayout 29/32: the polygon is drawn dashed and faint correctly; the label is missing at 1440/390/360). Needs a 30-min triage to decide whether the label decluttering dropped it (app) or the check is outdated (tool). | Needs triage |
| H5 | **Gauge failures are silent and untested.** Gauges are fetched only around visible flood warnings; on failure the page retries quietly and no source row says gauges are unavailable. Neither the live nor the flood replay case triggered a gauge request, so the failure path is unverified. Add a fixture that triggers gauges, plus a source-status row. ~2–3 h. | Coverage gap + likely app gap |

## Improvements

- **Map readability (dark basemap).** City labels are small, low-contrast grey; interstate shields and road names are faint under fills; on phone, the translucent time-tab panel covers the top quarter of the map with labels showing through; header, tabs and controls take about a third of the phone screen before the map starts. Alert labels (outlined caps) are legible but heavy and can stack. Light basemap was not captured in this run (all scenarios used dark): add a light pass before release.
- **Scenario default time.** archive-mtr opens after the tornado warning was cancelled, so the case meant to show "tornado warning AT the venue" shows "cancelled · it was near the venue" (correctly worded). Pick a replay time inside the warning for demos.
- **"Near Jacksonville"** grouping header for Daytona/Flagler items reads oddly; group by the venue's nearest city or the NWS office.
- **Live sources flaked during testing** (SPC Day 1 outlook, SPC storm reports, 2–3 sources "not responding" on some live runs). The page labelled them correctly ("Risk unknown", "status unknown"); worth a feed-health check of SPC timeouts, ideally routed through the existing /api/spc forwarder.

## Passed (communicated accurately)

- Inside / near / outside wording with distance ("1 mile west of the venue · The venue is outside the warning area") — severe, flood, winter, coastal, tropical, fire.
- Ended alerts are reported as ended, not as active or as clear ("Tornado Warning cancelled by NWS at 1:22 PM").
- Alerts outage: "Last known … / Last confirmed 3:41 PM", "sources not responding"; never "no alerts" (alerts abort and 503, both devices; heat/cold 503 case).
- SPC Day 1/2 views with SPC down: "Risk unknown · SPC Day 1 outlook not responding" (the view itself; see B1 for the buttons).
- WPC ERO, MDs, storm reports, WSSI, NIFC, HMS smoke, AirNow, NHC, radar, MRMS rain fallen, WPC rain to come, NWS point forecast: each failure flagged, no false all-clear.
- Layer order (fills → radar/rain → boundaries → roads → outlines/markers → labels): correct in 70/70 captures.
- Heat and cold (synthetic): named at the venue, drawn, distinct colours, legend group; outside venue not claimed.

## Defect vs test-tool drift vs hosting

| Item | Class |
|---|---|
| B1, B2, H1–H3, H5 (status row) | Application |
| Integrity "nifc" fail ("No active fire weather alerts" matched my "no fire" pattern; NIFC was correctly flagged) | Test tool (my pattern), not a defect |
| Regression tools failing on "External Content Notice" | Hosting (githack interstitial) + older tools without notice handling |
| auto: WPC-only point (phone failed, desktop passed the same case) | Live-data drift: the point is picked from live WPC data and live SPC changed between runs; replace with a fixture |
| githack serving a stale JS/CSS against new HTML | Hosting/cache |
| Heat-cold injection first refused (no `X-Upstream-Fetched-At`) | Correct app behaviour (refuses unverifiable answers); tool fixed |

## Regression rerun (with notice handling)

REGRESSION_RESULTS

## Moving beta testing off githack (evaluation only, no changes made)

Findings:
- **forecast-ops-beta.pages.dev already serves the current `beta-previews` head** (stamp 863c99c129 = 4521ed6e), built by Cloudflare Pages' own Git integration (no GitHub Actions minutes). Playwright loads it here with no interstitial; a full live load reached all data hosts (SPC, NWS, NOAA map services, OpenFreeMap, NWPS, IEM) with 200s.
- **Branch previews** (`claude-<branch>.forecast-ops-beta.pages.dev`) are built too, but this environment's proxy blocks them (status 000). Wildcards cannot be allowlisted; each branch host would need its own exact entry.

Recommendation:
1. Point all beta-testing tools at `https://forecast-ops-beta.pages.dev` for shared-beta testing now (no infrastructure change; tools already take the host as an argument). Drop `.html` (it 308-redirects to `/threats`).
2. For unmerged work, use **one fixed preview branch name** (e.g. `preview`), so the host `preview.forecast-ops-beta.pages.dev` is a single exact allowlist entry; candidate branches are pushed there for testing. One environment allowlist change, approved by you.
3. Keep githack only as a fallback. Benefits: no interstitial, no stale-cache mismatch, the same origin and /api/* forwarders as production-style hosting, and it rehearses the planned move of production to Cloudflare Pages (licensing item: GitHub Pages is not for commercial SaaS).
Trade-offs: Pages builds take ~1 min per push (githack is instant); preview deploys count toward Cloudflare's monthly build quota on the Free plan (provisional: the exact quota was not verified first-hand in this audit); a fixed preview branch means one candidate at a time.

Note: the page on pages.dev called NWS and SPC directly rather than via /api/* in this run; confirm which origins use function mode before relying on the forwarders.

## Licensing (step 1) summary

Full report: `docs/phase3/LICENSING-AUDIT.md` (revision 2). 35 rows: 20 verified first-hand, 15 provisional (search excerpts or pages not reachable from here; web.archive.org was blocked).
- Verified not OK for commercial use: **Open-Meteo free API** (non-commercial only; the ensemble API the app uses needs the Professional plan, est. ~$99/mo, price not read from a verified page) and **GitHub Pages hosting** (no commercial SaaS; Cloudflare Pages $0, verified).
- Verified OK with conditions: Nominatim (access can be withdrawn for commercial apps; use LocationIQ or similar in production), NIFC, AirNow map layers, Cloudflare/R2.
- Unresolved (provisional): AirNow file feeds, ACIS, FAA NAS Status, LocationIQ limits/prices, USNO, NASA ISS, NOAA HMS, GeoNames, a Library of Congress photo, Google OAuth / Apps Script. Each has official URLs, what remains unverified, restrictions, free alternatives and costs in the report, for your separate review.
- Estimated recurring cost: pilot (~5k views/mo) ~$99; growth (~100k) ~$99–105; scale (~2M) ~$105–110 with Open-Meteo cached server-side. Mostly the Open-Meteo plan.

## Prioritised remediation plan (for review; nothing started)

| Order | Item | Effort | Recurring cost |
|---|---|---|---|
| 1 | B1 + B2: no false "no area" from outlook buttons and fire peek | 1–2 h | — |
| 2 | H1: weekday on every expiry not today | 1–2 h | — |
| 3 | H3: summaries follow the hazards on | 2–3 h | — |
| 4 | H2: de-duplicate venue alert and identical multi-zone rows | 3–5 h | — |
| 5 | H4 triage; H5 gauge status row + fixture | 3–4 h | — |
| 6 | Test tooling: point at pages.dev; fixed preview branch; replace live-data auto case with fixture; fix nifc pattern; light-basemap pass | 2–3 h + one allowlist approval | $0 |
| 7 | Licensing: Open-Meteo plan decision + server-side caching; production to Cloudflare Pages; geocoder for production; Google verification decision | per LICENSING-AUDIT.md §7 | ~$99–110/mo |
| 8 | Readability: label contrast and size, phone header height, translucent tab panel | 3–5 h | — |

## Phase 4 opportunities (documented only)

- **Hazard-specific operational intelligence** per venue: for heat, peak impact hours, expected temperature and heat index by hour, overnight relief, and practical considerations (shade, water stations, staff rotation, medical staffing); for cold, wind chill by hour and frostbite time; for severe, the timing window and lead time against event start/end; for flood, rain totals before and during the event, and gauge crest timing.
- **Impact timing against the event schedule**: "the warning ends 2 h before gates open" or "the heat peak overlaps the 1–5 PM sessions".
- **Venue messaging**: a plain-language one-line status per venue, suitable for sharing, always stating when data is unknown.
