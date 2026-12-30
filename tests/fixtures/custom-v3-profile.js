'use strict';
/* A visitor whose saved Custom profile is the v3 default: First 48 h · temperature uses v3's ten sources
   (assets/ops-core.js CUSTOM_DEFAULTS_V3), near and far as today's defaults, scope nearTemp, and the installer marked done
   so v4 (Brad's fourteen first-48 h temperature weights) does not replace it. Checks that are about something other than
   the Custom default (429 recovery, a replay of a load recorded before v4) seed this so their numbers stay what they test.
   Use: await page.addInitScript(seedProfile, savedV3Profile()). */
const C = require('../../assets/ops-core.js');
function savedV3Profile() {
  const spec = C.config.blend, v3 = C.blend.CUSTOM_DEFAULTS_V3.nearTemp, p = C.blend.defaultProfiles([...spec.extra, ...spec.models]);
  const nearTemp = Object.fromEntries(Object.entries(p.nearTemp).map(([id, x]) => [id, { ...x, on: id in v3, w: v3[id] ?? x.w }]));
  return { ops_blend_period_weights_v1: { ...p, nearTemp }, ops_blend_preset: 'custom', ops_blend_weight_scope: 'nearTemp',
    ops_scoped_default_version: C.blend.CUSTOM_DEFAULTS.id };
}
/* runs in the page, before its scripts */
const seedProfile = (kv) => Object.entries(kv).forEach(([k, v]) => localStorage.setItem(k, JSON.stringify(v)));
module.exports = { savedV3Profile, seedProfile };
