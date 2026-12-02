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
