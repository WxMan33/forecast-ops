# First active-weather verification

The archived replays already show how the map handles real warning updates, a cancellation, and Watch 705's county list.
Three things can only be confirmed live. Use an ordinary desktop browser and a phone. Open the live preview (Data: Live official feeds).
After the function is deployed for review, also open it with `?nws=function` on that host.

Save everything in `docs/threats/live-checks/<date>/`, labelled LIVE.

## Automated run (2026-11-24)

`node tools/threats-live-warning-check.js https://claude-threats-em-combined.forecast-ops-beta.pages.dev [WATCH_MIN]` runs sections 1–3
for whatever is active (exit 3 when nothing is), on desktop and a 390 px phone, and saves the source JSON, screenshots and
`results.json` in `live-checks/<date>/`, labelled LIVE. For section 1 it keeps the page open WATCH_MIN minutes (default 20) to catch an
update ("What changed") or the end. `LIVE_REPLAY=archive-lox` runs the same checks on the saved LOX warning (labelled DRYRUN; it proves
the tool, not the feed): 6/6 on 2026-11-24 (`live-checks/2026-11-24/DRYRUN-*`).

Scheduled: hourly while SPC's Day 3 Marginal risk is valid (Wed Nov 25 12Z – Thu Nov 26 12Z), the first chance of a warning.

Noted in the dry run: a venue link without `tz=` shows times in the page's default zone (Eastern), not the venue's own. Planner links
always carry `tz=`.

## 1. A warning drawn directly from the live feed

When NWS has an active tornado or severe thunderstorm warning in the contiguous U.S.:

**Passed 2026-11-29 (live):** NWS Paducah Tornado Warning **KPAH.TO.W.0096** (Spencer, IN; Daviess, Henderson, Hopkins, McLean,
Webster, KY; issued 2:54 PM CST, until 3:30 PM CST), checked 21:01-21:31Z on `claude-threats-em-combined`, 9 of 9:
national view (first in Most urgent now); venue inside and just outside on desktop and phone with the sheet closed; detail
(expiration equal to the source's, bulletin text, source link); "What changed" on the open page; at 3:30 PM CST "Tornado
Warning no longer listed by NWS at 3:30 PM CST" and the polygon gone (the two still drawn were the newer TO.W.0097 and
KLMK SV.W.0248). Caught by the five-minute watcher at 20:40Z (TO.W.0095, saved response
`nws-active-warnings-20261129T204052Z.json`); the first run on 0095 passed 7 of 9, its two phone checks having run after
0095 ended (the check now watches the open page only after every venue check). Evidence: `live-checks/2026-11-29/`.

- [x] **Source response:** save `https://api.weather.gov/alerts/active?event=Tornado%20Warning,Severe%20Thunderstorm%20Warning,Tornado%20Watch,Severe%20Thunderstorm%20Watch` as JSON. Note the time.
- [x] **National view (desktop):** the warning marker shows at national zoom, and it is the first item in "Most urgent now". Screenshot.
- [x] **Venue view:** pick a venue inside or near the polygon (Venue menu, or `?lat=…&lon=…&name=…`). Check "in effect at the venue" or
      "N miles <direction> · the venue is outside the warning area". Screenshot on desktop and on phone with the sheet closed.
- [x] **Detail:** headline, expires, venue relationship, the official bulletin text, and the source link to the alert record. Screenshot.
- [x] **If it updates while open:** "What changed" appears with the right expiration and area change, and the venue relationship
      follows the new polygon. Save the second JSON response.
- [x] **When it ends:** "cancelled by NWS at …" or "no longer listed" for a nearby venue. Nothing stays drawn.

## 2. A real NWS watch message

When SPC issues a tornado or severe thunderstorm watch:

- [x] **Source response:** save the alert list JSON. Record whether watch messages have `geometry: null`, what `affectedZones` lists
      (county `…/zones/county/…`, forecast zones `…/zones/forecast/…`, marine zones), and whether one watch arrives as one message or
      one per issuing office.
      **Passed 2026-12-03 21:09Z, Tornado Watch 707** (`TO.A.0707`, issued 20:30Z, until 04:00Z Dec 4 = 10 PM CST): **one message per
      issuing office**: NWS Shreveport (SHV), Lake Charles (LCH) and Houston/Galveston (HGX), each `/O.NEW.K<office>.TO.A.0707…/`. All three
      have `geometry: null`; `affectedZones` are county zones only (39 in all: 25 + 8 + 6), with no forecast or marine zones. Evidence:
      `docs/threats/live-checks/2026-12-03/LIVE-2026-12-03T2109Z-alerts.json`, `docs/threats/live-checks/2026-12-03/LIVE-2026-12-03T2109Z-results.json`.
      **Passed again 2026-12-05 21:09Z, Tornado Watch 709** (`TO.A.0709`, 20:40Z until 02:00Z Dec 6 = 8 PM CST): again one message per
      office, Midland/Odessa (MAF, 4 counties), Lubbock (LUB, 7) and San Angelo (SJT, 8); all `geometry: null`, county zones only (19).
      Watch 708 (LZK/FWD/OUN/TSA/SHV, until 04:00Z) was active too. Evidence: `docs/threats/live-checks/2026-12-05/LIVE-2026-12-05T2109Z-alerts.json`, `docs/threats/live-checks/2026-12-05/LIVE-2026-12-05T2109Z-results.json`.
