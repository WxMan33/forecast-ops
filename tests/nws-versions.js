/* NWS gridpoint vs hourly forecast: compare only two products from the same NWS update (heads-up#84; the live-check
   failures of 2026-12-13 and 2026-12-30, when api.weather.gov served an older gridpoint beside an hourly forecast built
   from a newer update and the two differed by exactly 3 °F). Each product carries properties.updateTime: the time of the
   forecast update it was built from. When they differ, both are fetched once more; if they still differ, the live test
   fails and names both update times. The 1 °F comparison itself is unchanged. */
const updateOf = (part) => (part && part.properties && typeof part.properties.updateTime === "string" ? part.properties.updateTime : null);
function versions(NW) {
  const grid = updateOf(NW && NW.parts && NW.parts.grid), hourly = updateOf(NW && NW.parts && NW.parts.hourly);
  const g = grid == null ? NaN : Date.parse(grid), h = hourly == null ? NaN : Date.parse(hourly);
  return { grid, hourly, match: Number.isFinite(g) && Number.isFinite(h) && g === h };
}
/* load() is D.loadNWS for the point; one more fetch, after a short wait, only when the first answer mixes updates */
async function consistentNWS(load, { wait = 5000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const first = await load(); let NW = first, v = versions(first), refetched = false;
  if (first && first.ok && first.parts && first.parts.grid && first.parts.hourly && !v.match) {
    await sleep(wait); refetched = true;
    const again = await load();
    if (again && again.ok) { NW = again; v = versions(again); }
  }
  return { NW, v, refetched, first: versions(first) };
}
const mismatchMessage = (v) => `nws: gridpoint and hourly forecast come from different NWS updates even after fetching again (gridpoint ${v.grid || "no updateTime"}, hourly ${v.hourly || "no updateTime"}), so their temperatures are not compared`;
module.exports = { updateOf, versions, consistentNWS, mismatchMessage };
