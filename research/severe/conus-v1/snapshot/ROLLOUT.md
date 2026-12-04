# CONUS feed: writer + viewer rollout package (DRAFT, offline)

**Status: proposal for review. Nothing here is active.**
- Not changed: the live viewer, the publisher, the workflow, hosting or retention.
- Prepared from heads-up#76 reviews 7417248703, 7417395379, 7417498310, 7421365504 (round 7: cleanup race, R4) 7421679887 (round 8: tag namespace, keep mode, stop-before-repair, post-publish tag check) and 7421841506 (round 9: hosted adapter, harness, H9 keep-only).
- Three owner decisions are needed, separately and later: **publisher activation**, **viewer cutover** and the **retention rule** (see "Decisions").
- Code (prototypes):
  - `tools/severe/conus-snapshot.js` (viewer);
  - `tools/severe/conus-pointer-publish.js` (writer, retention, audit; in-memory, local-git and **hosted** git stores);
  - `tools/severe/conus-pointer-trial.js` (hosted-trial entry point; proposed);
  - `research/severe/conus-v1/snapshot/trial/severe-conus-pointer-trial.yml` (hosted-trial harness workflow; proposed, kept outside `.github/workflows`).
- Tests (offline):
  - `tests/severe-conus-snapshot.test.js` (unit);
  - `tests/severe-conus-snapshot-browser.js` (Chromium, routed);
  - `tests/severe-conus-pointer-publish.test.js` (writer end to end, on an in-memory store **and** on a disposable real git repository);
  - `tests/severe-conus-pointer-hosted.test.js` (hosted adapter + entry point against a disposable `file://` remote, with an independent second clone as competitor and verifier; optionally seeded with the real preview feed);
  - `tests/severe-conus-pointer-viewer-evidence.test.js` (H4/H6 viewer evaluators: positive and negative controls on synthetic samples, the CLI exit codes, and end to end with ONE controller watching a `file://` remote).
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
1. **Stage.** Commit the candidate (feed directories replaced, pointer removed) and push it **only to its generation tag**, `<ns><cycle>-r<revision>`.
   - Every entry point (publish, derive, recovery, retention, audit) takes an **explicit target `{branch, ns}`**; there is no default. Production would be `{claude/severe-conus-preview, severe-conus/gen/}`, the trial `{claude/severe-conus-pointer-trial, severe-conus-trial/gen/}`. A call without both is refused.
   - The feed branch is not touched, so none of R1–R7 can see it.
   - The tag is create-only:
     - it already exists with identical feed bytes → an identical retry, reuse it;
     - it exists with different bytes → refused (`revision_taken`). A revision number is never reused.
2. **Read back pinned** at the tag commit with the viewer's own `loadAt()` (hashes, identity, strict times, manifest ↔ case ↔ contours). On any failure the run stops.
   - **Default cleanup is `keep`: the failed candidate's tag stays.** It is a never-pointed tag, which retention plans for (§4). Nothing is deleted, so no named generation can lose its tag if a process stops.
   - Consequence (tested): the failed candidate holds its revision number; the corrected rebuild of that cycle is published as the next revision.
   - `cleanup: "guarded"` (§2a) remains as an option. It is **not** used by the trial and would need its own review before any active deletion.
3. **Order** against the pointer at the **current** branch head (§3).
4. **Publish** one branch commit:
   - the validated feed bytes, so branch-raw readers R1–R4 get only validated content;
   - plus `latest-ref.json` naming the tag commit;
   - pushed with compare-and-swap. If the branch moved, go back to 3 (bounded, 3 attempts), then fail with an error.
   - Immediately before and after the push, the generation tag must name the target (`ensureTag`). Missing → re-created create-only at the same commit and logged. Naming another commit before the push → fail (`tag_moved`).
   - **The pointer push succeeded but the tag check after it fails** (the tag names another commit, or the check itself errors): the result is `published_tag_check_failed` with `branchChanged: true`, `recoveryNeeded: true`, the new pointer commit and an `::error::`. Recovery is `audit()` then `repairTag()`. `repairTag` only re-creates a missing tag (create-only); it never moves or deletes one, so a tag naming another commit needs a person.

**Tested on both stores:** every rejected candidate is absent from **every** commit of the branch history.
- Read-back failure, older cycle, revision clash, overlap loser, failed pointer push, stopped on an invalid pointer.

### 2a. Optional guarded cleanup, and why the trial keeps tags instead (identical-retry race)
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

**Why guarded cleanup is not enough on its own.** Its repairs need the process to survive. Two stop-before-repair fixtures (both stores) show the defect it can leave:
- **S1:** guarded cleanup checks, B publishes the generation, the cleanup deletes, and the process dies before its re-check → the pointer names a target with no tag.
- **S2:** a publisher dies after its pointer push, before its post-push tag check, after a concurrent delete → same defect. The run never returns.
- In both, `audit()` reports `current_target_untagged` and `repairTag()` restores the tag.
- In **keep** mode the same interleaving never attempts a delete (asserted: 0 delete calls), so the defect cannot arise from cleanup.

