'use strict';
/* The days a live check may hold to a whole-day ensemble chance: the rows whose accumulation hours exist, i.e. the labels 01:00
   through the next day's 00:00 are all on the axis (blend.dayAcc; a row without them carries accGap and shows "n/a" with the
   reason). Counting a day's own labels is not enough: on an axis that starts at 05Z, an Eastern winter day can run 00:00 to
   23:00 and still lack the next midnight, so its totals and chance are unavailable by design (2027-01-03, ws2 and ws0).
   Shared by tests/live.test.js and the fixed-clock case in tests/core.test.js so the rule cannot drift between them. */
function fullDays(rows) { return rows.filter((r) => !r.accGap); }
module.exports = { fullDays };
