# Phase 3 findings (final): real-world threat testing and licensing review

Review date: 2026-12-01. Build tested: shared beta, `beta-previews` 4521ed6e (threats.js?v=863c99c129), on raw.githack.com and on
forecast-ops-beta.pages.dev (Cloudflare Pages, same build). No app, production or beta changes. No GitHub Actions runs.

## 1. What was tested

| Run | Scope | Result |
|---|---|---|
| Scenario review, dark (`tools/threats-scenario-review.js`) | 35 cases × desktop/phone: severe, flood, winter, fire, smoke/AQ, tropical, coastal, heat/cold, multi-hazard, overlap, quiet, expired, outage, live | 70/70 captured, layer order correct 70/70, no page errors |
| Scenario review, light (`THEME=light`) | 12 representative cases × desktop/phone | 24/24 captured, layer order correct, no errors |
| Heat and cold (`tools/threats-heat-cold-check.js`) | SYNTHETIC alerts labelled "TEST REPLAY" (no archived event exists): heat at Phoenix, cold at Minneapolis, outside venue, feed 503 | 8/8. **Synthetic only: heat and cold are not validated against a real event** |
| Feed failures (`tools/threats-data-integrity-check.js`) | 18 feeds, each failed (abort or 503) while the rest stays live | 30 pass, 4 fail (2 real defect, 2 test pattern), 2 not exercised → covered by the gauge test |
| River gauges (`tools/threats-gauge-failure-check.js`, new) | SYNTHETIC Flood Warning on the Ohio River at Cincinnati; gauges ok / abort / 503 | 6/6: gauges drawn when ok; on failure none drawn, no "normal" claim, source flagged "Not responding · status unknown" |
| Targeted probes | Day 1/Day 2 buttons with SPC down or not loaded | release blocker confirmed |
| Existing regression tools | 20 tools; 6 failed on githack | all classified below; no new app defect among them |

## 2. Release blockers (P0)

| # | Finding | Evidence |
|---|---|---|
| B1 | **"Later at the venue / Forecast for later · Day 1 · No severe or thunder area" when the SPC outlook is down or was never loaded.** `laterButtons()` prints it whenever no polygon is found, without checking source status. With SPC blocked, the same panel's source list says "SPC Day 1 outlook · Not responding". With only the heat layer on, SPC is never requested (0 requests), and the button still says "No severe or thunder area". | later-*-spcdown.png, later-sev-*.png |
| B2 | **The collapsed phone sheet says "No fire weather area at the venue" when the SPC fire outlook fails.** The desktop panel correctly says "Not confirmed". The phone summary (`peek()`) ignores source status. | integrity fire-outlook, desktop and phone |
| B3 | **Commercial licensing is not cleared** (see section 8). Two items are verified not OK for commercial use: the Open-Meteo free API and GitHub Pages hosting. 15 findings stay provisional and unresolved until verified against authoritative terms. | LICENSING-AUDIT.md |

B1 and B2 share a root cause. Each summary composes its own "no …" sentence and checks source status independently (143 separate state checks in threats.js). The fix is the shared rule in section 4, not two local patches.

## 3. Findings by severity

### P1

| # | Finding | Kind |
|---|---|---|
| H1 | **Expirations without a day.** "Until 5:00 AM EST · 39 h 30 min left", "Until 11:00 AM MST · 49 h left", "Until 10:41 PM EST · 30 h left". Found in 40 of 70 dark captures and in the light and gauge runs. Anything not ending today needs the weekday. `fmtTime` already supports it. | App (communication) |
| H2 | **Hazard-mismatched summaries.** Besides B1 (SPC-only Day 1/2 buttons whatever the layers), the Day-view phone summary always speaks about SPC severe risk ("No severe risk area", "Highest: …"), even with flood, winter or heat selected. | App (communication) |
| H3 | **River gauge failures: now tested, handled correctly.** Remaining gap: the warning chip says only "⚠ 1 source not responding" without naming gauges, so a phone user must open the source list to learn that flood-stage data is missing. | Improvement to a passing behaviour |

### P2

