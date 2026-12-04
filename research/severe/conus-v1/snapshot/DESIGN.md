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
  - Only a successful load (`replaced`) changes the installed snapshot. A failed or unchanged result never reinstalls the snapshot it started from.
  - A candidate whose index `built_at` is older than the installed one is refused (`older`), so a lagging ref cannot regress the page.
- **Same SHA after a failure:** "unchanged" means equal to the **installed** commit. A commit that failed to load was never installed, so the next attempt fetches it in full again.
- **Time edges:** its own timer repaints at the stale time (19:15Z on init day + 1) and at `valid_end`, with or without a request in flight. At `valid_end` the contours and current status are cleared.
- **Tab resume:** hidden tabs do not poll. On becoming visible the page repaints from the clock **first**, then refreshes unless rate limited.
- **Bounded retries:**
  - every 300 s after success;
  - after consecutive failures, 60, 120, 300 and then 600 s repeating;
  - on 403/429, never before `Retry-After` / `X-RateLimit-Reset` (both exposed by the API's CORS headers);
  - never more than 3600 s apart; one poll timer at most.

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
  - Once limited, each viewer makes at most one request per reset window, and keeps showing its labelled prior snapshot or `EXPIRED`.
  - The browser HTTP cache (max-age 60) can absorb some requests between tabs of one browser, but GitHub may still count a revalidation of an unauthenticated request, so the table assumes every poll counts.
  - Optional, not built: cross-tab leader election (`BroadcastChannel`) would make it 12/hour per browser, whatever the number of tabs.
- **Alternative without the API:** the publisher writes a one-file pointer (for example `latest-ref.json` naming the feed commit) in a second commit. A single file cannot be internally mixed. This is a publisher change and is **not** proposed here.

## Fixture results
### Unit (`node tests/severe-conus-snapshot.test.js`: 67 checks pass)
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

### Browser (`node tests/severe-conus-snapshot-browser.js`: 30 checks pass, 3 consecutive runs)
- **Overlap:**
  - a slow older attempt finishing after a newer install → `superseded`, and Dec 6 stays;
  - a lagging ref to an older publish → `older`, no regression;
  - a late older failure → ignored, with no "retained" label.
- **Same SHA after a failure:** after a raw 503 the same SHA is fetched again in full (6 requests) and installed. Only then does it short-circuit with 1 request.
- **Backoff:** retries at +60, +180, +480, +1080 and +1680 s. After recovery, exactly one ref request per 300 s.
- **Rate limit:**
  - 403 with a reset 600 s ahead: the prior snapshot is labelled retained, and there are no requests before the reset, even on tab resume;
  - one request at the reset, then current again;
  - `Retry-After: 7200` is capped at 3600 s.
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
