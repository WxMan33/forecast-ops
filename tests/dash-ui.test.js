// Shared dashboard pieces for Severe and Winter (assets/dash-ui.js): freshnessChips, officialCard, summaryRow,
// sourceStrip, detailsSection. Pure render: no science, no thresholds, no new wording. Shared skeleton A–E
// (heads-up#84 8231975425, ws5's Winter design 8231531106); the P1 dashboard restore (8241141249).
// Run with: node tests/dash-ui.test.js
const A = require("node:assert/strict"), fs = require("fs"), path = require("path");
const root = path.resolve(__dirname, "..");
const D = require("../assets/dash-ui.js");

const text = (html) => html.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();

/* ---------- existing strings only: every word the pieces write on their own is already on a page today ---------- */
{
  const others = fs.readdirSync(path.join(root, "assets")).filter((f) => f.endsWith(".js") && f !== "dash-ui.js")
    .map((f) => fs.readFileSync(path.join(root, "assets", f), "utf8")).join("\n");
  const own = Object.values(D.WORDS);
  A.ok(own.length >= 3, "the pieces' own words are listed in DashUI.WORDS");
  for (const w of own) A.ok(others.includes(w), `"${w}" is an existing string (found in another asset)`);
  // and nothing else user-visible is hard-coded: every quoted text node in the render functions comes from WORDS or the caller
  const src = fs.readFileSync(path.join(root, "assets/dash-ui.js"), "utf8");
  // text between markup and/or a \${…} placeholder: >text<, >text\${, }text< (the pieces' own words must come from WORDS)
  const T = "[^<>{}\"`'\\n$]*[A-Za-z]{2}[^<>{}\"`'\\n$]*";
  const literals = [...src.matchAll(new RegExp(`>(${T})(?=<|\\$\\{)|\\}(${T})(?=<)`, "g"))].map((m) => (m[1] || m[2]).trim()).filter(Boolean);
  A.deepEqual(literals, [], `no visible text written into the markup: ${literals.join(" | ")}`);
}

/* ---------- A: freshnessChips ---------- */
{
  const h = D.freshnessChips([
    { name: "NWS", label: "6:12 AM", state: "fresh" },
    { name: "HRRR", label: "12Z", state: "stale" },
    { name: "NBM", state: "missing" },
    { name: "IFS", label: "00Z" }, // no state given: never shown as fresh
  ]);
  A.match(h, /data-dash="fresh"/);
  const chips = [...h.matchAll(/<span class="chip([^"]*)"[^>]*data-state="([a-z]+)"[^>]*>(.*?)<\/span>/g)].map((m) => ({ cls: m[1].trim(), state: m[2], text: text(m[3]) }));
  A.equal(chips.length, 4, "one chip per source");
  A.deepEqual(chips[0], { cls: "live", state: "fresh", text: "NWS 6:12 AM" });
  A.deepEqual(chips[1], { cls: "warn", state: "stale", text: "HRRR 12Z · STALE" }, "a stale source says STALE on its chip");
  A.deepEqual(chips[2], { cls: "err", state: "missing", text: "NBM · MISSING" }, "a missing source says MISSING on its chip, never silently");
  A.deepEqual(chips[3], { cls: "err", state: "missing", text: "IFS 00Z · MISSING" }, "a source with no known state is not shown as fresh");
  A.match(D.freshnessChips([]), /Not available/, "no sources at all: an explicit state, never blank");
  A.match(D.freshnessChips(null), /Not available/);
  A.match(D.freshnessChips([{ name: "<b>x</b>", state: "fresh" }]), /&lt;b&gt;x&lt;\/b&gt;/, "names are escaped");
}

