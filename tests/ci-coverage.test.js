// Every test file in tests/ (*.test.js, *.test.py) is run by some workflow, so none is silently left out of CI.
// Run with: node tests/ci-coverage.test.js
const A = require("node:assert/strict"), fs = require("fs"), path = require("path");
const root = path.resolve(__dirname, ".."), wf = path.join(root, ".github/workflows");
const runs = fs.readdirSync(wf).filter((f) => /\.ya?ml$/.test(f)).map((f) => fs.readFileSync(path.join(wf, f), "utf8")).join("\n");
const all = fs.readdirSync(__dirname).filter((f) => /\.test\.(js|py)$/.test(f)).sort();
A.ok(all.length > 50, `found ${all.length} test files`);
const missing = all.filter((f) => !new RegExp(`(node|python3?) tests/${f.replace(/[.]/g, "\\.")}(\\s|&|;|$)`, "m").test(runs));
A.deepEqual(missing, [], `not run by any workflow: ${missing.join(", ")}`);
console.log(`ok - all ${all.length} test files run in CI`);
