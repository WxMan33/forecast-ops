'use strict';
/* Snowmaking Outlook wet bulb (forecast-ops #223): assets/snowmaking-core.js wetBulbF(tempF, rh, pressureHpa) against the
   reference cases in tests/fixtures/snowmaking/wetbulb-ref.json (isobaric wet bulb over water, cross-checked with MetPy;
   see tools/snowmaking/wetbulb_ref.py). Inputs are same-hour 2 m temperature, relative humidity and surface pressure. */
const assert = require('node:assert/strict');
const path = require('node:path');
const ref = require('./fixtures/snowmaking/wetbulb-ref.json');
let core;
try { core = require(path.join(__dirname, '..', 'assets', 'snowmaking-core.js')); }
catch (e) { throw Error('assets/snowmaking-core.js is required (wetBulbF lives there): ' + e.message); }
const { wetBulbF } = core;
assert.equal(typeof wetBulbF, 'function', 'snowmaking-core exports wetBulbF');

let worst = { d: 0 };
for (const c of ref.cases) {
  const got = wetBulbF(c.tempF, c.rh, c.pressureHpa);
  assert.ok(Number.isFinite(got), `finite wet bulb for ${JSON.stringify(c)}`);
  const d = Math.abs(got - c.wetBulbF);
  if (d > worst.d) worst = { d, c, got };
  assert.ok(d <= ref.tolerance_F, `${c.tempF} F, ${c.rh}%, ${c.pressureHpa} hPa: got ${got.toFixed(2)} F, reference ${c.wetBulbF} F (tolerance ${ref.tolerance_F} F)`);
  assert.ok(got <= c.tempF + 1e-6, `wet bulb never above the air temperature (${JSON.stringify(c)})`);
}
for (const c of ref.edge) {
  const got = wetBulbF(c.tempF, c.rh, c.pressureHpa);
  if (c.wetBulbF === null) assert.equal(got, null, `${c.why}: null, never a number`);
  else assert.ok(Math.abs(got - c.wetBulbF) <= 0.05, `${c.why}: ${got} vs ${c.wetBulbF}`);
}
/* monotone: wetter air or warmer air never lowers the wet bulb */
for (const p of [960, 1013.25]) for (const t of [20, 28, 34]) {
  let prev = -Infinity;
  for (let rh = 10; rh <= 100; rh += 5) { const w = wetBulbF(t, rh, p); assert.ok(w >= prev - 1e-9, `rises with humidity at ${t} F`); prev = w; }
}
console.log(`ok - snowmaking wet bulb: ${ref.cases.length} reference cases within ${ref.tolerance_F} F (worst ${worst.d.toFixed(3)} F at ${worst.c ? worst.c.tempF + ' F ' + worst.c.rh + '% ' + worst.c.pressureHpa + ' hPa' : '-'}), ${ref.edge.length} edge cases`);
