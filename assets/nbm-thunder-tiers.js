/* NOAA NBM thunder chance -> lightning potential tiers. PLACEHOLDER thresholds, preview only.
   Turning a model thunder probability into Low / Moderate / High is a forecast-method choice that is still open
   (#84 8108146830; Brad decides). Everything about that choice lives in this one object, so the decision replaces it
   here and nowhere else. Tier names are the Thunder page's own (normal: Low; monitor, prepare: Moderate; action: High). */
(function (root) {
  "use strict";
  const NbmThunderTiers = {
    status: "placeholder",
    /* lower bounds, in percent chance of thunder; PLACEHOLDER values, not reviewed */
    thresholds: { monitor: 10, prepare: 25, action: 50 },
    tierOf(p) {
      if (typeof p !== "number" || !Number.isFinite(p)) return null;
      const t = this.thresholds;
      return p >= t.action ? "action" : p >= t.prepare ? "prepare" : p >= t.monitor ? "monitor" : "normal";
    },
  };
  root.NbmThunderTiers = NbmThunderTiers;
  if (typeof module !== "undefined" && module.exports) module.exports = NbmThunderTiers;
})(typeof window !== "undefined" ? window : globalThis);
