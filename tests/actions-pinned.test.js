// Every third-party action in .github/workflows is pinned to a full commit SHA, with the release tag as a comment,
// e.g. `uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0`. A moving tag (@v4) or a branch
// can change under us; a SHA cannot. Local actions (./path) and docker:// images with a sha256 digest are allowed.
const fs = require("fs"), path = require("path"), assert = require("assert");

const PINNED = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.\/-]+@[0-9a-f]{40}\s+#\s*v\d[\w.-]*\s*$/;
function check(text, file) {
  const bad = [];
  text.split("\n").forEach((line, i) => {
    const m = line.match(/^\s*-?\s*uses:\s*(.+?)\s*$/);
    if (!m) return;
    const ref = m[1].replace(/^["']|["']$/g, "");
    if (ref.startsWith("./") || /^docker:\/\/[^@]+@sha256:[0-9a-f]{64}$/.test(ref)) return;
    if (!PINNED.test(ref)) bad.push(`${file}:${i + 1}: ${ref}`);
  });
  return bad;
}

// the rule itself
assert.deepStrictEqual(check("      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0", "x"), []);
assert.deepStrictEqual(check("    uses: ./.github/actions/local\n  - uses: docker://alpine@sha256:" + "a".repeat(64), "x"), []);
for (const bad of ["- uses: actions/checkout@v4", "- uses: actions/checkout@main", "- uses: actions/checkout@11d5960a",
                   "- uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262", "- uses: docker://alpine:3"])
  assert.strictEqual(check(bad, "x").length, 1, bad);

// the repository
const dir = path.join(__dirname, "..", ".github", "workflows");
const bad = fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f))
  .flatMap((f) => check(fs.readFileSync(path.join(dir, f), "utf8"), `.github/workflows/${f}`));
assert.deepStrictEqual(bad, [], "unpinned actions:\n" + bad.join("\n"));
console.log("ok - actions pinned to commit SHAs");
