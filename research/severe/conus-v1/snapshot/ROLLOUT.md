# CONUS feed: writer + viewer rollout package (DRAFT, offline)

**Status: proposal for review. Nothing here is active.**
- Not changed: the live viewer, the publisher, the workflow, hosting or retention.
- Prepared from heads-up#76 reviews 7417248703, 7417395379, 7417498310 and 7421365504 (round 7: cleanup race, R4).
- Three owner decisions are needed, separately and later: **publisher activation**, **viewer cutover** and the **retention rule** (see "Decisions").
- Code (prototypes):
  - `tools/severe/conus-snapshot.js` (viewer);
  - `tools/severe/conus-pointer-publish.js` (writer, retention, in-memory and git stores).
- Tests (offline):
  - `tests/severe-conus-snapshot.test.js` (unit);
  - `tests/severe-conus-snapshot-browser.js` (Chromium, routed);
  - `tests/severe-conus-pointer-publish.test.js` (writer end to end, on an in-memory store **and** on a disposable real git repository).
- Background and earlier rounds: `DESIGN.md`.

## 1. Who reads the feed branch today (inventory)
Branch: `claude/severe-conus-preview`. Feed paths: `assets/severe-conus/`, `assets/severe-conus-display/`.

| # | Reader | How it reads | Sees a rejected payload today? | Under this proposal |
|---|---|---|---|---|
| R1 | Live page `severe.html` on GitHub Pages (main), `assets/severe-conus.js` | Branch raw URLs (`<meta name="severe-conus-feed">`), per-path CDN cache | Yes, anything pushed to the branch | Phase 1: sees only validated bytes, still branch raw (per-path CDN skew remains). Phase 2 (cutover): pointer mode, pinned reads |
| R2 | Beta page on the preview branch (`claude-severe-conus-preview.forecast-ops-beta.pages.dev`) | Same-origin files from a deploy of the branch | Yes | Only validated bytes are ever on the branch |
| R3 | Hosted checks, `severe-conus-preview-host.yml` (on push to the branch, and dispatched by `build`) | Checkout of the branch | Yes (it is how they are caught) | Runs on validated bytes. It also stays as an independent check |
| R4 | `reports` job in `severe-conus-preview.yml` (runs only when `request.json` has `stage: "reports"`) | Worktree of the branch tip; **writes** report records and `index.json`, then rebase-and-push | Reads and **rewrites** the feed | **A second writer.** Before publisher activation it stops pushing to the branch; any report-only update goes through `derive()` as revision + 1 of the pointer's generation (§3a) |
| R5 | `build` job (today's publisher) | Worktree of the branch; replaces feed files | n/a (it is the writer) | Replaced by the staged writer (§2) |
| R6 | Tools on the preview branch (`conus-preview-memory-check.js`, `conus-preview-readability-check.js`, `build-conus-display.py`, `build-conus-land-mask.py`, `conus-contours-raw.js`) | Same-origin or local files of a checkout | Only when run on a bad checkout | Unchanged; they read validated files |
| R7 | People following the docs link `blob/claude/severe-conus-preview/docs/...` | GitHub UI | Docs only | Unchanged |

No other reader of these paths exists on `main`, `claude/severe-phase2-training` or the preview branch.
- Searched for `severe-conus-preview`, `assets/severe-conus/` and `assets/severe-conus-display`.
- Outside those three branches, external consumers cannot be inventoried; the branch is public. Until cutover, anything outside this list is treated like R1.

## 2. Staging: no reader sees a candidate before it is validated and ordered
1. **Stage.** Commit the candidate (feed directories replaced, pointer removed) and push it **only to its generation tag**, `severe-conus/gen/<cycle>-r<revision>`.
   - The feed branch is not touched, so none of R1–R7 can see it.
   - The tag is create-only:
     - it already exists with identical feed bytes → an identical retry, reuse it;
     - it exists with different bytes → refused (`revision_taken`). A revision number is never reused.
2. **Read back pinned** at the tag commit with the viewer's own `loadAt()` (hashes, identity, strict times, manifest ↔ case ↔ contours). On any failure the run stops; a tag **this run created** is removed only through `guardedDelete()` (§2a).
3. **Order** against the pointer at the **current** branch head (§3).
4. **Publish** one branch commit:
   - the validated feed bytes, so branch-raw readers R1–R4 get only validated content;
   - plus `latest-ref.json` naming the tag commit;
   - pushed with compare-and-swap. If the branch moved, go back to 3 (bounded, 3 attempts), then fail with an error.
   - Immediately before and after the push, the generation tag must name the target (`ensureTag`). Missing → re-created create-only at the same commit and logged. Naming another commit → fail (`tag_moved`).

**Tested on both stores:** every rejected candidate is absent from **every** commit of the branch history.
- Read-back failure, older cycle, revision clash, overlap loser, failed pointer push, stopped on an invalid pointer.

### 2a. Tag cleanup never removes a named generation (identical-retry race)
The race: writer A stages tag T, and its read-back fails transiently. Writer B, the identical retry, finds T with identical bytes, reuses it, reads back fine and publishes a pointer naming T. A's cleanup must not then delete T.

`guardedDelete(store, branch, tag, sha)` is the only way a tag is ever removed (read-back cleanup and the pruner):
1. Keep it if the current pointer is invalid, or names `sha`.
2. Read-back cleanup only: keep it if **any** pointer in branch history has named `sha`. The pruner deletes retired targets deliberately, so it skips this check, but its `retentionPlan` decides when.
3. **Conditional delete:** the tag ref is deleted only while it still names `sha`. Git: `push --force-with-lease=refs/tags/T:<sha> origin :refs/tags/T`. A moved or re-created tag is left alone.
4. Re-read the pointer after the delete. If it now names `sha`, re-create T create-only at once.

Together with `ensureTag` around B's push, the invariant is: **when `publish()` returns ok, its tag names the pointer target**.

Tested on the in-memory store **and** on a real bare git remote (`git fsck` clean). A's read-back is made to fail transiently by failing its pinned index reads only.

| Case | Interleaving | Result |
|---|---|---|
| C1 | B publishes before A's cleanup | A keeps T ("named by the current pointer"); pointer valid; target loads pinned |
| C2 | A deletes after B's read-back, before B's pointer step | B's pre-push check re-creates T at the same commit; pointer and tag agree |
| C3 | A deletes between B's pre-push check and B's push | B's post-push check re-creates T (`tagCheck: "restored"`) |
| C4 | T moved to another commit before A's cleanup | Conditional delete refused; the foreign tag stays |
| C5 | Current pointer invalid | Cleanup deletes nothing |
| Pruner | A retired target is pointed to again between the check and the delete | Re-created at once (`restored: true`) |

**Remaining window (C2/C3):** for the moment between A's delete and B's re-create, T is absent. The commit object stays on the remote (B's clone fetched it with the tags before staging, and B pushes it back), but whether GitHub raw serves an untagged commit in that moment is unmeasured. The hosted plan covers it (H9). A writer that must not have this window can skip read-back cleanup entirely and leave never-pointed tags to the pruner (24 h); that is a one-line option, not built.

**Phases:**
- Phase 1 (publisher activation) protects R1–R4 from rejected payloads. R1's per-path CDN skew remains.
- Phase 2 (viewer cutover) removes the skew by switching R1 to pointer mode.
- Branch raw keeps carrying the validated files for R2, R3, R6 and any unknown consumer until a later decision.

## 3. Generation order: forecast cycle first, then an explicit producer revision
- **Cycle:** the current case's `model_init_time`, or null for a feed with no saved forecast.
- **Revision:** `index.revision`, a non-negative integer; absent = 0.
  - Set explicitly by the producer: 0 for the scheduled run; +1 for each correction or report-record update within the cycle (R4).
  - This is a **new producer field**: `conus_preview_build.py` would write it. Not built.
- **`built_at` is validated but never orders generations.** A late run of an older cycle can have a later `built_at` (tested: refused).
- **Writer decisions:**

  | Candidate vs current pointer | Decision |
  |---|---|
  | newer cycle, or same cycle with a higher revision | publish |
  | older cycle, or same cycle with a lower revision | refuse `older_than_pointer` |
  | same cycle and revision, and the pointer already names this commit | **identical retry: success, nothing republished** (branch head unchanged; tested) |
  | same cycle and revision, different content | refuse (`revision_taken` at staging, or `equal_generation_conflict`) |
  | no pointer yet | first publish |
  | **pointer invalid** | **STOP** (`pointer_invalid`). See recovery below |

- **Recovery** (a documented, explicit `recover: true` run; never automatic):
  1. Re-verify every generation tag with `loadAt()`.
  2. Take the newest that loads, by cycle then revision, as the reference.
  3. Order the candidate against it, so an older candidate is still refused.
  4. If none loads → `no_good_generation`, stop.
  - Tested: recovery publishes a newer candidate, refuses an older one, and republishes the last good generation's pointer.
- **The viewer uses the same key:**
  - `compareGeneration`: cycle, then revision. Equal → conflict, kept out.
  - A feed without a saved forecast never replaces one with a cycle.
  - In pointer mode every pointer field (cycle, revision, `built_at`, index hash) must match the index at the named commit, including on the same-SHA fast path.

## 3a. The reports job (R4): out of the feed path before activation
Today, the daily `build` job already writes the report records into every generation it builds. Its step "Storm report records for the replays" runs `conus_preview_build.py reports --feed tests/out/feed` before upload, since d9714ed0, "feed rebuilds keep storm-report records".

The separate `reports` job is a manual stage: it runs only when `request.json` says `stage: "reports"`. It rewrites `index.json` and `reports-*.json` on the **branch tip** and rebase-pushes them. That is the second writer.

**Proposal, part of the publisher-activation decision:**
1. **Stop R4 writing the feed.** Remove its "Push to the preview branch" step and keep its artifact upload. Report records reach the feed only inside a generation built by `build` and published by the staged writer.
2. **If a report-only update within a cycle is ever needed,** it goes through `derive(store, transform)`, never the branch tip:
   - reads the files of the generation the **current pointer** names;
   - applies the transform, which must yield the **same cycle, revision + 1** (else `not_a_successor`, refused before staging);
   - publishes through `publish()`, so it is staged, read back, ordered and CAS-pushed like any build;
   - if the pointer moved meanwhile (a new cycle or another revision), the candidate is refused there; `derive()` re-reads the pointer and re-applies the transform to the new generation (bounded; else `pointer_kept_moving`).
   - The producer change it needs: `conus_preview_build.py reports` writes `revision = base + 1`. Not built.

**Tested (both stores):**
- reports published as revision 1 of the current cycle, and the target loads pinned;
- a new cycle lands mid-job: the old-cycle candidate is refused and re-derived as the new cycle's r1;
- with no rounds left the stale candidate is refused and never appears on the branch;
- a non-successor revision is refused;
- pointer history is monotone in (cycle, revision) across all of it.

## 4. Retention: every still-referenceable commit stays reachable
Generation tags are what keep target commits reachable. The branch only holds the copies.
- **Current pointer target:** always kept.
- **Every retired target**, any number of them (tested with 4 publishes in 12 h): kept until the **later** of `retired_at + 24 h` and the end of that generation's own forecast valid window.
  - `retired_at` is the time of the branch commit whose pointer replaced it, from pointer history.
- **A tag never pointed to** (refused or abandoned candidate): kept 24 h for audit, then deleted.
- **An invalid or missing current pointer: nothing is deleted.**
- Branch history is never rewritten. Tags are deleted only through `guardedDelete()`: `prune()` applies the plan with it, and read-back cleanup uses it (§2a).
- **Why 24 h:** a viewer holds one snapshot at a time and re-resolves the pointer at least every 5 minutes while visible. A hidden tab may hold a retired target for longer, but it shows it as expired after `valid_end`, which the rule also covers.

## 5. Surfacing a stuck feed while the forecast still expires on time
The forecast state is computed from the clock at every paint, and an edge timer fires at `valid_end` regardless of any request (tested). The controller's notices add to it and never replace it:
- **`server_wait`:** a 403/429 deadline is in force.
  - Shows "updates paused until HH:MMZ".
  - `long: true` when it is more than 1 h ahead, which is implausible for GitHub's hourly limits. The deadline is still honoured in full, and the text should say so.
- **`feed_invalid`:** the pointer or ref has failed validation (`ref_invalid` or `pointer_mismatch`) on 3 consecutive attempts, with the time of the first.
- **Tested:** 3 invalid pointers plus a 30-day `Retry-After` → both notices shown. At `valid_end` the page turns EXPIRED on time with both still visible.
- **Proposed wiring (not built):** the page shows notices under the status line. The writer's `pointer_invalid` / `push_failed` / `revision_taken` exit as a failed step with `::error::`, like today's publish step.

## 6. Hosted verification plan (needs approval; nothing hosted has been run)
- **Where:** a disposable branch pair in `WxMan33/forecast-ops`:
  - `claude/severe-conus-pointer-trial` (feed branch);
  - tags `severe-conus-trial/gen/*`.
  - It never touches `claude/severe-conus-preview` or the live page.
- **Viewer:** the prototype harness in pointer mode, pointed at the trial branch, in Chromium, on desktop and phone sizes.
- **Every step records:** run IDs, branch and tag SHAs before and after, `ls-remote` output, raw responses with their headers and the viewer's state log.

| Step | Action | Pass criteria |
|---|---|---|
| H1 | Publish a known-good generation (copied from the current preview feed) | Tag created; branch commit carries the same bytes plus the pointer; the viewer installs it with 6 requests and 0 API requests |
| H2 | **Failed pointer push:** run the writer with a concurrent foreign push before each CAS (a second job pushing a dummy commit) | Writer exits `push_failed` with `::error::`; no branch commit carries the candidate's index; the viewer stays on H1 |
| H3 | **Overlapping publishers:** two jobs at once, cycle C revision 0 and revision 1 | Exactly one pointer move to r1. The r0 job ends `older_than_pointer` (or publishes first and is then superseded by r1). The pointer never goes back |
| H4 | **Lagging pointer:** publish H5's feed commit, then hold the pointer commit for 10 min (two-step run with a pause) | Viewer reports `unchanged` and stays on the previous generation throughout. When the pointer lands, it installs within one poll plus the raw cache delay, which is **measured** here |
| H5 | Read-back failure (candidate with mismatched contours) | Tag deleted, branch unchanged, `::error::` |
| H6 | Invalid pointer committed by hand, then a normal run | Writer stops `pointer_invalid`; the viewer shows `feed_invalid` after 3 polls and still expires on time; the recovery run restores the pointer |
| H7 | Raw CDN freshness | For each pointer move, time from push until branch raw serves the new pointer, sampled from 2 networks. Reported as an observed range, not a ceiling |
| H8 | Retention dry run | `retentionPlan` printed against the trial tags; deletion only after review |
| H9 | Identical-retry cleanup race (C2 interleaving, two jobs with a pause) | B's pointer and tag agree at the end; `guardedDelete` conditional push refused when the tag moved; pinned raw reads of the target sampled during the delete-to-recreate gap (measured, not assumed) |

Rollback: delete the trial branch and tags. Nothing else is touched.

## 7. Decisions (separate, owner-only, later)
1. **Publisher activation:** replace the `build` job's push with the staged writer, add `revision` to the producer, and remove the `reports` job's branch push (R4, §3a). Phase 1.
2. **Viewer cutover:** switch R1 to pointer mode (`refSource: 'pointer'`). The per-tab GitHub API mode stays harness-only; it would need a documented request budget across viewers on one network.
3. **Retention:** adopt §4 (tag protection and pruning job), or a different window.

## Not claimed
- Nothing hosted has been run. Raw CDN freshness and limits are unmeasured.
- The git store is tested on a local bare repository standing in for GitHub; GitHub-specific behaviour (tag protection rules, raw caching of new tags) is covered only by the hosted plan.
- External consumers beyond the three searched branches are unknown.
- The delete-to-recreate gap in §2a is not measured on GitHub.
- `derive()` and the R4 change are not wired to the Python producer.
