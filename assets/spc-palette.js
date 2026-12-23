/* SPC convective outlook categories in the official SPC palette (heads-up#76 7995916523): the same mapping as the
   Threat Map legend (assets/threats.js OUTLOOK_COLOR); tests/official-hazards.test.js fails if the two drift.
   Colour is an accent only: the category name and level are always given in text. The Predictable/NadoCast probability
   palette is separate and not here. */
(function (root) {
  'use strict';
  const COLOR = Object.freeze({ TSTM: "#C1E9C1", MRGL: "#66A366", SLGT: "#F6E05E", ENH: "#FFA05C", MDT: "#E06666", HIGH: "#EE99EE" });
  const api = { COLOR, color: (cat) => COLOR[String(cat || "").toUpperCase()] || null };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.SpcPalette = api;
})(typeof window !== 'undefined' ? window : globalThis);
