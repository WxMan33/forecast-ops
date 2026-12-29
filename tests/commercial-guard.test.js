'use strict';
/* The commercial profile's network guard (ops-data.js restricted()): judged by the host the browser would contact, so a
   port, userinfo, a protocol-relative or trailing-dot form, upper case or a leading space can't slip an Open-Meteo
   request through; other hosts that merely mention the name are not refused. Usage: node tests/commercial-guard.test.js */
const D = require('../assets/ops-data.js');
let failed = 0;
const ok = (c, m) => { if (!c) { failed++; console.log('FAIL ' + m); } };
['https://api.open-meteo.com/v1/forecast', 'https://api.open-meteo.com:443/v1/x', '//api.open-meteo.com/v1', 'https://customer-api.open-meteo.com./v1',
  'https://u:p@api.open-meteo.com/v1', '  https://api.open-meteo.com/v1', 'https://open-meteo.com?x', 'HTTPS://API.OPEN-METEO.COM/', 'http://historical-forecast-api.open-meteo.com/v1/x']
  .forEach((u) => ok(D.restricted(u), `refused: ${JSON.stringify(u)}`));
['https://api.weather.gov/points/1,2', 'https://raw.githubusercontent.com/x/open-meteo.com/y', 'https://open-meteo.com.example/', 'https://notopen-meteo.com/', 'data/census/us-places.json']
  .forEach((u) => ok(!D.restricted(u), `allowed: ${JSON.stringify(u)}`));
ok(D.restricted('http://[bad'), 'an address that cannot be parsed is refused');
console.log(failed ? `${failed} guard checks failed` : 'ok - 15 commercial guard checks passed');
process.exit(failed ? 1 : 0);
