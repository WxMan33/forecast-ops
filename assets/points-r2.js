/* Point files from R2 (shadow delivery), with automatic fallback to today's GitHub copies.

   Layout (tools/points-r2-plan.py, ws2's keep/runs design):
     <base>data/keep/points/<file>/latest.json    pointer, no-cache: {file, cycle, key, sha256, bytes, written, lastGood:{key, sha256}}
     <base>data/runs/points/<file>/<cycle>.json   immutable file the pointer names
     <base>data/keep/points/<file>/last-good-{a,b}.json  newest checked copy (two slots, the pointer names the live one),
                                                 read when the runs/ file is missing or damaged

   Order: R2 newest -> R2 last-good -> each fallback URL (github.io, then raw.githubusercontent.com). A pointer the sync
   hasn't rewritten for staleHours means the sync has stopped, so the GitHub copy is tried first and R2's kept only if
   every fallback fails. Every file is checked against the pointer's SHA-256 and byte count before use.
   Never throws on one bad source; throws only when every source failed (with each reason). */
(function (root) {
  "use strict";
  const GH = ["https://wxman33.github.io/forecast-ops/feeds/points/", "https://raw.githubusercontent.com/WxMan33/forecast-ops/main/feeds/points/"];
  const FILE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

  function fallbacks(file) { return GH.map((b) => `${b}${file}.json`); }

  /* a key the pointer may name: relative, inside this file's own runs/ folder or its last-good copy, nothing else */
  function safeKey(key, file, kind) {
    if (typeof key !== "string" || /\.\.|\/\/|^\/|[?#\\]/.test(key)) return false;
    return kind === "run" ? new RegExp(`^data/runs/points/${file}/\\d{8}T\\d{4}Z\\.json$`).test(key) : new RegExp(`^data/keep/points/${file}/last-good-[ab]\\.json$`).test(key);
  }

  async function hex(buf) {
    const c = root.crypto && root.crypto.subtle;
    if (!c) return null;   // not a secure context: only the byte count is checked
    return Array.from(new Uint8Array(await c.digest("SHA-256", buf)), (b) => b.toString(16).padStart(2, "0")).join("");
  }

  async function get(fetchFn, url, timeoutMs, init) {
    const ac = typeof AbortController === "function" ? new AbortController() : null;
    const t = ac ? setTimeout(() => ac.abort(), timeoutMs) : null;
    try {
      const r = await fetchFn(url, { ...(init || {}), ...(ac ? { signal: ac.signal } : {}) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.arrayBuffer();
    } catch (e) {
      throw new Error(e && e.name === "AbortError" ? `timed out after ${timeoutMs} ms` : (e && e.message) || String(e));
    } finally { if (t) clearTimeout(t); }
  }

  const text = (buf) => new TextDecoder().decode(buf);

  async function checked(fetchFn, url, want, timeoutMs) {
    const buf = await get(fetchFn, url, timeoutMs);
    if (want.bytes != null && buf.byteLength !== want.bytes) throw new Error(`size ${buf.byteLength}, pointer says ${want.bytes}`);
    const h = await hex(buf);
    if (h && h !== want.sha256) throw new Error("SHA-256 doesn't match the pointer");
    const doc = JSON.parse(text(buf));
    if (want.cycle && doc.cycle !== want.cycle) throw new Error(`cycle ${doc.cycle}, pointer says ${want.cycle}`);
    return doc;
  }

  async function load(file, opts = {}) {
    if (!FILE.test(String(file))) throw new Error(`not a point file id: ${file}`);
    const fetchFn = opts.fetch || (root.fetch && root.fetch.bind(root));
    const now = opts.now != null ? opts.now : Date.now();
    const staleH = opts.staleHours != null ? opts.staleHours : 9;   // the sync runs at least every 3 h: three missed runs
    const timeoutMs = opts.timeoutMs || 8000;
    const fb = opts.fallbacks || fallbacks(file);
    const notes = [];
    let base = opts.base || "";
    if (base && !base.endsWith("/")) base += "/";
    const done = (doc, source, url) => ({ doc, source, url, cycle: doc.cycle,
      ageH: Math.round((now - Date.parse(doc.cycle)) / 36e5 * 10) / 10, notes });

    let r2 = null;   // R2's result, held back when its pointer is stale
    if (base) {
      try {
        const ptr = JSON.parse(text(await get(fetchFn, `${base}data/keep/points/${file}/latest.json`, timeoutMs, { cache: "no-store" })));
        if (ptr.file !== file || !safeKey(ptr.key, file, "run") || !ptr.lastGood || !safeKey(ptr.lastGood.key, file, "keep"))
          throw new Error("pointer names keys outside this file's folders");
        const written = Date.parse(ptr.written);
        const stale = !(written > 0) || now - written > staleH * 36e5;
        if (stale) notes.push(`R2 pointer is stale (last written ${ptr.written || "never"})`);
        try {
          r2 = done(await checked(fetchFn, base + ptr.key, ptr, timeoutMs), "r2", base + ptr.key);
        } catch (e) {
          notes.push(`R2 file ${ptr.key}: ${e.message}`);
          const lg = { ...ptr.lastGood, bytes: null };
          try { r2 = done(await checked(fetchFn, base + lg.key, lg, timeoutMs), "r2-last-good", base + lg.key); }
          catch (e2) { notes.push(`R2 last-good: ${e2.message}`); }
        }
        if (r2 && !stale) return r2;
      } catch (e) { notes.push(`R2 pointer: ${e.message}`); }
    }
    for (const url of fb) {
      try {
        const doc = JSON.parse(text(await get(fetchFn, url, timeoutMs)));
        if (!doc || !doc.cycle || !Array.isArray(doc.points)) throw new Error("not a point feed");
        return done(doc, "fallback", url);
      } catch (e) { notes.push(`${url}: ${e.message}`); }
    }
    if (r2) { r2.source += "-stale"; return r2; }
    throw new Error(`No source for ${file}: ${notes.join("; ")}`);
  }

  const api = { load, fallbacks, safeKey };
  if (typeof module === "object" && module.exports) module.exports = api; else root.PointsR2 = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
