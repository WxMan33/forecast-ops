# Tri-State regional impact evaluation (scope only)

Status: **proposal for review, offline, not implemented.** Nothing here changes a forecast, a flag
gate, blend weights or the capture schedule. Thresholds marked *proposed* are not adopted until
separately reviewed. Context: heads-up#76, Brad's Dec 8 Daily Blend feedback.

## Question

The Daily Blend fog/visibility screen looks at the selected point plus four airports near
Cincinnati (CVG, LUK, HAO, MWO). The gust cue looks at the selected point's blended peak. Neither
says anything about valley fog away from airports, or whether a strong gust is local or regional.
The evaluation asks: with one shared set of preselected Tri-State samples, can existing gridded
guidance separate **selected point**, **valley pockets**, **regional signal** and **missing
coverage**, and would the proposed wording have matched what was observed?

## Sample set (one set, shared by every impact)

Chosen before any scoring and frozen with a hash. Pairs put a low river or tributary valley point
next to nearby higher ground, so a difference can be seen rather than assumed. Coordinates are
approximate and must be pinned to the model grid and a DEM before the set is frozen.

| Pair | Valley sample (approx.) | Higher ground (approx.) | State |
|---|---|---|---|
| Ohio River west | Lawrenceburg 39.09, -84.85 | Bright 39.22, -84.86 | SE IN |
| Whitewater | Brookville 39.42, -85.01 | Oldenburg 39.34, -85.20 | SE IN |
| Little Miami | Milford 39.18, -84.29 | Indian Hill 39.19, -84.34 | SW OH |
| Great Miami | Hamilton 39.40, -84.56 | Ross 39.32, -84.65 | SW OH |
| Licking River | Falmouth 38.68, -84.33 | Williamstown 38.64, -84.56 | N KY |
| Ohio River east | Augusta 38.77, -84.01 | Brooksville 38.68, -84.07 | N KY |

Comparators, scored with the same rules: the selected point, CVG, LUK, HAO and MWO.

Terrain only decides **where** to sample. A valley label never creates or strengthens a fog
signal; a valley sample has to pass the same visibility gate as any other sample.

Grid caveat: a 3 km cell is wider than the Little Miami or Whitewater valley floor, so a "valley"
cell mixes valley and slope. That is a reason to report valley results as possible, not to adjust
values.

## Inputs (existing guidance only)

- Visibility: HRRR, RRFS 3 km and ECMWF IFS 9 km, the same named sources and units handling as
  `docs/IMPACT-FLAGS.md`. IFS 9 km is too coarse for valley pockets; it counts only toward the
  regional signal.
- Gusts: the blend's existing gust sources at each sample, plus HRRR gusts where the CONUS
  pipeline already holds them.
- Official context: NWS area forecast discussion and zone text where archived; NWS alerts stay
  separate and labelled NWS.
- Validation: airport METARs (already archived for CVG only) and explicitly labelled non-airport
  observations or archived evidence where they exist. None are assumed; each must be listed with
  its owner, location and terms before use.

**Coverage gap to confirm before any scoring:** the data repo archives guidance for the CVG point
only. The airport series on the page are fetched live and not kept. An offline evaluation needs
archived gridded or multi-point guidance for the sample set; the smallest next step is an
inventory of what the maps pipeline already stores, then, if needed, one capped owner decision
for a sample backfill. No request is made under this scope.

## Classification (per morning, 3 to 9 AM local)

Each sample uses the existing gate unchanged: at least two consecutive dry hours at or below
3 miles in one named source; fog ingredients (0 to 3.6 F spread) in that same source and hours.

| Class | Rule (*proposed*) | Wording |
|---|---|---|
| Selected point | The selected point passes the gate | "AM fog" or "Low AM visibility", as today |
| Valley pockets | Point does not pass; at least one valley sample passes **with** fog ingredients; its paired higher-ground sample does not pass | "Valley fog possible" |
| Patchy, cause unresolved | Any sample passes without fog ingredients, or valley and higher ground both pass in only one pair | "Patchy low visibility" |
| Regional signal | At least half of the samples **with coverage** pass, in at least two of the three states | "Fog across much of the Tri-State" |
| Rain-obscured | Low visibility only in hours with rain, snow or unknown precipitation | No fog wording; details say visibility is reduced in precipitation |
| Missing coverage | Fewer than half of the samples have usable visibility | "Regional check incomplete"; never reported as clear |

Missing values stay unknown. A sample without visibility is never counted as clear and never
counted as fog.

## Gusts

- Show the **selected point** gust as today (blended peak, remaining hours only for today).
- A **supported nearby range** is the spread of peak gusts across samples where at least two
  samples within 15 km agree within 5 mph (*proposed*). Details give each sample's location and
  hour.
- An isolated high value at one sample is listed in details as one grid point, with location and
  time. It never labels the Tri-State as windy and never raises the closed-row text.

## Fixtures to build first

All synthetic and labelled so:

1. CVG clear while two valley samples qualify with fog ingredients (expect "Valley fog possible").
2. Widespread fog: most samples in all three states qualify (expect regional wording).
3. Rain-obscured low visibility: low values only in rain hours (expect no fog wording).
4. Isolated stronger gust: one sample 15 mph above its neighbours (expect point gust only, outlier
   in details).
5. Missing coverage: visibility missing at most samples (expect "Regional check incomplete").

## Scoring (after the set and rules are frozen)

Per morning and class: hits, misses and false alarms against labelled observations, reported
separately for the selected point, valley pockets and regional signal, with coverage counts.
Mornings without validation data are listed, not scored. No blend weights, schedules or existing
gates change as a result; any change to the page wording beyond the display pass is a separate
review.
