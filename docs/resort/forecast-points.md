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

**Pipeline.**
1. `tools/resort/osm_to_layout.py` turns the OSM ways and EPQS ends (`osm-*.json`, fetched by ws0, #76 8049423955) plus a per-resort config into a layout. Each asset keeps its full OSM line as GeoJSON `[lon, lat]`, and `lineReversed` marks a line mapped top to bottom.
2. `tools/resort/build_resort.py` adds the NWS, HRRR and station lookups.

**Breckenridge public layout.**

- **Lift lines:** 35 OpenStreetMap lift lines and their end nodes (© OpenStreetMap contributors, ODbL), fetched 2026-12-24 by ws0 (#76 8049295528). The resort lists 35 lifts; the count is a coverage check, and the names are not cross-checked against a resort lift list.
- **Elevations:** USGS 3DEP estimates from EPQS at the OSM end nodes, not surveyed terminal heights. Bottom and top are chosen by the lower EPQS end, because OSM way direction varies.
- **Resort figure:** one resort-published value, the Imperial top at 12,840 ft. It agrees with EPQS (12,841 ft).
- **Not tied to a place:** the resort's 12,998 ft summit and 9,600 ft base have no coordinates, so they are listed but never matched to a point.
- **Zones:** zone assignments and representative points are by Claude, not the resort. Intermediate gondola stations are not in this extract.
- **Left out on purpose:** two `aerialway=goods` ways from the OSM extract, listed in `excluded`. One is a reversed duplicate of the Horseshoe Bowl T-Bar (way 1524991765); the other is a closed zero-length loop tagged Snowflake (way 1586659564).

What the layout shows:
- 76 locations need 11 requests (5 HRRR cells, 6 NWS cells).
- One HRRR cell holds 34 locations, from the Peak 8 base to the Horseshoe Bowl T-bar top. That top is about 1,830 ft above the cell's ground.
- The exposed Imperial and Kensho tops share their own HRRR cell. The Imperial top is about 1,410 ft above that cell's ground.
- The gondola runs from the town zone to Peak 8 and crosses two HRRR cells.

**Perfect North public layout.** The same pipeline, with the same OSM and EPQS sources and caveats.
- **14 OSM lift lines.** By type that's 5/7/2 against the resort's 5/8/2 (chairs, carpets, rope tows; the resort counts come from the spec). Names are not cross-checked. These are flagged per asset, all unconfirmed:
  - possible duplicates: Carpet 4 and Carpet 5 have ends about 2 m apart, and the two rope tows about 4 m apart;
  - two unnamed carpets with about 103 ft and 75 ft of rise that look like tubing conveyors.
- **Zones** are elevation bands chosen by Claude: base under 165 m, summit 230 m and up.

What the layout shows:
- 30 locations need 4 requests.
- **The base and the summit share one HRRR cell and one NWS cell.** That cell's ground (about 616 ft HRRR, 666 ft NWS) sits between the base (about 478 ft) and the summit (about 854 ft). So these models give one forecast for both: a base-versus-summit comparison here can't come from them. The page should say so rather than show two identical columns.

## Station matching

`matchStations(stations, plan)` says which forecast point each observing station is compared with. It is time-free: the observation path judges age and staleness at the replay time.

- **Which point:** a station with a band (a zone id) is compared with that zone's location. A station without one is compared with the nearest mapped zone.
- **What comes back:** the matched location and its zone (the zone actually used, even when the requested band is unknown), whether the station is public (as given; otherwise yes for SNOTEL, AWOS and ASOS, unknown for others), its HRRR cell and the cell's ground height, the signed gap (station minus cell ground), and the distance to the compared point.
- **Flags (plain text):**
  - "station not on the mountain (N km from the nearest mapped point)" when no mapped point is within 2 km;
  - "different forecast cell from the band it's compared with";
  - "elevation gap over 1,000 ft (station N ft above/below the cell ground)";
  - a missing location, elevation or band.
- **Today's result:** every real station near Breckenridge (Copper Mountain SNOTEL, Breckenridge 5S, Copper/Red Cliff Pass) and Perfect North (CVG, Lunken) is off the mapped mountain. They describe the area, not a lift or a band.
