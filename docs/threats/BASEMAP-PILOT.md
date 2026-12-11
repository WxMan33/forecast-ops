# Basemap for a commercial pilot: outline (heads-up#76 7608099987)

The map stays as it is: CARTO Voyager (light) and Dark Matter (dark) through MapLibre, with the bundled outline map
(states, lakes, major cities; US Census / us-atlas and Natural Earth) as the fallback. This note only outlines what a keyed
pilot would add. There is no code for it yet, no account and no key.

**Unverified:** CARTO's basemap terms (https://www.carto.com/legal/basemap-terms/) could not be read from this
environment (the network proxy refuses carto.com). The keyed free allowance and the attribution wording below come from the #76
handoff. Check them against the terms page before the pilot.

## 1. Keyed configuration

- **One setting, outside the repository.** A key goes in a Cloudflare Pages environment variable. A small Pages Function
  returns `{ cartoKey }` (or the keyed style URLs) to the page. No key is committed, and none appears in `threats.js` or
  `index.html`.
- **Where it is used.** `cartoStyle()` in `assets/threats.js` builds the Voyager or Dark Matter style URL from that setting.
  Without a key it uses today's unkeyed URLs, so local runs and previews keep working.
- **Locked to our hosts.** If CARTO offers referrer or domain limits, restrict the key to the production and preview hosts.
  Use a separate key for previews, so preview traffic is not counted against the pilot.
- **Failure behaviour is unchanged.** A refused key (401/403), a timeout or an outage takes the same paths
  `tools/threats-basemap-check.js` tests: the outline map, with a retry every 5 minutes.
- **Rotation.** Change the environment variable and redeploy. The page holds no copy of the key beyond a session.

## 2. Required attribution

- **Today on CARTO:** MapLibre's compact attribution control shows the style's own credit, "© OpenStreetMap contributors
  © CARTO", with links. After a recovery from the outline map the credit comes back, which the check verifies.
- **Today on the fallback:** "US Census / us-atlas · Natural Earth".
- **Points to settle before the pilot:**
  - Whether the compact control, which collapses to an (i) on narrow maps, satisfies the terms, or whether the credit must
    always be visible. This matters most in the Overview's small embedded map and on phones.
  - That nothing in our own UI covers the bottom-left corner: the sheet on phones, the toolbar, or the Overview card's edges.
  - The NOAA/NWS data credits (radar, alerts, outlooks) stay in the panel's Sources list. They are separate from the
    basemap credit.
- **Test to add once settled:** check that the credit text is present and visible (not clipped or covered) on the standalone
  map and the Overview embed, desktop and phone, in both themes.

## 3. Monitoring tile usage

- **Primary source:** CARTO's own usage reporting for the key, if the keyed plan provides it. Review it weekly during the
  pilot against the free allowance.
- **Our own estimate,** a cross-check with no third party:
  - Once per map session, count requests to `tiles*.basemaps.cartocdn.com` from the browser's resource-timing entries:
    vector tiles, fonts and sprite.
  - Send the counts in a small beacon to a Pages Function that keeps daily totals, using an existing store or log, not a new
    vendor.
  - Report counts per session and per day, split production versus preview, and standalone map versus Overview embed.
- **Alerts:**
  - Daily totals above a set share of the allowance, for example 70%.
  - Sudden jumps: a reload loop, or the 5-minute retry running on many screens.
- **Outage signal from the same beacon:**
  - Whether the session fell back to the outline map (`__threats.basemap === "fallback"`).
  - Whether the street tiles failed under a loaded style (the new `baseDown` state).
  - How long the outline map stayed up before CARTO recovered.
  - This shows provider outages separately from the quota.
- **Cost controls to keep:**
  - Tiles are cached by the browser.
  - The 5-minute retry runs only while the fallback is up.
  - The Overview embed loads lazily (`loading="lazy"`).
