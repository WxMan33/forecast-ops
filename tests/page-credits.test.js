/* Each page's footer credits the sources it actually uses (heads-up#76 data table): a page that uses no Open-Meteo data
   does not credit it, and pages without their own credit keep the Open-Meteo + NWS line. Run: node tests/page-credits.test.js */
const assert = require("assert"), fs = require("fs"), path = require("path");
const root = path.join(__dirname, ".."), credit = (f) => { const b = (/<body[^>]*>/.exec(fs.readFileSync(path.join(root, f), "utf8")) || [""])[0]; const m = /data-credit="([^"]*)"/.exec(b); return m ? m[1].replace(/&amp;/g, "&") : null; };
let n = 0; const ok = (c, msg) => { assert.ok(c, msg); n++; };
/* Model Maps: our NOAA and ECMWF tiles, no Open-Meteo; ECMWF named, and its credit always shown (data-credit-ecmwf: the footer
   adds OpsData's ECMWF line and terms, tests/ecmwf-credit.test.js) */
ok(/NOAA HRRR, NBM and RRFS/.test(credit("maps.html")) && /ECMWF IFS open data/.test(credit("maps.html")) && /<body[^>]*\sdata-credit-ecmwf[\s>]/.test(fs.readFileSync(path.join(root, "maps.html"), "utf8")) && !/Open-Meteo/.test(credit("maps.html")), "maps: " + credit("maps.html"));
/* Meteorologist beta: NWS and ACIS only */
ok(/NWS/.test(credit("meteorologist-beta.html")) && /ACIS/.test(credit("meteorologist-beta.html")) && !/Open-Meteo/.test(credit("meteorologist-beta.html")), "meteorologist beta: " + credit("meteorologist-beta.html"));
/* Almanac: USNO, ACIS and NWS (station lookup and time zone); no Open-Meteo request, so no Open-Meteo credit */
ok(/U\.S\. Naval Observatory/.test(credit("almanac.html")) && /ACIS/.test(credit("almanac.html")) && /Station lookup and time zone: NWS/.test(credit("almanac.html")) && !/Open-Meteo/.test(credit("almanac.html")), "almanac: " + credit("almanac.html"));
/* pages that do use Open-Meteo forecasts keep the default credit (no data-credit) */
for (const f of ["index.html", "blend.html", "winter.html", "thunder.html", "severe.html"]) ok(credit(f) === null, f + " keeps the Open-Meteo + NWS credit");
console.log(`ok - ${n} page credit checks passed`);
