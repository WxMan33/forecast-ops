# THR-01 · Round 3: review changes, follow-up plan (THR-01b) and hotfix review evidence

Branch `claude/thr01-false-clear` in `WxMan33/forecast-ops`, from `beta-previews` `86f92d68`. Nothing merged, production unchanged.

## 1. Review items addressed (in this round's commit)

| Review item | Change | Test case(s) |
|---|---|---|
| A stale clear must lead with "current risk unknown" | `sayNone` stale branch now reads "Severe risk unknown · no area when last confirmed 2:49 PM" (was "No severe or thunder area · last confirmed …") | `b1-stale`, `b2-stale` |
| Verify the stale-positive branch | A last-known area now leads with "Last known:" and its time, e.g. "Last known: Slight risk (2 of 5) · confirmed 2:50 PM" (buttons, Day line, Day headline, fire line, fire headline) | `b1-stalepos`, `b2-stalepos` |
| Verify the expired-positive branch | An area from an outlook whose valid time ended is not named; the summary reads "Severe risk unknown · valid time ended …" | `b1-expired`, `b2-expired` (area over the venue, expired) |
| Missing state | **Found a real crash.** With a source's state entry absent, `unconfirmed()` threw while drawing the Day panel, so the panel kept the previous screen's text. Guarded `unconfirmed`, `known`, the source rows and the warning chip; the summary now reads "Severe risk unknown · not loaded" | `b1-missing` (also fails on draw errors) |
| Archive NA | An archived sample without SPC outlooks now says "Not part of this sample". **The old code said "No severe or thunder area" here too** | `b1-archive-na` |
| Notice coverage | The expiry notice I had added in Round 2 sat in a loop over alerts and MDs only, so it could never show (removed). One `outlookNotice(k)` now covers not loaded / not responding / last confirmed / valid time ended, and is used by the Day panel (replacing its own stale/unavailable notice) and the Fire panel (which had none) | every failure case checks the notice text |

## 2. Evidence for this round

| Run | Before (unmodified) | After |
|---|---|---|
| False-clear check, 34 checks (17 cases × desktop/phone), on `beta-previews` code | 8 / 34 | **34 / 34** |
| Same check on production `main` `5c15d94a` code, with the revised hotfix | 8 / 34 | **34 / 34** |
| Threat Map unit suites run by CI (10) + stamp check | — | all pass (beta branch); the 4 suites present on `main` + stamp check pass (hotfix) |

Logs: `false-clear-r3-beta-before.log`, `false-clear-r3-beta-after.log`, `false-clear-r3-main-before.log`, `false-clear-r3-main-after.log`, `unit-tests-r3.log`, `unit-tests-r3-main.log`.

## 3. THR-01b: follow-up plan (not started; needs owner authorization)

**Scope:** route every remaining "no …" summary through the same rule (`srcStatus` / `sayNone` / `outlookNotice`), with a synthetic regression case per state. Isolated branch from `beta-previews`; `assets/threats.js` plus the test tool only; no shared `ops-*` or Event Manager files.

Surfaces still deciding their own wording, found by a sweep of the "No …" literals in `assets/threats.js`:

| Surface | Today's guard | Gap to close |
|---|---|---|
| Day 3 outlook (Day panel, Day line, national headline "No severe risk") | `olUnknown(3)` | Covered by the rule in code since this round, but **untested** for expired / stale / missing |
| WPC excessive rainfall (Day panel "No excessive rainfall area at the venue", list "No excessive rainfall areas") | source `current`/`empty` | An expired ERO now counts as stale-expired, but the wording says "WPC source unavailable" instead of "valid time ended"; stale-positive is unworded |
| Winter (WSSI-P headline) | map-service error or stale → "Not confirmed" | In live mode the fallback reads "No winter outlook **in this sample**"; there are no expired or stale-positive cases, and the venue chance line ("under 30% for any level") has no source-state check |
| National map summary ("No active alerts …", "Nothing active for the layers on") | `activeKnown()` | Passed the Phase 3 feed-failure test; needs stale (last known), expired-warning and missing-state cases on desktop and phone; the review (7358336155) asks to keep the **missing and stale input** cases explicitly |
| Fire outlook list, all days ("No areas." under "Outlook areas · Day N") and Fire Days 3–8 | `na` or the SPC phrase only; **"No areas." is unguarded**: shown for any state that is not `na` and has no SPC phrase, including failed, stale, expired and missing (review 7358336155) | Route through `sayNone`; cases for not responding, 503, expired, stale and missing |

**Synthetic regression matrix** (each cell: desktop + 390 px phone; TEST REPLAY fixtures; failure injected by route abort / 503 / clock shift / state removal):

| Surface ↓ · State → | Area at venue | Confirmed clear | Not responding | 503 | Valid time ended | Stale clear | Stale positive | Missing state | Layer off | Archive NA |
|---|---|---|---|---|---|---|---|---|---|---|
| SPC Day 1/2 (buttons, Day line, panel) | ✅ R3 | ✅ R3 | ✅ R3 | ✅ R3 | ✅ R3 | ✅ R3 | ✅ R3 | ✅ R3 | ✅ R3 | ✅ R3 |
| SPC fire Day 1 (line, panel) | ✅ R3 | ✅ R3 | ✅ R3 | ✅ R3 | ✅ R3 | ✅ R3 | ✅ R3 | b | b | b |
| SPC Day 3 | b | b | b | b | b | b | b | b | b | b |
| WPC ERO Days 1–3 | b | b | b | b | b | b | b | b | b | b |
| WPC WSSI-P (winter) | b | b | b | b | b | b | b | b | b | b |
| National map line / panel | b | b | b | b | b (expired warning) | b | b | b | b | b |
| Fire outlook list ("No areas.") and Fire Days 3–8 | b | b | b | b | b | b | b | b | b | b |

✅ R3 = covered by `tools/threats-false-clear-check.js` now; b = to add in THR-01b; — = not applicable.

**Acceptance criteria:**
1. Every cell passes on desktop and phone.
2. No "No …" sentence appears outside a confirmed-clear state (checked by the tool and by a static check that lists every "No …" literal and its guard).
3. The Phase 3 feed-failure test (18 feeds + gauges) and the scenario review stay green.
4. Results match between `beta-previews` and the branch except for the cells being fixed.

**Estimate:** 6–9 h; no spending, no network change, no Actions.

**Gate:** owner authorization to implement (this document is the plan only).

## 4. Minimal production hotfix: review evidence (not a release)

- **Patch file:** `PROD-HOTFIX-main-5c15d94a.patch` (revised this round), against production `main` `5c15d94ad57a5664930d9ab6a4f762d67b95ec00`.
- **Files:** `assets/threats.js` (+50/−14) and one asset stamp in `threats.html`. No other files.
- **Content:** the same rule and guards as the beta branch.
- **Conflicts:** two lines differ on `main` for unrelated reasons (the source-row line without the storm-reports branch, and the warning-chip line). Production's versions were kept, with only the guards applied.
- **Tests:**
  - false-clear check 34/34 on the patched `main` (unpatched: 8/34);
  - the 4 Threat Map unit suites present on `main` pass;
  - stamp check passes.
- **Behaviour change visible to users:** only when a source has failed, is stale, has expired, is missing, or its layer is off. Confirmed answers read exactly as before.
- **Rollback:** revert the single commit; no data or storage changes.
- **Not done (needs owner):** opening a hotfix PR into `main`, any release, or a run against the production site.
