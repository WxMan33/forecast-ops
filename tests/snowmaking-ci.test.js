// Every test of the Snowmaking line (snowmaking*, mountain*, resort*, and the shared Blend path it brought) runs in CI.
// Run with: node tests/snowmaking-ci.test.js
const A = require("node:assert/strict"), fs = require("fs"), path = require("path");
const root = path.resolve(__dirname, ".."), wf = path.join(root, ".github/workflows");
const runs = fs.readdirSync(wf).filter((f) => /\.ya?ml$/.test(f)).map((f) => fs.readFileSync(path.join(wf, f), "utf8")).join("\n");
const mine = fs.readdirSync(__dirname).filter((f) => /^(snowmaking|mountain|resort|blend-path)[\w-]*\.test\.js$/.test(f)).sort();
A.ok(mine.length >= 12, `found ${mine.length} Snowmaking-line tests`);
const missing = mine.filter((f) => !new RegExp(`node tests/${f.replace(/[.]/g, "\\.")}(\\s|&|$)`, "m").test(runs));
A.deepEqual(missing, [], `not run by any workflow: ${missing.join(", ")}`);
console.log(`ok - ${mine.length} Snowmaking-line tests all run in CI`);
