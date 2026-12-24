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

**Breckenridge public layout.** Built by `tools/resort/build_resort.py` from `tools/resort/breckenridge-layout.json`.

- **Lift lines:** 35 OpenStreetMap lift lines and their end nodes (© OpenStreetMap contributors, ODbL), fetched 2026-12-24 by ws0 (#76 8049295528). The resort lists 35 lifts; the count is a coverage check, and the names are not cross-checked against a resort lift list.
- **Elevations:** USGS 3DEP estimates from EPQS at the OSM end nodes, not surveyed terminal heights. Bottom and top are chosen by the lower EPQS end, because OSM way direction varies.
- **Resort figure:** one resort-published value, the Imperial top at 12,840 ft. It agrees with EPQS (12,841 ft).
- **Not tied to a place:** the resort's 12,998 ft summit and 9,600 ft base have no coordinates, so they are listed but never matched to a point.
- **Zones:** zone assignments and representative points are by Claude, not the resort. Intermediate gondola stations are not in this extract.

What the layout shows:
- 76 locations need 11 requests (5 HRRR cells, 6 NWS cells).
- One HRRR cell holds 34 locations, from the Peak 8 base to the Horseshoe Bowl T-bar top. That top is about 1,830 ft above the cell's ground.
- The exposed Imperial and Kensho tops share their own HRRR cell. The Imperial top is about 1,410 ft above that cell's ground.
- The gondola runs from the town zone to Peak 8 and crosses two HRRR cells.