Hence: the trial uses `keep` and retention is plan-only. Active deletion (guarded cleanup or the pruner) is a later, separate proposal; it would carry the S1/S2 fixtures and an `audit()` after every run. With no cleanup path in the trial there is no reader-visible gap to measure, so round 7's gap measurement is dropped; H9 is now the post-publish tag-check step.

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
- Branch history is never rewritten. Tags could be deleted only through `guardedDelete()` (`prune()`, or the optional guarded cleanup).
- **Trial: retention is plan-only.** `retentionPlan` is printed; nothing is deleted. The plan reads only the target's own namespace (tested: a seeded production namespace is never listed).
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
**Exact refs the trial can write:**
- `refs/heads/claude/severe-conus-pointer-trial`
- `refs/tags/severe-conus-trial/gen/*`

**Read only:** `refs/heads/claude/severe-conus-preview`, used as the source feed. Every job is pinned to the commit recorded in H0 (`--at-sha`); a commit that is not on that branch is refused.

**Harness (needs approval with the trial):** `trial/severe-conus-pointer-trial.yml` is copied to `.github/workflows/` on a control branch, `claude/severe-conus-pointer-trial-harness`, and pushed once by a person.
- It is push-triggered on that branch only; `actionlint` and `shellcheck` are clean.
- H0 refuses to start if any trial ref already exists.
- Avoid 14:45–16:00 UTC, the daily preview build.

**Entry point:** `tools/severe/conus-pointer-trial.js`.
- Commands: `refs-snapshot`, `refs-compare`, `publish`, `corrupt-pointer`, `audit`, `plan`, `view`, `watch`, `evaluate h4|h6`, `freshness`.
- `publish` also prints `pushStart` (just before the pointer push) and `pushedAt` (just after it), which bound the viewer install time.
- Each prints one JSON line; with `--expect` it exits non-zero unless the outcome matches.

