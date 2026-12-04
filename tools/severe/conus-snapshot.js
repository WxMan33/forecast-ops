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
      file: (sha, path) => `https://raw.githubusercontent.com/${cfg.owner}/${cfg.repo}/${sha}/${path}`,
    };
  }

  /* env: {get(url, headers) -> Promise<{status, bytes: Uint8Array, headers?: {lower-case name: value}}>,
          sha256(bytes) -> Promise<hex>, now() -> ms}
     A ref body is accepted only if it is at most 64 bytes and, trimmed, exactly 40 lower-case hex digits. Anything
     else (HTML error page, JSON because the Accept header was dropped, truncated, upper-case, trailing text) is
     rejected as ref_invalid and nothing is fetched. */
  async function resolveRef(cfg, env) {
    const r = await env.get(urls(cfg).ref, {Accept: 'application/vnd.github.sha'});
    if (r.status === 403 || r.status === 429) {
      const h = r.headers || {}, now = env.now();
      const ra = Number(h['retry-after']), reset = Number(h['x-ratelimit-reset']);
      const wait = Number.isFinite(ra) && ra > 0 ? ra * 1e3 : Number.isFinite(reset) && reset > 0 ? reset * 1e3 - now : NaN;
      throw Object.assign(fail('ref_rate_limited', `ref lookup refused (HTTP ${r.status})`), {retryAfterMs: wait > 0 ? wait : null});
    }
    if (r.status !== 200) throw fail('ref_failed', `ref lookup failed (HTTP ${r.status})`);
    if (!r.bytes || r.bytes.length > 64) throw fail('ref_invalid', 'ref lookup did not return a commit SHA');
    const sha = new TextDecoder().decode(r.bytes).trim();
    if (!HEX40.test(sha)) throw fail('ref_invalid', 'ref lookup did not return a commit SHA');
    return sha;
  }

  async function getFile(cfg, env, sha, path, want) {
    const r = await env.get(urls(cfg).file(sha, path), {});
    if (r.status === 404) throw fail('missing', `${path} is missing at ${sha.slice(0, 8)}`);
    if (r.status !== 200) throw fail('fetch_failed', `${path}: HTTP ${r.status}`);
    if (want !== undefined) {
      if (!HEX64.test(want || '')) throw fail('no_checksum', `${path} has no published checksum`);
      if (await env.sha256(r.bytes) !== want) throw fail('hash_mismatch', `${path} does not match its checksum`);
    }
    try { return JSON.parse(new TextDecoder().decode(r.bytes)); }
    catch (e) { throw fail('invalid', `${path} is not JSON`); }
  }

  const times = c => {
    const t = [c && c.model_init_time, c && c.valid_start, c && c.valid_end].map(v => typeof v === 'string' ? Date.parse(v) : NaN);
    return t.every(Number.isFinite) && t[0] < t[1] && t[1] < t[2] ? t : null;
  };

  /* Build a complete candidate snapshot from ONE commit, or throw. Nothing is returned half-built. */
  async function loadAt(cfg, env, sha) {
    const base = cfg.path || 'assets/severe-conus/', disp = cfg.displayPath || 'assets/severe-conus-display/';
    const index = await getFile(cfg, env, sha, base + 'index.json');
    if (index.schema_version !== 1 || index.status !== 'research_preview' || index.operational_forecast_eligible !== false
        || !Array.isArray(index.cases) || !index.cases.length || !index.grid) throw fail('invalid', 'unsupported index');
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
    return {ref: sha, index, grid, manifest, current, payload, contours, loaded_at: env.now()};
  }

  /* One refresh. Returns {snapshot, outcome, reason, requests}. `prev` is the snapshot on screen (or null).
     outcome: 'replaced' | 'unchanged' | 'retained' (refresh failed, prev kept) | 'none' (failed, nothing to show). */
  async function refresh(cfg, env, prev) {
    let requests = 0;
    const counted = {...env, get: (u, h) => { requests++; return env.get(u, h); }};
    try {
      const sha = await resolveRef(cfg, counted);
      if (prev && prev.ref === sha) return {snapshot: prev, outcome: 'unchanged', reason: null, requests};
      const next = await loadAt(cfg, counted, sha);
      return {snapshot: next, outcome: 'replaced', reason: null, requests};
    } catch (e) {
      return {snapshot: prev || null, outcome: prev ? 'retained' : 'none', requests,
        reason: {code: typeof e.code === 'string' ? e.code : e.name === 'TimeoutError' ? 'timeout' : 'network',
                 message: e.message, retryAfterMs: e.retryAfterMs || null}};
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
       been applied, so a slow older result can never replace a newer one. Only a 'replaced' result changes the
       installed snapshot (a failed or unchanged result never reinstalls the snapshot it started from), and a candidate
       whose index built_at is older than the installed one is refused ('older').
     - Retry after failure: 'unchanged' means the ref equals the INSTALLED snapshot's commit. A commit that failed to
       load is never installed, so the same SHA is fetched again on the next attempt.
     - Time edges: the page is repainted at the stale time (19:15Z on init day + 1) and at valid_end by its own timer,
       independent of any request; at valid_end contours and the current status are cleared with nothing in flight
       completing. Every repaint re-reads the clock.
     - Tab resume: hidden tabs stop polling. On visibilitychange to visible the page is repainted from the clock FIRST
       (so a laptop that slept past valid_end shows EXPIRED immediately), then a refresh starts unless rate limited.
     - Failures back off: backoffMs[k] for the k-th consecutive failure (last value repeats), never sooner than
       Retry-After / X-RateLimit-Reset when the API gives one, and never later than maxDelayMs. Success returns to
       intervalMs. At most one poll timer exists at a time. */
  function controller(cfg, env, opts) {
    const o = Object.assign({intervalMs: 300e3, backoffMs: [60e3, 120e3, 300e3, 600e3], maxDelayMs: 3600e3}, opts);
    const T = o.timers || {set: (f, ms) => setTimeout(f, ms), clear: t => clearTimeout(t)};
    let shown = {snapshot: null, outcome: 'none', reason: null};
    let started = 0, applied = 0, fails = 0, blockedUntil = 0, poll = null, edge = null, hidden = false, inFlight = 0;
    const log = [];
    function paint() {
      const p = presentation(shown, env.now());
      o.render(p, shown);
      T.clear(edge); edge = null;
      const c = shown.snapshot && shown.snapshot.current, t = c && times(c);
      if (t) {
        const now = env.now(), due = Math.floor(t[0] / 864e5) * 864e5 + DUE_MS;
        const next = [due, t[2]].filter(x => x > now);
        if (next.length) edge = T.set(paint, Math.min(...next) - now);
      }
      return p;
    }
    function schedule(ms) {
      T.clear(poll); poll = null;
      if (!hidden) poll = T.set(() => run('poll'), Math.max(0, Math.min(ms, o.maxDelayMs)));
    }
    async function run(why) {
      const my = ++started; inFlight++;
      const base = shown.snapshot;
      let r;
      try { r = await refresh(cfg, env, base); } finally { inFlight--; }
      if (my < applied) { log.push({seq: my, why, result: 'superseded'}); return 'superseded'; }
      applied = my;
      let outcome = r.outcome;
      if (outcome === 'replaced' && shown.snapshot && r.snapshot.index.built_at && shown.snapshot.index.built_at
          && Date.parse(r.snapshot.index.built_at) < Date.parse(shown.snapshot.index.built_at)) outcome = 'older';
      if (outcome === 'replaced') shown = {snapshot: r.snapshot, outcome, reason: null};
      else if (outcome === 'unchanged' || outcome === 'older') shown = {snapshot: shown.snapshot, outcome: 'unchanged', reason: null};
      else shown = {snapshot: shown.snapshot, outcome: shown.snapshot ? 'retained' : 'none', reason: r.reason};
      log.push({seq: my, why, result: outcome, ref: r.snapshot && r.snapshot.ref, code: r.reason && r.reason.code, requests: r.requests});
      if (r.reason) {
        fails++;
        let d = o.backoffMs[Math.min(fails, o.backoffMs.length) - 1];
        if (r.reason.code === 'ref_rate_limited') {
          d = Math.max(d, r.reason.retryAfterMs || 0);
          blockedUntil = env.now() + Math.min(d, o.maxDelayMs);
        }
        schedule(d);
      } else { fails = 0; schedule(o.intervalMs); }
      paint();
      return outcome;
    }
    function visibility(isHidden) {
      hidden = isHidden;
      if (hidden) { T.clear(poll); poll = null; return; }
      paint();
      const wait = blockedUntil - env.now();
      if (wait > 0) schedule(wait); else run('resume');
    }
    return {start: () => { paint(); return run('start'); }, run, visibility, paint,
            state: () => ({shown, started, applied, fails, blockedUntil, inFlight, polling: poll !== null, log})};
  }

  return {resolveRef, loadAt, refresh, presentation, replayPresentation, controller, urls, DUE_MS};
}));
