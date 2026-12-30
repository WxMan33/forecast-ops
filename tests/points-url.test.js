'use strict';
/* Where the Event Manager reads our NOAA point files (ops-data.js pointsUrl): the main Pages site from every host, since the
   scheduled job publishes to main only, and a local server's own copy in development and the checks.
   Usage: node tests/points-url.test.js */
const D = require('../assets/ops-data.js');
let failed = 0, n = 0;
const eq = (a, b, m) => { n++; if (a !== b) { failed++; console.log(`FAIL ${m}: ${a}`); } };
const MAIN = 'https://wxman33.github.io/forecast-ops/feeds/points/nbm-sites.json';
eq(D.pointsUrl('nbm', 'https://wxman33.github.io/forecast-ops/event-beta.html'), MAIN, 'main Pages site');
eq(D.pointsUrl('nbm', 'https://forecast-ops-beta.pages.dev/event-beta#upcoming'), MAIN, 'Cloudflare Pages preview');
eq(D.pointsUrl('nbm', 'https://raw.githack.com/WxMan33/forecast-ops/beta-previews/event-beta.html'), MAIN, 'githack preview');
eq(D.pointsUrl('nbm', 'https://wxman33.github.io/forecast-ops-beta/event-beta.html'), MAIN, 'the beta repository\'s Pages');
eq(D.pointsUrl('gefs', 'http://localhost:8765/event-beta.html'), 'feeds/points/gefs-sites.json', 'local server: its own copy');
eq(D.pointsUrl('hrrr', 'http://127.0.0.1:4000/event-beta.html?data=commercial'), 'feeds/points/hrrr-sites.json', 'local server by address');
eq(D.pointsUrl('nbm', 'http://localhost.example.com/event-beta.html'), 'https://wxman33.github.io/forecast-ops/feeds/points/nbm-sites.json', 'a host that only starts with localhost');
eq(D.pointsUrl('nbm', 'not a url'), MAIN, 'an address that cannot be parsed: the main site');
eq(D.pointsUrl('gefs', 'https://forecast-ops-beta.pages.dev/', true), 'https://wxman33.github.io/forecast-ops/docs/beta/points-sample/gefs-sites.json', 'sample runs (?points=sample): their own folder, never the live path');
eq(D.pointsUrl('nbm', 'http://localhost:8765/', true), 'docs/beta/points-sample/nbm-sites.json', 'sample runs on a local server');
/* Snowmaking's feeds (heads-up#84): a whole file name, same hosts */
eq(D.pointsUrl(null, 'https://forecast-ops-beta.pages.dev/snowmaking.html', false, { file: 'hrrr-snowmaking-region.json' }), 'https://wxman33.github.io/forecast-ops/feeds/points/hrrr-snowmaking-region.json', 'a named file from a preview host');
eq(D.pointsUrl(null, 'http://127.0.0.1:4000/snowmaking.html', false, { file: 'hrrr-snowmaking-region.json' }), 'feeds/points/hrrr-snowmaking-region.json', 'a named file on a local server');
eq(D.pointsUrl('nbm', 'https://forecast-ops-beta.pages.dev/', false, {}), MAIN, 'no file named: <model>-sites.json, as before');
eq(D.restricted(D.pointsUrl('nbm', 'https://forecast-ops-beta.pages.dev/')), false, 'allowed on the commercial profile');
console.log(failed ? `${failed} point-file address checks failed` : `ok - ${n} point-file address checks passed`);
process.exit(failed ? 1 : 0);
