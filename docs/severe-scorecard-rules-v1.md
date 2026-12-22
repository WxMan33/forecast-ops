# NadoCast weekly scorecard: scoring rules (fixed before any score)

These rules were written and committed before any archived forecast was scored. A rule change
needs a new version of this file and a rescore of every row; old rows are never edited.

Version: scorecard-rules-v1. Scope: Day 2 wind first; tornado and hail and Day 1 use the same rules.

## Forecasts (frozen as issued)
- A forecast is a published `assets/severe-daily/day{1,2}.json` exactly as committed to forecast-ops
  main by the daily publisher, read from git history (or from `assets/severe-daily/history/`, whose
  files must hash identically). One row per `model_init_time` and day; nothing is regenerated.
- Kept per row: run id, model_init_time, prepared_at, valid_start, valid_end, model_sha256,
  the forecast file's sha256 and the commit it was read from.
- Eligible only if `available_before_target_start` is true, prepared_at is before valid_start, the
  window is exactly 12Z to 12Z (24 h), and the probability arrays match the grid (checked by
  verify_daily.score).
- A window is scoreable once the report file is retrieved at least 12 hours after valid_end.
  Before that the row is `pending`.

## Observations (SPC preliminary reports)
- Truth for a window starting on date D is SPC's filtered preliminary report file
  `https://www.spc.noaa.gov/climo/reports/YYMMDD_rpts_filtered.csv` for D (SPC report days run
  12Z to 12Z), parsed by `tools/severe/verify_daily.py parse_spc`: wind counts at 50 kt or more,
  hail at 1.0 in. or more, every tornado; a report with no magnitude is unresolved and its
  neighbourhood is excluded, not counted as an event or a non-event.
- A file that cannot be retrieved, is not HTTP 200, or does not parse as the three-section CSV is
  `unavailable`: the row is not scored and is never a zero-event day. A file that parses with
  three headers and no rows is a real zero-report day and is scored.
- Each row records the report file's sha256, its retrieval time and `truth_version`
  (`preliminary` now; `final` when SPC's final database covers the date). The scorecard uses one
  truth version per row (final when present, otherwise the latest preliminary retrieval), so a
  date is never counted twice.

## Samples
- The 16,413-point grid minus the 1,473 points in `assets/severe-daily/display-mask.json`
  (more than 25 miles from any US state outline). The same mask is applied to every forecast and
  comparator.
- Label: at least one qualifying report within 40.2336 km (25 statute miles) during the window
  (verify_daily.score). Points near unresolved reports only are excluded.

## Metrics
- Brier score (BS) pooled over all scored points of the selected rows; per-row BS also listed.
- Climatology reference: the constant v0.7 training climatology for the product, from
  `research/severe/baseline-v07/development-scores.json` (`training_climatology.mean_probability`;
  Day 2 wind 0.017351591218343176). BSS = 1 - BS / BS_ref on the same points.
- SPC comparator: the official SPC Day 2 probabilistic outlook for the same hazard and the same
  12Z-12Z window, from `https://www.spc.noaa.gov/products/outlook/archive/YYYY/day2otlk_YYYYMMDD_HHMM_<hazard>.nolyr.geojson`
  for the initialization date. Primary: the first issuance of that date (0700 UTC file in standard
  time, 0600 in daylight time), issued before NadoCast's run was prepared. Secondary: the 1730
  issuance, issued after it (reported, labelled as having later information). A point takes the
  highest probability contour (DN, percent) containing it; outside every contour it takes 0.02
  ("less than 5%"); sensitivity with 0.00 is also reported. The `SIGN` (significant) layer is
  ignored. A missing or unparseable outlook makes the comparator unavailable for that row.
- Calibration: bins [0, 0.02), [0.02, 0.05), [0.05, 0.15), [0.15, 0.30), [0.30, 1], each with point
  count, mean forecast and observed frequency.
- Uncertainty: points are spatially dependent, so intervals resample whole dates (10,000 bootstrap
  replicates, seed 20261222); with fewer than 10 scored dates, or fewer than 3 dates with an event,
  results are labelled exploratory.
- Breakdown: by hazard, lead (Day 1/Day 2) and region: four quadrants of the grid split at
  87.5 W and 37.5 N (SW, SE, NW, NE), with sample and event-date counts per cell.

## Not allowed
- No forecast is regenerated, refit or edited; model candidates are scored only on dates they did
  not train on, and a public model change needs its own review.
- No report file is fabricated. Test fixtures are labelled synthetic and never enter the scorecard.
