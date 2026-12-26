# Shared IDs: sites, zones and bands

What Snowmaking, Mountain Operations, the shift board and the Resort map share today. `tests/shared-ids.test.js`
checks it (in CI). Contract only: no page links one product's zone to another's yet.

| ID | Values | Used by |
|---|---|---|
| **Site key** | `perfect-north`, `snow-trails`, `breckenridge` (lower-case, hyphenated) | Snowmaking `?site=`, Resort map `?resort=`, a Snowmaking event's `source.resort`, the `assets/resort-data/<key>.json` file name |
| **Band** | `base`, `mid`, `summit` | a Snowmaking zone's `band`, a shift-board zone's `band`, Mountain Operations' elevation bands |
| **Resort map zone** | per site: `base`, `mid`, `summit` at Perfect North (filter: `base`, `summit`); `town`, `peak6`…`peak10` at Breckenridge | the Resort map's zone filter and each lift's `zoneIds` |

- **`layout.id` is an alias**, not a site key: `<site key>-osm` names the OpenStreetMap layout the data was built from
  (`perfect-north-osm`). The resort record and every link use the site key.
- **A Resort map zone is a place on that resort's map; a band is an elevation band.** They agree at Perfect North,
  where the map's zones are its base and summit, but not in general (Breckenridge's zones are peaks).
- **Not shared yet:** Snowmaking zones (`a`, `b`, `c`) and shift-board zones (`upper`, `lower`) are local to their page
  and say nothing about where they are on the Resort map. Linking them is a separate product decision.
- An unknown band is dropped, never guessed.

## Zone to brief check (Dec 26)

Perfect North, Resort map zone `summit` → Snowmaking shift brief (sample "Gusts, then rain"). It's the only site in both.

| | Resort map | Shift brief | Agree? |
|---|---|---|---|
| Elevation | Chairs 478–839 ft ground; every chair in HRRR cell 1261,578 (model ground 616 ft) | One forecast point, the same cell; zone elevation recorded but not applied | Yes (one cell for the hill; tested) |
| Usable hours | Not shown | 8:30 PM – 12:30 AM, 4 h | Nothing to disagree |
| Rain / grooming | Not shown | Rain Fri 1–6 PM; inspect after rain; candidate groom 2:30–9 AM | Nothing to disagree |

**Gaps** (no fix yet, each is a product decision):

1. No link between a Resort map zone and a Snowmaking zone, either way. Snowmaking zones A–C carry a band, not a map zone.
2. Perfect North's map data tags 6 lifts `mid`, but the zone filter has only Base and Summit (no mid zone location),
   and lift cards show the raw `mid`. Zone B's band matches that data, not a filter option.
3. "New snow & operations" drops `?site=` and shows the Berthoud Pass test area in Colorado. No site is in all three
   products: Snowmaking has Perfect North and Snow Trails, the Resort map Perfect North and Breckenridge.

**Proposed preview scope (the mapZone option, for review):** an optional `mapZone` on a Snowmaking zone (a Resort map
zone ID at the same site, checked against the map data; unknown is dropped). With it, the brief's zone row links to
that zone on the Resort map, and the map's zone filter names the Snowmaking zones there. The operations tab keeps
`?site=` and, for a site it doesn't cover, says so in one line. Not in scope: per-zone forecasts by elevation, lift
status, new sites.
