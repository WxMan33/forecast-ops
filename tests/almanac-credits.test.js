#!/usr/bin/env node
/* Almanac source credits from the licence register (ws11, r21 #84 8260751896):
   - IMO meteor-shower items in assets/sky-events.json carry IMO's own credit form and the calendar edition for their year;
   - the Skywatch ISS column shows "ISS sighting times: NASA Spot the Station" with a link, outside any closed <details>,
     and no NASA insignia, endorsement or copyright claim. */
'use strict';
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..'); let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const IMO = 'Source: International Meteor Organization (IMO) – www.imo.net';
const cat = JSON.parse(fs.readFileSync(path.join(root, 'assets/sky-events.json'), 'utf8'));
const imo = cat.events.filter((e) => /imo\.net/.test(e.url || '') || /Meteor Organization|\bIMO\b/.test(e.source || ''));
ok(imo.length > 0, 'the catalog has IMO items to credit');
for (const e of imo) {
  const year = e.from.slice(0, 4);
  ok((e.source || '').startsWith(IMO), `${e.id} uses IMO's credit form: ${e.source}`);
  ok((e.source || '').includes(`IMO Meteor Shower Calendar ${year}`), `${e.id} names the ${year} calendar edition: ${e.source}`);
  ok(/^https:\/\/www\.imo\.net\//.test(e.url || ''), `${e.id} links to imo.net`);
}
const sw = fs.readFileSync(path.join(root, 'assets/skywatch.js'), 'utf8');
const station = (sw.match(/const station=`([\s\S]*?)`;\n/) || [])[1] || '';
ok(station, 'the ISS column template is found');
const credit = station.match(/ISS sighting times: <a href="(https:\/\/[^"]*nasa\.gov[^"]*)"[^>]*>NASA Spot the Station<\/a>/);
ok(credit, 'the ISS column credits "ISS sighting times: NASA Spot the Station" with a link');
const before = station.slice(0, station.indexOf('ISS sighting times:'));
ok((before.match(/<details/g) || []).length === (before.match(/<\/details>/g) || []).length, 'the NASA credit is not inside a closed <details>');
const pages = ['assets/skywatch.js', 'almanac.html', 'assets/almanac.js', 'assets/climate-report.css'].map((f) => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
ok(!/insignia|meatball|nasa[-_]?logo|worm/i.test(pages), 'no NASA insignia or logo');
ok(!/©\s*NASA|NASA\s*©|copyright[^.\n]{0,40}NASA|endorsed by NASA|NASA[- ]endorsed|NASA[- ]approved/i.test(pages), 'no copyright claim or endorsement wording for NASA');
console.log(`ok - ${n} Almanac credit checks passed (IMO credit and edition, NASA Spot the Station credit, no insignia)`);