/* ---------- B: officialCard, never in the same box as model guidance ---------- */
{
  const h = D.officialCard({ title: "Official · National Weather Service", items: [
    { headline: "Severe Thunderstorm Warning", valid: "until 7:45 PM EDT", link: "https://api.weather.gov/alerts/x" },
    { headline: "SPC Day 1: Slight Risk", valid: "Thu 8 AM → Fri 8 AM" },
  ] });
  A.match(h, /^<section class="card dash-official" data-dash="official"/, "its own section, its own style");
  A.match(text(h), /Official · National Weather Service Severe Thunderstorm Warning until 7:45 PM EDT SPC Day 1: Slight Risk Thu 8 AM → Fri 8 AM/);
  A.match(h, /<a href="https:\/\/api\.weather\.gov\/alerts\/x" rel="noopener" target="_blank">/, "the headline links to the product");
  A.doesNotMatch(h, /data-dash="(guidance|strip)"|data-models/, "no model guidance inside the official card");
  // a model item handed in by mistake is refused, not merged
  const mixed = D.officialCard({ title: "Official", items: [{ headline: "HRRR STP 2.1", model: true }, { headline: "Tornado Watch 12" }] });
  A.doesNotMatch(mixed, /HRRR STP/, "an item marked as model guidance never enters the official card");
  A.match(mixed, /Tornado Watch 12/);
  // states
  A.match(text(D.officialCard({ title: "Official", items: [], emptyText: "No severe risk area" })), /Official No severe risk area/, "nothing in effect: the page's own words");
  A.match(text(D.officialCard({ title: "Official", items: [] })), /Official Not available/, "nothing in effect and no words given: explicit, never blank");
  A.match(text(D.officialCard({ title: "Official", state: "missing", items: [{ headline: "old" }], emptyText: "No severe risk area" })), /Official Not available/, "feed missing: says so, never the empty words and never stale items");
  A.match(text(D.officialCard({ title: "Official", state: "missing", stateText: "Not available yet." })), /Not available yet\./);
  A.doesNotMatch(D.officialCard({ title: "x", items: [{ headline: "h", link: "javascript:alert(1)" }] }), /javascript:/, "only http(s) links");
}

/* ---------- C: summaryRow ---------- */
{
  const h = D.summaryRow({ what: "Severe storms", value: "Prepare · HAIL", when: "Thu 4 PM → 9 PM", agree: "3 of 4 models", trend: "▲", why: "<p>HRRR 12Z, RRFS 12Z</p>" });
  A.match(h, /^<div class="dash-row" data-dash="guidance" data-state="ok"/);
  A.match(text(h), /^Severe storms Prepare · HAIL Thu 4 PM → 9 PM 3 of 4 models ▲/);
  A.match(h, /<details class="fold dash-why">/, "the reasons fold away under the row");
  A.match(h.replace(/<[^>]*>/g, ""), /^Severe storms Prepare · HAIL Thu 4 PM → 9 PM 3 of 4 models ▲/, "the parts are separated by spaces in the text itself (screen readers, copy), not only by markup");
  A.equal(D.summaryRow({ what: "Snow", state: "missing" }).replace(/<[^>]*>/g, ""), "Snow Not available");
  const miss = D.summaryRow({ what: "Severe storms", state: "missing" });
  A.equal(text(miss), "Severe storms Not available", "guidance missing: explicit, never blank and never quiet");
  A.match(miss, /data-state="missing"/);
  const out = D.summaryRow({ what: "Snow", state: "out", stateText: "n/a past the end of its run" });
  A.equal(text(out), "Snow n/a past the end of its run", "outside the data's range: the page's words for it");
  A.match(out, /data-state="out"/);
  A.equal(text(D.summaryRow({ what: "Snow", state: "out" })), "Snow Not available", "out of range with no words given: still explicit");
  A.equal(text(D.summaryRow({ what: "Snow" })), "Snow Not available", "no value at all: explicit, never an empty row (no all-clear by omission)");
  A.equal(text(D.summaryRow({ what: "Snow", value: "" })), "Snow Not available", "an empty value is not a value");
  A.equal(text(D.summaryRow({ what: "Snow", value: 0 })), "Snow 0", "zero is a value the page computed, shown as given");
}

