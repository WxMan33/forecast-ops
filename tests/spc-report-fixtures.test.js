/* Licence register (ws11, via ws12 on heads-up #84): SPC storm-report Comments are HOLD for product use, and a file the site
   serves (a fixture an archived sample loads, anything in the site tree) counts as redistribution. So any SPC storm-report
   CSV anywhere in this repository (the whole tree is the site) may carry, in its Comments column, only the synthetic remark
   "Synthetic test remark." with an optional trailing office id such as "(PHI)". A real remark fails here, which also catches
   the next archived sample. Event columns are not checked. Run: node tests/spc-report-fixtures.test.js */
"use strict";
const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert");
const ROOT = path.resolve(__dirname, ".."), SKIP = new Set([".git", "node_modules"]);
const HEADER = /^Time,(F_Scale|Speed|Size),/, REMARK = /^(Synthetic test remark\.( \([A-Z]{3}\))?)?$/;
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.isFile() && fs.statSync(p).size < 5e6) {
      const head = Buffer.alloc(64), fd = fs.openSync(p, "r"), n = fs.readSync(fd, head, 0, 64, 0); fs.closeSync(fd);
      if (HEADER.test(head.slice(0, n).toString("utf8").replace(/^\uFEFF/, "").trimStart())) files.push(p);
    }
  }
})(ROOT);
let lines = 0; const bad = [];
for (const p of files) {
  fs.readFileSync(p, "utf8").split(/\r?\n/).forEach((l, i) => {
    if (!l.trim() || HEADER.test(l)) return;
    const c = l.split(",").slice(7).join(",").trim(); lines++;
    if (!REMARK.test(c)) bad.push(`${path.relative(ROOT, p)}:${i + 1}: ${c.slice(0, 60)}`);
  });
}
assert.ok(files.length >= 1, "found the SPC storm-report fixture(s)");
assert.deepStrictEqual(bad, [], `SPC storm-report Comments other than the synthetic remark (licence register: HOLD):\n${bad.slice(0, 5).join("\n")}`);
console.log(`ok - SPC storm-report files carry only the synthetic remark (${files.length} file(s), ${lines} report lines)`);
