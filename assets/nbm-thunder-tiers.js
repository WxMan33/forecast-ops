/* NOAA NBM thunder chance -> lightning potential tiers. Thresholds 10, 25 and 50 percent: Brad's decision
   (heads-up #84 8195527006, owner approval; plan 8194981603 section 4). Everything about that choice lives in this
   one object, so a later decision replaces it here and nowhere else. Tier names are the Thunder page's own, the same words everywhere (normal: Low; monitor: Marginal; prepare: Elevated;
   action: High; Brad's labels, heads-up #84 8197473923). */
(function (root) {
  "use strict";
  const NbmThunderTiers = {
    status: "approved",
    /* lower bounds, in percent chance of thunder (owner decision above) */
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
