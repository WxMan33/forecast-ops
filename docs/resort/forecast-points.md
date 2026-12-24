# Resort forecast points

`assets/resort-forecast-points.js` matches lift terminals, zones and extra forecast points to forecast grid cells. It covers the forecast-point side of the resort map and lift inventory spec (forecast-ops #223, comment 8048921647). Pure functions only: no fetching and no DOM.

- **One request per distinct cell.** HRRR cells are computed locally from the grid's Lambert projection, which matches the GRIB's own lat/lon for every fixture point. NWS cells come from one `points` lookup per location, cached, then one gridpoint request per distinct cell. `requests[]` is the list a page or cache must use.
- **Shared cells are said out loud.** Each location's `sharedWith` and the top-level `sharedGroups` name every location in the same cell.
- **Elevation kinds stay apart:**
  - surveyed and resort-published figures;
  - DEM terrain estimates;
  - HRRR and NWS grid heights;
  - station metadata.
  The target is surveyed, then resort, then DEM, and its kind always travels with it. Two kinds more than 30 m apart are flagged, not resolved. A rise is computed only from the same kind at both ends; a DEM rise is marked as an estimate.
- **Stations are separate.** They carry their age and nearest locations, and never feed a forecast.
- **Exposed points.** The forecast at a terrain point is a weather input. It is not a lift-specific wind, a lift status or an availability.

**Breckenridge reference** (`tools/resort/breckenridge-layout.json`, built by `tools/resort/build_resort.py`). The points are approximate and unverified, placed for structure testing only, because OpenStreetMap, USGS EPQS and the resort site are blocked from the build machine. Elevations are DEM estimates from AWS Terrain Tiles (USGS 3DEP in the US). HRRR terrain is from 2026-12-24 12Z, NWS from api.weather.gov, and station ages from IEM. What the fixture shows:
- 13 locations need 10 requests (4 HRRR cells, 6 NWS cells).
- The upper chair's bottom terminal shares the Peak 8 base HRRR cell, whose ground is about 1,700 ft below the terminal.
- The exposed ridge point has its own HRRR and NWS cells, about 1,160 ft above HRRR ground.
- The gondola crosses three zones and two cells of each model.
