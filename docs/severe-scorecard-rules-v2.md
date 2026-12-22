# NadoCast scorecard: scoring rules v2

Version: scorecard-rules-v2. Status: primary local Day 2 wind score per the coordinator decision on
heads-up #76 (comment 7935875447); not released. A rules release, publishing or forecast change goes
through its own owner approval. v1 (`docs/severe-scorecard-rules-v1.md`, fixed before any score) is
kept unchanged and is reported beside every v2 wind score as the named "numeric-speed-only"
sensitivity. Results published under v1 keep their rule version and are never edited.

## 1. Report source and filters
- Source: NOAA/NWS Storm Prediction Center filtered preliminary storm reports,
  `https://www.spc.noaa.gov/climo/reports/YYMMDD_rpts_filtered.csv`, one file per 12Z-12Z report day.
  Each file is kept with its HTTP status, retrieval time and sha256. The data are preliminary and
  subject to correction; every score says so.
- The file has three sections (tornado, thunderstorm wind, hail). Anything else is "unavailable".
- A file is used only once the window has been over for at least 12 hours, and only a copy
  retrieved after that point. Earlier, the run is "pending". A missing, failed or malformed file is
  "pending" or "unavailable", never a day without reports.

## 2. Event definitions (per grid point, 25 miles, the forecast's own 12Z-12Z window)
- **Wind (changed from v1).** Every thunderstorm wind report in the filtered file counts as an event,
  with or without a speed. A report without a speed (damage, or "UNK") keeps its magnitude as
  unknown in every output; it is never recorded as a measured or estimated 50 kt gust.
- **Known sub-threshold wind.** A report with a measured or estimated speed below 50 kt (mph x 0.868976)
  is not an event and does not remove the point from scoring.
- **Non-convective or ambiguous wind.** The filtered wind section is SPC's thunderstorm-wind table.
  A row whose remarks say it was not a thunderstorm (matching "non-thunderstorm", "non-tstm" or
  "non-convective") is set aside and counted in the case's `excluded` tally. A row whose time or
  position cannot be read is listed and not used. (None of either in the Nov 17-Dec 20 files.)
- **High-end wind.** Not scored as a separate product under v2. Reports of 65 kt or more are a
  subset of the wind event; a separate significant-wind rule would need its own pre-registration.
- **Hail and tornado (unchanged from v1).** Hail of at least 1.00 in counts; points near an
  unknown-size hail report only are not scored. Every tornado report counts.
- **Duplicates.** Rows with identical hazard, time, latitude and longitude collapse to one (it does not
  change any point's label; it keeps counts honest).
- **Matching.** A grid point is an event if any counted report lies within 25 statute miles
  (40.2336 km, haversine) and inside [valid_start, valid_end). Display-masked points (more than 25 miles
  from US land; for CONUS, `supported` false) are never scored.

## 3. Which forecast is scored
Only files published before valid_start. If a run id was published more than once, the last version
published before valid_start is scored and the others are listed as "superseded" with their hashes.
A version published after valid_start is never used.

## 4. Comparators
- **Climatology (same event definition).** Rebuilt from the SPC filtered files for every day of
  2022-2023 on the same grid and mask with the same rule (`tools/severe/spc_climatology.py`):
  the pooled fraction of scored points that were events. Day 2 wind: regional 0.02198 (v2) and
  0.00537 (v1); CONUS 0.01193 (v2) and 0.00427 (v1). The model's training climatology (NCEI Storm
  Events, e.g. 0.01735 regional Day 2 wind) uses a different event source and is shown for
  reference only. A Nov-Dec-only climatology from the same files is reported as a seasonal
  sensitivity.
- **SPC.** The SPC outlook issued before the model run (Day 1: 06Z, archived as `_1200`; Day 2:
  0600Z/0700Z) for the same hazard and the same 12Z-12Z window. Probability is the highest
  containing contour; points outside every contour get 0.02 (sensitivity 0.0). Hatched (SIGN),
  conditional-intensity (CIG) and "less than 5%" features are not probability contours. The Day 2
  1730Z outlook is issued after the model run and is shown as context only.

## 5. Uncertainty and reporting
- Paired whole-date bootstrap (10,000 replicates, seed 20261222), 2.5-97.5%, for the Brier difference
  and for Brier skill against each comparator. No parity or difference is claimed when the interval
  includes zero.
- A cohort with fewer than 10 scored dates or fewer than 3 event dates is marked low-sample.
- Every number states its rules version, says "preliminary", and gives scored, pending,
  unavailable, superseded and ineligible counts.