| # | Finding |
|---|---|
| M1 | **Repeated warnings.** On phone, the venue alert appears 2–3 times (venue card, "Most urgent now" list, collapsed sheet). Multi-segment warnings show as separate identical rows; see section 5. |
| M2 | **Dark basemap readability.** City labels are small, low-contrast grey; road shields and names are faint under fills; alert labels are legible but heavy. |
| M3 | **Light basemap readability.** Cities are clearly better than on dark. Weak on light: pale SPC outlook outlines, yellow watch dashes and lime advisory labels have low contrast; overlapping warnings stack identical "TORNADO WARNING" labels. |
| M4 | **Mobile controls take too much space.** Header, tabs, data/venue row and the translucent time panel cover about a third of a 390 px screen before the map starts; labels show through the translucent panel; venue and data selectors truncate ("SP…", "Ms…"). |
| M5 | Replay defaults: archive-mtr opens after the tornado warning was cancelled (correctly worded, but the demo misses its point). The "Near Jacksonville" group header for Daytona/Flagler items reads oddly. |
| M6 | Live SPC sources (Day 1 outlook, storm reports) intermittently failed during testing. The page labelled them correctly; worth routing through the existing /api/spc forwarder and watching feed health. |

### Passed: communicated accurately

- Inside / near / outside wording with distance ("1 mile west of the venue · The venue is outside the warning area") for severe, flood, winter, coastal, tropical and fire.
- Ended alerts reported as ended ("Tornado Warning cancelled by NWS at 1:22 PM … It was near the venue").
- Alerts outage: "Last known …", "Last confirmed 3:41 PM", "sources not responding". Never "no alerts" (abort and 503, both devices, also with heat/cold).
- SPC Day views with SPC down: "Risk unknown · SPC Day 1 outlook not responding" (the buttons are the exception, B1).
- WPC ERO, MDs, storm reports, WSSI, NIFC, HMS smoke, AirNow, NHC, radar, MRMS rain fallen, WPC rain to come, NWS point forecast and river gauges: each failure flagged, no false all-clear.
- Layer order (fills → radar/rain → boundaries → roads → outlines/markers → labels): correct in all 94 captures, dark and light.
- Heat and cold (synthetic): named at the venue, drawn, distinct colours, legend; an outside venue is not claimed.
- Highlights 48/48, fire and hydrograph 8/8, point 6/6, auto 18/18, plus md 12/12, obs 13/13, pns 16/16 and radar-boundary 4/4.

## 4. Recommended standard: one data-status rule

Every threat statement in the Threat Map, venue card, phone sheet, map labels and the Event Manager (and later Forecast Ops-wide and Predictable) comes from one function. It returns exactly one of five states per hazard, place and time window:

| State | Meaning | Allowed wording | Never |
|---|---|---|---|
| **Active** | Source confirmed current, threat found | "Tornado Warning in effect at the venue · until Mon 5:00 AM" | — |
| **Clear** | Source confirmed current, nothing found | "No severe risk area at the venue (SPC, checked 4:19 PM)" | used for any other state |
| **Stale** | Last good answer older than its limit, or refresh failing | "Last known: … · last confirmed 3:41 PM" | presented as current |
| **Unknown** | Source failed, still loading, or not answering | "Severe risk unknown · SPC outlook not responding" | any "no …", "none", "clear", "quiet" |
| **Not requested** | Layer off or not applicable in this mode | "Fire weather not shown · turn on Fire in Layers" or omit | "no …" |

Implementation shape (for review, not started):
- A single `threatStatus(hazard, place, window)` built on the existing source states (`current`, `empty`, `stale`, `unavailable`, `loading`, `off`, `na`), which already map one-to-one onto the five above. Every summary, card, chip, peek line and label calls it.
- A single phrase module. A "no …"/"none"/"clear" sentence can only be produced from a **Clear** result, and the function throws in test builds otherwise.
- A static test that fails the build if any "No … area/alerts/risk"-style literal appears outside the phrase module.
- The feed-failure suite (18 feeds + gauges) becomes the acceptance test: every feed × every surface × desktop/phone.
- The same contract goes into the Event Manager's threat code (`assets/event-threats.js`) and, later, Predictable, so the venue status shared with clients follows the same rule.

## 5. Multi-zone warning consolidation (investigation)

