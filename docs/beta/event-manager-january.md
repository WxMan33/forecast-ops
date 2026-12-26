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

## Demo script (2 minutes each)

**Wedding (one day)**
1. Open the wedding link and read the decision line out loud.
2. The charts open on the hour that matters most, usually the outdoor ceremony. Point to its rain, wind and lightning against the limits.
3. Tap **Share → Copy event link**, open it on a second phone and check it shows the same day in venue time.
4. Tap **Print / PDF** for a two-page PDF, or **Share → Export image (PNG)** for a group chat.

**Venue or festival (multi-day, overnight)**
1. Open the festival link and tap the first public day. The charts open on the first hour of the biggest concern, or the start of the show.
2. Scroll to the bottom chart and tap **Later** until it moves to the next day. Note the show runs past midnight.
3. Tap **Edit event**, change one weather limit (for example wind) and save. The brief rechecks against the new limit.
4. Share the link. A teammate in another time zone sees venue time.

## Hand off to the event-day operator

The planner owns the forecast brief; the person on site owns the call on the day.
1. **About 48 hours before:** send the crew lead the PDF and the share link. The link keeps updating on its own.
2. **Morning of:** reopen the event. If the forecast changed, the top shows **Since your last briefing** and what changed. Send "no change", or the new PDF.
3. **On the day:** the page shows **Event day: switch to live monitoring**. Tap **Copy venue & coordinates** and give them to whoever watches live radar and lightning.
4. **Stop and resume decisions** follow the venue's lightning policy and NWS warnings, not this page.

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
- Lightning guidance reaches about 3 days ahead. Before that it says "Unavailable", never "clear".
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
- Live image and PDF export with real forecasts (wedding sample, from another network): the image is 1920 × 1080 and the PDF is 2 pages (heads-up#76 8050229154).

</details>
