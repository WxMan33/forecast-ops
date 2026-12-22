# NadoCast weekly scorecard: scoring rules v2 (proposed)

Version: scorecard-rules-v2. Status: proposed, awaiting review; v1
(`docs/severe-scorecard-rules-v1.md`, fixed before any score) stays in every report as a labelled
sensitivity line. Everything in v1 applies except the two changes below.

## Change 1: wind reports without a speed count as qualifying
v1 treated a preliminary SPC wind report with no speed ("UNK") as unresolved and excluded its
neighbourhood. In SPC's filtered preliminary file nearly all wind reports are damage reports
without a measured speed (129 of 131 on 2026-12-06), so v1 removed most real wind events: SPC's
own 30% Day 2 wind areas verified at 0.08% under v1 over Dec 5-20. The NCEI Storm Events data that
v0.7 was trained on give such damage reports an estimated magnitude, and SPC lists a damage report
in the filtered file because it treats it as severe. v2 therefore counts every wind report in the
filtered file as qualifying, with or without a speed. Wind reports with a measured speed below
50 kt still do not qualify. Hail without a size and every tornado are unchanged from v1.

## Change 2: a run republished before its window
If a run id was published more than once, the version scored is the last one published before
valid_start (the forecast in force when the window began). Earlier versions are listed as
`superseded` with their hashes and are not scored. Example: 2026111612-day2 went out on v0.6
(5912bb8a) and was replaced nine minutes later on v0.7 (a83218fb); the v0.7 file is scored.
A version published after valid_start is never used.

## Reporting
Each scorecard states its rules version. The v2 report carries the v1 overall line (same
forecasts, same points before the v1 exclusions) labelled "v1 sensitivity"; no earlier published
number is edited.