- [ ] **Map:** a single outline with no internal county lines; the label "Area drawn from N counties and M marine zones". Screenshot of the
      national view and of a venue inside.
      **Open (2026-12-03):** each office's message is drawn as one dissolved outline labelled "Area drawn from N counties" (SHV: 25), and
      a venue inside reads "Tornado Watch in effect at the venue" on desktop and phone. But the map holds **three** "Tornado Watch 707"
      products, one per office, not one outline for the whole 39-county watch. Whether to merge them is an owner question.
      Screenshots: `docs/threats/live-checks/2026-12-03/LIVE-2026-12-03T2109Z-2-watch-desktop.png`, `docs/threats/live-checks/2026-12-03/LIVE-2026-12-03T2109Z-2-watch-venue-inside-desktop.png`, `…-inside-phone.png`.
      **Still open (2026-12-05 21:09Z, WW 709):** the same split. Watch 709 is drawn as "Area drawn from 8 counties" (San Angelo's message)
      of the watch's 19; the venue inside reads "Tornado Watch in effect at the venue" on desktop and phone. `docs/threats/live-checks/2026-12-05/LIVE-2026-12-05T2109Z-2-watch-desktop.png`,
      `docs/threats/live-checks/2026-12-05/LIVE-2026-12-05T2109Z-2-watch-venue-inside-desktop.png`, `…-inside-phone.png`.
      **Single-office watch passed (2026-12-05 22:06Z, Tornado Watch 710, `TO.A.0710`, 21:10Z – 04:00Z, NWS Shreveport only):** one
      message, so one dashed outline for the whole watch with no internal county lines, "Area drawn from 23 counties" (= SPC's WOU, 23);
      the venue inside reads "Tornado Watch in effect at the venue" on desktop and phone. The item stays open only for multi-office
      watches (707, 709), which are still drawn one outline per office. Seen on the same page: Watch 708 listed under "Area not drawn"
      with "Unknown: some listed counties could not be drawn · check the county list", the incomplete-area state working as designed.
      `docs/threats/live-checks/2026-12-05/LIVE-2026-12-05T2206Z-2-watch-desktop.png`, `docs/threats/live-checks/2026-12-05/LIVE-2026-12-05T2206Z-2-watch-venue-inside-desktop.png`, `…-inside-phone.png`, `docs/threats/live-checks/2026-12-05/LIVE-2026-12-05T2206Z-spc-ww0710.html`, `…spc-wou0710.html`.
      **Still open (2026-12-13 20:06Z, WW 725), first watch with marine zones:** Houston/Galveston sent its 23 counties and its 2 marine
      zones as two messages, so the map draws them as two products even within one office: "Area drawn from 2 marine zones" and "Area
      drawn from 23 counties", plus Shreveport's and Lake Charles's parts. The combined label "N counties and M marine zones" did not
      appear, because no single message mixed the two. The marine part is one outline with no internal lines; a venue inside it (offshore)
      reads "Severe Thunderstorm Watch in effect at the venue" on desktop and phone, and lists the county part as 13 miles northwest.
      `docs/threats/live-checks/2026-12-13/LIVE-2026-12-13T2006Z-2-watch-desktop.png`, `…-2-watch-venue-inside-desktop.png`, `…-inside-phone.png`.
      **Still open (2026-12-22 19:07Z, WW 730):** two offices (Amarillo 4 counties, Lubbock 20), so two areas again; the tested one reads
      "Area drawn from 20 counties" of the watch's 24. `docs/threats/live-checks/2026-12-22/LIVE-2026-12-22T1907Z-2-watch-desktop.png`.
      **Still open (2026-12-22 21:07Z, WW 732):** Houston/Galveston and Lake Charles each sent counties and marine zones as separate
      messages (16 counties + 2 marine; 22 counties + 7 marine), so the combined "N counties and M marine zones" label again could not
      appear; four areas, the tested one "Area drawn from 2 marine zones". `docs/threats/live-checks/2026-12-22/LIVE-2026-12-22T2107Z-2-watch-desktop.png`.
      **Still open (2027-01-01 12:07Z, WW 1):** one office (Los Angeles/Oxnard), but again two messages: 3 counties, and 4 marine zones
      (listed as forecast zones in `affectedZones`). So the combined label could not appear; the county part is one outline with no
      internal lines, "Area drawn from 3 counties". `docs/threats/live-checks/2027-01-01/LIVE-2027-01-01T1207Z-2-watch-desktop.png`.
- [x] **Venue just outside the watch:** "Nothing active", or the venue relationship. If any zone fails, the label reads "Incomplete area" and
      a venue that a missing zone could cover shows "unknown". Screenshot.
      **Passed 2026-12-03 21:09Z (WW 707)**, desktop and phone: "Tornado Watch 707 · 4 miles west of the venue · the venue is outside the
      watch area · Area drawn from 25 counties". NWS alerts were slow on that page load ("source has not responded since this page
      opened"), so the venue headline read "Venue status not confirmed", correctly, with no clear claim. `docs/threats/live-checks/2026-12-03/LIVE-2026-12-03T2109Z-2-watch-venue-outside-desktop.png`,
      `…-outside-phone.png`.
      **Passed again 2026-12-05 21:09Z (WW 709)**, desktop and phone: not in effect at the venue; the headline read "Venue status not
      confirmed" because NWS alerts were slow on that load, with no clear claim. `docs/threats/live-checks/2026-12-05/LIVE-2026-12-05T2109Z-2-watch-venue-outside-desktop.png`, `…-outside-phone.png`.
- [x] Compare with SPC's own watch page (`https://www.spc.noaa.gov/products/watch/ww####.html`): same number, end time and counties.
      **Passed 2026-12-03 21:09Z:** WW 707 TORNADO AR LA TX 032030Z – 040400Z. The end time is 04:00Z in the NWS messages, SPC's WOU and the
      map. **Counties: 39 in NWS = 39 in SPC's WOU** (2 AR, 21 LA parishes, 16 TX). Saved: `docs/threats/live-checks/2026-12-03/LIVE-2026-12-03T2109Z-spc-ww0707.html`, `…spc-wou0707.html`.
      The first run (21:06Z) failed on three test-tool bugs, now fixed in `tools/threats-live-warning-check.js`: it treated each office's
      message as its own watch, it checked a Freeze Watch, and it didn't join SPC's wrapped UGC lines. That run's evidence is kept.
      **App bug found (not changed here):** `F.wouToAlert` reads only UGC lines that end in the expiry. So a WOU whose UGC list wraps onto
      a second line loses the counties on the first line (WW 707 parsed as 2 counties, not 39). Only the `archive-ww705` replay uses it.
      **Passed again 2026-12-05 21:09Z:** WW 709 TORNADO TX 052040Z – 060200Z; end time 02:00Z in the NWS messages, SPC's WOU and the map;
      **counties 19 = 19**. Saved: `docs/threats/live-checks/2026-12-05/LIVE-2026-12-05T2109Z-spc-ww0709.html`, `…spc-wou0709.html`. The first run (21:07Z) failed this check on a test-tool bug,
      now fixed: the tool found the map's watch by searching the products' JSON for "0709", and those digits also turned up in another
      product's message id, so it compared WW 708's end time (04:00Z) with WW 709's. It now matches `vtec.etn` exactly. That run's evidence is kept.
      **First Severe Thunderstorm Watch passed 2026-12-05 23:08Z: WW 711** (`SV.A.0711`, SEVERE TSTM OK 052230Z – 060600Z = midnight CST;
      NWS Norman 15 counties + Tulsa 14): end time 06:00Z in the NWS messages, SPC's WOU and the map; **counties 29 = 29**; venue inside
      "Severe Thunderstorm Watch in effect at the venue" and venue outside not in effect, desktop and phone. Saved: `docs/threats/live-checks/2026-12-05/LIVE-2026-12-05T2308Z-spc-ww0711.html`,
      `…spc-wou0711.html`, `docs/threats/live-checks/2026-12-05/LIVE-2026-12-05T2308Z-2-watch-*.png`. Like 709, the map draws one outline per office ("Area drawn from 14 counties", Tulsa's part).
      The first run (23:06Z) failed the county check on a test-tool bug, now fixed: SPC put the UGC expiry (`060600-`) on its own line, and
      the tool's line-joiner didn't join it, so it read 0 counties. Run with `LIVE_WATCH=SV.A.0711`, a new option to pick one watch when
      several are active. That run's evidence is kept. **The app's `F.wouToAlert` has the same gap** (not changed here): a UGC list whose
      expiry sits on its own line parses to no counties.
      **Extended watch passed 2026-12-06 00:11Z: WW 708** (`TO.A.0708`, 052015Z – 060400Z = 10 PM CST), now 8 messages from 5 offices
      (Norman, Tulsa, Little Rock: `CON` + `EXA`; Shreveport `CON`; Fort Worth `NEW`). End time 04:00Z in NWS, SPC and the map. Counties:
      SPC's WOU page is the **initial** list (73); NWS now lists 89 = 73 − 3 no longer listed (OKC065, TXC155, TXC197: cleared since, not
      checkable against SPC's initial page) + 19 added, which are exactly the counties in the three `EXA` messages. Venue inside and outside,
      desktop and phone, passed. Saved: `docs/threats/live-checks/2026-12-06/LIVE-2026-12-06T0011Z-alerts.json`, `docs/threats/live-checks/2026-12-06/LIVE-2026-12-06T0011Z-spc-ww0708.html`, `…spc-wou0708.html`, `docs/threats/live-checks/2026-12-06/LIVE-2026-12-06T0011Z-2-watch-*.png`.
      Two earlier runs (00:06Z, 00:09Z) failed on test-tool limits, now fixed and kept: (1) the tool compared NWS's current counties with
      SPC's initial list as if equal; it now accounts for `EXA`/`EXB` additions and lists cleared counties instead of passing them; (2) its
      "just outside" point fell inside another office's part of WW 708 (Franklin, TX, Shreveport's) and then inside WW 709; it now stays
      clear of every watch of that kind. The app was right both times ("Tornado Watch in effect at the venue").
      **Watch extended in time and area passed 2026-12-06 03:08Z: WW 710** (Shreveport: `EXT` for the original 23 counties, `EXB` adding 6
      Louisiana parishes; until 07:00Z = 1 AM CST, was 04:00Z). SPC's WW and WOU pages keep the initial bulletin (052110Z – 060400Z, 23
      counties). The map's end time is 07:00Z, matching the extension's VTEC end and the NWS `expires`; counties 29 = 23 + 6 added by `EXB`.
      Venue inside and outside, desktop and phone, passed. Both messages are drawn, each with the new end, as **two** Tornado Watch 710
      areas (23 counties and 6 parishes): the same one-outline-per-message split as above, here within one office. `docs/threats/live-checks/2026-12-06/LIVE-2026-12-06T0308Z-alerts.json`,
      `docs/threats/live-checks/2026-12-06/LIVE-2026-12-06T0308Z-spc-ww0710.html`, `…spc-wou0710.html`, `docs/threats/live-checks/2026-12-06/LIVE-2026-12-06T0308Z-2-watch-*.png`. The first run (03:06Z) failed the end-time check on a test-tool
      limit, now fixed: it compared the map with SPC's initial end; for `EXT`/`EXB` it now compares with the extension's VTEC end.
      **Segmented new watch passed 2026-12-06 04:06Z: WW 713** (`TO.A.0713`, TORNADO AR OK TX 060315Z – 061100Z = 5 AM CST; 5 `NEW`
      messages: Fort Worth 12 counties, Norman 16, Tulsa **three** segments of one bulletin with different counties, 9 + 9 + 5). End time
      11:00Z in the NWS messages, SPC's WOU and the map; counties NWS 51 = SPC WOU 51 (all segments counted, none twice). Venue inside reads
      "Tornado Watch in effect at the venue" and venue outside is not in effect, desktop and phone. The map holds five Watch 713 areas, one
      per message (tested one: "Area drawn from 9 counties"), so Tulsa's single bulletin is split three ways: the same open owner question.
      `docs/threats/live-checks/2026-12-06/LIVE-2026-12-06T0406Z-alerts.json`, `docs/threats/live-checks/2026-12-06/LIVE-2026-12-06T0406Z-2-watch-*.png`.
      **Passed again 2026-12-06 05:06Z: WW 714** (`TO.A.0714`, TORNADO AR LA MS TN 060455Z – 061200Z; `NEW` from Memphis 18 and Jackson
      28): end 12:00Z in NWS, SPC WOU and map; counties 46 = 46; venue inside and outside, desktop and phone. Drawn one area per office
      (tested: Jackson's, 28 counties). `docs/threats/live-checks/2026-12-06/LIVE-2026-12-06T0506Z-*`.
      **Watch partly cleared and extended in area passed 2026-12-06 06:09Z: WW 713** (Norman 16 → 7 counties; Tulsa's three `NEW`
      segments replaced by one `CON`, 19 counties; Fort Worth 12). Its 05:45Z `EXA` messages added ARC007, ARC015 and OKC041, and
      Tulsa's 06:05Z `CON` then replaced them in the active feed. NWS now 38 = SPC initial 51 − 16 cleared + 3 added by `EXA`.
      The 16 cleared counties are listed, not passed, as before. End 11:00Z in NWS, SPC and the map; venue inside and outside, desktop
      and phone. The first run (06:06Z) failed two checks, both test-tool limits, now fixed: (1) it only saw `EXA` in active messages,
      so the 3 added counties read as unexplained; it now follows `references` back through superseded messages of the same watch;
      (2) Section 1's "just outside" point for Tornado Warning SHV 0085 fell inside three other warnings, so the phone headline
      correctly led with "in effect"; the point now avoids every other warning. Re-checked WW 710 (`EXT`/`EXB`) after the change: 14/14.
      `docs/threats/live-checks/2026-12-06/LIVE-2026-12-06T0606Z-results.json` (failed run), `…T0609Z-*` (WW 713), `…T061*Z-*` (WW 710).
      **Passed again 2026-12-06 07:06Z: WW 715** (`TO.A.0715`, TORNADO AR LA OK TX 060655Z – 061400Z; Shreveport only, two `NEW`
      segments of 29 and 19 counties): end 14:00Z in NWS, SPC WOU and map; counties 48 = 48; venue inside and outside, desktop and phone.
      Drawn as two areas, one per segment (the open split). `docs/threats/live-checks/2026-12-06/LIVE-2026-12-06T0706Z-*`.
      **Passed again 2026-12-06 12:06Z: WW 716** (`TO.A.0716`, TORNADO LA MS 061155Z – 061900Z; `NEW` from Jackson in two segments
      18 + 19, Lake Charles 2, Memphis 2): end 19:00Z in NWS, SPC WOU and map; counties 41 = 41; venue inside and outside, desktop and
      phone. Drawn as four areas, one per message (tested: Lake Charles', 2 counties). `docs/threats/live-checks/2026-12-06/LIVE-2026-12-06T1206Z-*`.
      **Passed again 2026-12-06 15:06Z: WW 717** (`TO.A.0717`, TORNADO AL 061405Z – 062100Z; `NEW` from Huntsville 11 and Birmingham 11):
      end 21:00Z in NWS, SPC WOU and map; counties 22 = 22; venue inside and outside, desktop and phone. Drawn one area per office.
      `docs/threats/live-checks/2026-12-06/LIVE-2026-12-06T1506Z-*`.
      **Passed again 2026-12-06 16:08Z: WW 718** (`TO.A.0718`, TORNADO AL GA NC TN 061550Z – 062300Z; `NEW` from six offices:
      Greenville-Spartanburg 5, Morristown 19, Peachtree City 18, Birmingham 1, Huntsville 3, Nashville 11): end 23:00Z in NWS, SPC WOU
      and map; counties 57 = 57; venue inside and outside, desktop and phone. Drawn as six areas, one per office. The first run (16:06Z)
      failed the phone "inside" check on a test-tool limit, now fixed: the point inside the watch also sat inside a Tornado Warning, so
      the phone peek rightly led with the warning (the venue panel still listed "Tornado Watch in effect at the venue"). The inside point
      now avoids active warnings. `docs/threats/live-checks/2026-12-06/LIVE-2026-12-06T1606Z-results.json` (failed run), `…T1608Z-*`.
      **Passed again 2026-12-06 18:06Z: WW 719** (`TO.A.0719`, TORNADO AL MS 061710Z – 070100Z; `NEW` from Birmingham and Mobile,
      34 county zones, no polygon): end 01:00Z in NWS, SPC WOU and map; counties 34 = 34; drawn as one outline ("Area drawn from 11
      counties" in view); venue inside and outside, desktop and phone. The same run's MD check (not a Section 2 step) failed on a
      test-tool limit: the map service still listed MD 2510 "Active Till 1800 UTC" at 18:06Z and the page rightly showed none active.
      The outside points also read "NWS warnings not confirmed": the marine Dense Fog (MF.Y) bug, heads-up#76 7461591909.
      `docs/threats/live-checks/2026-12-06/LIVE-2026-12-06T1806Z-*`.
      **First multi-office Severe Thunderstorm Watch in Illinois passed 2026-12-06 22:07Z: WW 720** (`SV.A.0720`, SEVERE TSTM IL MO
      062150Z – 070300Z = 9 PM CST; `NEW` from St. Louis, Lincoln and Paducah, 33 county zones, no polygon): end 03:00Z in the NWS
      messages, SPC's WOU and the map; counties 33 = 33; venue inside reads "Severe Thunderstorm Watch in effect at the venue" and venue
      outside is not in effect, desktop and phone. Drawn one area per office (tested: "Area drawn from 25 counties", Paducah's part).
      The outside points read "Venue status not confirmed · NWS warnings not confirmed", no clear claim. The first run (22:06Z)
      crashed in Section 1 on a test-tool limit, now fixed: it picked the first Tornado Warning listed, KBMX TO.W.0049, whose message
      was its `EXP` (the warning's end), which the map rightly no longer draws. It now skips `EXP`/`CAN` messages. Run with
      `LIVE_WATCH=SV.A.0720`. `docs/threats/live-checks/2026-12-06/LIVE-2026-12-06T2206Z-*` (failed run), `…T2207Z-*`.
      **Passed again 2026-12-06 23:06Z: WW 721** (`TO.A.0721`, TORNADO GA NC SC 062240Z – 070600Z = 1 AM EST; `NEW` from Columbia,
      Greenville-Spartanburg (two segments) and Peachtree City (two segments), 125 county zones, no polygon): end 06:00Z in NWS, SPC WOU
      and map; counties 125 = 125; venue inside and outside, desktop and phone. Drawn one area per message (tested: "Area drawn from 45
      counties"). Run with `LIVE_WATCH=TO.A.0721`. `docs/threats/live-checks/2026-12-06/LIVE-2026-12-06T2306Z-*`.
      **Passed again 2026-12-07 00:07Z: WW 722** (`SV.A.0722`, SEVERE TSTM IN KY OH 070000Z – 070700Z = 2 AM EST; `NEW` from
      Indianapolis, Wilmington OH, Paducah and Louisville, 95 county zones, no polygon): end 07:00Z in NWS, SPC WOU and map; counties
      95 = 95; venue inside and outside, desktop and phone. Drawn one area per office (tested: "Area drawn from 29 counties"). Run with
      `LIVE_WATCH=SV.A.0722`. `docs/threats/live-checks/2026-12-07/LIVE-2026-12-07T0007Z-*`.
      **Passed again 2026-12-07 01:06Z: WW 723** (`TO.A.0723`, TORNADO AL 070015Z – 070400Z = 10 PM CST; Birmingham only, one `NEW`
      message, 11 county zones, no polygon): end 04:00Z in NWS, SPC WOU and map; counties 11 = 11; one outline for the whole watch,
      "Area drawn from 11 counties"; venue inside and outside, desktop and phone. `docs/threats/live-checks/2026-12-07/LIVE-2026-12-07T0106Z-*`.
      **Passed again 2026-12-07 04:06Z: WW 724** (`TO.A.0724`, TORNADO NC 070305Z – 071000Z = 5 AM EST; Raleigh only, one `NEW`
      message, 19 county zones, no polygon): end 10:00Z in NWS, SPC WOU and map; counties 19 = 19; one outline for the whole watch,
      "Area drawn from 19 counties"; venue inside and outside, desktop and phone. `docs/threats/live-checks/2026-12-07/LIVE-2026-12-07T0406Z-*`.
      **Passed again 2026-12-13 20:06Z: WW 725** (`SV.A.0725`, SEVERE TSTM TX CW 132000Z – 140300Z = 9 PM CST; 4 `NEW` messages, all
      `geometry: null`: Shreveport 3 counties, Lake Charles 6, Houston/Galveston 23, and a **separate Houston/Galveston message for 2 marine
      zones** (GMZ335, GMZ355, listed under `…/zones/forecast/…`): end 03:00Z in NWS, SPC WOU and map; counties 32 = 32, and SPC's WOU lists
      the same two marine zones (`GMZ335-355`); venue inside and outside, desktop and phone. Run with `LIVE_WATCH=SV.A.0725`.
      `docs/threats/live-checks/2026-12-13/LIVE-2026-12-13T2006Z-*`.
      **Passed again 2026-12-22 19:07Z: WW 730** (`SV.A.0730`, SEVERE TSTM TX 221850Z – 230200Z = 8 PM CST; `NEW` from Amarillo 4 and
      Lubbock 20, county zones only, `geometry: null`): end 02:00Z in NWS, SPC WOU and map; counties 24 = 24; venue inside reads "Severe
      Thunderstorm Watch in effect at the venue" and venue outside is not in effect, desktop and phone. Run with `LIVE_WATCH=SV.A.0730`,
      14/14. `docs/threats/live-checks/2026-12-22/LIVE-2026-12-22T1907Z-*`.
      **Passed again 2026-12-22 21:07Z: WW 732** (`TO.A.0732`, TORNADO LA TX CW 222035Z – 230300Z = 9 PM CST; 4 `NEW` messages, all
      `geometry: null`: Houston/Galveston 16 counties and 2 marine zones, Lake Charles 22 counties and 7 marine zones): end 03:00Z in NWS,
      SPC WOU and map; counties 38 = 38; venue inside reads "Tornado Watch in effect at the venue" and venue outside is not in effect,
      desktop and phone. WW 731 (`TO.A.0731`, Wichita, Tulsa, Norman, Fort Worth) was active too, not separately run. Run with
      `LIVE_WATCH=TO.A.0732`, 14/14. `docs/threats/live-checks/2026-12-22/LIVE-2026-12-22T2107Z-*`.
      **Passed again 2027-01-01 12:07Z: WW 1** (`TO.A.0001`, TORNADO CA CW 011040Z – 012000Z = 12 PM PST; 2 `NEW` messages from
      Los Angeles/Oxnard, both `geometry: null`: 3 counties, and 4 marine zones): end 20:00Z in NWS, SPC WOU and map; counties 3 = 3;
      venue inside reads "Tornado Watch in effect at the venue" on desktop and phone. 11/12: the one failure, "venue outside: no test
      point", is the test tool. Its outside search walks out from the centre of the watch's bounding box, which here is offshore
      (-119.159, 33.957), outside the counties and inside the watch's own marine part, so every candidate 3–11 miles away was rejected.
      Land points just outside exist (Kern County -118.9, 35.0; San Bernardino County -117.5, 34.6), so the app isn't at fault; the
      venue-outside item above already passed on earlier watches. `docs/threats/live-checks/2027-01-01/LIVE-2027-01-01T1207Z-*`.
- [ ] **Then:** add the saved JSON as a fixture and replace the WOU conversion in the watch tests with it.

## 3. The NOAA map service with an active MD

When SPC has an active Mesoscale Discussion:

- [x] **Source response:** save `https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/spc_mesoscale_discussion/MapServer/0/query?where=1%3D1&outFields=*&f=geojson`.
      Record the exact `name`, `popupinfo` and `folderpath` values, and how long after SPC's issue time the shape appeared.
      **2026-11-25 22:29Z (live, MD 2465):** `name` "MD 2465", `folderpath` "MD 2465 Active Till 0300 UTC", `popupinfo`
      "http://www.spc.noaa.gov/products/md/md2465.html"; no topic, area or issue/valid times. SPC issued it at 2130Z (3:30 PM CST);
      the service file is stamped 21:33:15Z and ingested 21:33:25Z: about 3 minutes later. Saved:
      `live-checks/2026-11-25/LIVE-2026-11-25T2229Z-md-service.json`.
- [x] Also save SPC's `https://www.spc.noaa.gov/products/md/` and the MD's own page (from a normal browser), for the number, valid times and text.
- [ ] **In the preview:**
  - [x] the MD source row says how it was checked: via SPC, or via the NOAA map service; ("Checked 5:29 PM EST via NOAA map service")
  - [x] the MD outline is drawn;
  - [x] the detail shows the number, valid time (or "Unavailable"), and a working link to the SPC bulletin.
        **2026-11-25 (MD 2465): partly** (number and SPC link correct; "Issued" showed the 1970 epoch for an empty time; the
        service's "Active Till" was not used). **Fixed on shared beta in `09980ae` (2026-11-26):** a missing issue time reads
        "Unavailable from the map service" (never an empty time shown as a date), and the end time comes from the service's
        `folderpath` ("MD 2474 Active Till 2245 UTC"). **2026-11-29 (live, MD 2474):** source row "Checked 4:30 PM EST via NOAA map
        service", outline drawn, number 2474 and the SPC bulletin link in the detail
        (`live-checks/2026-11-29/LIVE-2026-11-29T2101Z-3-md-desktop.png`, `...-md-service.json`).

  Screenshot of the national view and the MD detail.
- [ ] **Winter MDs** (snow, freezing rain): check whether the service lets them be told apart from severe MDs. They must not appear here.
      **Still open: topic classification.** Labelled since `09980ae`: when only the NOAA map service answers (no topic), the MD is
      marked "· TOPIC UNAVAILABLE" on the map, "(topic unavailable)" in its title, and its detail has a "Topic" row instead of
      "Hazard", so it isn't presented as a severe MD. It is still drawn on the Severe Storms layer: telling winter MDs apart needs
      SPC's own text (the MD page or index), which the browser can't read directly.
      **2026-11-25: fails.** MD 2465 is "Concerning...Heavy snow" (SE Missouri, SW Illinois; valid 252130Z–260300Z, per SPC's
      page saved as `LIVE-2026-11-25T2229Z-spc-md2465.html`). The service's fields carry no topic, so it can't be told apart and
      it was drawn on the severe layer. Telling them apart needs SPC's text (the MD page or index), which the browser can't
      read directly. Not fixed: reported for a decision.
- [ ] **Then:** add the saved service response as a fixture. Update `mdFromService` if the fields differ from the guess in the code, and the test.

## 4. Still pending live (recorded 2026-11-20, Planner branch `claude/threats-planner-flood`)

| Check | Status |
|---|---|
| Live tornado or severe thunderstorm **warning** drawn from the feed (section 1) | **Done 2026-11-29 21:01-21:31Z (live):** NWS Paducah TO.W.0096, 9 of 9 on desktop and phone, including the update and the end on the open page (see section 1). Not tied to a navigation release: the THREATS tab, map and Overview card shipped on main (`3368a9e`) and shared beta (`f532efd`) on 2026-11-24 |
| Live **Flash Flood Warning** reaching Event Planner through `/api/nws` | **Done 2026-11-21 04:24Z (live):** KJAX FF.W.0055 (Gilchrist County, FL; 10:26 p.m.–12:30 a.m. EST). For a test point inside the polygon (29.67, -82.865) and an event inside the window, Planner showed "Flash Flood Warning until 12:30 a.m. Saturday · Covers the venue during the event", via `/api/nws` with its upstream time. Evidence: `live-checks/2026-11-21/live-planner-ffw-kjax-0055.json` and `.png`; official payload `tests/fixtures/threats/nws-live-kjax-ff-w-0055.json`. **Complete.** |
| Live NWS **watch** message (section 2) | Partly passed 2026-12-03 (WW 707): source, SPC compare and venue outside; one-outline map and fixture open |
| NOAA map service with an **active MD** (section 3) | **Seen live 2026-11-25 22:29Z (MD 2465, heavy snow):** source row, outline, number and SPC link pass. Open: a winter MD is shown as severe (the service has no topic), and "Issued" shows a 1970 date when the time is missing. Evidence: `live-checks/2026-11-25/LIVE-2026-11-25T2229Z-*` |
| **Same storm**: WSSI-P in Planner several days before an event, then the NWS alert for that storm | Pending: WPC's WSSI-P shapes are not archived (ftp-wpc keeps images only), so it needs captures days apart. Capture with `python3 tools/capture-wssi-p.py NAME W S E N OUT.json` |
| Live **Red Flag Warning / Fire Weather Watch** reaching Planner through `/api/nws` | Pending: none active on Nov 20–21; proven on archived NWS Denver/Boulder messages |
| Live **SPC Day 1–2 Critical** fire area or a **Days 3–8 probability** (40/70%) at a venue | Pending. Live Elevated verified Nov 21 01:19Z (Cheyenne, `planner-check/live-planner-fire.json`). The 40/70% label format will be confirmed when SPC first draws one: the parser accepts "40", "40%" and "0.40" and rejects anything else (the source then reads not confirmed) |
| Live **wildfire within 15 miles** of a test venue | Pending as a live Planner item; live NIFC feeds (225+ incidents, perimeters) verified on the map |
| NOAA **NAQFC smoke unit** (service text says "micrograms per cubic feet") | **Resolved 2026-11-21 (`9242e40`):**<br>- The service answers in kg/m³. Every live value is an exact multiple of 1e-9, the legend has classes 1–150, and the stated maximum is 1.06e-7.<br>- Values are converted to µg/m³, and items show at 9 µg/m³ or more.<br>- The old threshold of 1 could never fire, so no smoke-forecast item had ever shown.<br>- Hosted check: live values under satellite plumes come out as whole µg/m³.<br>- Not confirmed by NOAA documentation, which is unreachable from here. |
| Live **smoke item** at a test venue (HMS plume over it, or an AirNow monitor at USG or worse within 15 mi) | **Done 2026-11-21 03:27Z (live):** Ford Field, Detroit: "Air quality now: Unhealthy (AQI 159, PM2.5) at Detroit-Trinity, 5 miles southwest" (`planner-check/live-planner-smoke.json` at that run). Still open: a live HMS plume over a test venue |
| Live **tropical** watch or warning in Planner | Pending: none active (season ends Nov 30). Proven on archived Hurricane Isaias (NWS Mobile TCV texts and NHC advisories 4 and 6) |
| **WSSI-P failed-level fallback** (retry, then "inferred" from the level below) | **Done 2026-11-21 (`c0363d1`, hosted):** with NOAA's Extreme layer blocked in the browser at Snowbird, the source retried, then showed Extreme as under 5% inferred from Major, and More info marked it "(inferred …)". Logic extracted to `ThreatsFeeds.combineWSSI`, with unit tests. Not seen with a real upstream timeout yet |
| Live **Winter Storm Warning** in Planner and on the map | **Done 2026-11-20 21:43Z**: KSLC.WS.W.0003 at Snowbird through `/api/nws`, with live WSSI-P (5 point queries) on the same event. `docs/threats/planner-check/live-planner-winter.json` |

## Map crash fixed 2026-11-21

`TypeError: Cannot read properties of undefined (reading 'slice')` at `shade` ← `drawMap` ← `setView`. Deployed file `threats.js?v=d9b6aff3cd` (app files of `9599215`).
- **When it fired:** a live SPC fire weather Day 1 area existed and Day 1 was opened.
- **Cause:** fire outlooks were taken for convective outlooks.
- **Fix:** `2a5eddc`.
- **Regression checks** (`tools/threats-planner-check.js`, section 4f):
  - an archived replay that fails before the fix;
  - a live walk-through with 75 s of background refreshes;
  - partial feeds.

## Each time

- [ ] Run `node tools/threats-preview-check.js https://raw.githack.com/WxMan33/forecast-ops/<commit>/threats.html` and keep `report.json`.
- [ ] Note any requests that failed, and the source rows' "Checked …" times against the saved responses.
