# Threat Map hosted baseline: 2026-12-14

This is the pinned result of `tools/threats-hosted-verify.js` against the hosted Threat Map and the Overview embed, on desktop (1440×900) and phone (iPhone 13). Re-run it after a Threat Map change and compare against this page.

```
node tools/threats-hosted-verify.js <baseUrl> [outDir]
```

## Runs

| Where | Script | Result | Notes |
|---|---|---|---|
| main.forecast-ops-beta.pages.dev, about 05:00Z, run by the coordinator session | sha256 f4f69687…ea4b2 (commit 5fc34352) | **52 passed, 0 failed, 12 info**, exit 0; summary.json sha256 b9b30acf…cbd1 | The runner's proxy blocked www.spc.noaa.gov and mapservices.weather.noaa.gov, so radar tiles and SPC content are **not verified** by this run. The defaults and toggles are checked in the browser and still count. The basemap read "fallback" because of that proxy. |
| Local static server of main 11bd8734, live feeds, about 05:10Z | sha256 78f5ef74…17ab0 (commit b323da5a) | **53 passed, 0 failed, 12 info** | Adds the "Legend starts collapsed on desktop" check. Basemap: CARTO. |
| wxman33.github.io/forecast-ops (production, GitHub Pages), 05:07Z, run by ws2 (network allows SPC, mapservices and CARTO) | sha256 78f5ef74…17ab0 (commit b323da5a) | **53 passed, 0 failed, 12 info**, exit 0; summary.json sha256 6b980ed0…c62d | Serving threats.html byte-identical to main 11bd8734. Basemap: CARTO. Radar loaded (52 mapservices fetches). All 27 SPC fetches returned 200. One failed request: the SPC MD listing (www.spc.noaa.gov/products/md/, net::ERR_FAILED, no page error), covered under THR-01 below. Feeds: forecast-ops-beta.pages.dev /api/nws (154), /api/wpc (8), /api/spc (2), all 200. Overlaps: desktop 52 alerts / 38 pairs, phone 58 / 39. |
| (first attempt, coordinator runner) | sha256 f4f69687…ea4b2 | not evidence | The runner's proxy refused the host (403); its 22 "fails" were connection errors. |

## Verified (desktop and phone)

**Threat Map page:**
- the page responds and the map is ready;
- defaults: NWS alerts on, radar on, SPC off, WPC off;
- SPC and WPC are explicit toggles;
- no horizontal scroll, and the map has a size;
- the toolbar is in view and not cut off;
- the Legend is in view and names only alert types that are drawn;
- no page errors.

**Overview embed** (`#txFrame`):
- the frame uses `embed=1`, and the embedded map is ready with the same defaults;
- no scroll inside the frame, and the frame stays within the page width;
- "Open the threats map" points to the same point;
- no errors on the page or in the frame.

## Reported, not judged

- **Default time view.** The page opens on "outlook" (Next 7 days), not "Active now". This is as shipped, and the choice is Brad's.
- **Overlapping alert areas.** 52–54 alerts were drawn, with 38 alert pairs where one area sits over another. The most common pairs were Flood Warning + Flood Watch (×5) and High Surf Advisory + Wind Advisory (×5). These are real NWS overlaps. The page draws warnings above watches and advisories, and the list's overlap highlight separates them.
- **Basemap.** CARTO when reachable, otherwise the outline fallback.

## Corrections to the first run

- **The expanded desktop Legend was the script's doing, not the site's.** The first script opened the Legend to read its rows and then took the screenshot, so the Legend covered about a quarter of the map. The page starts it collapsed on desktop (`assets/threats.js`, at startup). Commit b323da5a puts the Legend back after reading it and judges that it starts collapsed.

## Not covered yet

- **Radar and SPC content on the pages.dev beta.** Covered on production; the beta run's network blocked them.
- **Which commit the pages.dev build was serving.** Not recorded; record it with the next run. (Production: main 11bd8734.)
