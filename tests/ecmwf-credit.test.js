/* ECMWF's credit, in ECMWF's own service wording (its open-data licence page; ws11's licence register, heads-up#84), is one set
   of strings in assets/ops-data.js: a short line that is always visible where ECMWF values are shown, and ECMWF's full terms
   (its sentence, the source, the licence, the change notice and its disclaimer, verbatim) in a Details or on paper.
   1. the exact wording; 2. no copy of it anywhere else, and none of the old "© ECMWF, CC BY 4.0" wording on any page;
   3. every page that loads a script reading ECMWF open data (found by scanning, not by a list) credits ECMWF, from ops-data.js.
   Run: node tests/ecmwf-credit.test.js */
const A = require("node:assert/strict"), fs = require("fs"), path = require("path");
const root = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const D = require("../assets/ops-data.js");
let n = 0; const ok = (c, msg) => { A.ok(c, msg); n++; };

/* 1. the wording (ECMWF's sentence and disclaimer verbatim; source, licence and change notice per ws11) */
const SHORT = "Based on data and products of ECMWF (CC BY 4.0, modified)";
const SENTENCE = "This service is based on data and products of the European Centre for Medium-Range Weather Forecasts (ECMWF).";
const DISCLAIMER = "ECMWF does not accept any liability whatsoever for any error or omission in the data, their availability, or for any loss or damage arising from their use.";
const TERMS = `${SENTENCE} Source: www.ecmwf.int. Licence: CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Values extracted and processed by Forecast Ops (modified). ${DISCLAIMER}`;
ok(D.ECMWF_CREDIT === SHORT, `OpsData.ECMWF_CREDIT: ${D.ECMWF_CREDIT}`);
ok(D.ECMWF_TERMS === TERMS, `OpsData.ECMWF_TERMS: ${D.ECMWF_TERMS}`);
ok(D.ECMWF_URL === "https://www.ecmwf.int/" && D.CC_BY_URL === "https://creativecommons.org/licenses/by/4.0/", "the two links");
const h = D.ecmwfCreditHtml(), strip = (x) => x.replace(/<[^>]+>/g, "");
ok(strip(h) === SHORT && h.includes(`href="${D.ECMWF_URL}"`) && h.includes(`href="${D.CC_BY_URL}"`) && (h.match(/<a /g) || []).length === 2, `short line, ECMWF and CC BY 4.0 linked: ${h}`);
const t = D.ecmwfTermsHtml();
ok(/^<details class="ecmwf-terms"><summary>ECMWF terms<\/summary><p>/.test(t) && strip(t.replace(/<summary>.*?<\/summary>/, "")) === TERMS, `full terms in a Details: ${t}`);
ok(D.ecmwfTermsHtml("foot-terms foot-ecmwf").startsWith('<details class="foot-terms foot-ecmwf">'), "the Details takes the caller's classes");

/* 2. one copy: no page or script spells out ECMWF's sentence, its disclaimer or the short line itself, and the old wording is gone */
const assets = fs.readdirSync(path.join(root, "assets")).filter((f) => f.endsWith(".js")).map((f) => "assets/" + f);
const pagesAll = [...fs.readdirSync(root).filter((f) => f.endsWith(".html")), ...fs.readdirSync(path.join(root, "docs/beta")).filter((f) => f.endsWith(".html")).map((f) => "docs/beta/" + f)];
const COPY = [/based on data and products of the European Centre/i, /does not accept any liability whatsoever/, /Based on data and products of ECMWF/];
const copies = [...assets, ...pagesAll].filter((f) => f !== "assets/ops-data.js" && COPY.some((r) => r.test(read(f))));
ok(!copies.length, `a copy of the ECMWF credit outside ops-data.js: ${copies.join(", ")}`);
ok(COPY[1].test(`const X = "${DISCLAIMER}";`) && COPY[0].test(SENTENCE), "the copy rule finds a literal");
const OLD = /©\s*ECMWF|ECMWF open data: ©|values extracted and processed by Forecast Ops"/;
const old = [...assets.filter((f) => f !== "assets/ops-data.js"), ...pagesAll].filter((f) => OLD.test(read(f)));
ok(!old.length, `the old "© ECMWF, CC BY 4.0" wording is still on: ${old.join(", ")}`);

/* 3. every page that loads a script reading ECMWF open data (a point file "ifs", "ens" or "aifs", or the conus/ecmwf grids)
   credits ECMWF: its body has data-credit-ecmwf (credit always shown), or it loads a script that turns the footer credit on
   (Ops.creditEcmwf) or prints the shared string (OpsData.ECMWF_CREDIT / ecmwfCreditHtml); and ops-data.js loads first */
