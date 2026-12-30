// Every test file in tests/ (*.test.js, *.test.mjs, *.test.py) is run by some workflow, so none is silently left out of CI.
// A commented-out workflow line doesn't count.
// Run with: node tests/ci-coverage.test.js
const A = require("node:assert/strict"), fs = require("fs"), path = require("path");
const TEST = /\.test\.(js|mjs|py)$/;
/* workflow text without YAML comments: whole-line comments, and a " #" comment after content */
const uncomment = (text) => text.split("\n").filter((l) => !/^\s*#/.test(l)).map((l) => l.replace(/\s#.*$/, "")).join("\n");
const missingFrom = (files, text) => { const t = uncomment(text);
  return files.filter((f) => !new RegExp(`(node|python3?) tests/${f.replace(/[.]/g, "\\.")}(\\s|&|;|'|"|$)`, "m").test(t)); };
// the rule itself
A.deepEqual(missingFrom(["a.test.js"], "      # - run: node tests/a.test.js"), ["a.test.js"], "a commented-out line is not a run");
A.deepEqual(missingFrom(["a.test.js"], "      - run: echo skip # node tests/a.test.js"), ["a.test.js"], "nor is a trailing comment");
A.deepEqual(missingFrom(["a.test.js", "b.test.mjs"], "      - run: node tests/a.test.js && node tests/b.test.mjs"), [], "a run counts, .mjs included");
A.deepEqual(missingFrom(["a.test.js"], "      - run: node tests/a.test.json"), ["a.test.js"], "a longer name is not a run");
// this repository
const root = path.resolve(__dirname, ".."), wf = path.join(root, ".github/workflows");
const runs = fs.readdirSync(wf).filter((f) => /\.ya?ml$/.test(f)).map((f) => fs.readFileSync(path.join(wf, f), "utf8")).join("\n");
const all = fs.readdirSync(__dirname).filter((f) => TEST.test(f)).sort();
A.ok(all.length > 50 && all.some((f) => f.endsWith(".mjs")), `found ${all.length} test files`);
const missing = missingFrom(all, runs);
A.deepEqual(missing, [], `not run by any workflow: ${missing.join(", ")}`);
console.log(`ok - all ${all.length} test files run in CI (js, mjs, py; commented-out lines don't count)`);