The Flagler case is one NWS event (VTEC KJAX.CF.W.0004) issued in two segments: "Coastal Flagler" (1 zone, bundled with High Surf Advisory and rip currents) and "Inland Flagler; Eastern Clay; Eastern Putnam; South Central Duval; Western St. Johns" (5 zones). Both expire Mon 5:00 AM. The page lists them as two identical "Coastal Flood Warning · Until 5:00 AM" rows.

Proposed rule:
- Group list rows by VTEC event (office, phenomenon, significance, event number), not by NWS message.
- One row: "Coastal Flood Warning · 6 zones · until Mon 5:00 AM". Expanding it shows each segment with its area names and its own text.
- **Keep distinctions:** if segments differ in end time, show them on the row ("until Mon 5 AM on the coast; until Sun 10 PM inland"). If they differ in impacts, show the segment covering the venue first, labelled with its area.
- The map keeps every segment's shape (union outline, one label).
- The venue card always names the segment that covers the venue, or the nearest one, with distance.
- On the phone sheet, the venue alert appears once (venue card); the list below starts with other alerts.
- Distinct events of the same type (e.g. five Flash Flood Warnings with different numbers) stay separate rows inside their regional group.

## 6. Defects vs test-tool drift vs hosting

| Item | Class | Evidence |
|---|---|---|
| B1, B2, H1, H2, M1–M4 | **Application** | as above |
| alertlayout 29/32: "FROM" label missing | **Test drift** | the label exists; the app now shortens it to "SEVERE T-STORM WARNING" (label declutter), while the test looks for "Severe Thunderstorm". Same on both hosts |
| md-topic: detail wording | **Test drift** | the page correctly says the topic is unknown, in newer wording ("SPC's bulletin couldn't be read") than the test expects |
| md-topic: "warning on a hidden layer" | **Live-data drift** | needs a live warning at the test site; none existed ("none live now") |
| auto: WPC-only point | **Live-data drift** | failed once on githack (phone only), 18/18 on Pages |
| point: timeout | **Hosting** | githack timeout; 6/6 on Pages |
| alertlayout/auto/fire/highlights/md-topic/point "External Content Notice" failures | **Hosting** | githack interstitial; older tools lack notice handling |
| integrity "nifc" | **Test pattern** (mine) | "No active fire weather alerts" matched a "no fire" pattern; NIFC was correctly flagged |
| githack stale JS/CSS vs new HTML | **Hosting/cache** | recurring during the project |
| heat/cold injection first refused | **Correct app behaviour** | the page rejects alert answers without upstream time; tool fixed |

## 7. Beta testing on Cloudflare Pages (approved direction; migration in the plan)

