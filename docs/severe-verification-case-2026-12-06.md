# Case replay: Day 2 wind, Saturday 6 December 2026 (draft)

Preliminary: SPC filtered storm reports, subject to correction. Rules: scorecard-rules-v2 (local).
Data: `verification/cases/regional-v07-d2-wind-v2/2026120512-day2.json`.

## What the model said before the storm
- Run 2026120512-day2 (model v0.7, a83218fb), published 5 Dec 15:34 UTC, 20 hours before the window opened.
- Window: 6 Dec 12 UTC to 7 Dec 12 UTC. Target: a thunderstorm wind report within 25 miles.
- The highest chance anywhere was **19%**. Across the 14,940 scored points the average was 2.6%.
- As-issued file: `assets/severe-daily/day2.json` at commit 6ed762c2 (sha256 3340f20d...).
- SPC's Day 2 outlook issued 5 Dec 06:54 UTC (before the model run) had 5%, 15% and 30% wind areas.

## What happened
- **131 wind reports** in the window (12:43 UTC on the 6th to 10:13 UTC on the 7th). 129 were damage
  reports without a speed and 2 had a measured speed of at least 50 kt. Most were in GA (35), AL (30),
  TN (10), MS (9), PA (9), KY (8) and SC (8).
- 1,266 of 14,940 points (8.5%) had a report within 25 miles, the busiest day of the period.

## How it held up
| | Brier (lower is better) |
|---|---|
| NadoCast | 0.0771 |
| Climatology (SPC 2022-23, 2.2%) | 0.0815 |
| SPC 07Z Day 2 outlook | 0.0657 |

- **Right area, too low.** Where NadoCast said 2-5%, 16% of points verified; at 5-10%, 20%; at 10-20%, 30%.
- SPC's 30% area verified at 44% and its 15% area at 23%. NadoCast averaged 7% inside SPC's 30% area.
- By quadrant, the shortfall was largest in the southeast (664 event points; Brier 0.183 against SPC's 0.140).
- One day is one case. The period-wide reliability shows NadoCast about right on average
  (mean forecast / observed 1.02), so the 6 December shortfall is a big-day pattern to watch, not a fitted correction.
