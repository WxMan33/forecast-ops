/* Pages load the site's fonts from assets/fonts, never from Google Fonts, and every font file a stylesheet names exists. */
const assert = require("assert"), fs = require("fs"), path = require("path");
const root = path.join(__dirname, ".."), fontDir = path.join(root, "assets", "fonts");
const pages = [...fs.readdirSync(root).filter((f) => f.endsWith(".html")), "docs/beta/event-sample.html"];
let n = 0;
for (const p of pages) {
  const s = fs.readFileSync(path.join(root, p), "utf8");
  assert.ok(!/fonts\.(googleapis|gstatic)\.com/.test(s), `${p}: no Google Fonts request`); n++;
}
for (const css of fs.readdirSync(fontDir).filter((f) => f.endsWith(".css"))) {
  const s = fs.readFileSync(path.join(fontDir, css), "utf8"), urls = [...s.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1]);
  assert.ok(urls.length > 0, `${css}: names font files`);
  urls.forEach((u) => { assert.ok(!/^https?:/.test(u) && fs.existsSync(path.join(fontDir, u)), `${css}: ${u} is a local file`); n++; });
}
["OFL-Archivo.txt", "OFL-ArchivoBlack.txt"].forEach((f) => { assert.ok(/SIL Open Font License, Version 1\.1/.test(fs.readFileSync(path.join(fontDir, f), "utf8")), `${f}: licence present`); n++; });
console.log(`ok - ${n} self-hosted font checks passed`);