### Hosted adapter (`hostedGitStore`)
Unlike the local `gitStore`, it never reads the remote's object store. It works only in the runner's own clone, whose `origin` is GitHub:
- **Live refs:** `head`, `tagGet` and `tags` run `git ls-remote` on every call, so external pushes and tags are seen at once. `tags()` is limited to the target namespace.
- **Objects:** `read`, `list`, `parentOf`, `timeOf` and `commit` check that the object is local. If not, they refresh: fetch the trial branch and the trial tag namespace, nothing else. Failing that, they fetch the one commit by id.
- **After a competing push:** `head()` refreshes when the remote tip is not local, so after a failed CAS the next attempt builds on the competitor's commit.
- **Mutations are checked before any git command is issued:**
  - push only to `refs/heads/<trial>`, only as a fast-forward (the new commit's parent is the expected tip), with the expected tip as lease;
  - tags only under `refs/tags/severe-conus-trial/gen/`, create-only (an existing name returns false, no push sent, never `--force`), so **no tag can be moved**;
  - `tagDeleteIf` is **always refused**;
  - source fetches only from the allowlist.
- **Fault injection for H9:** `--fault tag-read-after-push` makes the tag read after a successful pointer push fail. Nothing on the remote changes.

**Tested offline** (`tests/severe-conus-pointer-hosted.test.js`, 40 checks): a disposable `file://` remote, the runner's clone (through the CLI as a subprocess), and an independent second clone as competitor and verifier. It passes both with a fixture feed and with the **real preview feed at `952e6bf4`** seeded as the production branch.
- H1 pinned to the H0 source commit:
  - exactly two mutations (one trial tag, one trial branch push);
  - the second clone sees the pointer and the tag naming the same commit, and the pinned load passes the viewer's checks.
- An identical retry makes zero mutations.
- **External ref change picked up:** the second clone pushes a commit with plain git; the next publish builds on it.
- **Competing pushes between read and CAS** (from a real second clone): 2 rejections then published; 3 → `push_failed`, the pointer stays put and the candidate is never on the branch.
- **External tag picked up:** the second clone stages an identical r4 tag. The runner did not have the object, fetched it through the tag, reused the tag and published.
- **Denied before any mutation**, with the mutation log unchanged and no git command issued for the delete:
  - tag deletion;
  - a production-namespace tag;
  - pushes to the production branch and to `main`;
  - a non-fast-forward push on the trial branch;
  - an unlisted source ref.
  - Moving an existing tag returns false and sends no push.
  - Guarded cleanup on the hosted adapter is refused and the tag stays.
- H5 (tag kept, branch unchanged), H9 (hosted form), H6 (stop, then recovery), H8 (plan only, tags unchanged) and H10 (every non-trial ref identical) all pass.
- **Negative control:** an outside change to `main` makes `refs-compare` exit 1.

| Step | Action | Pass criteria |
|---|---|---|
| H0 | Snapshot every ref; record the source commit | No trial ref exists yet |
| H1 | Publish the preview feed (r0) into the trial | `ok`; audit clean; branch-raw pointer freshness measured (H7 sample); Node viewer in pointer mode installs exactly that target |
| H2 | r1, a second clone pushes before each of 3 CAS attempts | `push_failed`; pointer still r0; audit clean |
| H3 | Two parallel jobs, r2 and r3 | r3 published; r2 `ok` (then superseded) or `older_than_pointer`; pointer at r3 afterwards |
| H4 | r4 staged, pointer held 10 min; **one** viewer controller (`watch`, poll 60 s) runs across the whole window | `evaluate h4` passes: empty samples only while the viewer first loads; the first shown target is r3; from then on **every** sample is `current` on r3 or r4 (an empty, `unavailable`, `stale`, `expired` or retained sample fails); **r4 is installed**, not before `pushStart` and within **900 s** of `pushedAt`; r4 stays for every later sample, of which there are ≥ 3. Freshness of the r4 pointer measured |
| H5 | r5 with contours naming another case | `readback`; **tag kept**; branch tip unchanged |
| H6 | **One** viewer controller (`watch`, poll 60 s) across: invalid pointer, r6 (stopped), 10 min, r6 with `--recover` | `pointer_invalid`, then recovery `ok`; `evaluate h6` passes: the last good target is on screen before the corruption and stays through the invalid period (never `unavailable`); the `feed_invalid` notice appears, never before the corruption and never with fewer than 3 invalid polls; the recovered target is installed within **600 s** of its push, stays, and the notice clears; audit clean. **Expiry is not evaluated hosted** (offline evidence only) |
| H9 | r7 with the tag read failing after the pointer push (injected) | `published_tag_check_failed` with `branchChanged` and `recoveryNeeded`; audit clean afterwards. **No tag is moved in the hosted trial**; the moved-tag case stays on the local disposable remote (round 8 F3a) |
| H8 | Retention plan | Prints; trial tags identical before and after |
| H10 | Compare every non-trial ref with H0 (runs even if earlier jobs fail) | Identical |

**Viewer evidence (H4/H6).** Each window is watched by a single `S.controller` instance, the same object the page uses, so the 3-poll notice streak and the install sequence are observed as a viewer would see them, not reconstructed from fresh viewers. The evaluators are pure functions over the recorded samples (`h4-watch.jsonl`, `h6-watch.jsonl`, uploaded as artifacts). Offline (`tests/severe-conus-pointer-viewer-evidence.test.js`, 39 checks):
- synthetic positives pass; **13 H4 negatives fail**, including a run that never installs r4 (only r3), r4 briefly disappearing after installation, r4 installed but shown as `expired` (or `stale`), r3 disappearing before the push, an install before the push, an install after the bound, leaving r4 afterwards, an unexpected target, a retained state, and too few later samples; empty samples during initial loading alone still pass; **8 H6 negatives fail**, including no notice, a notice with fewer than 3 polls, a notice before the corruption, the good target lost or `unavailable`, recovery never installed, recovery too late, and the notice not cleared;
- the CLI `evaluate` exits 0 on a pass and 1 on negatives, as the workflow relies on;
- end to end on a `file://` remote: H4 positive; H4 negative (3 foreign pushes → `push_failed`, so r4 never installs and the evaluator fails); H6 positive; H6 negatives (no recovery; no corruption).

**Offline only, not claimed by the hosted run:** forecast expiry of the last good target (Chromium fake-clock test), `server_wait` and backoff timing.

**Manual checks still remaining (not in this harness):**
1. The real page in Chromium at desktop and **phone** sizes against the trial branch (the hosted run uses the same viewer module in Node, not the page).
2. H7 freshness from a **second network** (the hosted runner is one network).
3. Forecast expiry on a real page (offline fake-clock evidence only).
These would be separate, later steps.

Rollback: delete `claude/severe-conus-pointer-trial`, `refs/tags/severe-conus-trial/gen/*` and the harness branch. Nothing else exists to undo.

## 7. Decisions (separate, owner-only, later)
1. **Publisher activation:** replace the `build` job's push with the staged writer, add `revision` to the producer, and remove the `reports` job's branch push (R4, §3a). Phase 1.
2. **Viewer cutover:** switch R1 to pointer mode (`refSource: 'pointer'`). The per-tab GitHub API mode stays harness-only; it would need a documented request budget across viewers on one network.
3. **Retention:** adopt §4 (tag protection and pruning job), or a different window. Active deletion (pruner or guarded cleanup) would come with its own review, carrying the stop-before-repair fixtures (§2a).

## Not claimed
- Nothing hosted has been run. Raw CDN freshness and limits are unmeasured.
- The git store is tested on a local bare repository standing in for GitHub; GitHub-specific behaviour (tag protection rules, raw caching of new tags) is covered only by the hosted plan.
- External consumers beyond the three searched branches are unknown.
- Guarded cleanup and pruning are prototypes only; the trial does not use them.
- The harness workflow, entry point and control branch are a proposal. The hosted adapter is tested against a local `file://` remote, not GitHub; GitHub's token scope is not narrowed to the trial refs (the adapter's pre-checks and H0/H10 are the check).
- The entry point's `view`, `watch` and `freshness` CLI commands read GitHub raw and are not run offline against GitHub. `watch` and the evaluators are exercised offline through the module against a `file://` remote; the CDN's own caching is not.
- `derive()` and the R4 change are not wired to the Python producer.
