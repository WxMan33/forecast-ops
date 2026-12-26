# Winter replay verification log

Preview only. These are archive cases scored against what was observed. Nothing here changes the live forecast. The snow-hour rule (heads-up#76 8073766950) stays in preview until the owner decides.

## Method

- **Model inputs:** HRRR and RRFS from NOAA open data, read at the point.
  - **Precipitation (APCP):** the one-hour amount for the hour *ending* at the valid time, e.g. `12-13 hour acc`.
  - **Model snow (ASNOW):** cumulative from the run start, then differenced to hourly.
  - **Snow type (CSNOW):** an instant at the valid time.
  - **RRFS 7:1:** RRFS precipitation at a fixed 7:1 snow ratio, the production baseline.
- **Observations:** IEM routine METARs, in UTC. The model hour ending *t* pairs with the routine report in (*t*−1 h, *t*], the :52 report.
- **Observed occurrence:** each hour is snow (snow reported with 0.01 in or more), trace (snow reported, less than 0.01 in), none, or unknown (no report). Unknown hours are listed apart and never counted as no-event.
- **Event definitions:**
  - **Old:** the model's snow type alone.
  - **A:** snow type with at least 0.01 in of liquid in the hour.
  - **A or flurries:** A, or a snow type with some precipitation or model snow under 0.01 in.
  - **B:** 0.1 in or more of new model snow in the hour. B is never ORed into A.
- **Scoring:** a hit is a flagged hour with observed snow or trace; a miss is snow or trace observed but not flagged; a false alarm is a flagged hour with none observed.
- **Accumulation:** model snow over the local calendar day is compared with the CVG daily climate report (the only matching snowfall interval near these sites). METARs don't report hourly snowfall.

## Cases

| Case | Runs | Window | Observed | Notes |
|---|---|---|---|---|
| Dec 24 | HRRR/RRFS 12Z Dec 23 | Dec 23 08Z + 64 h | CVG CLI: snow T on Dec 24 and on Dec 25; 1 METAR snow hour (CVG −SN 05:52Z Dec 25) | Christmas replay snapshot (`dec24-snapshot.json`). Final scoring: heads-up#76 8096166076 |
| Dec 16 | HRRR/RRFS 18Z Dec 15 | Dec 15 19Z + 48 h | CVG CLI: 0.4 in snow on 0.01 in liquid on Dec 16; T on Dec 15 and Dec 17 | Light snow with trace liquid: A misses it, A or flurries keeps it |
| Dec 17 | HRRR/RRFS 18Z Dec 16 | Dec 16 19Z + 48 h | CVG CLI: snow T on Dec 17, 0 on Dec 18; 1 METAR trace hour (CVG −SN 16:52Z Dec 17, 36 °F) | Trace only |

## Occurrence: hits / misses / false alarms

"Matched h" means the model had data and a report exists. "Unknown obs h" means the model had data but the report was missing; those hours are not scored.

| Case · site · model | Matched h | Unknown obs h | Old: snow type | A | A or flurries | B ≥0.1 in |
|---|---|---|---|---|---|---|
| Dec 24 · CVG · HRRR | 48 | 0 | 1 / 0 / 21 | 1 / 0 / 5 | 1 / 0 / 18 | 1 / 0 / 6 |
| Dec 24 · CVG · RRFS | 54 | 5 | 0 / 1 / 1 | 0 / 1 / 0 | 0 / 1 / 1 | 0 / 1 / 0 |
| Dec 24 · Lunken · HRRR | 36 | 12 | 0 / 0 / 11 | 0 / 0 / 1 | 0 / 0 / 8 | 0 / 0 / 1 |
| Dec 24 · Lunken · RRFS | 36 | 23 | 0 / 0 / 1 | 0 / 0 / 0 | 0 / 0 / 1 | 0 / 0 / 1 |
| Dec 16 · CVG · HRRR | 44 | 3 | 2 / 3 / 4 | 1 / 4 / 1 | 2 / 3 / 3 | 1 / 4 / 1 |
| Dec 16 · CVG · RRFS | 44 | 3 | 2 / 3 / 1 | 1 / 4 / 1 | 2 / 3 / 1 | 1 / 4 / 4 |
| Dec 16 · Lunken · HRRR | 42 | 5 | 2 / 3 / 1 | 1 / 4 / 0 | 2 / 3 / 1 | 1 / 4 / 0 |
| Dec 16 · Lunken · RRFS | 42 | 5 | 1 / 4 / 0 | 0 / 5 / 0 | 1 / 4 / 0 | 0 / 5 / 2 |
| Dec 17 · CVG · HRRR | 44 | 3 | 0 / 1 / 2 | 0 / 1 / 0 | 0 / 1 / 2 | 0 / 1 / 0 |
| Dec 17 · CVG · RRFS | 44 | 3 | 0 / 1 / 1 | 0 / 1 / 1 | 0 / 1 / 1 | 0 / 1 / 0 |
| Dec 17 · Lunken · HRRR | 44 | 3 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |
| Dec 17 · Lunken · RRFS | 44 | 3 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |
## Accumulation vs the CVG daily climate report (in)

| CVG day | Observed | HRRR ASNOW | RRFS ASNOW | RRFS 7:1 |
|---|---|---|---|---|
| Dec 16 | 0.4 (0.01 liquid) | 0.44 | 0.43 | 0.31 |
| Dec 17 | T | 0.00 | 0.00 | 0.07 |
| Dec 24 | T | 0.67 | 0.03 | 0.05 |

Over the whole Dec 24 window HRRR had 1.82 in at CVG against a trace on each of Dec 24 and Dec 25. RRFS had 0.05 in (7:1) and the NWS grid 0.90 in.

## What it shows so far

- **Dec 24:** A removes most of HRRR's false snow hours (21 → 5 at CVG, 11 → 1 at Lunken). HRRR's cold, wet miss still shows in the totals.
- **Dec 16 (light-snow miss):** A alone misses most of the light snow that fell with trace liquid. A or flurries catches as much as the old rule with fewer false alarms at CVG.
- **Dec 17:** a single trace hour at 36 °F that no rule caught. A removes HRRR's two false alarms.
- **Sample size:** 3 cases and 12 observed snow or trace site-hours in all. This shows behaviour, not skill.
