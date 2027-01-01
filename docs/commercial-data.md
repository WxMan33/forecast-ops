# Commercial data profile: what Model Blend, Winter and Home contact

The one licence table for every customer page and proxy is `docs/product-licence.md`, generated from the licence register by `tools/product-licence.js` and checked by `tools/product-hosts-check.js`.

With `?data=commercial`, Model Blend and Winter make **no Open-Meteo request of any kind**: no model, ensemble or
run-time call, and no trend archive (that archive is built from Open-Meteo runs). These are every outside host they
contact, from a browser trace of each page at CVG on 2026-12-29 (Chicago and Denver add none). Keep this table in step
with the code. A new host needs a row, with its terms checked, before it reaches either page.

| Host | What for | Page | Terms for commercial use |
|---|---|---|---|
| `api.weather.gov` | NWS point forecast and grid, alerts, point metadata and time zone | Blend, Winter | US government, public domain |
| `wxman33.github.io/forecast-ops/feeds/points/` | Our own NOAA (NBM, HRRR, GFS, GEFS) and ECMWF (IFS, AIFS, ENS) point files | Blend, Winter | NOAA: public domain. ECMWF open data: CC BY 4.0; each file carries "© ECMWF" and the page credits it |
| `raw.githubusercontent.com/WxMan33/forecast-ops/main/feeds/rrfs-cvg.json` | Our own RRFS point feed at CVG | Blend | NOAA, public domain |
| `www.spc.noaa.gov` | SPC outlooks, watches and discussions (official hazards) | Blend | US government, public domain |
| `mapservices.weather.noaa.gov` | NWS map services (official hazards) | Blend | US government, public domain |
| `api.water.noaa.gov` | NWPS river gauges | Blend | US government, public domain |
| `data.rcc-acis.org` | Climate normals and records | Blend | NOAA Regional Climate Centers; normal use, keep volume modest |
| `services.arcgis.com/cJ9YHowT8TU7DUyn/…/Air Now Current Monitor Data Public` | **EPA AirNow** latest hourly AQI by monitor (air-quality flag) | Blend | EPA AirNow: free, commercial use allowed. Readings are preliminary and not validated, and must be labelled so; credit EPA AirNow |
| `services.arcgis.com/cJ9YHowT8TU7DUyn/…/AirNow_National_Air_Quality_Index_(AQI)_Forecast` | **EPA AirNow** reporting-area AQI forecasts by state and local agencies | Blend | Same as above. Forecasts are issued by the agencies, not by us |
| `files.airnowtech.org` | **EPA AirNow** reporting-area files, when a monitor layer has no answer | Blend | Same as above |

**Home** (the site root, Brad's Dec 29 line, item 3) reads the same NWS forecast and point files as Model Blend, through the
same assembly, and says "not available" for thunder and the ensemble snow odds. It also embeds the Threat Map
(`threats.html`), which keeps its own sources (`docs/threats/SOURCES.md`); its base map adds one host:

| Host | What for | Page | Terms for commercial use |
|---|---|---|---|
| `tiles.openfreemap.org` | Base-map tiles for the embedded Threat Map | Home | Free, including commercial use; OpenStreetMap data (ODbL), credited on the map |

Brad's own non-commercial view (`?data=personal`) keeps the Open-Meteo sources and is labelled "not for customers".
It is never the default on a shared link.
