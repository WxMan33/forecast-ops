# Threat Map: next overlays (backlog and feasibility)

Order agreed on heads-up#76 (comment 7527260230). None of these are built. Each would follow the "Show on map" rules that the flood
slice uses (see MAP.md): it is suggested only when the story at the venue calls for it, gives its reason, respects the selected time
and any choice made in Layers, says when its feed is stale or down, and never claims more than the product says.

Probed on 2026-12-08 (UTC). "Verify" marks what still needs a check before building.

## 1. Forecast gust swaths (NDFD wind gust)

- **What:** the NWS forecast gust grid (NDFD `WindGust`, 2.5 km CONUS), drawn as a swath for the selected day. The goal is to show the
  wind where no wind alert is issued yet. Suggested when the venue's forecast gust reaches a threshold, for example 40 mph (to agree with
  the venue timeline). It would not be suggested when a High Wind Warning or Wind Advisory already covers the venue.
- **Valid times:**
  - The point API (`api.weather.gov/gridpoints/{wfo}/{x},{y}`) returned hourly `windGust` for CLE 82,64 from Dec 8 12Z through
    Dec 16 00Z (about 7.5 days).
  - The app already reads this API for the venue timeline.
  - A swath needs the grid itself, not points.
- **Coverage:** CONUS, Alaska, Hawaii, Puerto Rico and Guam each come on separate NDFD grids. The first cut would be CONUS only.
- **Source:**
  - `mapservices.weather.noaa.gov/raster/rest/services/NDFD` answered "Could not access any server machines" twice today, so it is
    not dependable enough to be the only feed.
  - Alternatives:
    - the NDFD GRIB2 files on `tgftp.nws.noaa.gov`, which would need a decoder (the GTG/IFI GRIB path we already have could be reused);
    - an image served by our own worker.
  - **Verify:** the uptime of that service over a week, and the GRIB2 size per day.
- **Missing data:**
  - When the grid is unavailable, the suggestion says "Gust forecast: not responding". It never says "no strong gusts".
  - Point gusts at the venue stay in the timeline from the gridpoint API, which is a separate feed.
- **County set:** a swath drawn for each day and clipped to the map view. In the venue view, list the counties of the site's set whose
  peak gust is above the threshold. **Verify:** county-level max from the grid (zonal max on the 2.5 km cells).

## 2. Area visibility and fog (Tri-State valleys), with airport observations as corroboration

- **What:** the forecast visibility grid (NDFD `Visibility`) for the valley fog problem around the Tri-State venues. Airport METARs are
  shown alongside as the observed check; they are already in Aviation (`p.visText`, flight category). Suggested when the forecast
  visibility at the venue is 1 mile or less, or when a Dense Fog Advisory is near it. The advisory itself already sits in
  Wind & visibility.
- **Valid times:**
  - The point API returned `visibility` for CLE 82,64 from Dec 8 12Z to about Dec 10 13Z, so roughly 2 days, not 7.
  - So fog can be suggested for Today and Day 2 only. Day 3+ says "no visibility forecast this far out", which is not the same as
    no fog.
- **Coverage:** CONUS NDFD. METARs are only at airports. In the valleys around Cincinnati, the nearest airports (CVG, LUK, HAO, MGY) sit
  higher than the river bottoms. So a clear METAR must not be read as "no fog in the valley". The card has to say this.
- **Source:** the same NDFD grid problem as gusts (item 1). Point visibility for the venue comes from the gridpoint API, which the app
  already calls.
- **Missing data:**
  - The grid down → "Visibility forecast: not responding".
  - METARs missing or more than 90 minutes old → shown as "last report HH:MM", never dropped silently. The aviation code already
    handles this.
- **County set:** fog is local, so list the counties of the set with forecast visibility of 1 mile or less. Show airports within 25 mi
  of the venue as corroboration only.

## 3. Fire weather and WFIGS incidents

- **What is already built:** the Fire layer has
  - NWS alerts (Red Flag Warning, Fire Weather Watch);
  - SPC fire weather outlooks for Days 1–8. The `vector/.../fire_weather/SPC_firewx` service lists Day 1–2 outlooks with dry
    thunderstorm areas, Day 3–8 "Winds and Low Humidity" layers, and Day 3–8 dry thunderstorm layers;
  - NIFC WFIGS incidents (`services3.arcgis.com/T4QMspbfLg3qTGWY`).
- **What is new:** a "Show on map" suggestion for each of these:
  - Red Flag Warning at or near the venue → turn on Fire with incidents;
  - SPC Elevated or higher for the selected day → open that day's fire outlook;
  - an active WFIGS incident within 25 mi → show it, and say "incident location, not the fire's extent". The perimeter is drawn
    only where NIFC publishes one.
- **Valid times:**
  - SPC: Day 1 and Day 2 categorical; Day 3–8 probabilistic areas.
  - WFIGS: updated every few minutes (the incident's own "modified" time).
- **Coverage:** CONUS for SPC. WFIGS also covers Alaska. Fire outlooks are usually empty in the Tri-State in winter, so this suggestion
  should stay rare.
- **Missing data:**
  - Outlook down → "Fire outlook: not responding" (the existing source-state rule).
  - WFIGS down → "Incidents: not responding". It must never say "no fires".
- **County set:** a WFIGS incident carries its county (`POOCounty`), so counties in the set can be matched directly. SPC areas would be
  matched by intersecting them with the counties.

## 4. NWS HeatRisk

- **What:** the experimental NWS/WPC HeatRisk index, categories 0–4 (Little/Minor/Moderate/Major/Extreme) per 24-hour period. It
  "provides risk guidance … at levels that may be below current NWS heat product levels", so it is not a warning, and the card must
  say so. Suggested in the Day views when the venue is category 2 (Moderate) or higher and no heat alert covers it.
- **Valid times:**
  - `experimental/rest/services/NWS_HeatRisk/ImageServer` is up.
  - Its time extent today runs from Dec 8 12Z to Dec 14 12Z: 7 daily layers, keyed by `idp_validtime`.
- **Coverage:** CONUS, about 2.5 km cells (`pixelSizeX` 2539.7 m in Web Mercator).
- **Source:**
  - The ImageServer lets us request the image for one day (`time=`) and read the value at the venue (`identify`).
  - WPC also offers GeoTIFF and KML downloads.
  - **Verify:**
    - the service is "experimental", so check its terms and how it behaves in winter: all zeros, or no data;
    - whether it is suitable for commercial use (licensing audit, item 41).
- **Missing data:**
  - Service down or the day absent → "HeatRisk: not available for Day N". It never says "little to no risk".
  - Category 0 is shown as a real value only when the service returned it.
- **County set:** zonal max for each county in the site's set (`computeStatisticsHistograms` on the ImageServer, or sampling the
  county centroids as a first cut). **Verify:** the cost of a request per county.

## Shared rules for all four

- At most two suggestions at a time across all hazards, with warnings and advisories first.
- No suggestion from a feed that is stale or down. A stale feed is shown with its "last known" state.
- A choice made in Layers always wins. "Not now" lasts until Reset to defaults.
- Nothing is drawn for a day the product does not cover. The selected-time chip says why.
