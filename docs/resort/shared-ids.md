# Shared IDs: sites, zones and bands

What Snowmaking, Mountain Operations, the shift board and the Resort map share today. `tests/shared-ids.test.js`
checks it (in CI). Contract only: no page links one product's zone to another's yet.

| ID | Values | Used by |
|---|---|---|
| **Site key** | `perfect-north`, `snow-trails`, `breckenridge` (lower-case, hyphenated) | Snowmaking `?site=`, Resort map `?resort=`, a Snowmaking event's `source.resort`, the `assets/resort-data/<key>.json` file name |
| **Band** | `base`, `mid`, `summit` | a Snowmaking zone's `band`, a shift-board zone's `band`, Mountain Operations' elevation bands |
| **Resort map zone** | per site: `base`, `summit` at Perfect North; `town`, `peak6`…`peak10` at Breckenridge | the Resort map's zone filter and each lift's `zoneIds` |

- **`layout.id` is an alias**, not a site key: `<site key>-osm` names the OpenStreetMap layout the data was built from
  (`perfect-north-osm`). The resort record and every link use the site key.
- **A Resort map zone is a place on that resort's map; a band is an elevation band.** They agree at Perfect North,
  where the map's zones are its base and summit, but not in general (Breckenridge's zones are peaks).
- **Not shared yet:** Snowmaking zones (`a`, `b`, `c`) and shift-board zones (`upper`, `lower`) are local to their page
  and say nothing about where they are on the Resort map. Linking them is a separate product decision.
- An unknown band is dropped, never guessed.
