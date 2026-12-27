# Open-Meteo legacy snow method: parity measurement (preview only)

**Derived, for comparison only.** Nothing here is a forecast, and no page or feed reads it. Turning precipitation into snowfall is an owner decision (heads-up #84).

**Method measured:** Open-Meteo's legacy GFS/GEFS/HRRR snow, as described in ChatGPT's audit (heads-up #84 8127323583). It's reimplemented independently in `tools/points-parity.py`; no Open-Meteo code was used.
- Snow water per precipitation window = precipitation × CPOFP / 100, kept between 0 and the window's precipitation.
- Snow depth = snow water × 0.7 cm per mm (7:1).

**Inputs:** our own NOAA point files, from `tools/noaa-points.py --fields snowparity` (native CPOFP; HRRR also gives its own ASNOW). The comparison is against native snowfall: HRRR ASNOW, and NBM ASNOW at the same 94 points. Those are the 2 preview sites plus the 92-point Snowmaking region. Input SHA-256s are in each JSON file.

**Dec 27, 2026** (only hours every compared source covers; points where either side has snow):

| Derived from | Compared with | Points | Derived mean | Native mean | Mean diff | RMSE |
|---|---|---|---|---|---|---|
| HRRR 17Z (18 h) | HRRR ASNOW | 15 | 1.67 cm | 1.71 cm | −0.03 cm | 0.23 cm |
| HRRR 17Z (18 h) | NBM 12Z ASNOW | 10 | 2.51 cm | 1.00 cm | +1.51 cm | 2.04 cm |
| GFS 12Z (48 h) | NBM 12Z ASNOW | 23 | 4.18 cm | 0.44 cm | +3.74 cm | 7.76 cm |

**Reading it:**
- With HRRR's own CPOFP, 7:1 lands close to HRRR's own snowfall in this event.
- With GFS, it gives far more snow than NBM: 18 of the 23 points have snow in the derived total and none in NBM.
- This is one event and one cycle each, so it isn't a verdict on either method.

**Other measurements:**
- **Precipitation with no CPOFP** (the model writes −50 where it sees no precipitation at the valid time) counts as no snow, as the clamp at 0 implies. Those hours hold 10.7% of HRRR's precipitation and 25.1% of GFS's in this run, so the method's result depends a lot on this.
- **Rounding each window's snow water to 0.1 mm** changes the totals by −0.04 cm (HRRR) and −0.71 cm (GFS) across all 94 points.

**Rebuild:** `points-parity.py <file> --nbm <nbm file> > out.json`, using inputs with the SHA-256s recorded in each file.
