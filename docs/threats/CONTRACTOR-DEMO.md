# Threat Map: contractor demo link

For snow-removal, grounds and venue testers deciding which days need a crew for snow, freeze or rain. It's the live Threat
Map with its own link parameters, at a public demo point. Nothing is special-cased.

**Link**: on the beta site, or any deployment of this repo, open

`threats?lat=39.0446&lon=-84.6723&name=Public%20demo%20point%20(CVG%20area)&layers=winter,flood,heat&scope=venue&view=outlook`

- `layers=winter,flood,heat`: winter alerts and the WPC winter outlook; flood alerts and WPC excessive rainfall; freeze,
  frost and cold alerts. Severe, wind and the rest stay off, so the map stays simple.
- `view=outlook`: the 7-day day cards for the point. `scope=venue`: the point, not the whole country.
- For a tester's own site, change `lat`, `lon` and `name`.

## One-minute demo

1. The top line names the most important day ahead, with its official source.
2. Each day card leads with what matters at the point: an NWS alert in effect, then snow, freezing rain or rain when the
   NWS forecast gives a 40% chance or more, with the type in plain words ("Snow likely", "Rain changing to snow").
3. "More" shows amounts: liquid, with snow and ice from the NWS grid ("about 0.70 in liquid (melted) · snow about 4.0 in").
4. If a source doesn't answer, every day it covers says "Not confirmed" and names the source. The page never shows an
   all-clear it couldn't check.

## Walk-through stops

The check's fixed replay (below) has one stop for each decision. The page shows the facts; the crew makes the call.

1. **Snow day**: Friday leads with the Winter Weather Advisory, then "Snow likely" with about 4 in in More.
2. **Refreeze night**: Sunday says "Rain likely" and Monday "Feels like 15°F". Treat it as **a crew check after rain**:
   feels-like temperature can't tell you pavement temperature or whether ice has formed, and the page doesn't predict ice
   on the ground.
3. **Rain gap**: Tuesday reads "No alerts or outlook risks shown at this venue" between Sunday's and Wednesday's rain:
   a window to plan around. Rain under a 40% chance isn't shown, so check the hourly forecast before scheduling a crew.
4. **Source outage**: with the NWS grid, alerts and WPC winter outlook down, every day says "Not confirmed" and names
   them. No all-clear.

## What it isn't

- Not pavement temperature or ice detection: air-temperature guidance and official products only.
- No treatment, salting or staffing advice. The crew decides.

## Check

`node tools/threats-contractor-demo-check.js http://host [outDir]` uses a fixed replay: the real ILN grid of Dec 3 with
Friday snow, Saturday freezing rain, Sunday rain, a cold dry Monday, a dry Tuesday, Wednesday rain and a Winter Weather
Advisory, plus a case where the NWS grid, alerts and
WPC winter outlook all fail. It runs on desktop and iPhone 13, in dark and light. Nothing goes to the network.

## Runs

| Date (UTC) | Commit | Result |
|---|---|---|
| 2026-12-26 | `c6b31d62` (demo + main with the overnight fixes) | 52/52 passed: snow 4, rain gap 4, refreeze 4, outage 19, on phone and desktop, dark and light |