/* ---------- D: sourceStrip: a row ends where its data ends; missing hours are never drawn as zero ---------- */
{
  const axis = { labels: ["12a", "6a", "12p", "6p"], now: 1 };
  const h = D.sourceStrip([
    { name: "HRRR", cells: [{ color: "var(--normal)", title: "Normal" }, { color: "var(--monitor)", title: "Monitor" }, null, { color: "var(--normal)" }] },
    { name: "RRFS", cells: [{ color: "var(--normal)" }, { color: "var(--normal)" }], endText: "hourly data ends here" },
    { name: "NBM", cells: [] },
  ], axis);
  A.match(h, /data-dash="strip"/);
  const rows = [...h.matchAll(/<div class="strip-row dash-srow"[^>]*data-source="([^"]+)"[^>]*>(.*?)<\/div><!--\/row-->/g)].map((m) => ({ name: m[1], cells: [...m[2].matchAll(/<span class="strip-cell([^"]*)"([^>]*)>/g)].map((c) => c[1].trim()) }));
  A.deepEqual(rows.map((r) => r.name), ["HRRR", "RRFS", "NBM"]);
  A.ok(rows.every((r) => r.cells.length === 4), "every row spans the whole axis");
  A.deepEqual(rows[0].cells, ["", "now", "dash-nd", ""], "a missing hour inside the run is hatched (no data), not blank and not zero");
  A.deepEqual(rows[1].cells, ["", "now", "dash-end", "dash-end"], "after a source's data ends: marked as ended, never drawn as zero");
  A.match(h, /data-source="RRFS"[^]*?title="hourly data ends here"/, "the end marker carries the page's words");
  A.deepEqual(rows[2].cells, ["dash-end", "dash-end now", "dash-end", "dash-end"], "a source with no data is ended from the start (the now marker still shows)");
  A.match(h, /data-source="NBM"[^]*?title="Not available"/, "with explicit words when none are given");
  A.doesNotMatch(h.match(/data-source="RRFS".*?<!--\/row-->/)[0], /var\(--normal\)"[^>]*class="strip-cell dash-end/, "ended cells carry no colour");
  A.match(D.sourceStrip([], axis), /Not available/, "no rows: explicit, never blank");
  // a label may be { text, day: true }: the first tick of a day, kept visible on phones (ws4, 8248928254)
  const dd = D.sourceStrip([{ name: "N", cells: [{ color: "#abc" }, { color: "#abc" }] }], { labels: ["7pm", { text: "Fri<", day: true }] });
  A.match(dd, /<span class="dash-tick">7pm<\/span><span class="dash-tick dash-day">Fri&lt;<\/span>/, "a day tick carries dash-day; its text is escaped; plain strings are unchanged");
  // axis.ndText: a short text printed inside every hatched no-data cell (ws4: so Winter needn't patch the HTML)
  const ndRows = [{ name: "N", cells: [{ color: "#abc", text: "S" }, null, { title: "t" }] }, { name: "H", cells: [null] }];
  const ndAx = { labels: ["a", "b", "c"], now: 1 };
  const nd = D.sourceStrip(ndRows, { ...ndAx, ndText: "—" });
  A.equal((nd.match(/class="strip-cell dash-nd[^"]*"[^>]*>—<\/span>/g) || []).length, 3, "every no-data cell prints ndText");
  A.doesNotMatch(nd, /dash-end[^"]*"[^>]*>—/, "ended cells stay empty");
  A.equal(nd, D.sourceStrip(ndRows, ndAx).replace(/(<span class="strip-cell dash-nd[^"]*"[^>]*>)<\/span>/g, "$1—</span>"), "same bytes as Winter's page-side replace, so swapping it changes nothing");
  A.match(D.sourceStrip(ndRows, { ...ndAx, ndText: "<x>" }), /dash-nd[^"]*"[^>]*>&lt;x&gt;<\/span>/, "ndText is escaped");
  A.doesNotMatch(D.sourceStrip(ndRows, ndAx), /dash-nd[^"]*"[^>]*>[^<]/, "without ndText the hatch stays empty (unchanged)");
  // a cell with no usable colour is no data (hatched), never an unfilled cell that reads as quiet (ws4, 8244456475)
  const odd = D.sourceStrip([{ name: "X", cells: [{ title: "t" }, { color: "" }, { color: "red;background-image:url(x)" }, { color: "#22c55e" }, { color: "var(--monitor)" }, { color: "#abc" }] }], { labels: ["a", "b", "c", "d", "e", "f"] });
  const oc = [...odd.matchAll(/<span class="strip-cell([^"]*)"([^>]*)>/g)].map((c) => [c[1].trim(), (c[2].match(/style="([^"]*)"/) || [])[1] || ""]);
  A.deepEqual(oc.map((c) => c[0]), ["dash-nd", "dash-nd", "dash-nd", "", "", ""], "no colour, an empty colour or an unsafe colour: hatched as no data");
  A.deepEqual(oc.map((c) => c[1]), ["", "", "", "background:#22c55e", "background:var(--monitor)", "background:#abc"], "only #hex or var(--…) reaches the style attribute");
  A.doesNotMatch(odd, /url\(|red;/, "an unsafe colour never reaches the markup");
  // a visible short code in a cell (S, R, FZRA, PL), escaped, so a type reads without colour or hover (ws5, 8244480912)
  const tx = D.sourceStrip([{ name: "HRRR", cells: [{ color: "var(--snow)", text: "S", title: "Snow" }, { colors: ["var(--snow)", "#ff00aa"], text: "S/FZRA" }, { colors: ["#fff", "url(x)"], text: "x" }, { colors: ["#fff"], text: "y" }, { color: "#abc", text: "<b>" }] }], { labels: ["a", "b", "c", "d", "e"] });
  const tc = [...tx.matchAll(/<span class="strip-cell([^"]*)"([^>]*)>([^<]*)<\/span>/g)].map((c) => ({ cls: c[1].trim(), style: (c[2].match(/style="([^"]*)"/) || [])[1] || "", text: c[3] }));
  A.deepEqual(tc[0], { cls: "dash-tx", style: "background:var(--snow)", text: "S" }, "a cell's text is shown in the cell");
  A.equal(tc[1].text, "S/FZRA");
  A.equal(tc[1].style, "background:linear-gradient(90deg, var(--snow) 0 50%, #ff00aa 50% 100%)", "two types: a split cell, two halves with a hard edge, each colour checked");
  A.deepEqual([tc[2].cls, tc[2].style, tc[2].text], ["dash-nd", "", ""], "a split with an unsafe colour: no data, and its text is not shown as if it were");
  A.deepEqual([tc[3].cls, tc[3].style], ["dash-nd", ""], "colors must be exactly two");
  A.equal(tc[4].text, "&lt;b&gt;", "cell text is escaped");
  A.doesNotMatch(D.sourceStrip([{ name: "N", cells: [{ color: "#abc" }] }], { labels: ["a"] }), /dash-tx/, "no text: no text class");
  // with text in its cells the strip keeps room for the codes and scrolls in its own box on a phone, never clipping them
  A.match(tx, /<div class="dash-strip strip-scroll dash-wide" data-dash="strip" tabindex="0"><div class="strip dash-sgrid" style="min-width:234px">/, "text cells: a minimum width (64 px names + 34 px a column), scrollable and keyboard-focusable");
  A.match(D.sourceStrip([{ name: "N", cells: [{ color: "#abc" }] }], { labels: ["a"] }), /<div class="dash-strip strip-scroll" data-dash="strip"><div class="strip dash-sgrid">/, "colour-only strips still fit the screen");
  // the scrolling box is a named region only when the page names it (ws4, 8245696108); no default word, no bare region
  const named = D.sourceStrip([{ name: "HRRR", cells: [{ color: "#abc", text: "S" }] }], { labels: ["a"], label: "Precipitation type <by source>" });
  A.match(named, /<div class="dash-strip strip-scroll dash-wide" data-dash="strip" tabindex="0" role="region" aria-label="Precipitation type &lt;by source&gt;">/, "axis.label: role=region and the page's own aria-label, escaped");
  A.doesNotMatch(tx, /role=|aria-label/, "no label: neither role nor aria-label");
  A.doesNotMatch(D.sourceStrip([{ name: "N", cells: [{ color: "#abc" }] }], { labels: ["a"], label: "x" }), /role=|aria-label/, "a strip that does not scroll is not made a region");
}

/* ---------- E: detailsSection: collapsed on phones, open on wide screens ---------- */
{
  const h = D.detailsSection("Sources & methods", "<p>body</p>");
  A.match(h, /^<details class="fold dash-details" data-dash="details" data-phone-collapsed="1"><summary>/);
  A.match(text(h), /^Sources & methods body$/);
  A.match(D.detailsSection("Day by day", "<p>x</p>", { collapsedOnPhone: false }), /data-phone-collapsed="0" open/);
  // applyDetails opens the phone-collapsed sections on wide screens only
  const mk = () => { const els = [{ open: false, dataset: { phoneCollapsed: "1" } }, { open: true, dataset: { phoneCollapsed: "0" } }]; return { els, root: { querySelectorAll: () => els } }; };
  let t = mk(); D.applyDetails(t.root, { matchMedia: () => ({ matches: true }) });
  A.deepEqual(t.els.map((e) => e.open), [true, true], "wide screen: open");
  t = mk(); D.applyDetails(t.root, { matchMedia: () => ({ matches: false }) });
  A.deepEqual(t.els.map((e) => e.open), [false, true], "phone: collapsed (the always-open one stays open)");
  A.match(D.detailsSection("", ""), /Not available/, "an empty section says so");
}

/* ---------- pure render ---------- */
{
  const src = fs.readFileSync(path.join(root, "assets/dash-ui.js"), "utf8");
  A.doesNotMatch(src, /fetch\(|XMLHttpRequest|open-meteo|localStorage/i, "no requests and no storage: render only");
  A.doesNotMatch(src, /OpsCore|\.severe\.|SevereDaily|NbmThunder/, "no science in the shared pieces: the pages pass in values they already compute");
}

console.log("ok - dash-ui: freshnessChips, officialCard, summaryRow, sourceStrip, detailsSection (existing strings only; explicit missing/out-of-range states; official kept apart)");
