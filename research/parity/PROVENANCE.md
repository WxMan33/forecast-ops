# NOAA point files: time handling and provenance (parity notes, preview)

This covers how `tools/noaa-points.py` handles each field over time, and what that means beside Open-Meteo's handling. The Open-Meteo column is from ChatGPT's source audit (heads-up #84 8127323583); it was not checked in Open-Meteo's code here.

**Our rule:** the collector never interpolates. Every value is the model's own value at its own time. Accumulations keep their native windows: a 3-hour or 6-hour window stays one window under `intervals`, and is never split, averaged or smoothed into hours. Every file records its model, cycle, source URL and the byte range and SHA-256 of each GRIB message read (evidence).

## Kinds of field

| Kind | Fields | How we store it | Open-Meteo (audit) | What differs |
|---|---|---|---|---|
| Instantaneous | temperature, dew point, wind u/v, cloud cover, CAPE, visibility, surface pressure, CPOFP | The value at the valid time, at the model's own step (hourly; GEFS 3-hourly; IFS 3- then 6-hourly) | Smooth interpolation between steps to hourly | Between GEFS or IFS steps we have no hourly values. Open-Meteo shows interpolated ones that the model never produced. |
| Accumulated | precipitation (all models), snowfall (NBM, HRRR ASNOW) | Hour-ending amounts where the model gives hours; longer windows kept whole under `intervals` | Backward accumulation spread across the hours of the window | Totals over whole windows are the same. Open-Meteo's hourly split inside a 3- or 6-hour window is made up; ours stays a window. |
| Categorical | rain/snow/freezing-rain/ice-pellet flags (HRRR, RRFS); `ptype` mapped one to one from them | 0/1 at the valid time; never averaged | Categorical: not interpolated | None known. |
| Window probability | thunder (NBM TSTM: 1 h to f036, then 3/6/12 h) | One-hour windows in the hourly array; longer windows under `intervals` as the chance at any time in the window | Not in the audit | Must never be split or averaged into hours. The fo-point/1 adapter keeps them as windows (`WINDOWED`), and the Event Manager reads an hour from the window it falls in. |
| Probability at a time | NBM precipitation-type chances (rain, freezing rain, snow, sleet) | Instantaneous, 0–100 %, unconditional | Not in the audit | — |
| Window maximum | IFS gust (10fg: the highest gust since the previous step) | Stored at the step's end time like an instantaneous value | — | **Caveat:** an IFS gust stands for the 3 or 6 hours before it, not that hour alone. NOAA gusts are instantaneous. |

## Members, cycles and handoffs

- Every member keeps its own label (`control`, `member01`…) and its own windows. Nothing is averaged before the page.
- Every file carries its cycle and `generatedAt`. The commercial Event Manager leaves out a run older than its limit and names it.
- The derived snow parity (`open-meteo-snow/`) uses CPOFP at each window's end for the whole window, and carries its inputs' SHA-256s.

## GFS + HRRR "seamless" and the count-HRRR-once rule

- Open-Meteo's `gfs_seamless` repeats HRRR within HRRR's range. The blend's rule (owner decision, option B, heads-up #76 8070348525) leaves GFS out at any hour where it **exactly** equals HRRR, so HRRR is counted once.
- Our native NOAA GFS file is pure GFS. It never equals HRRR, so the rule never fires on it, and there is no double counting.
- **What changes if native GFS replaces `gfs_seamless` in the blend:** GFS would keep its full weight through HRRR's 48 hours (0.5–1 by recipe: blend default 0.75, near profile 0.5, Thunder and Severe 1), where today it is dropped there. That is a weighting change. The choice goes to the owner: (a) GFS keeps its weight in HRRR's range, or (b) GFS is left out where HRRR has data, to match seamless. Nothing uses native GFS in the blend today: the commercial profile reads NBM and GEFS, and reads HRRR for the winter box only (`blend: false`).

## Open

- **ICON-EPS** snow fallback (no native snowfall for the global EPS): DWD is not reachable from this session. The coordinator is getting DWD's field list.
- **Feature matrix rows** (weather codes, visibility, wet bulb, PoP, archives): waiting on where the established matrix lives.