const READS = /file:\s*["'](ifs|ens|aifs)["']|conus\/ecmwf\//;
const readers = assets.filter((f) => READS.test(read(f)));
ok(readers.length >= 4 && ["assets/point-sources.js", "assets/maps-conus.js", "assets/beta-ui.js", "assets/winter-commercial-daily.js"].every((f) => readers.includes(f)),
  `the scan finds the ECMWF readers: ${readers.join(", ")}`);
const CREDITS = /\.creditEcmwf\(|OpsData\.ECMWF_CREDIT|OpsData\.ecmwfCreditHtml|ecmwfCreditHtml\(\)/;
const creditors = assets.filter((f) => !["assets/ops.js", "assets/ops-data.js"].includes(f) && CREDITS.test(read(f)));
const srcs = (html) => [...html.matchAll(/<script[^>]+src="([^"?]+)/g)].map((m) => m[1].replace(/^(\.\.\/)+/, ""));
const ecPages = pagesAll.filter((p) => srcs(read(p)).some((s) => readers.includes(s)));
ok(ecPages.length >= 5, `pages that load an ECMWF reader: ${ecPages.join(", ")}`);
for (const p of ecPages) {
  const html = read(p), s = srcs(html), always = /<body[^>]*\sdata-credit-ecmwf[\s>=]/.test(html), by = s.filter((x) => creditors.includes(x));
  ok(always || by.length, `${p} shows ECMWF values (${s.filter((x) => readers.includes(x)).join(", ")}) but credits ECMWF nowhere`);
  ok(s.includes("assets/ops-data.js") && s.includes("assets/ops.js") && s.indexOf("assets/ops-data.js") < Math.min(...[s.indexOf("assets/ops.js"), ...by.map((x) => s.indexOf(x))]),
    `${p} loads ops-data.js before ops.js and ${by.join(", ") || "its scripts"}`);
}
/* the rule catches an uncredited page */
{ const fake = '<body><script src="assets/ops-data.js"></script><script src="assets/ops.js"></script><script src="assets/winter-commercial-daily.js"></script>';
  const s = srcs(fake); ok(s.some((x) => readers.includes(x)) && !s.some((x) => creditors.includes(x)) && !/data-credit-ecmwf/.test(fake), "an ECMWF page with no credit is caught"); }
/* the footer: ops.js has no copy of its own and draws the shared short line and Details, hidden until a page turns them on */
{ const o = read("assets/ops.js");
  ok(/Data\.ecmwfCreditHtml\(\)/.test(o) && /Data\.ecmwfTermsHtml\("foot-terms foot-ecmwf"\)/.test(o) && /function creditEcmwf\(on\) \{ document\.querySelectorAll\("\.foot-ecmwf"\)/.test(o), "ops.js footer: shared short line and Details, toggled by creditEcmwf"); }
/* Event Manager: footer (linked line + Details), printout (full terms) and image (full terms on the credit lines) */
{ const be = read("assets/beta-event.js"), pr = read("assets/event-briefing-ui.js");
  ok(/noaa\.licenceHtml/.test(be) && /window\.OpsData\.ecmwfTermsHtml\(\)/.test(be) && /window\.OpsData\.ECMWF_TERMS/.test(be), "Event Manager footer and image use the shared credit and terms");
  ok(/window\.OpsData\.ECMWF_TERMS/.test(pr) && /data-ecmwf-terms/.test(pr), "the printout prints ECMWF's full terms"); }
/* Model Maps: the ECMWF layer's attribution never folds away (MapLibre's compact control collapses after a pan) */
{ const m = read("assets/maps-conus.js"), c = (m.match(/AttributionControl\(\{\s*compact:\s*([^,]+),/) || [])[1] || "";
  ok(/M\.key\s*!==\s*"ecmwf"/.test(c), `maps-conus.js keeps the attribution expanded for ECMWF: compact ${c}`); }
/* the Blend turns the credit on for Broadcast PoP's ECMWF ENS too, not only for blended ECMWF files */
{ const b = read("assets/blend.js"), call = (b.match(/O\.creditEcmwf\(([^;]*)\);/) || [])[1] || "";
  ok(/ecmwf_/.test(call) && /broadcast\.systems/.test(call) && /ecmwf_ens/.test(call), `blend.js credits ECMWF for blended files and for Broadcast PoP's ENS: ${call}`); }
console.log(`ok - ${n} ECMWF credit checks passed (ECMWF's service wording, one copy in ops-data.js, on every ECMWF page)`);
