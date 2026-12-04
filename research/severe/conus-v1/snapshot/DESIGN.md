# CONUS feed snapshot coherence: offline prototype (not wired in)

**Status:** offline prototype for review. **The writer+viewer rollout package is `ROLLOUT.md`**; where they differ (pointer schema v2, generation order by cycle then revision, staged writer), ROLLOUT.md supersedes this file. (heads-up#76, reviews 7416788401, 7416931582, 7417101898, 7417248703, 7417395379).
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
  - **Equal `built_at` → `conflict`, always**, even with byte-identical `index.json`. The index does not cover the display manifest or contours, so equal index bytes prove nothing about them. Conflicts are kept out and remembered, like `older`.
  - Only a producer-defined revision could order equal times. The feed has none, so none is used. A reports-only commit (new ref, same feed) is therefore a conflict: harmless, since the installed feed stays and later polls cost 1 request.
  - Comparison is at millisecond precision.
- **Strict dates** (`isoMs`, used for `built_at` and every case time): an ISO 8601 date-time with an explicit offset and real calendar values. `Date.parse` silently normalises `2026-02-30` to Mar 2 and `T24:00` to the next day; both are rejected here, as are minute or second 60 and offsets beyond ±14:00.
- **Same SHA after a failure:** "unchanged" means equal to the **installed** commit. A commit that failed to load was never installed, so the next attempt fetches it in full again.
- **Time edges:** its own timer repaints at the stale time (19:15Z on init day + 1) and at `valid_end`, with or without a request in flight. At `valid_end` the contours and current status are cleared.
- **Tab resume:** hidden tabs do not poll. On becoming visible the page repaints from the clock **first**, then refreshes unless rate limited.
- **Server retry deadline (403/429):** kept in full, never capped.
  - `Retry-After` is accepted as delta-seconds or an HTTP-date; `X-RateLimit-Reset` as epoch seconds. Both are exposed by the API's CORS headers.
  - When both give a future time, the **later** one wins. Unparseable, negative, zero or past values are ignored.
  - Values are filtered **after conversion**: an all-digit header too long to be finite (e.g. 400 nines → `Infinity`) is ignored rather than deferring polling forever.
  - **Every other valid deadline is honoured in full, however far ahead** (round 5; the earlier 24 h clip could retry before a valid deadline and is removed). The deadline is kept separate from timer length: timers are capped at 3600 s and re-arm without a request. Only a page reload clears it.
  - The floor is **independent of which snapshot wins**: a 403/429 from an older attempt that is superseded by a newer success still sets the deadline (the display does not change).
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
| Freshness after publish | API cache (`max-age=60` observed) + poll interval | its cache TTL + poll interval | raw CDN cache + poll interval. `max-age=300` is the observed header, **not a ceiling**: the actual range is pending measurement |
| Coherence | Every file pinned to one SHA | Same | Same, once the pointer is read; the pointer is one file, so it cannot be internally mixed |
| New moving parts | None (client only) | Hosting, a token, uptime and cost: a hosted change | A publisher change (second commit, ordering) and a retention rule so pointed-to files stay reachable |
| Status | **Harness only.** A release would need a documented request budget across viewers on one network | Not proposed (hosting) | **First offline design for broader use** (below). Needs a publisher change; not built |

## Published pointer (first offline design for broader use)
- **Publisher (proposed, not built):**
  1. Commit the feed as commit F, as today.
  2. Commit one more file, `assets/severe-conus/latest-ref.json`:
     `{"schema": "severe-conus-pointer/1", "feed_commit": F, "built_at": <index.built_at>, "index_sha256": <sha256 of index.json at F>}`
  3. Retention must keep F's files reachable while any pointer names F.
- **Viewer** (`refSource: 'pointer'`, implemented in the prototype):
  - Read only the pointer from the branch raw URL. It is one file, so it cannot be internally mixed.
  - Accept it only if it is ≤ 1024 bytes of JSON with exactly those four keys, the schema string, a 40-hex commit, a 64-hex hash and a strict `built_at`.
  - Read everything else pinned at F, as in API mode, and also require index.json at F to have the pointer's sha256 and `built_at` (`pointer_mismatch` otherwise).
  - **The same check applies on the same-SHA fast path:** if the pointer still names the installed commit but now states a different hash or `built_at`, the mismatch is reported (1 request) and the installed snapshot is kept untouched.
  - Generation rules, the controller, expiry and presentation are identical to API mode. No GitHub API request is made.
- **Failure behaviour (tested):**
  - a pointer that **lags** a new feed commit → `unchanged`: the coherent older feed stays;
  - pointer 404/503 → retained, labelled;
  - malformed pointer → `ref_invalid`, nothing else fetched;
  - pointer naming a commit that does not exist, or whose index differs → rejected, prior kept;
  - a pointer stuck through `valid_end` → `EXPIRED`, also with the pointer request in flight.
- **Writer prototype** (`tools/severe/conus-pointer-publish.js`, against an injected git-like store; not wired into any workflow):
  1. Commit feed F. On a moved head, re-create F on the new head (bounded attempts).
  2. **Read F back pinned with the viewer's own `loadAt()`.** If any check fails, stop: the pointer is not touched.
  3. Re-read the pointer at the **current** head and advance only if F's `built_at` is strictly later.
     - Older → refused (`older_than_pointer`).
     - Equal → refused (`equal_time_conflict`): equal times stay a conflict until the producer can order corrections.
     - Compare-and-swap push. If the head moved, re-read and re-decide, up to 3 attempts, then `push_failed`.
  - A correction re-run with the same forecast times gets a later `built_at`, so it is a distinct, newer generation.
- **End-to-end test** (`node tests/severe-conus-pointer-publish.test.js`, in-memory store with CAS and fault hooks; 20 checks):
  - a normal run → the viewer installs it via the pointer;
  - pinned read-back fails (corrupted contours) → the pointer is not advanced, and the viewer keeps the coherent prior feed although the branch head moved;
  - the pointer push fails 3 times → reported; the pointer and viewer stay on the prior feed (no mixing); the retry then succeeds;
  - out-of-order publishers:
    - newer B completes, then older A finishes → refused;
    - interleaved: A loses its CAS while newer C lands, re-reads and refuses; the viewer installs C's contours, never A's;
  - a correction with identical forecast times and a later `built_at` → published and installed;
  - an equal-time rerun → the publisher refuses; a hand-written equal-time pointer → the viewer controller reports `conflict` and keeps the installed correction;
  - a pointer with the wrong hash for the installed SHA → `pointer_mismatch`, snapshot intact.
- **Retention rule (draft, for the writer+viewer package):** a feed commit must stay readable at its pinned URL while any pointer or viewer may still name it. At minimum: the commit currently named, and the one named before it, until the later of 24 h after the pointer moved and that feed's `valid_end`. This is not built and not approved.
- **Freshness:** bounded by the raw CDN's actual behaviour for one path, which is **not measured**. `max-age=300` is only the observed header.
- **Request cost:** 1 raw request per poll when unchanged, and 6 on a new feed. There is no per-IP API budget. Raw CDN limits for this pattern are also unmeasured.

## Fixture results
### Unit (`node tests/severe-conus-snapshot.test.js`: 151 checks pass)
- Round 5:
  - a 999,999,999 s Retry-After and a 48 h one are honoured in full;
  - same SHA with the pointer's hash or `built_at` changed → `pointer_mismatch`, 1 request, snapshot intact; consistent → unchanged.
- Round 4:
  - non-finite deadlines (400-digit Retry-After and reset, a year-275760 HTTP-date) are ignored;
  - a 9-digit Retry-After is clamped to 24 h;
  - Infinity alongside a valid reset keeps the reset;
  - `isoMs` rejects 13 malformed or normalised forms (including 2026-02-30, 2026-02-29, 04-31, T24:00, :60) and accepts a leap day and the real feed format;
  - `built_at` 2026-02-30 → invalid; a payload init of 2026-02-30 → rejected;
  - equal `built_at` with an identical index → `conflict`;
  - pointer mode: a pinned load; a lagging pointer → unchanged (1 request); 8 malformed or failed pointers → retained (1 request each); index hash or `built_at` mismatch → `pointer_mismatch`; a non-existent commit → rejected; advance → replaced; stuck past `valid_end` → expired.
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

### Browser (`node tests/severe-conus-snapshot-browser.js`: 65 checks pass, 3 consecutive runs)
- **Late rate limit from a superseded attempt:** an older attempt gets a 403 (reset +900 s) and answers after a newer attempt installed Dec 11.
  - The result is `superseded` and the display stays Dec 11, current.
  - `blockedUntil` equals the reset, and an explicit run is deferred with no request.
  - The first request comes exactly at the reset.
- **Equal `built_at`, identical index bytes, different contours** → `conflict`: the installed snapshot and its contours stay. Fully identical files on another ref → `conflict`, then `skipped` with 1 request.
- **Pointer mode** (a separate document):
  - pinned load at the named commit with 0 API requests;
  - a lagging pointer after a new feed commit → unchanged;
  - pointer 503 → retained;
  - missing fields → `ref_invalid` (1 request);
  - index mismatch → `pointer_mismatch`;
  - advance → Dec 13 installed whole;
  - pointer request in flight across `valid_end` → `EXPIRED`, contours cleared, and the late answer keeps it expired.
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
  - (superseded in round 4: equal `built_at` is now always `conflict`; see above).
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
