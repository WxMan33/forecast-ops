# Threats map: layer appearance audit (Nov 30, 2026)

**What was captured:** `tools/threats-layer-audit.js` took 102 screenshots on shared beta (beta-previews 87f1a7e). That covers 34 cases on desktop with the dark and light basemaps and on a 390 px phone:

- live Days 1–3, Active now, Winter, Fire, and rain fallen / rain to come;
- one archived replay per hazard;
- the two demo overlap cases.

No page errors. All shots and `shots.json` are listed in `docs/threats/layer-audit/shots.json`. The JPEGs in `docs/threats/layer-audit/` are the evidence cited below.

**The prompt:** the user's Day 2 screenshot compared with a TV "Excessive Rain Outlook" graphic. The TV version uses solid stacked fills, one colour key across the top, and no text on the map. Ours, on the same day:

- draws WPC's categories as dashed outlines with "ERO MRGL / ERO SLGT / ERO HIGH" text;
- lays them over SPC's thunderstorm fill;
- frames the whole continent, so the area is a small patch.

## Findings, worst first

1. **Two outlooks compete on one map** (`live-day2-*`, `live-day3-*`).
   - SPC is a filled area and WPC is dashed outlines, and both use the same green/yellow/red/magenta family.
   - Green means "thunderstorms" (SPC) and also "marginal rain" (WPC), so you can't tell which product a colour belongs to.
   - The risk order is hard to see: the higher categories are thin dashes inside larger fills.
   - The "ERO MRGL" labels repeat along every ring and collide on the phone.
2. **The legend lists everything, not what's drawn.**
   - On Active now and in every archive it shows about 30 rows: every warning type, all SPC categories, flooding, heat/cold, winter… That happens even when the map shows a single watch or nothing at all.
   - It covers about a quarter of the desktop map, and the row you need is easy to miss.
   - The Day views already show only their two outlooks, which is the right model.
3. **Air-quality monitors flood the map** (`live-day1-all-*`, `live-active-all-*`; corrected: these are AirNow monitors reading "Good", not river gauges, which already appear only from regional zoom).
   - With Flooding on, over a thousand "below flood stage" gauges are drawn as bright green dots coast to coast.
   - That is the loudest thing on the map, and it means "nothing is happening".
   - Wildfire labels ("Willow · 7,359 ac", "Benson · 0 ac") add clutter; a 0-acre fire gets a label.
4. **The view doesn't frame what matters.**
   - National scope always shows the whole continent: a Day 2 risk over California and Arizona fills under 10% of the map (phone: under 5%).
   - Archives:
     - coastal flood, tornado warning (San Francisco), aviation, snowfall reports: the content is a few pixels or off-screen;
     - flash flood: the warning labels are clipped under the legend;
     - fire Day 1 and Day 3-8: these open on Active now, where the fire outlook isn't drawn, so the map is empty.
   - The TV graphic is framed on the event.
5. **Warnings look different by scale.**
   - Zoomed out, tornado and severe-thunderstorm warnings become dots, and the dots lose the colour meaning.
   - Zoomed in, they are fills with long capitalised edge labels ("SEVERE THUNDERSTORM WARNING") that run along the polygon and overlap other labels (`demo-multi-*`).
6. **Smoke washes over everything** (`arc-smoke-chicago`): a beige fill over the whole central U.S. hides state lines and the venue.
7. **Light basemap:** dashed outlines and pale greens are faint. This needs a fill-first design that works on both basemaps.
8. **Bug found:** `archive-tropical-warning` doesn't load. It stays on "Loading official feeds…" with today's date, and nothing is drawn (`arc-tropical-warning-desktop-dark.jpg`). It needs fixing separately.

Things that already work well:

- the venue pin;
- MD dotted outlines with edge labels (`arc-md-*`);
- the single severe-thunderstorm warning fill (`arc-lox`);
- the radar and rainfall colour ramps;
- the new report icons;
- the Day-view legend scoped to what's drawn.

## Proposed design (better than TV, not a copy)

| Topic | Proposal |
|---|---|
| Outlooks | **One filled product at a time.** The primary outlook for the hazard group is stacked solid fills (about 55% opacity), each higher category on top, with a soft 1 px darker edge. That's WPC for Flooding and SPC for Severe. A second outlook shown with it is a crisp outline only, in its own colour family, with no fill and no repeated labels. |
| Colours | Separate families so a colour names its product. SPC keeps the official TSTM/MRGL/SLGT/ENH/MDT/HIGH colours. WPC uses its own official greens/yellows/reds/magenta but is drawn as the outline-only product whenever both are on, with a small "WPC" marker in the key. |
| Labels | One centred category number per area (the "2" in a circle), placed only where the area is big enough, and never repeated along the ring. No "ERO" prefixes on the map; the key says it. |
| Key | A compact key bar across the top of the map listing only the categories drawn, like the TV graphic (`MARGINAL 1 · SLIGHT 2 · MODERATE 3 · HIGH 4`). The full legend stays in the panel. |
| Legend | Only what's drawn and only at the active time. Empty groups are hidden; "nothing drawn" says so. |
| Framing | National scope fits the map to the highest-risk areas and the venue, with padding, instead of the whole continent. Archives open on their own time view and fit to their content. |
| Gauges | Only action stage and above at national zoom; "below flood stage" gauges appear from regional zoom, small and muted. |
| Warnings | Consistent at every zoom: a filled polygon with a 2 px edge in the warning colour. When too small, a marker in the same colour and shape; no long edge text. Labels go in a callout only for the selected or nearest warning. |
| Fire and smoke | Fire labels only for 1,000 acres or more, or when selected. Smoke as light hatching or low-opacity tint with no hard fill, so state lines and the venue stay visible. |
| Both basemaps | Every fill and outline checked for contrast on dark and light, with the same rule used for the radar palette. |

## Next steps

1. Prototype the outlook treatment (Day 1–3: SPC + WPC) behind a preview flag. Show before and after images of the same live and archived days for sign-off.
2. If approved, roll the same rules to the legend, framing, gauges, warnings, fire and smoke, one draft PR each, each with this audit's shots retaken.
3. Separately, fix the tropical-warning archive.
