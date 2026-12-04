// Offline fixtures for the CONUS snapshot prototype, shaped like the real preview feed (publish commit 952e6bf4).
const crypto = require("crypto");
const enc = o => new TextEncoder().encode(typeof o === "string" ? o : JSON.stringify(o));
const sha = b => crypto.createHash("sha256").update(b).digest("hex");
const B = "assets/severe-conus/", D = "assets/severe-conus-display/";

/* A publish generation shaped like the real feed (952e6bf4): the new commit deletes yesterday's case + contours. */
function generation(day, opts = {}) {
  const init = `2026-12-${day}T12:00:00+00:00`, d1 = String(+day + 1).padStart(2, "0"), d2 = String(+day + 2).padStart(2, "0");
  const id = `current-2026-12-${day}`, files = {};
  const grid = enc({coords: [[-95, 35]]}); files[B + "grid.json"] = grid;
  const payload = enc(opts.payload || {id, kind: "current", day: 2, hazard: "wind", model_init_time: init,
    valid_start: `2026-12-${d1}T12:00:00+00:00`, valid_end: `2026-12-${d2}T12:00:00+00:00`, probabilities: {wind: [0.1]}});
  const psha = sha(payload);
  if (!opts.dropCase) files[B + id + ".json"] = payload;
  const contours = enc({case_id: id, case_sha256: opts.contourCaseSha || psha, fills: opts.fills || {}, lines: {}});
  if (!opts.dropContours) files[D + id + ".json"] = contours;
  const entry = {id, file: id + ".json", sha256: opts.indexCaseSha || psha, kind: "current", label: `Current run · 2026-12-${day} 12Z`,
    model_init_time: init, valid_start: `2026-12-${d1}T12:00:00+00:00`, valid_end: `2026-12-${d2}T12:00:00+00:00`};
  const replay = {id: "replay-2024-05-25", file: "replay-2024-05-25.json", sha256: "a".repeat(64), kind: "replay",
    label: "Active · May 25, 2024", model_init_time: "2024-05-24T12:00:00+00:00", valid_start: "2024-05-25T12:00:00+00:00",
    valid_end: "2024-05-26T12:00:00+00:00"};
  files[B + "index.json"] = enc({...("revision" in opts ? {revision: opts.revision} : {}), schema_version: 1, built_at: "builtAt" in opts ? opts.builtAt : `2026-12-${day}T15:20:00+00:00`, status: "research_preview", operational_forecast_eligible: false,
    grid: {file: "grid.json", sha256: sha(grid)}, cases: opts.noCurrent ? [replay] : [entry, replay]});
  const mcases = opts.noCurrent ? {} : {[id]: {file: id + ".json", sha256: sha(contours), case_sha256: opts.manifestCaseSha || psha}};
  if (opts.dropManifestEntry) delete mcases[id];
  files[D + "manifest.json"] = enc({description: "fixture", cases: mcases});
  return {sha: sha(enc(day + JSON.stringify(opts))).slice(0, 40), files, id};
}

module.exports = {generation, enc, sha, B, D};
