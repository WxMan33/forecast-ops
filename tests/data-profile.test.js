'use strict';
/* The data profile (ops-data.js): every page opens on the commercial profile (no Open-Meteo) unless its own address says
   ?data=personal. The real ops-data.js is run once per address, in a sandbox whose location is that page's, so the test
   covers the wiring and not just a helper: every HTML page that loads ops-data.js, at the site root, under
   /forecast-ops/ (GitHub Pages) and with a query, plus the Home threats map's embedded frame as overview.js builds it.
   Usage: node tests/data-profile.test.js */
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const root = path.resolve(__dirname, '..'), SRC = fs.readFileSync(path.join(root, 'assets/ops-data.js'), 'utf8'), Core = require('../assets/ops-core.js');
let failed = 0, n = 0;
const ok = (c, m) => { n++; if (!c) { failed++; console.log('FAIL ' + m); } };

/* OpsData.commercial as a page at this address would see it, and the class it puts on <html> */
function profileAt(url) {
  const u = new URL(url, 'https://wxman33.github.io/forecast-ops/'), cls = new Set();
  const self = { OpsCore: Core, location: { href: u.href, search: u.search, pathname: u.pathname, origin: u.origin },
    document: { documentElement: { classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)) } } } };
  vm.runInNewContext(SRC, { self, URL, URLSearchParams, setTimeout, clearTimeout, console });
  return { commercial: self.OpsData.commercial, htmlClass: cls.has('data-commercial') };
}

/* every page that loads the data layer */
const pages = fs.readdirSync(root).filter((f) => f.endsWith('.html') && /assets\/ops-data\.js/.test(fs.readFileSync(path.join(root, f), 'utf8')));
ok(pages.length >= 8, `found the pages that load ops-data.js (${pages.join(', ')})`);
for (const p of ['severe.html', 'thunder.html', 'threats.html', 'almanac.html', 'maps.html', 'index.html', 'blend.html', 'winter.html', 'event-beta.html'])
  ok(pages.includes(p), `${p} loads ops-data.js and is covered`);

const LOC = 'lat=39.0446&lon=-84.6723&name=CVG';
for (const p of pages) for (const base of ['https://wxman33.github.io/forecast-ops/', 'https://forecast-ops-beta.pages.dev/']) {
  for (const q of ['', `?${LOC}`, '?data=commercial', `?${LOC}&data=commercial`, '?data=personalx', '?data=Personal', '?xdata=personal', '?data=', '#data=personal'])
    { const r = profileAt(base + p + q); ok(r.commercial === true && r.htmlClass, `${base}${p}${q}: commercial without the opt-in`); }
  for (const q of ['?data=personal', `?${LOC}&data=personal`, `?data=personal&${LOC}`])
    { const r = profileAt(base + p + q); ok(r.commercial === false && !r.htmlClass, `${base}${p}${q}: personal only with the opt-in`); }
}
/* the site root (Home) as served at both hosts */
['https://wxman33.github.io/forecast-ops/', 'https://wxman33.github.io/forecast-ops', 'https://forecast-ops-beta.pages.dev/'].forEach((u) => ok(profileAt(u).commercial === true, `${u}: commercial`));

/* the Home threats map: overview.js frames threats.html with only lat, lon, name and embed=1, never a profile, so the frame
   is commercial on its own (it doesn't inherit the parent's profile, and a personal Home can't pass one down) */
const ov = fs.readFileSync(path.join(root, 'assets/overview.js'), 'utf8'), m = /const src = "threats\.html\?" \+ q\.toString\(\)/.test(ov);
ok(m && !/q\.set\("data"/.test(ov), 'overview.js builds the threats frame from lat/lon/name/embed only');
ok(profileAt(`threats.html?${LOC}&embed=1`).commercial === true, 'the Home threats frame (threats.html?…&embed=1) is commercial');

/* Node (tests, server-side briefings): no page address, so the profile is personal as before */
ok(require('../assets/ops-data.js').commercial === false, 'outside a browser the profile stays personal');

console.log(failed ? `${failed} of ${n} data-profile checks failed` : `ok - ${n} data-profile checks passed`);
process.exit(failed ? 1 : 0);
