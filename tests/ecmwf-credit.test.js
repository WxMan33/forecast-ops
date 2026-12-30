/* ECMWF's CC BY 4.0 credit is one string, in assets/ops-data.js (OpsData.ECMWF_CREDIT), so every page that shows ECMWF data
   reads alike (heads-up#84). No page script or page keeps its own copy, and each page using it loads ops-data.js first.
   Run: node tests/ecmwf-credit.test.js */
const A = require("node:assert/strict"), fs = require("fs"), path = require("path");
const root = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const D = require("../assets/ops-data.js");
let n = 0; const ok = (c, msg) => { A.ok(c, msg); n++; };
/* the wording itself (coordinator's decision): the licence, and the change notice */
ok(D.ECMWF_CREDIT === "ECMWF open data: © ECMWF, CC BY 4.0, values extracted and processed by Forecast Ops", `OpsData.ECMWF_CREDIT: ${D.ECMWF_CREDIT}`);
/* no other copy: no page script or page spells the change notice out itself */
const NOTICE = /values extracted and processed by Forecast Ops/;
const files = [...fs.readdirSync(path.join(root, "assets")).filter((f) => f.endsWith(".js")).map((f) => "assets/" + f), ...fs.readdirSync(root).filter((f) => f.endsWith(".html"))];
const copies = files.filter((f) => f !== "assets/ops-data.js" && NOTICE.test(read(f)));
ok(!copies.length, `a copy of the ECMWF credit outside ops-data.js: ${copies.join(", ")}`);
/* the rule catches a copy */
ok(NOTICE.test('const C = "ECMWF open data: © ECMWF, CC BY 4.0, values extracted and processed by Forecast Ops";'), "the copy rule finds a literal");
/* the scripts that credit ECMWF read OpsData.ECMWF_CREDIT, and their pages load ops-data.js before them */
const USERS = { "assets/beta-ui.js": ["event-beta.html", "meteorologist-beta.html", "docs/beta/event-sample.html"], "assets/snowmaking.js": ["snowmaking.html"] };
/* every page that loads one of these scripts is listed (beta-ui.js needs OpsData when it loads) */
const pagesAll = [...fs.readdirSync(root).filter((f) => f.endsWith(".html")), ...fs.readdirSync(path.join(root, "docs/beta")).filter((f) => f.endsWith(".html")).map((f) => "docs/beta/" + f)];
for (const js of Object.keys(USERS)) { const got = pagesAll.filter((f) => read(f).includes(js)).sort();
  ok(JSON.stringify(got) === JSON.stringify([...USERS[js]].sort()), `pages loading ${js}: ${got.join(", ")} (listed: ${USERS[js].join(", ")})`); }
for (const [js, pages] of Object.entries(USERS)) {
  ok(/OpsData\.ECMWF_CREDIT/.test(read(js)), `${js} reads OpsData.ECMWF_CREDIT`);
  for (const p of pages) { const h = read(p), a = h.indexOf("assets/ops-data.js"), b = h.indexOf(js);
    ok(a >= 0 && b > a, `${p} loads ops-data.js before ${js}`); }
}
console.log(`ok - ${n} ECMWF credit checks passed (one string, in ops-data.js)`);