- `forecast-ops-beta.pages.dev` serves the current `beta-previews` head. Cloudflare's own Git integration builds it, with no GitHub Actions minutes.
- Playwright here loads it with no interstitial. The four tools rerun there (point, auto, alertlayout, md-topic) passed or failed only on test or live-data drift.
- Branch previews (`claude-<branch>.forecast-ops-beta.pages.dev`) exist but this environment's proxy blocks them, and wildcards cannot be allowlisted.
- Plan: test shared beta on pages.dev. For unmerged work, push to one fixed `preview` branch, so `preview.forecast-ops-beta.pages.dev` is a single exact allowlist entry (needs your approval of one environment change).
- Trade-offs: about 1 minute of build time per push, and one candidate on the preview host at a time. Preview builds count toward Cloudflare's Free-plan build quota (exact quota provisional, not verified first-hand).
- The page on pages.dev called NWS and SPC directly rather than via /api/* in this run; confirm the forwarder mode per origin during the migration.

## 8. Licensing (step 1) summary

Full report: `docs/phase3/LICENSING-AUDIT.md` (revision 2). 35 rows: 20 verified first-hand, 15 provisional.
- **Verified not OK for commercial use:** Open-Meteo free API (non-commercial; the ensemble API the app uses needs the Professional plan, est. ~$99/mo, not read from a verified price page) and GitHub Pages (no commercial SaaS; Cloudflare Pages $0, verified).
- **Verified OK with conditions:** Nominatim (may be withdrawn for commercial apps), NIFC, AirNow map layers, Cloudflare/R2.
- **Provisional, kept unresolved until verified against authoritative terms:** AirNow file feeds, ACIS, FAA NAS Status, LocationIQ limits/prices, USNO, NASA ISS, NOAA HMS, GeoNames, a Library of Congress photo, Google OAuth / Apps Script, and the other provisional rows. The audit gives each one's official URL, what remains unverified, restrictions, free alternatives and cost levels.
- **Estimated recurring cost:** pilot (~5k views/mo) ~$99; growth (~100k) ~$99–105; scale (~2M) ~$105–110 with Open-Meteo cached server-side.

## 9. Remediation plan in small, independently testable batches (nothing started)

Each batch is one PR into `beta-previews`, tested on Cloudflare Pages, with its own pass criteria. Production stays untouched until a reviewed release PR.

| Batch | Priority | Content | Pass criteria | Effort |
|---|---|---|---|---|
| 0 | Enabler | **Beta testing on Cloudflare Pages:** tools default to pages.dev (`/threats`, not `.html`); fixed `preview` branch + one allowlist entry; fix the drifted checks (T-storm label, MD wording, nifc pattern); replace live-dependent cases (auto WPC-only, md hidden layer) with fixtures | every tool green on pages.dev from a clean run; no githack use | 3–4 h + 1 approval |
| 1 | P0 | **Data-status rule, core:** `threatStatus()` five states + phrase module + build-time literal check; tests only, no UI change | unit tests cover every source state × hazard; static check passes | 4–6 h |
| 2 | P0 | **Apply the rule to the Threat Map summaries:** Day 1/2 buttons, phone sheet (all branches), venue card, chips. Fixes B1, B2 and H2 by construction | feed-failure suite: 18 feeds + gauges × desktop/phone, zero "no …" claims under Unknown/Not requested; heat-only view shows no SPC claim | 4–6 h |
| 3 | P1 | **Expiry wording:** weekday for anything not ending today, on every surface | scenario review: no "until" without a day beyond today | 1–2 h |
| 4 | P1 | **Name the failing source in the warning chip** ("River gauges not responding") | gauge and integrity suites show named chips | 1 h |
| 5 | P2 | **Warning consolidation** by VTEC event with segment details (section 5); venue alert once on phone | Flagler shows one row with 6 zones and two segments; distinct events stay separate; no lost end-time or area distinctions | 4–6 h |
| 6 | P2 | **Phone controls:** compact header/tabs on the Threats page, opaque or collapsible time panel, readable selectors | map starts within the top 25% at 390 px; nothing truncated to 2 letters | 3–5 h |
| 7 | P2 | **Basemap readability, dark and light:** label contrast and size, road visibility under fills, outlook/watch/advisory contrast on light, label collision for overlapping warnings | side-by-side captures, dark and light, reviewed by you | 3–5 h |
| 8 | P2 | Replay defaults and group naming (M5); SPC via /api/spc forwarder (M6) | archive-mtr opens inside the warning; feed-health check | 2–3 h |
| 9 | Licensing | **Your decisions first:** Open-Meteo plan and server-side caching; production hosting to Cloudflare Pages; geocoder for production; Google verification; resolve the 15 provisional items | each provider marked Verified with a quoted clause, or replaced (with your approval) | per LICENSING-AUDIT.md §7; ~$99–110/mo |
| 10 | Later | Extend the data-status rule to the Event Manager (`event-threats.js`), then Forecast Ops-wide and Predictable | same feed-failure suite against Event Manager pages | 4–8 h |

Batches 1–2 are the release-blocking path. 3–4 are small and independent. 5–8 can go in any order. 9 depends on your decisions and gates any commercial release.

## 10. Phase 4 opportunities (documented only)

- **Hazard-specific operational intelligence per venue.**
  - Heat: peak hours, temperature and heat index by hour, overnight relief, practical guidance (shade, water, staff rotation, medical staffing).
  - Cold: wind chill by hour, frostbite time.
  - Severe: timing window and lead time against the event's start and end.
  - Flood: rain before and during the event, gauge crest timing.
- **Impact timing against the event schedule:** e.g. "the warning ends 2 h before gates open"; "the heat peak overlaps the 1–5 PM sessions".
- **Venue messaging:** a plain-language one-line status per venue, safe to share, always following the data-status rule.
