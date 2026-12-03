# CONUS Day 2 wind feed: data-only branch served through GitHub Raw (PREPARED LOCALLY; nothing activated)

Decision context: heads-up #76 comments 7384458426, 7384476082 (addendum), 7384503947 (ChatGPT: data-only branch via
GitHub Raw; switch only after three consecutive clean scheduled NAD-01a audits, plus an offline rehearsal of the HRRR
blocker and fallback paths if they do not occur naturally).

## What is prepared
| Item | Where | Status |
|---|---|---|
| (a) builder paths | `tools/build-conus-display.py` `--feed/--out/--land` (defaults unchanged); `tools/conus-contours-raw.js` optional GRID arg (defaults unchanged) | byte-identical output in default mode and against a data-only directory |
| (b) publish script | `tools/publish-conus-feed.sh` (data paths only, no-op when unchanged, bounded rebase retries, refuses non-data paths) | shadow test `tests/conus-feed-shadow.test.py`: 6/6 |
| build-job change | `proposed/build-push-step.yml` (review copy): **phase 1 dual write**, preview branch unchanged + data branch | not applied |
| host check | `proposed/host-feed-job.yml` (review copy): data paths only; commit-qualified bytes + CORS; branch URLs converge within the 5-min cache; feed self-consistent and in date | not applied |
| NAD-01a rehearsal | `rehearse_missed_day.py`: runs the LIVE `current` step and ledger command offline (fake clock, stub HRRR/builder) | PASS |

## GitHub Raw behaviour (read-only probe, 2026-12-03, Origin = the beta host)
- `access-control-allow-origin: *` on branch and commit URLs; simple GET needs no preflight (an OPTIONS preflight
  returns 403, so the viewer must not send custom request headers).
- `cache-control: max-age=300`, served `text/plain` (fine for `fetch().json()`).
- Each file is cached independently, so for up to ~5 minutes after a publish the branch-URL `index.json` and a payload
  can come from different commits. The viewer must validate every payload's sha256 against the index (mandatory, not
  only when present) and, on mismatch, re-fetch the index once and retry before drawing; or load payloads from
  commit-qualified URLs (immutable). A small pointer file is not needed if hashes are mandatory.

## Phases (each needs owner approval)
0. Gate: three consecutive clean scheduled NAD-01a audits (2026-12-03 = #1).
1. Create `severe-conus-feed` as an orphan branch seeded from the current preview feed (data paths only); apply the
   build-step dual write and the host `feed` job. Viewer still on its current source.
2. After N clean dual-write days: viewer base switched (one meta line, workspace 2) to
   `https://raw.githubusercontent.com/WxMan33/forecast-ops/severe-conus-feed/`.
3. Later, separately: stop writing feed data to the preview branch.

## Rollback (one step each; no data migration; the prospective archive is never involved)
| Target | Rollback | Effect |
|---|---|---|
| Publisher target (build job) | `git revert` of the build-step commit on `claude/severe-phase2-training` | back to preview-branch-only writes; the revert does not trigger a run (trigger is `request.json` only); `severe-conus-feed` is left as inert history |
| Host check | `git revert` of the host-job commit on the preview branch | back to today's two jobs (`host`, `cloudflare`) |
| Viewer configuration | restore the previous feed-base meta value (workspace 2) | viewer reads the preview-branch/Cloudflare copy, which phase 1 keeps fresh |
| Builder paths | not needed: defaults unchanged | |
During phase 1 every rollback leaves the old path complete and current, so it is safe at any time. After phase 3 the
viewer rollback also needs the phase-3 revert first.

## Risks
- History growth ~0.9 MB/day (~330 MB/yr) on the data branch; can be squashed (orphan, data only).
- One writer (build job, concurrency group `severe-conus-preview`); human commits on the data branch are refused by
  the publish script if they add non-data paths, and rebased otherwise.
- Secrets: none new. The data branch needs none; the build job's existing token pushes it.
