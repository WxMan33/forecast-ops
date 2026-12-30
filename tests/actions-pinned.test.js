// Every action used by any YAML file in the repository (the workflows, and copies kept for other repositories such
// as verify/deploy/collector.yml) is pinned to a full commit SHA with its release as a comment, e.g.
// `uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0`. A moving tag (@v4) or a branch can
// change under us; a SHA cannot. Local actions (./path) and docker:// images with a sha256 digest are allowed.
// For the SHAs below, the comment must also name the release that SHA is (checked against the tags with
// `git ls-remote https://github.com/actions/<name>` when they were pinned).
const fs = require("fs"), path = require("path"), assert = require("assert");

const RELEASE = {
  "11d5960a326750d5838078e36cf38b85af677262": ["actions/checkout", "v4.4.0"],
  "ea165f8d65b6e75b540449e92b4886f43607fa02": ["actions/upload-artifact", "v4.6.2"],
  "a26af69be951a213d495a4c3e4e4022e16d87065": ["actions/setup-python", "v5.6.0"],
  "49933ea5288caeca8642d1e84afbd3f7d6820020": ["actions/setup-node", "v4.4.0"],
  "d3f86a106a0bac45b974a628896c90dbdf5c8093": ["actions/download-artifact", "v4.3.0"],
};

function check(text, file) {
  const bad = [];
  text.split("\n").forEach((line, i) => {
    const comment = (line.match(/#\s*(\S+)\s*$/) || [])[1];
    // block style (`- uses: x`) and flow style (`{ uses: x, with: ... }`)
    for (const m of line.replace(/#.*$/, "").matchAll(/(?:^\s*(?:-\s+)?|[{,]\s*)["']?uses["']?\s*:\s*["']?([^\s,}"']+)/g)) {
      const ref = m[1], at = `${file}:${i + 1}: ${ref}`;
      if (ref.startsWith("./") || /^docker:\/\/[^@]+@sha256:[0-9a-f]{64}$/.test(ref)) continue;
      const pin = ref.match(/^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.\/-]+)@([0-9a-f]{40})$/);
      if (!pin) { bad.push(`${at} (not a full commit SHA)`); continue; }
      if (!comment || !/^v\d[\w.-]*$/.test(comment)) { bad.push(`${at} (no "# vX.Y.Z" comment)`); continue; }
      const known = RELEASE[pin[2]];
      if (known && (known[0] !== pin[1] || known[1] !== comment)) bad.push(`${at} (comment ${comment}; that SHA is ${known[0]} ${known[1]})`);
    }
  });
  return bad;
}

// the rule itself
const ok = "      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0";
assert.deepStrictEqual(check(ok, "x"), []);
assert.deepStrictEqual(check("    uses: ./.github/actions/local\n  - uses: docker://alpine@sha256:" + "a".repeat(64), "x"), []);
assert.deepStrictEqual(check("steps: [{ uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 }] # v4.4.0", "x"), []);
assert.deepStrictEqual(check("  - uses: someone/thing@" + "b".repeat(40) + " # v1.2.3", "x"), []);  // unknown SHA: format only
assert.deepStrictEqual(check("# uses: actions/checkout@v4 (a comment)\n  run: echo uses: nothing", "x"), []);
for (const bad of ["- uses: actions/checkout@v4", "- uses: actions/checkout@main", "- uses: actions/checkout@11d5960a",
                   "- uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262",
                   "- uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.3.0",   // wrong release
                   "- uses: actions/setup-node@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0", // SHA of another action
                   "- uses: docker://alpine:3", "steps: [{ uses: actions/checkout@v4 }]", "- \"uses\": 'actions/checkout@v4'"])
  assert.strictEqual(check(bad, "x").length, 1, bad);

// the repository: every .yml/.yaml file outside .git and node_modules
const root = path.join(__dirname, "..");
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name === ".git" || e.name === "node_modules") return [];
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : /\.ya?ml$/.test(e.name) ? [p] : [];
  });
}
const files = walk(root);
assert.ok(files.some((f) => f.endsWith(path.join("verify", "deploy", "collector.yml"))), "collector.yml not scanned");
const bad = files.flatMap((f) => check(fs.readFileSync(f, "utf8"), path.relative(root, f)));
assert.deepStrictEqual(bad, [], "unpinned actions:\n" + bad.join("\n"));
console.log(`ok - actions pinned to commit SHAs (${files.length} YAML files)`);
