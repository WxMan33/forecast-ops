# Model Blend January beta: cohort links

Three entry links into the existing Model Blend page (forecast-ops #225). Each opens on a public demo point (Sawyer Point, Cincinnati) with a short guide card: three steps through views the page already has, plus one feedback question for that group's decision. The guide changes no recipe, weight, request or calculation.

| Group | Link (preview branch `claude/blend-beta`) | Feedback question |
|---|---|---|
| Grounds and turf crews | [grounds](https://raw.githack.com/WxMan33/forecast-ops/claude/blend-beta/blend.html?cohort=grounds&demo=1&lat=39.1005&lon=-84.5017&name=Sawyer%20Point%2C%20Cincinnati%2C%20OH) | Which weather window would you review first for grounds work this week, and what on this page made you pick it (or what was missing)? |
| Meteorologists and advanced testers | [pro](https://raw.githack.com/WxMan33/forecast-ops/claude/blend-beta/blend.html?cohort=pro&demo=1&lat=39.1005&lon=-84.5017&name=Sawyer%20Point%2C%20Cincinnati%2C%20OH) | Which forecast change could you explain from the recipe and source views, and what would you still need to explain it to a client? |
| Venue and event operations (Blend as the Event Manager companion) | [venue](https://raw.githack.com/WxMan33/forecast-ops/claude/blend-beta/blend.html?cohort=venue&demo=1&lat=39.1005&lon=-84.5017&name=Sawyer%20Point%2C%20Cincinnati%2C%20OH) | Did Blend change any setup, public-hours or teardown decision compared with the Event Manager briefing alone? |

On the first visit, raw.githack.com shows its own "One more step" notice. Click "Open the page" once.

**Demo links do not touch the tester's own settings.** With `demo=1`, recipe, weight and location changes stay in that browser tab. The saved location, recipe and custom weights are left as they were, and links to other pages keep `demo=1`. Without `demo=1` the page behaves as before: the opened point and the chosen recipe are saved and reopen.

## Demo script (about 3 minutes)

1. **Grounds:** open the grounds link, then:
   - in the daily table, point to the days with a rain or gust flag;
   - open the hourly forecast for one of those days and show the start and end;
   - in the model chart, show where the models disagree (plan a second look). Forecast guidance only: no turf or soil conditions.
2. **Pro:** open the pro link, then:
   - switch the recipe tabs and show which days move;
   - in Sources & freshness, show each source's run time, marked confirmed or provider-reported;
   - in Model changes, trace one change to the sources driving it.
3. **Venue:** open the venue link, then:
   - read setup, public hours and teardown separately in the hourly forecast;
   - show the official hazards card;
   - follow the Event Manager step to the briefing.

## Checks

`node tools/blend-beta-check.js [screenshot-dir]` runs offline, on the simulated weather network (synthetic values):
- **All three links, desktop and phone (390 px):** guide card, feedback question, demo note, the demo point, saved settings unchanged after a recipe switch, demo kept on links to other pages, run times with confirmed or provider-reported labels, a compact official-hazards card, no sideways scroll on phone, the guide can be hidden, no script errors.
- **Ordinary link:** the chosen recipe is still selected after reopening.
- **Degraded:** on a demo link, the page says when every model is rate-limited (HTTP 429 with the Retry-After wait), when one model is rate-limited (named with its status), and when every source fails (HTTP 500). The guide stays usable.
- **Shared request and weights:** for the same point, the blend's 7-day forecast and ensemble requests are identical, parameter for parameter, on Blend and Event Manager, and the preferred recipe gives the same weights on both. Extra requests either page makes for other panels are listed in the output, not compared.

`node tools/blend-live-smoke.js` makes one real read-only request to each live source the blend depends on, for the demo point, and exits 1 if any fails.

`node tools/blend-live-smoke.js --licensed` checks the commercial data path and **fails today**: no Open-Meteo commercial API key is configured. The free Open-Meteo endpoints the page uses are for non-commercial use, so a paid offer needs that key or another licensed source. That is the licensed live-data gap for the beta.
