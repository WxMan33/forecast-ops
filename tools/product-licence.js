#!/usr/bin/env node
/* The product licence table, generated from ws11's licence register (heads-up#84 Q-15). Never edited by hand.
   Source of truth: tools/licence/register.json, product_hosts (ws11), read directly. This script turns it into
   docs/product-licence.md and gives tools/product-hosts-check.js the same rows, so the table, the check and the register
   can't drift apart: a register change on main fails the check until the table is regenerated.
     node tools/product-licence.js            rewrite docs/product-licence.md from tools/licence/register.json
   Keys: a register path ending in "/" matches as a prefix; any other path matches that exact pathname (the query is
   ignored); a listed host with no path of its own in the entry is the whole host. Where several entries give one key the
   strictest verdict wins (REJECT > HOLD > CLEAR), so a split this check can't see (by station id, by caller) is held.
   Entries whose id starts "api-" cover our own server or API only: they apply to proxy upstreams, never to page requests.
   PERSONAL (below) is not a register verdict: hosts used only by Brad's own ?data=personal view, off the commercial path.
   Personal-only is a constraint of its own, beside the verdict: every host of a PERSONAL entry, and of a register entry whose
   scope or split_by says personal profile only / never the commercial profile, may not be contacted in the default or
   commercial view at all, whatever key or verdict a longer path gives (a HOLD path key never turns that into "reported"). */
'use strict';
const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '..');
const REGISTER = path.join(root, 'tools/licence/register.json'), TABLE = path.join(root, 'docs/product-licence.md');
const PERSONAL = [
  { id: 'personal-open-meteo', hosts: ['api.open-meteo.com', 'ensemble-api.open-meteo.com'], scope: 'Open-Meteo models and ensembles', used_by: ['?data=personal only'],
    conditions: ['Off the commercial path (docs/commercial-data.md); the data-profile checks keep it out of the default and commercial views.'] },
  { id: 'personal-nominatim', hosts: ['nominatim.openstreetmap.org'], scope: 'public place search', used_by: ['venue search, ?data=personal only'],
    conditions: ['The register\'s product_hosts note: used on the personal profile only, not on the commercial path.'] },
];
const RANK = { CLEAR: 0, PERSONAL: 1, HOLD: 2, REJECT: 3 };
const VERDICTS = ['CLEAR', 'HOLD', 'REJECT'];
/* a register P verdict: anything absent or not exactly CLEAR, HOLD or REJECT (a typo such as "Reject" or "PENDING") is
   HOLD, so a register mistake fails closed; the check also fails on any such entry, a missing P included (badVerdicts) */
