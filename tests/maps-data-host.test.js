'use strict';
/* Model maps' ?data= host (MapsCore.dataHost): used only when it is an http(s) address. The same parameter is the site's
   data profile (?data=personal / ?data=commercial), which the maps used to read as a host (fetching personal/index.json,
   a 404 that broke the map) and copy into their share and compare links. Usage: node tests/maps-data-host.test.js */
const fs = require('node:fs'), path = require('node:path'), MC = require('../assets/maps-core.js');
let failed = 0, n = 0;
const ok = (c, m) => { n++; if (!c) { failed++; console.log('FAIL ' + m); } };
const at = (q) => MC.dataHost(new URLSearchParams(q));
ok(typeof MC.dataHost === 'function', 'MapsCore.dataHost exists');
for (const q of ['', 'data=personal', 'data=commercial', 'data=', 'data=personalx', 'data=data', 'data=/data', 'data=../x', 'data=javascript:alert(1)', 'data=ftp://x.org/data', 'data=https://', 'data=https:// x/data', 'domain=conus'])
  ok(at(q) === null, `?${q}: not a data host`);
for (const [q, want] of [['data=https://pub-d40aeef98e1146a78125908fd1f9c48f.r2.dev/data', 'https://pub-d40aeef98e1146a78125908fd1f9c48f.r2.dev/data'],
  ['data=http://localhost:8765/data', 'http://localhost:8765/data'], ['data=HTTPS://wxman33.github.io/forecast-ops-maps/data/', 'HTTPS://wxman33.github.io/forecast-ops-maps/data/'], ['data=https://x.org', 'https://x.org']])
  ok(at(q) === want, `?${q}: read as the host`);
ok(MC.dataHost(null) === null && MC.dataHost({}) === null, 'no query: no host');
/* every maps script goes through it: none reads or copies ?data= directly */
for (const f of fs.readdirSync(path.join(__dirname, '../assets')).filter((f) => /^maps.*\.js$/.test(f))) {
  const s = fs.readFileSync(path.join(__dirname, '../assets', f), 'utf8');
  ok(!/\bQ\.get\(\s*["']data["']\s*\)/.test(s), `${f}: reads ?data= only through MapsCore.dataHost`);
}
console.log(failed ? `${failed} of ${n} map data-host checks failed` : `ok - ${n} map data-host checks passed`);
process.exit(failed ? 1 : 0);
