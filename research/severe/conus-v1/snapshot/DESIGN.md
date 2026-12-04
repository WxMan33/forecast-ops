# CONUS feed snapshot coherence: offline prototype (not wired in)

**Status:** offline prototype for review (heads-up#76, review 7416788401).
- No viewer, hosted, publisher or retention change.
- Separate from the publish-retry fix (#125) and the replay notice (#126).
- Code: `tools/severe/conus-snapshot.js`, a standalone module not loaded by any page.
- Tests (offline fixtures, no network):
  - `tests/severe-conus-snapshot.test.js` (Node unit checks);
  - `tests/severe-conus-snapshot-browser.js` (Chromium via Playwright, fake clock, every request routed);
  - shared fixtures in `tests/severe-conus-snapshot-fixtures.js`.

## Problem
The viewer reads `index.json`, the display `manifest.json`, the case payload and its contours from **branch** raw URLs.
- raw.githubusercontent.com caches **each path separately**, with max-age=300.
- During a publish, an edge can therefore serve a mixed generation.
- Publish commit 952e6bf4 (Dec 4) shows the shape: in one commit it advances the index and deletes the Dec 3 case and contours.

## Proposed path
1. **Resolve the ref once per refresh.**
   - `GET https://api.github.com/repos/WxMan33/forecast-ops/commits/claude/severe-conus-preview` with `Accept: application/vnd.github.sha`.
   - The body is the 40-hex commit SHA.
   - Observed headers: CORS `*`, `Cache-Control: private, max-age=60`, ETag = SHA.
   - It is a simple GET with no preflight. The body must match `^[0-9a-f]{40}$`.
2. **If the SHA is unchanged,** stop there. The cost is 1 request.
3. **Otherwise read every file from `raw.githubusercontent.com/WxMan33/forecast-ops/<sha>/<path>`.** That content is immutable and CORS `*`. The files are:
   - the index;
   - the grid (index sha256);
   - the display manifest;
   - the current case payload (index sha256);
   - its contours (manifest sha256).
4. **Verify before swapping:**
   - schema and status;
   - init < start < end for every case;
   - payload `id` and `day == 2`, with times equal to the index;
   - manifest `case_sha256` equals the index case sha256;
   - contours `case_id` and `case_sha256` match the case.
5. **Swap the whole snapshot by reference only if all checks pass.** On any failure, keep the prior snapshot and label it.

## Presentation rules (`presentation()`)
| Condition | State | Probabilities drawn |
|---|---|---|
| Fresh load or unchanged, before 19:15Z on init day + 1 | `current` | yes |
| Same, after 19:15Z on init day + 1 | `stale` | yes, labelled STALE |
| Refresh failed, prior not expired | `retained` / `retained_stale` | yes, labelled "PREVIOUS SNAPSHOT · REFRESH FAILED" with its commit |
| `now ≥ valid_end` (any outcome) | `expired` | **no** |
| Feed with no current case | `no_saved_forecast` | no |
| Nothing ever loaded | `unavailable` | no |
| Replay | `replay` | yes, labelled REPLAY |

## Refresh controller (`controller()`)
- **Overlapping refreshes:** each attempt gets a sequence number. A result is applied only if no later-started attempt has been applied, so a slow older result is discarded (`superseded`).
  - Only a validated load can change the installed snapshot. A failed or unchanged result never reinstalls the snapshot it started from.
- **No regression, decided by validated generation metadata, never by ref order** (`compareGeneration`):
  - `index.built_at` is required: an ISO 8601 date-time **with an explicit offset** (the real feed writes e.g. `2026-12-04T15:24:32.043313+00:00`).
  - If it is missing, null, a number, has no time or offset, or is unparseable, the whole candidate fails validation (`invalid`). The prior snapshot is kept and labelled retained, and the SHA is re-validated on the next attempt (failed SHAs are not remembered).
  - Later `built_at` → `newer`: installed.
  - Earlier → `older`: kept out, and the ref is remembered, so later polls of that ref cost 1 request (`skipped`).
  - Equal `built_at` and byte-identical `index.json` (sha256) → `same`: the new ref is adopted. Example: a later commit that touched only other files, such as report records.
  - Equal `built_at` with a different index → `conflict`: kept out and remembered, like `older`.
  - Comparison is at millisecond precision; two builds within the same millisecond fall to the index-bytes rule.
- **Same SHA after a failure:** "unchanged" means equal to the **installed** commit. A commit that failed to load was never installed, so the next attempt fetches it in full again.
- **Time edges:** its own timer repaints at the stale time (19:15Z on init day + 1) and at `valid_end`, with or without a request in flight. At `valid_end` the contours and current status are cleared.
- **Tab resume:** hidden tabs do not poll. On becoming visible the page repaints from the clock **first**, then refreshes unless rate limited.
- **Server retry deadline (403/429):** kept in full, never capped.
  - `Retry-After` is accepted as delta-seconds or an HTTP-date; `X-RateLimit-Reset` as epoch seconds. Both are exposed by the API's CORS headers.
  - When both give a future time, the **later** one wins. Unparseable, negative, zero or past values are ignored.
  - No request is made before the deadline by any path: poll, timer wake, tab resume or an explicit run (`deferred`).
- **Client backoff:** every 300 s after success; after consecutive failures, 60, 120, 300 and then 600 s repeating. The next attempt is at the later of the backoff and the server deadline.
- **Timer cap:** no timer is set longer than 3600 s. A timer that wakes before the deadline only re-arms for the remainder (logged `wake: early`) and makes no request. One poll timer at most.

## Request overhead
| Refresh | Pinned (this proposal) | Branch raw (today) |
|---|---|---|
| Ref unchanged | **1** (API, about 40 bytes) | 4–5 (cached up to 300 s, possibly mixed) |
| New publish | **6**: ref, index, grid, manifest, case, contours | 5 |
| Replay-only feed | 4: ref, index, grid, manifest | 3 |

- Pinned files never change, so the browser can cache them indefinitely.
- **Rate limit:**
  - Unauthenticated API calls are limited to 60/hour per client IP.
  - One refresh every 5 minutes is 12/hour, leaving headroom for about 5 tabs behind one IP.
  - A 403/429 keeps the prior snapshot, labelled.
  - Users behind a large shared NAT could hit the limit.
- **Aggregate per IP (all viewers behind one address share the 60/hour unauthenticated budget):**

  | Visible tabs or viewers on one IP | Ref requests/hour (unchanged feed) | Within 60/hour? |
  |---|---|---|
  | 1 | 12 | yes |
  | 3 | 36 | yes |
  | 5 | 60 | at the limit |
  | 10 | 120 | no: rate limited after about 30 min, then each viewer waits for the reset |

  - Hidden tabs make no requests.
  - **Five visible tabs or viewers on one IP already use the whole 60/hour budget.** Any other GitHub API use from that address (another site, a script) pushes it over.
  - Once limited, each viewer makes **no** request before the server's deadline, then exactly one at it; if that is refused it gets a new deadline. Each request at a deadline still counts, so N limited viewers spend up to N requests per window. Meanwhile each keeps showing its labelled prior snapshot or `EXPIRED`.
  - The browser HTTP cache (max-age 60) can absorb some requests between tabs of one browser, but GitHub may still count a revalidation of an unauthenticated request, so the table assumes every poll counts.
  - Optional, not built: cross-tab leader election (`BroadcastChannel`) would make it 12/hour per **browser**, whatever the number of tabs. It does nothing for separate browsers or devices sharing one network address (an office, school or carrier NAT).

## Ref resolution options compared
| | Per-tab GitHub API (this prototype) | Shared cache (a proxy resolving the ref for everyone) | Published pointer file |
|---|---|---|---|
| How | Each tab: `GET /commits/<branch>` (SHA media type) | A small server or edge worker resolves once per minute and serves the SHA with a short CDN cache | The publisher commits the feed, then a 1-file `latest-ref.json` naming that commit; viewers read it from branch raw |
| Rate-limit exposure | 60/hour per **client IP**; 5 visible tabs on one IP reach it; shared networks worse | One authenticated client: effectively none | None from GitHub's API (raw CDN only) |
| Freshness after publish | ≤ 60 s (API cache) + poll interval | ≤ its cache TTL + poll interval | ≤ 300 s raw cache + poll interval |
| Coherence | Every file pinned to one SHA | Same | Same, once the pointer is read; the pointer is one file, so it cannot be internally mixed |
| New moving parts | None (client only) | Hosting, a token, uptime and cost: a hosted change | A publisher change (second commit, ordering) and a retention rule so pointed-to files stay reachable |
| Status | Prototype, offline | Not proposed (hosting) | Not proposed (publisher change); the most scalable option without hosting |

## Fixture results
### Unit (`node tests/severe-conus-snapshot.test.js`: 95 checks pass)
- Retry deadline parsing: numeric, HTTP-date, reset, both (either may be later), and 8 unusable values ignored.
- `built_at` missing, null, without an offset, garbage or a number → candidate `invalid`; `compareGeneration` same, conflict, older, newer and nothing installed.
- **Skewed cache expiry, both directions,** on the branch-raw baseline with the same checks:
  - new index + old manifest → `missing` (no contours for Dec 4);
  - old index + new manifest → `missing` (no contours for Dec 3);
  - old index + a Dec 3 case path the edge has not cached → 404 (deleted in the new commit).
- **Pinned path under the same skews:** one coherent Dec 4 snapshot, 6 requests. The prior Dec 3 object is untouched.
- **A lagging ref** (60 s API cache) yields the coherent old snapshot, not a mix.
- **Broken publishes keep the prior snapshot,** labelled "retained" with its commit:
  - missing case;
  - missing contours;
  - missing manifest entry;
  - manifest case-hash mismatch;
  - index case-hash mismatch;
  - contours belonging to another case;
  - payload times ≠ index.
- **Ref failures:** 403 → retained. With no prior snapshot → `unavailable`, nothing drawn.
- **Failed refresh after the old window:**
  - after 19:15Z on init day + 1 → `retained_stale`;
  - at `valid_end` and later (also during a raw outage, and also when the ref is unchanged) → `expired`, nothing drawn.
- **Replay-only feed** → `no_saved_forecast`. Replays are always labelled REPLAY. No expired snapshot ever presents as current, whatever the refresh outcome.

### Browser (`node tests/severe-conus-snapshot-browser.js`: 49 checks pass, 3 consecutive runs)
- **Overlap:**
  - a slow older attempt finishing after a newer install → `superseded`, and Dec 6 stays;
  - a lagging ref to an older publish → `older`, no regression;
  - a late older failure → ignored, with no "retained" label.
- **Same SHA after a failure:** after a raw 503 the same SHA is fetched again in full (6 requests) and installed. Only then does it short-circuit with 1 request.
- **Backoff:** retries at +60, +180, +480, +1080 and +1680 s. After recovery, exactly one ref request per 300 s.
- **Rate limit:**
  - 403 with a reset 600 s ahead: the prior snapshot is labelled retained, and there are no requests before the reset, even on tab resume;
  - one request at the reset, then current again;
  - `Retry-After: 7200`: the timer wakes at +3600 s and re-arms with no request; a resume and an explicit run inside the window make no request; the next request is at +7200 s;
  - `Retry-After: 120` with a later `X-RateLimit-Reset`: the next request is exactly at the reset;
  - HTTP-date `Retry-After`: the next request is exactly at that time.
- **An older ref comes back:**
  - with `built_at` missing or invalid → retained (`invalid`), and re-validated next time (2 requests: ref and index);
  - with an older `built_at`, or an equal one with a different index → kept out (`older` / `conflict`), label stays current, next poll `skipped` with 1 request;
  - with an equal `built_at` and an identical index on a new ref → `same`, the ref is adopted, then `unchanged` with 1 request.
- **Malformed ref** (HTML, JSON, short, upper-case, trailing text, empty, oversized) → `ref_invalid` with 0 raw requests.
- **Expiry with a request in flight:** with the ref request held open, the page flips to `EXPIRED` with contours cleared exactly at `valid_end`. The late "unchanged" result keeps it expired.
- **Idle expiry:** with polling stopped, the edge timer alone flips the page at `valid_end` (painted at exactly `valid_end`).
- **Tab resume after sleep:**
  - no requests while hidden for 30 minutes;
  - the clock then jumps past `valid_end` with no timers firing;
  - on resume, `EXPIRED` is painted before the held refresh completes.

## Not claimed
- Not measured against live CDN behaviour: the skew is simulated per path with max-age 300.
- Browser-tested only in a generated harness page with routed requests and a fake clock (Playwright route interception also disables the HTTP cache). Visibility changes are simulated, and real background-tab timer throttling is not reproduced.
- The module is not loaded by `severe.html`; wiring it in is not done.
- Wiring it in, and any hosted or retention change, needs its own review package.
