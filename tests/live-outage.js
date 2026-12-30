/* Used by tests/live.test.js: tells a provider outage apart from a calculation failure.
   A block counts as an outage only when EVERY request in it failed with a network error or HTTP 429, so no data
   reached the code under test. Any response at all (data, an empty answer, any other HTTP status, a timeout) keeps
   the full check, so a real regression still fails. R is a loadModels/loadEnsemble result (status, failures). */
const refused = (f) => !!f && (f.status === 429 || /^network error/.test(f.error || ""));
const askedIds = (R) => Object.keys((R && R.status) || {});
const allRefused = (R) => { const ids = askedIds(R); return ids.length > 0 && ids.every((id) => R.status[id] === "failed" && refused(R.failures[id])); };
const outageWhy = (R) => askedIds(R).map((id) => `${id}: ${R.failures[id] ? R.failures[id].error : R.status[id]}`).join("; ");
module.exports = { refused, allRefused, outageWhy };