const pVerdict = (e) => { const v = (e.verdict || {}).P; return VERDICTS.includes(v) ? v : 'HOLD'; };
const badVerdicts = (reg) => (reg.product_hosts || []).filter((e) => !VERDICTS.includes((e.verdict || {}).P)).map((e) => `${e.id}: ${e.verdict && 'P' in e.verdict ? JSON.stringify(e.verdict.P) : 'no P verdict'}`);
/* register entry -> keys */
function keysOf(e) {
  const paths = (e.paths || []).map((p) => p.replace(/^https?:\/\//, '')), out = [];
  for (const h of e.hosts || []) {
    if (h.includes('/')) { out.push(h.replace(/\/?$/, '/')); continue; }              // a host given with an owner path
    const own = paths.filter((p) => p.split('/')[0] === h);
    if (own.length) out.push(...own); else out.push(h);
  }
  return [...new Set(out)];
}
/* a register path whose host is not one of its entry's hosts would be dropped by keysOf without a word: name it, so the check
   fails loudly instead (ws13, Q-20) */
const strayPaths = (reg) => (reg.product_hosts || []).flatMap((e) => (e.paths || []).filter((p) => !(e.hosts || []).includes(p.replace(/^https?:\/\//, '').split('/')[0])).map((p) => `${e.id}: ${p}`));
function load(file = REGISTER) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
/* personal-only, from the register's own words (scope, split_by) */
const personalOnly = (e) => e.personal_only === true || /personal[- ](profile|view)[- ]only|never[- ](in[- ]|on[- ])?the[- ]commercial[- ](profile|path|view)/i.test(`${e.scope || ''} ${e.split_by || ''}`);
const hostOf = (k) => k.split('/')[0];
/* browser-only, from the register's own words (scope, split_by, conditions) or a "browser_only": true flag: the entry covers
   the customer's browser calling the host, never our server or API, so it gives no proxy verdict (ws13) */
const browserOnly = (e) => e.browser_only === true || /in the browser only|browser calls the host directly|never through (the |our )?api|no proxying/i.test(`${e.scope || ''} ${e.split_by || ''} ${(e.conditions || []).join(' ')}`);
function personalHosts(reg, extra = PERSONAL) {
  return new Set([...extra, ...(reg.product_hosts || []).filter(personalOnly)].flatMap((e) => keysOf(e).map(hostOf)));
}
/* one row per key: the entries that give it, and the verdict for page requests and for proxy upstreams */
function rowsOf(snap, extra = PERSONAL) {
  const by = new Map();
  const add = (k, e, verdict, kind) => { if (!by.has(k)) by.set(k, { key: k, entries: [] }); by.get(k).entries.push({ id: e.id, verdict, kind, browserOnly: kind === 'page' && browserOnly(e), scope: e.scope, split_by: e.split_by, used_by: e.used_by || [], conditions: e.conditions || [], terms: e.terms || '' }); };
  for (const e of snap.product_hosts) for (const k of keysOf(e)) add(k, e, pVerdict(e), /^api-/.test(e.id) ? 'api' : 'page');
  for (const e of extra) for (const k of keysOf(e)) add(k, e, 'PERSONAL', 'page');
  const worst = (es) => es.reduce((a, x) => ((RANK[x.verdict] ?? RANK.HOLD) > RANK[a] ? (x.verdict in RANK ? x.verdict : 'HOLD') : a), 'CLEAR');
  const pers = personalHosts(snap, extra);
  return [...by.values()].map((r) => ({ ...r, personalOnly: pers.has(hostOf(r.key)), page: r.entries.some((x) => x.kind === 'page') ? worst(r.entries.filter((x) => x.kind === 'page')) : null, proxy: r.entries.some((x) => !x.browserOnly) ? worst(r.entries.filter((x) => !x.browserOnly)) : null }))
    .sort((a, b) => a.key.localeCompare(b.key));
}
/* request -> row: the longest key that matches; a key ending "/" is a prefix, another key with a path is that exact path,
   a key with no path is the whole host. Hosts compare exactly. */
function matcher(rows) {
  const ks = rows.map((r) => { const i = r.key.indexOf('/'); return { r, host: i < 0 ? r.key : r.key.slice(0, i), p: i < 0 ? '' : r.key.slice(i) }; })
    .sort((a, b) => b.host.length + b.p.length - (a.host.length + a.p.length));
  return (u) => { const x = ks.find((k) => k.host === u.hostname && (!k.p || (k.p.endsWith('/') ? u.pathname.startsWith(k.p) : u.pathname === k.p))); return x ? x.r : null; };
}
/* the same match for a customer's browser: rows with no page verdict (only api-* entries) do not exist there, so a shorter
   key with a page verdict is used instead */
const pageMatcher = (rows) => matcher(rows.filter((r) => r.page));
/* a proxy upstream is allowed when its row has a proxy verdict (from its entries that are not browser-only, api-* included)
   that is not REJECT or PERSONAL, and its host is not personal-only */
const proxyAllowed = (r) => !!r && !!r.proxy && !['REJECT', 'PERSONAL'].includes(r.proxy) && !r.personalOnly;
/* a proxy's address in its source is a base: the proxy adds a path at runtime, so it can reach every key under that base, at a
   path-segment boundary (https://h.test/rad reaches h.test/rad/ and h.test/rad/x, not h.test/radar/). The base is allowed only
   if its own row and every row under it are; worst is the strictest proxy verdict among them, for HOLD reporting (ws13, Q-20) */
function proxyReach(rows, match, u) {
  const base = u.hostname + u.pathname, row = match(u);
  const under = rows.filter((r) => r !== row && hostOf(r.key) === u.hostname && (u.pathname.endsWith('/') ? r.key.startsWith(base) && r.key !== base : r.key.startsWith(base + '/')));
  const all = [row, ...under], worst = all.some((r) => !r || !r.proxy) ? null : all.map((r) => r.proxy).sort((a, b) => RANK[b] - RANK[a])[0];
  return { row, under, allowed: all.every(proxyAllowed), worst };
}
/* a page request in the default or commercial view: the reason it fails, or null */
const commercialViolation = (u, pageRow, pers) => { const r = pageRow(u);
  if (pers.has(u.hostname)) return 'personal-only host'; if (r && r.page === 'PERSONAL') return 'PERSONAL row'; return null; };
const esc = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
function render(snap) {
  const rows = rowsOf(snap), n = (v) => rows.filter((r) => (r.page || r.proxy) === v).length;
  const L = [
    '# Product licence table: every outside host the customer pages and proxies contact', '',
    '**Generated from ws11\'s licence register; do not edit by hand.** Run `node tools/product-licence.js` after any change to',
    '`tools/licence/register.json`, in the same PR. `tools/product-hosts-check.js` fails if this file',
    'differs from what the register generates, and fails on any host a customer page or proxy contacts that has no row here.', '',
    `Register **${snap.revision}** (${snap.updated}): \`tools/licence/register.json\`, product_hosts (${(snap.product_hosts || []).length} entries).`, '',
    '**P verdicts:** CLEAR (cleared for the product, with its conditions); HOLD (not cleared: the check reports it by page and does',
    'not fail); REJECT (never contacted: the check fails); PERSONAL (Brad\'s own `?data=personal` view only, not a register verdict:',
    'the check fails if the default or commercial view contacts it). **Page** is the verdict for a customer\'s browser; **Proxy** the',
    'verdict for our server functions (entries `api-*` count only there; an entry whose wording says browser only gives none, so a',
    'row with only such entries reads n/a and no proxy may call it). One key with several entries takes the strictest.', '',
    '**Offline crawl:** every outside request is answered 503, so requests that a real answer would trigger next are not seen here.', '',
    '**Unlisted paths fail.** A request whose host or path matches no key here fails the check; the register itself treats an',
    'uncovered path as HOLD. The check is stricter on purpose (ws11): a new host or directory needs a register entry before it',
    'can ship on a customer page.', '',
    '**Personal only** (marked in the Page column): a host used only by `?data=personal`, from a PERSONAL marker or a register entry',
    'whose scope says so. Any request to that host from the default or commercial view fails, whatever its path or verdict.', '',
    `${rows.length} keys: ${n('CLEAR')} CLEAR, ${n('HOLD')} HOLD, ${n('REJECT')} REJECT, ${n('PERSONAL')} PERSONAL (by page verdict, else proxy).`, '',
    '| Key | Page | Proxy | Register entries | Used by | Conditions |', '|---|---|---|---|---|---|',
    ...rows.map((r) => `| \`${r.key}\` | ${r.page || 'n/a'}${r.personalOnly ? ' (personal only)' : ''} | ${r.proxy || 'n/a (browser only)'} | ${r.entries.map((e) => `${e.id} (${e.verdict}${e.split_by ? '; split by ' + e.split_by : ''})`).map(esc).join('; ')} | ${esc([...new Set(r.entries.flatMap((e) => e.used_by))].join(', '))} | ${esc([...new Set(r.entries.flatMap((e) => e.conditions))].join(' '))} |`),
    '', `Register note: ${esc(snap.product_hosts_note || '')}`, ''];
  return L.join('\n');
}
module.exports = { strayPaths, proxyReach, browserOnly, VERDICTS, pVerdict, badVerdicts, load, rowsOf, matcher, pageMatcher, proxyAllowed, commercialViolation, personalOnly, personalHosts, render, keysOf, REGISTER, TABLE, PERSONAL };
if (require.main === module) { fs.writeFileSync(TABLE, render(load())); console.log('wrote ' + path.relative(root, TABLE)); }
