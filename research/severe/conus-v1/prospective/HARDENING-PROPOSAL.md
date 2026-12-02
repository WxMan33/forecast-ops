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

## Round 5 review (review only; still not wired)
- **Scheduled date vs actual delayed start:** `main`'s cron is `10 15 * * *`. Actual starts so far were 15:14–15:21 UTC, and the dispatch carries no scheduled time.
  - The `plan` job now binds the run to its **15:10 UTC schedule slot**: the date of the latest slot at or before the start (`missed_day.bound_issue_date`).
  - A start delayed by minutes, by hours, or past midnight keeps the right issue date.
  - A manual start before 15:10 UTC belongs to the previous day's slot. That day's record, if it exists, is never overwritten, and a missing one would still be judged by the frozen record rule.
  - Tested at 15:21, 23:50, 00:30 the next day, exactly 15:10, and 15:09.
- **Concurrent pushes to the shared research branch:**
  - `current` writes `prospective/`;
  - `prospective-score` writes `prospective/`, but `needs: current`, so the two are sequential;
  - `rrfs-collect` writes only `rrfs/collection/` and now runs in parallel with `current`.
  - Synthetic tests use the **exact retry loop** from the proposed YAML against a local bare repository:
    - parallel `current` (with a blocker) and `rrfs-collect` pushes both land through rebase-and-retry, with linear history and no merges or force;
    - a same-file conflict, which the job ordering prevents, fails loudly (`exit 1`) and leaves the remote's first write intact.
- **RRFS independence when `current` fails:** `rrfs-collect` has `needs: plan` and `if: needs.plan.result == 'success'`, and reads no `current` output. GitHub's `needs` semantics therefore schedule it regardless of whether `current` succeeds, fails or is skipped. Asserted structurally; GitHub Actions itself is not executed offline.
- **Deadlines vs cutoffs (terms used in statuses and reasons):**

| Term | Time | Governs | Effect if missed |
|---|---|---|---|
| Input cutoff | 15:10 UTC on D (S3 listing time) | lagged-HRRR inputs; each RRFS cycle | lagged arms NaN (unpaired day); RRFS cycle `listed_after_cutoff` |
| Retry budget | 30 min from the `current` start | our own bounded wait | `retry_exhausted` (a blocker reason; the day is then `missed`) |
| Publication deadline | 18:00 UTC on D | when the retry must stop | `deadline_reached` with `ended_by: publication_deadline` |
| Record cutoff | 12Z on D+1 (valid start) | the prospective record's frozen on-time rule | no record means ledger `missed`; a record after it is `late` |

- **Acceptance for any later live rollout** (revised per review). The rollout passes when:
  - each run's ledger status and reason are correct for what happened, whether `on_time`, `missed` with `ended_by`, or a RRFS `ok` / `listed_after_cutoff` / `missing`;
  - historical scores are unchanged: `tools/severe/prospective_audit.py` re-derives every re-derivable scored record identically.

  It does **not** require weather or data availability on any given day, or byte-identical new-day score tables.
- **Tests:** `tests/severe-missed-day.test.py`, **18/18**.

## Round 6: ledger reason propagation and issuance audit (offline; still not wired)
- **Gap closed in the proposal:** the live `ledger()` is called by both `current` and `prospective-score` and rewrites `ledger.json` each time, so a saved blocker's reason never reached the ledger.
  - Proposed one-line wiring: [`proposed/conus_prospective-ledger.patch`](proposed/conus_prospective-ledger.patch). `git apply --check` is clean on the live file; it is not applied.
  - It routes every ledger rewrite through `missed_day.annotate_ledger`.
  - The annotation now also covers **same-day `pending`** rows, since on the day of a fallback the record cutoff (12Z D+1) has not passed yet. Status is never changed, and rows that have a record are never annotated.
- **End-to-end test** (`EndToEndLedger`): runs the patched tools from a scratch copy in a separate process, through current job → scoring job, with an HRRR fallback.
  - **With the patch:** the final ledger shows the bound date as `pending`, with the blocker's exact reason and `ended_by: retry_window`. An older blocked day shows `missed` with its reason, and the fallback date keeps its own on-time record, unchanged and with no reason. The ledger is identical after both jobs.
  - **Without the patch (live code):** the blocker JSON is saved, but the ledger drops the reason.
- **Issuance audit:** [`audit/issuance.json`](audit/issuance.json), from `tools/severe/prospective_issuance_audit.py` and the committed run-metadata snapshot [`audit/runs.json`](audit/runs.json).
  - All 8 records: issue cycle 12Z D, valid window exactly 12Z D+1 → 12Z D+2, the on-time flag consistent with `generated_at < valid start`, and the ledger consistent.
  - Every run that wrote a record or RRFS sidecar wrote it for its own 15:10 slot date (Nov 26 – Dec 2, excluding Dec 1).
  - The only gap is slot **2026-12-01**: its run (46678207849) archived neither a record nor RRFS for its own date (the HRRR fallback with coupled RRFS, as diagnosed).
  - The Nov 24–25 records predate the record's run-id field, so they are not tied to a run.
- **Tests:** `tests/severe-missed-day.test.py`, **20/20**.

## Round 6b: issuance audit corrected (offline)
- **Every write kept:** `prospective_issuance_audit.py` now keeps **every** date a run wrote, records and RRFS sidecars alike. Nothing is overwritten.
- **Off-slot writes:** any write for a date other than the run's slot date is reported, and any such write or failed record check makes the command **exit 1**.
- **Reported as their own results, not failures:**
  - `expected_missing_slots` (2026-12-01, ledger `missed`, RRFS not collected);
  - `unattributed_items` (the 2026-11-24 and 2026-11-25 records, which predate the run-id field).
- **Synthetic tests** (`IssuanceAudit`):
  - one run writing both a correct-date and a wrong-date record and sidecar: both kept, 2 mismatches reported;
  - a clean archive: 0 mismatches;
  - the real command exits 0 on the archive and 1 after one injected off-slot write.
- **Real archive:** 0 confirmed mismatches; exit 0. Tests: **23/23**.
