# Live Venue storm-environment extractor (research only, local)

Plan: heads-up #84 8256813306. Backlog: #84 8259380680 (M-3, M-5, M-6). Every job that reads data first passes `tools/licence/preflight.py check --strict-env` (register r16 or later). Nothing here feeds any product, threshold or wording.

Credits: NOAA RAP and HRRR (no endorsement); IGRA v2, Durre et al. 2016, DOI:10.7289/V5X63K0Q.

- `availability.py`: which model cycle may be used at issue time t: the newest cycle whose file *for the needed lead* was published by t, with cycle, lead, age, and an "analysis" or "forecast" label. Publication delays are per model and lead band, bounding the maxima measured from NODD S3 LastModified over 120 cycles (2026-12-26..30).
- `envprofile.py`: features from one sounding:
  - CAPE, CIN, LCL, LFC and EL for surface-based, mixed-layer and most-unstable parcels;
  - 0–3 km and 700–500 hPa lapse rates, PW, freezing level, wet-bulb zero, warm-cloud depth and DCAPE;
  - bulk shear over 0–0.5, 1, 3, 6 and 8 km, and SRH over 0–0.5, 1 and 3 km, using the observed storm motion. Bunkers motion is the flagged fallback, with Bunkers SRH beside it;
  - 0–6 km and cloud-layer mean winds, Corfidi vectors (None at stations above 850 hPa) and 0–1 km storm-relative inflow;
  - the effective inflow layer (Thompson et al. 2007), effective shear and SRH, and an elevated flag.
- `sampling.py`: storm-relative sampling points (ahead, inflow, cold pool) and medians over "clean" cells, those farther than a buffer from any core echo.
- `rap.py`: point profile from RAP/HRRR pressure-level GRIB2. Multi-field support is on (NCEP packs u and v together), grid-relative winds are rotated to earth-relative, and missing fields fail closed.
- `igra.py`: IGRA v2 reader, plus `profile()`, which fills height and wind in log-pressure.
- `raob_check.py`: M-4, RAP f00 against soundings, a pipeline check (result #84 8259784690).
- `tests/gribfix.py`: synthetic Lambert GRIB2 files (u/v packed in one message, as NCEP does) for the reader tests.
- `tests/`: synthetic inputs with known answers, and no real data. Every rule has a check that fails without it.

Run: `PYTHONDONTWRITEBYTECODE=1 python -m pytest -q -p no:cacheprovider tests`. Mutation checks must run without the bytecode cache.
