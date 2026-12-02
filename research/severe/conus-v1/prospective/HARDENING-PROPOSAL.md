# Missed-day hardening: prototype and proposed integration (NOT applied)

Status: the prototype is committed and tested, but **not wired into any workflow**. Applying the integration below changes the daily research job, so it needs owner approval.

## Why (2026-12-01)
- At about 15:23 UTC, one of that day's 12Z HRRR f24–f48 files returned 404 (run 46678207849).
- The "auto" date logic in `severe-conus-preview.yml` (job `current`) fell back to 2026-11-30. That record already existed and was correctly not overwritten.
- 2026-12-01 therefore has no record, and the ledger shows a bare `missed`.
- `rrfs-collect` takes its date from the `current` output, so it also used 2026-11-30 and skipped the 2026-12-01 RRFS cycles.

## Prototype
- `tools/severe/missed_day.py` holds the decisions only:
  - `rrfs_collection_date`: the RRFS date is today's UTC date, independent of the HRRR fallback;
  - `wait_for_hrrr`: a bounded retry for today's 12Z HRRR f24–f48. It polls every 5 minutes for up to 30 minutes and never runs past the earliest frozen deadline: 18:00 UTC publication on D, or the record cutoff at 12Z D+1. If the files are still missing at that deadline, the day is recorded `missed`;
  - `blocker_record` / `annotate_ledger`: write an explicit reason for a missed day, naming the missing files, the time and the retry window.
- `tests/severe-missed-day.test.py` has 7 synthetic tests, all passing:
  - a missing HRRR file that appears inside the window;
  - a missing file that never appears (recorded missed, with the reason);
  - the retry never crosses the publication deadline or the record cutoff;
  - the RRFS date stays independent of the HRRR fallback (2026-12-01 15:23 UTC case);
  - the ledger is unchanged without blocker files and gains a reason only for missed rows;
  - the listing-based missing-file check.

## Frozen rules unchanged
- The prospective record is on time only if it exists before 12Z D+1.
- Lagged-HRRR arms need inputs listed before 15:10 UTC on D, or they are NaN.
- Each RRFS cycle must be listed before 15:10 UTC on D.
- A retry that finds HRRR after 15:10 can still produce an on-time record, but its lagged arms stay NaN, so it is not a paired day.
- Nothing is back-filled, and no missed day is ever shown as on time.
- No model, threshold, schedule or manual Actions change.

## Proposed integration (three edits, research branch only)
1. **`.github/workflows/severe-conus-preview.yml`, job `rrfs-collect`, step "Collect RRFS 06Z and 12Z":** replace the date taken from `tests/out/current/current-*.json` with `d=$(date -u +%F)`.
2. **Same workflow, job `current`:** before the `for day in $days` fallback loop, when `want=auto`, run `python3 -c` with `missed_day.wait_for_hrrr(today, missed_day.hrrr_missing, …)`.
   - If it returns `missed`, write `research/severe/conus-v1/prospective/blockers/<today>.json` with `missed_day.write_blocker`. The existing fallback then shows yesterday's still-current run in the preview, as it does today.
   - The job's timeout already allows the 30-minute wait.
3. **`tools/severe/conus_prospective.py` `ledger()`:** pass rows through `missed_day.annotate_ledger(rows, a.archive)` before writing.

## Acceptance once applied
- The next three daily runs each produce an on-time record and both RRFS cycles, or a missed day with an explicit reason.
- Preliminary score tables stay identical to before.
- No change on `main`, to the live feed, the publisher, the registry or the regional collector.

## Round 4 refinements (review only; still not wired)
The review-only workflow is [`proposed/severe-conus-preview.yml`](proposed/severe-conus-preview.yml). It sits outside `.github/workflows`, so it is never run. Diff it against the live file.

- **Date bound once per run:** `plan` outputs `issue_date` (`date -u +%F`, evaluated once).
  - `current` and `rrfs-collect` use only that value, never their own clock.
  - Test: a run that starts at 23:58 UTC with later jobs after midnight still uses one date. A retry started after that date's 18:00 deadline stops at once and says so.
- **Retry exhaustion vs deadline:** `wait_for_hrrr` returns one of:
  - `ready`;
  - `retry_exhausted`: our own 30-minute budget ran out before any frozen deadline;
  - `deadline_reached`: the 18:00 UTC publication deadline, or the 12Z D+1 record cutoff, ended it.

  The blocker records `ended_by`.
- **Independent RRFS:** in the proposed file, `rrfs-collect` has `needs: plan` and `if: needs.plan.result == 'success'`, and no longer reads the `current` artifact. It runs when `current` fails, is skipped, or is still retrying.
  - Each RRFS cycle is still judged on its own 15:10 listing cutoff. Tested with the real `conus_rrfs.collect_cycle`.
- **Blocker persistence:**
  - a blocker is never overwritten, so the first explanation survives later runs;
  - the `current` commit step is `if: always()`, so a blocker is committed even when the build step fails.
- **Dec 1 replay (actual S3 listing metadata, read-only):** the 12Z HRRR f24–f48 completed listing at **15:34:10 UTC**, against a usual 13:46–13:57.
  - A retry starting at about 15:23 finds it at the 15:38 poll. That gives an on-time base record, with lagged arms NaN because the listing came after 15:10 (an unpaired day).
- **Actions minutes, measured from 8 recent daily runs:** each run uses 8.7–15.4 runner-minutes in total; `current` takes 1.5–4.5 min and `rrfs-collect` 0.7–6.3 min.
  - **Normal day:** about +0.1 min for one S3 listing check. `rrfs-collect` no longer downloads the `current` artifact.
  - **Late day:** the retry adds wall-clock wait inside `current`, up to 30 min. Dec 1 would have added about 15 min.
  - **Worst case:** +30 min per day.
  - **Observed rate:** 1 late day in 9, which is roughly +2 min per day on average.
  - **Cost:** `WxMan33/forecast-ops` is a public repository, where standard GitHub-hosted runner minutes are not billed.
- **Tests:** `tests/severe-missed-day.test.py`, 14 of 14 passing. The prelim scorecard regenerates byte-identical.
