# Event Manager: January beta kit

Two tester groups, one link each. No account and no sign-in: the samples always fall inside the 7-day forecast, so the links don't go stale.

| Group | Open this | What it shows |
|---|---|---|
| Wedding and private-event planners | [Garden wedding](https://wxman33.github.io/forecast-ops/event-beta.html?sample=wedding) | One day: vendor setup, outdoor ceremony, reception |
| Venues, sports and festival operations | [Music festival](https://wxman33.github.io/forecast-ops/event-beta.html?sample=festival) | Four days: load-in, two public days (day 1 runs past midnight), next-morning teardown |

## Start (about 3 minutes)

1. Open your group's link on your phone.
2. Read the big line at the top. That is the decision.
3. Tap **Edit event**. Put in your venue, date and the parts of your event. Tap **Save event**.
4. Tap **Share → Copy event link** and send it to someone on your team.

## Demo script (5 minutes)

**Wedding (one day)**
1. Open the wedding link and read the decision line out loud.
2. Scroll to **By part of the event** and find the outdoor ceremony.
3. Tap **Share → Copy event link**, open it on a second phone and check it shows the same day.
4. Tap the print button (**Print or save as PDF**) for a two-page PDF, or **Share → Export image (PNG)** for a picture to drop in a group chat.

**Venue or festival (multi-day, overnight)**
1. Open the festival link and tap through the day buttons, setup to teardown.
2. On the first public day, note the show runs past midnight and the teardown is on the last morning.
3. Tap **Edit event**, change one weather limit (for example wind) and save. The brief rechecks against the new limit.
4. Share the link. A teammate in another time zone sees venue time.

## One question per group

- **Wedding:** From the top of the page alone, could you tell which part of the day is most at risk, and what you'd do about it?
- **Venue:** After sharing the link with your team, did everyone see the same schedule and limits? What was missing for briefing the setup or teardown crew?

<details>
<summary>Reading the brief, known limits and checks</summary>

**What each part of the brief means**
- **Decision line:** the one thing to know, for the most weather-sensitive part.
- **By part of the event:** each part (setup, public, teardown) with its own times and the weather that matters for it.
- **Hourly:** rain, wind, lightning, heat or cold hour by hour, checked against your limits.
- **Details:** which forecasts were used and how fresh they are, plus official NWS alerts.

**Known limits**
- Lightning guidance reaches about 48 hours ahead. Before that it says "Unavailable", never "clear".
- The tuned forecast covers the Cincinnati area. Elsewhere the page works with area guidance and says so.
- Saved events live in one browser. The share link is the record.
- This is planning guidance, not an official forecast or warning. Follow NWS warnings and your venue's emergency plan.
- If the page says **Weather guidance could not be loaded**, the free forecast service is limiting requests from that network. Try again later or from another network.

**Checks (Dec 24, 2026)**
- Offline checks on main: sharing, print, workspace, rate-limit recovery, multi-day, image export, time slots and narrow phone screens all pass.
- Live on the hosted page, desktop and phone:
  - both samples open;
  - a copied link opens the same event in a fresh browser set to another time zone;
  - edit, save and reopen keep one saved event.
- Live image and PDF export with real forecasts could not be checked, because the forecast service's daily free limit was used up for the test machine's network.

</details>
