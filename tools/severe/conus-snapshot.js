/* PROTOTYPE (offline; not wired into any page). CONUS feed snapshot loading pinned to one immutable commit.

   Problem (heads-up#76 7416788401): the viewer reads index.json, the display manifest, case payloads and contours
   from the BRANCH raw URL. raw.githubusercontent.com caches each path separately (max-age=300), so during a publish
   a reader can mix generations: a new index with an old manifest, or an old index that names a case file the new
   commit deleted (publish commit 952e6bf4 deletes the Dec 3 files in the same commit that advances the index).

   Approach: resolve the branch to a commit SHA ONCE per refresh, then read every file from
   raw.githubusercontent.com/<owner>/<repo>/<sha>/<path> (immutable content), verify identity, hashes and times, and
   only then replace the displayed snapshot, all at once. On any failure the previous snapshot is kept and
   labelled as retained; nothing partial is ever shown.

   Ref resolution: GET https://api.github.com/repos/<owner>/<repo>/commits/<branch> with
   Accept: application/vnd.github.sha. Body is the 40-hex SHA; CORS '*'; a simple request (no preflight);
   Cache-Control private, max-age=60; unauthenticated limit 60 requests/hour per client IP. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SevereConusSnapshot = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const HEX40 = /^[0-9a-f]{40}$/, HEX64 = /^[0-9a-f]{64}$/;
  const DUE_MS = (24 + 19.25) * 3600e3; // next daily run due 19:15Z the day after init (same rule as the live viewer)

  const fail = (code, msg) => Object.assign(new Error(msg), {code});

  function urls(cfg) {
    const api = `https://api.github.com/repos/${cfg.owner}/${cfg.repo}/commits/${encodeURIComponent(cfg.branch)}`;
    return {
      ref: api,
      pointer: `https://raw.githubusercontent.com/${cfg.owner}/${cfg.repo}/${cfg.branch}/${cfg.pointerPath || 'assets/severe-conus/latest-ref.json'}`,
      file: (sha, path) => `https://raw.githubusercontent.com/${cfg.owner}/${cfg.repo}/${sha}/${path}`,
    };
  }

  /* env: {get(url, headers) -> Promise<{status, bytes: Uint8Array, headers?: {lower-case name: value}}>,
          sha256(bytes) -> Promise<hex>, now() -> ms}
     A ref body is accepted only if it is at most 64 bytes and, trimmed, exactly 40 lower-case hex digits. Anything
     else (HTML error page, JSON because the Accept header was dropped, truncated, upper-case, trailing text) is
     rejected as ref_invalid and nothing is fetched. */
  async function resolveRef(cfg, env) {
    if (cfg.refSource === 'pointer') return resolvePointer(cfg, env);
    const r = await env.get(urls(cfg).ref, {Accept: 'application/vnd.github.sha'});
    if (r.status === 403 || r.status === 429)
      throw Object.assign(fail('ref_rate_limited', `ref lookup refused (HTTP ${r.status})`), {retryAt: retryDeadline(r.headers, env.now())});
    if (r.status !== 200) throw fail('ref_failed', `ref lookup failed (HTTP ${r.status})`);
    if (!r.bytes || r.bytes.length > 64) throw fail('ref_invalid', 'ref lookup did not return a commit SHA');
    const sha = new TextDecoder().decode(r.bytes).trim();
    if (!HEX40.test(sha)) throw fail('ref_invalid', 'ref lookup did not return a commit SHA');
    return {sha, expect: null};
  }

  /* PROPOSED published pointer (writer prototype: tools/severe/conus-pointer-publish.js; not active). The writer
     stages each candidate generation on its own tag (never on the feed branch), reads it back pinned, and only then
     commits to the feed branch the validated files plus ONE pointer file naming the staged commit F:
       {"schema": "severe-conus-pointer/2", "feed_commit": F, "cycle": <current case model_init_time or null>,
        "revision": <producer revision, integer >= 0>, "built_at": <index.built_at>, "index_sha256": <sha256>}
     The pointer is read from the BRANCH raw URL (one file, so it cannot be internally mixed); everything else is
     read pinned at F, and loadAt() requires index.json at F to match every field the pointer states. A pointer that
     lags names an older complete generation; any malformed pointer is rejected. */
  async function resolvePointer(cfg, env) {
    const r = await env.get(urls(cfg).pointer, {});
    if (r.status === 403 || r.status === 429)
      throw Object.assign(fail('ref_rate_limited', `pointer refused (HTTP ${r.status})`), {retryAt: retryDeadline(r.headers, env.now())});
    if (r.status !== 200) throw fail('ref_failed', `pointer unavailable (HTTP ${r.status})`);
    if (!r.bytes || r.bytes.length > 1024) throw fail('ref_invalid', 'pointer is not a valid pointer file');
    let j;
    try { j = JSON.parse(new TextDecoder().decode(r.bytes)); } catch (e) { j = null; }
    const keys = j && typeof j === 'object' && !Array.isArray(j) ? Object.keys(j).sort().join() : '';
    if (keys !== 'built_at,cycle,feed_commit,index_sha256,revision,schema' || j.schema !== 'severe-conus-pointer/2'
        || !HEX40.test(j.feed_commit) || !HEX64.test(j.index_sha256) || !Number.isFinite(isoMs(j.built_at))
        || !(j.cycle === null || Number.isFinite(isoMs(j.cycle))) || !Number.isSafeInteger(j.revision) || j.revision < 0)
      throw fail('ref_invalid', 'pointer is not a valid pointer file');
    return {sha: j.feed_commit, expect: {built_at: j.built_at, index_sha256: j.index_sha256, cycle: j.cycle, revision: j.revision}};
  }

  /* Server retry deadline (epoch ms) from a 403/429, or null. Retry-After may be delta-seconds or an HTTP-date;
     X-RateLimit-Reset is epoch seconds. When both give a usable future time the LATER one wins. Unparseable,
     negative, past or NON-FINITE (after conversion) values are ignored. Every other deadline is honoured IN FULL,
     however far ahead: the deadline is kept separate from timer length (timers are capped and re-arm), so a valid
     deadline is never retried early. A page reload starts with no deadline. */
  function retryDeadline(h, now) {
    h = h || {};
    const out = [];
    const ra = typeof h['retry-after'] === 'string' ? h['retry-after'].trim() : '';
    if (/^\d{1,9}$/.test(ra)) out.push(now + Number(ra) * 1e3);
    else if (ra && /[a-z]/i.test(ra)) { const t = Date.parse(ra); if (Number.isFinite(t)) out.push(t); }
    const rs = typeof h['x-ratelimit-reset'] === 'string' ? h['x-ratelimit-reset'].trim() : '';
    if (/^\d{1,12}$/.test(rs)) out.push(Number(rs) * 1e3);
    const future = out.filter(t => Number.isFinite(t) && t > now);
    return future.length ? Math.max(...future) : null;
  }

  /* Generation metadata: index.built_at must be an ISO 8601 date-time WITH an explicit offset; anything else
     (missing, not a string, no offset, unparseable) makes the whole candidate invalid. */
  const builtAt = ix => isoMs(ix && ix.built_at);

  /* Generation identity: forecast CYCLE first (the current case's model_init_time; null for a feed with no saved
     forecast), then the producer's explicit REVISION within that cycle (index.revision, a non-negative integer;
     absent = 0). built_at is validated but never orders generations: a late run of an older cycle can carry a later
     built_at. A feed with a cycle is newer than one without. Equal cycle AND equal revision is 'conflict', even with
     identical index bytes (the index does not cover manifest or contours). */
  const genKey = s => ({cycle: s.current ? isoMs(s.current.model_init_time) : -Infinity, revision: s.index.revision || 0});
  function compareGeneration(cand, inst) {
    if (!inst) return 'newer';
    const a = genKey(cand), b = genKey(inst);
    if (a.cycle !== b.cycle) return a.cycle > b.cycle ? 'newer' : 'older';
    return a.revision > b.revision ? 'newer' : a.revision < b.revision ? 'older' : 'conflict';
  }

  async function getFile(cfg, env, sha, path, want) {
    const r = await env.get(urls(cfg).file(sha, path), {});
    if (r.status === 404) throw fail('missing', `${path} is missing at ${sha.slice(0, 8)}`);
    if (r.status !== 200) throw fail('fetch_failed', `${path}: HTTP ${r.status}`);
    if (want !== undefined && want !== null) {
      if (!HEX64.test(want || '')) throw fail('no_checksum', `${path} has no published checksum`);
      if (await env.sha256(r.bytes) !== want) throw fail('hash_mismatch', `${path} does not match its checksum`);
    }
    let obj;
    try { obj = JSON.parse(new TextDecoder().decode(r.bytes)); }
    catch (e) { throw fail('invalid', `${path} is not JSON`); }
    return want === null ? [obj, await env.sha256(r.bytes)] : obj;
  }

  /* Strict ISO 8601 date-time with an explicit offset. Rejects what Date.parse would normalise or guess:
     impossible calendar dates (2026-02-30), hour 24, minute/second 60, offsets beyond ±14:00, no offset. */
  const ISO = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)(?::(\d\d)(\.\d+)?)?(Z|([+-])(\d\d):(\d\d))$/;
  function isoMs(v) {
    const m = typeof v === 'string' && ISO.exec(v);
    if (!m) return NaN;
    const [y, mo, d, h, mi, se] = [m[1], m[2], m[3], m[4], m[5], m[6] || '0'].map(Number);
    if (mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate() || h > 23 || mi > 59 || se > 59) return NaN;
    if (m[8] !== 'Z' && (Number(m[10]) > 14 || Number(m[11]) > 59 || (Number(m[10]) === 14 && Number(m[11]) > 0))) return NaN;
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : NaN;
  }

  const times = c => {
    const t = [c && c.model_init_time, c && c.valid_start, c && c.valid_end].map(isoMs);
    return t.every(Number.isFinite) && t[0] < t[1] && t[1] < t[2] ? t : null;
  };

  /* Build a complete candidate snapshot from ONE commit, or throw. Nothing is returned half-built. */
  async function loadAt(cfg, env, sha, expect) {
    const base = cfg.path || 'assets/severe-conus/', disp = cfg.displayPath || 'assets/severe-conus-display/';
    const [index, indexSha] = await getFile(cfg, env, sha, base + 'index.json', null);
    if (index.schema_version !== 1 || index.status !== 'research_preview' || index.operational_forecast_eligible !== false
        || !Array.isArray(index.cases) || !index.cases.length || !index.grid) throw fail('invalid', 'unsupported index');
    if (!Number.isFinite(builtAt(index))) throw fail('invalid', 'index has no valid built_at (ISO 8601 with offset)');
    if ('revision' in index && !(Number.isSafeInteger(index.revision) && index.revision >= 0)) throw fail('invalid', 'index revision is not a non-negative integer');
    if (expect && (indexSha !== expect.index_sha256 || index.built_at !== expect.built_at || (index.revision || 0) !== expect.revision))
      throw fail('pointer_mismatch', `index at ${sha.slice(0, 8)} is not the one the pointer names`);
    for (const c of index.cases) if (!times(c)) throw fail('invalid', `case ${c && c.id} has bad times`);
    const grid = await getFile(cfg, env, sha, base + index.grid.file, index.grid.sha256);
    const manifest = await getFile(cfg, env, sha, disp + 'manifest.json');
    const current = index.cases.find(c => c.kind === 'current') || null;
    let payload = null, contours = null;
    if (current) {
      payload = await getFile(cfg, env, sha, base + current.file, current.sha256);
      const t = times(current), p = times(payload);
      if (payload.id !== current.id || Number(payload.day) !== 2) throw fail('identity', 'case payload identity mismatch');
      if (!p || p.some((v, i) => v !== t[i])) throw fail('identity', 'case payload times differ from index');
      const e = manifest.cases && manifest.cases[current.id];
      if (!e) throw fail('missing', `no contours listed for ${current.id}`);
      if (e.case_sha256 !== current.sha256) throw fail('hash_mismatch', 'display manifest names a different case payload');
      contours = await getFile(cfg, env, sha, disp + e.file, e.sha256);
      if (contours.case_id !== current.id || contours.case_sha256 !== current.sha256) throw fail('identity', 'contours belong to another case');
    }
    if (expect && ((current ? current.model_init_time : null) !== expect.cycle))
      throw fail('pointer_mismatch', `cycle at ${sha.slice(0, 8)} is not the one the pointer names`);
    return {ref: sha, index, index_sha256: indexSha, grid, manifest, current, payload, contours, loaded_at: env.now()};
  }

  /* One refresh. Returns {snapshot, outcome, reason, requests}. `prev` is the snapshot on screen (or null).
     outcome: 'replaced' | 'unchanged' | 'retained' (refresh failed, prev kept) | 'none' (failed, nothing to show). */
  async function refresh(cfg, env, prev, skip) {
    let requests = 0;
    const counted = {...env, get: (u, h) => { requests++; return env.get(u, h); }};
    try {
      const {sha, expect} = await resolveRef(cfg, counted);
      if (prev && prev.ref === sha) {
        // Same SHA fast path still checks what the pointer claims about it: a pointer whose hash or built_at no longer
        // matches the installed index is reported, and the installed snapshot is kept untouched.
        if (expect && (expect.index_sha256 !== prev.index_sha256 || expect.built_at !== prev.index.built_at
            || expect.revision !== (prev.index.revision || 0) || expect.cycle !== (prev.current ? prev.current.model_init_time : null)))
          throw fail('pointer_mismatch', `pointer describes ${sha.slice(0, 8)} differently from the installed index`);
        return {snapshot: prev, outcome: 'unchanged', reason: null, requests};
      }
      if (skip && skip.has(sha)) return {snapshot: prev || null, outcome: 'skipped', ref: sha, reason: null, requests};
      const next = await loadAt(cfg, counted, sha, expect);
      return {snapshot: next, outcome: 'replaced', reason: null, requests};
    } catch (e) {
      return {snapshot: prev || null, outcome: prev ? 'retained' : 'none', requests,
        reason: {code: typeof e.code === 'string' ? e.code : e.name === 'TimeoutError' ? 'timeout' : 'network',
                 message: e.message, retryAt: e.retryAt || null}};
    }
  }

  /* What the page may say about the snapshot it shows. Never 'current' for an expired or replay case. */
  function presentation(result, now) {
    const s = result.snapshot;
    if (!s) return {state: 'unavailable', label: 'FEED UNAVAILABLE', draw: false, detail: result.reason && result.reason.message};
    const c = s.current;
    if (!c) return {state: 'no_saved_forecast', label: 'NO SAVED FORECAST', draw: false,
      detail: 'No saved forecast in this feed. Replays only.'};
    const [init, , end] = times(c);
    if (now >= end) return {state: 'expired', label: 'EXPIRED', draw: false,
      detail: `The saved forecast (valid to ${new Date(end).toISOString()}) has expired` + (result.outcome === 'retained' ? '; the latest refresh failed.' : '.')};
    const stale = now >= Math.floor(init / 864e5) * 864e5 + DUE_MS;
    const retained = result.outcome === 'retained';
    return {state: retained ? (stale ? 'retained_stale' : 'retained') : (stale ? 'stale' : 'current'),
      label: (retained ? 'PREVIOUS SNAPSHOT · REFRESH FAILED' : 'SAVED FORECAST') + (stale ? ' · STALE' : ''),
      draw: true, ref: s.ref,
      detail: retained ? `Showing the previously loaded snapshot (commit ${s.ref.slice(0, 8)}); the latest refresh failed: ${result.reason.message}.` : null};
  }

  /* A replay is always presented as a replay, whatever its dates. */
  const replayPresentation = c => ({state: 'replay', label: 'REPLAY · ' + (c.label || c.issue_date), draw: true});


  /* Refresh scheduling around refresh()/presentation(). Rules:
     - Overlap: every attempt gets a sequence number; a result is applied only if no LATER-STARTED attempt has already
       been applied, so a slow older result can never replace a newer one. Only a validated load can change the
       installed snapshot, and only when compareGeneration() says 'newer'. 'older' and 'conflict' (equal built_at)
       keep the installed snapshot and remember the ref so it is not downloaded again (1 request per poll until the
       ref moves). A server retry deadline from ANY attempt, superseded or not, still blocks new requests. A failed or unchanged result never reinstalls
       the snapshot it started from.
     - Retry after failure: 'unchanged' means the ref equals the INSTALLED snapshot's commit. A commit that failed to
       load is never installed or remembered, so the same SHA is fetched again on the next attempt.
     - Time edges: the page is repainted at the stale time (19:15Z on init day + 1) and at valid_end by its own timer,
       independent of any request; every repaint re-reads the clock.
     - Tab resume: hidden tabs stop polling. On visible the page is repainted from the clock FIRST, then a refresh
       starts unless the server retry deadline is still ahead.
     - Server retry deadline (403/429): retryDeadline() of Retry-After / X-RateLimit-Reset is kept IN FULL in
       blockedUntil. No request is made before it by any path (poll, timer, resume, explicit run). A timer is never
       set longer than maxDelayMs; if it wakes before the deadline it only re-arms for the remainder.
     - Client backoff (no server deadline, or in addition to one): backoffMs[k] for the k-th consecutive failure
       (last value repeats), capped at maxDelayMs. Success returns to intervalMs. At most one poll timer exists. */
  function controller(cfg, env, opts) {
    const o = Object.assign({intervalMs: 300e3, backoffMs: [60e3, 120e3, 300e3, 600e3], maxDelayMs: 3600e3,
                             longWaitMs: 3600e3, invalidAfter: 3}, opts);
    const T = o.timers || {set: (f, ms) => setTimeout(f, ms), clear: t => clearTimeout(t)};
    let shown = {snapshot: null, outcome: 'none', reason: null};
    let started = 0, applied = 0, fails = 0, blockedUntil = 0, dueAt = 0, poll = null, edge = null, hidden = false, inFlight = 0;
    const rejected = new Set(), log = [];
    let badRefStreak = 0, badRefSince = null;
    /* Surfaced alongside (never instead of) the forecast state, which keeps expiring on time regardless:
       - server_wait: updates paused by a server retry deadline; 'long' when it is beyond longWaitMs (implausible for
         GitHub's hourly limits), with the deadline itself;
       - feed_invalid: the ref/pointer has failed validation (ref_invalid / pointer_mismatch) on invalidAfter
         consecutive attempts, with the time of the first. */
    function notices() {
      const now = env.now(), out = [];
      if (blockedUntil > now) out.push({kind: 'server_wait', until: blockedUntil, long: blockedUntil - now > o.longWaitMs});
      if (badRefStreak >= o.invalidAfter) out.push({kind: 'feed_invalid', since: badRefSince, attempts: badRefStreak});
      return out;
    }
    function paint() {
      const p = presentation(shown, env.now());
      o.render(p, shown, notices());
      T.clear(edge); edge = null;
      const c = shown.snapshot && shown.snapshot.current, t = c && times(c);
      if (t) {
        const now = env.now(), due = Math.floor(t[0] / 864e5) * 864e5 + DUE_MS;
        const next = [due, t[2]].filter(x => x > now);
        if (next.length) edge = T.set(paint, Math.min(...next) - now);
      }
      return p;
    }
    // Next attempt no earlier than max(now + ms, blockedUntil). The timer may wake early (cap) and re-arm.
    function schedule(ms) {
      dueAt = Math.max(env.now() + ms, blockedUntil);
      arm();
    }
    function arm() {
      T.clear(poll); poll = null;
      if (hidden) return;
      const wait = dueAt - env.now();
      poll = T.set(() => { poll = null; if (env.now() < dueAt) { log.push({why: 'wake', result: 'early'}); arm(); } else run('poll'); },
                   Math.max(0, Math.min(wait, o.maxDelayMs)));
    }
    async function run(why) {
      if (env.now() < blockedUntil) { log.push({why, result: 'deferred'}); if (!poll && !hidden) arm(); return 'deferred'; }
      const my = ++started; inFlight++;
      let r;
      try { r = await refresh(cfg, env, shown.snapshot, rejected); } finally { inFlight--; }
      // The server's retry floor applies whichever attempt's snapshot wins: record it before the overlap check.
      if (r.reason && r.reason.code === 'ref_rate_limited' && r.reason.retryAt) {
        blockedUntil = Math.max(blockedUntil, r.reason.retryAt);
        if (dueAt < blockedUntil) { dueAt = blockedUntil; arm(); }
      }
      if (my < applied) { log.push({seq: my, why, result: 'superseded', code: r.reason && r.reason.code}); return 'superseded'; }
      applied = my;
      if (r.reason && (r.reason.code === 'ref_invalid' || r.reason.code === 'pointer_mismatch')) {
        if (!badRefStreak) badRefSince = env.now();
        badRefStreak++;
      } else if (!r.reason) { badRefStreak = 0; badRefSince = null; }
      let outcome = r.outcome;
      if (outcome === 'replaced') {
        const g = compareGeneration(r.snapshot, shown.snapshot);
        if (g === 'newer') shown = {snapshot: r.snapshot, outcome: 'replaced', reason: null};
        else { rejected.add(r.snapshot.ref); shown = {snapshot: shown.snapshot, outcome: 'unchanged', reason: null}; }
        outcome = g === 'newer' ? 'replaced' : g;
      } else if (outcome === 'unchanged' || outcome === 'skipped') shown = {snapshot: shown.snapshot, outcome: 'unchanged', reason: null};
      else shown = {snapshot: shown.snapshot, outcome: shown.snapshot ? 'retained' : 'none', reason: r.reason};
      log.push({seq: my, why, result: outcome, ref: r.snapshot && r.snapshot.ref, code: r.reason && r.reason.code, requests: r.requests});
      if (r.reason) {
        fails++;
        schedule(Math.min(o.backoffMs[Math.min(fails, o.backoffMs.length) - 1], o.maxDelayMs));
      } else { fails = 0; schedule(o.intervalMs); }
      paint();
      return outcome;
    }
    function visibility(isHidden) {
      hidden = isHidden;
      if (hidden) { T.clear(poll); poll = null; return; }
      paint();
      if (env.now() < blockedUntil) { dueAt = Math.max(dueAt, blockedUntil); arm(); } else run('resume');
    }
    return {start: () => { paint(); return run('start'); }, run, visibility, paint,
            notices, state: () => ({shown, started, applied, fails, blockedUntil, dueAt, inFlight, polling: poll !== null, rejected: [...rejected], log})};
  }

  return {resolveRef, isoMs, retryDeadline, compareGeneration, genKey, loadAt, refresh, presentation, replayPresentation, controller, urls, DUE_MS};
}));
