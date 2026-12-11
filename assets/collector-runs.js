/* Collector run check for the verification dashboard (verify.html). Reads the private data repository's workflow runs
   with the token the viewer already entered, and shows a banner when the latest scheduled run that tried to collect was
   REFUSED BEFORE IT STARTED (e.g. GitHub billing: included minutes or spending limit) or when two runs in a row FAILED
   WHILE RUNNING. Cancelled and skipped runs are not refusals and are passed over.
   It is not a notification: it is seen only while someone has this page open, and it says so.
   TOKEN SCOPE: it asks for no more scope than the dashboard already uses. If the token can't read runs, jobs or GitHub's
   message, the banner says what it can't see; it never reports "all clear" by omission.
   The pure classifier matches collector/verify/lib/runs.js in the data repository. */
(function (root) {
  "use strict";
  const BILLING = /not started because .*(payments have failed|spending limit)/i;
  /* run conclusions that are not failures: a person or GitHub stopped or skipped the run. Never a refusal, never alerted. */
  const NOT_RUN = { cancelled: "cancelled", skipped: "skipped", neutral: "skipped", stale: "skipped", action_required: "waiting" };
  const jobStarted = (j) => !!((j.steps && j.steps.length) || j.runner_name);
  /* annotations: every message read from the run's failed jobs (flat list), or null if none of them could be read.
     complete: false when some failed job's message was unreadable or not requested (request cap). Without a billing marker the
     billing cause is then UNKNOWN (null), never "not billing"; a marker that was found stays confirmed. */
  function classifyRun(run, jobs = [], annotations = [], { complete = true } = {}) {
    if (!run) return { kind: "unknown" };
    if (run.status !== "completed") return { kind: "running" };
    if (run.conclusion === "success") return { kind: "ok" };
    if (NOT_RUN[run.conclusion]) return { kind: NOT_RUN[run.conclusion] };
    if (run.conclusion === "startup_failure") return { kind: "startup-failure" };
    if (jobs === null) return { kind: "unreadable", reason: "this token cannot read the run's jobs" };
    if (!jobs.length) return { kind: "startup-failure" };
    const msgs = (annotations || []).map((a) => a && a.message).filter(Boolean), readable = annotations !== null;
    if (jobs.some(jobStarted)) return { kind: "runtime-failure", message: msgs[0] || null, reasonReadable: readable };
    /* refused before start: the run failed, no job got a runner, and no job was cancelled or skipped (those are not refusals) */
    if (jobs.some((j) => j.conclusion === "cancelled" || j.conclusion === "skipped")) return { kind: "cancelled" };
    if (run.conclusion !== "failure" || !jobs.every((j) => j.conclusion === "failure")) return { kind: "runtime-failure", message: msgs[0] || null, reasonReadable: readable };
    const bill = msgs.find((m) => BILLING.test(m)) || null, whole = readable && complete;
    return { kind: "rejected-before-start", billing: bill ? true : whole ? false : null, message: bill || msgs[0] || null, reasonReadable: whole };
  }
  /* Banner for the dashboard, newest run first. Cancelled, skipped, waiting and running runs are passed over, so the banner
     speaks about the latest run that actually tried to collect. It is shown only while someone has the page open: it is not
     a notification and must never say that anyone was told. One refusal is enough; runtime failures need two in a row. */
  const PASSED_OVER = new Set(["running", "cancelled", "skipped", "waiting"]);
  function alertFor(classified) {
    const c = classified.filter((x) => !PASSED_OVER.has(x.kind));
    if (!c.length) return null;
    const seen = "Seen on this page only; nobody is notified when it is closed.";
    if (c[0].kind === "rejected-before-start") {
      const why = c[0].billing === true ? "GitHub refused it for billing (included minutes or spending limit). Check Billing & plans."
        : c[0].billing === null ? "This token can't read GitHub's reason for every job; open the run in the repository's Actions tab to see it." : (c[0].message || "No runner was assigned.");
      return { level: "error", kind: c[0].billing ? "billing-refusal" : "rejected-before-start", text: `The latest collector run was refused before it started: no forecasts were captured. ${why} ${seen}` };
    }
    if (c[0].kind === "unreadable") return { level: "info", kind: "unreadable", text: `Collector runs can't be checked: ${c[0].reason}. ${seen}` };
    if (c[0].kind === "startup-failure") return { level: "warn", kind: "startup-failure", text: `The latest collector run failed before any job started (often a workflow file problem). ${seen}` };
    if (c.length > 1 && c[0].kind === "runtime-failure" && c[1].kind === "runtime-failure") return { level: "warn", kind: "runtime-failure", text: `Two collector runs in a row failed while running${c[0].message ? `: ${c[0].message}` : ""}. ${seen}` };
    return null;
  }
  /* api(path) -> {ok, status, json}. Reads 5 scheduled runs, the jobs of up to 3 that failed, and GitHub's message for
     each failed job that never started (at most 3 per run): a few requests per page view. */
  async function check(api, repo, workflow = "collector.yml") {
    const runs = await api(`/repos/${repo}/actions/workflows/${workflow}/runs?per_page=5&event=schedule`);
    if (!runs.ok) return { alert: alertFor([{ kind: "unreadable", reason: runs.status === 403 || runs.status === 404 ? "this token cannot read workflow runs" : `GitHub answered HTTP ${runs.status}` }]), classified: [] };
    const list = (runs.json.workflow_runs || []).slice(0, 5), classified = [];
    let reads = 0;
    for (const run of list) {
      const needsJobs = run.status === "completed" && ["failure", "timed_out"].includes(run.conclusion);
      if (!needsJobs) { classified.push(classifyRun(run, [{ steps: [1] }])); continue; } // decided by the run alone
      if (reads >= 3) { classified.push({ kind: "not-checked" }); continue; }
      reads++;
      const j = await api(`/repos/${repo}/actions/runs/${run.id}/jobs`), jobs = j.ok ? j.json.jobs || [] : null;
      let ann = [], complete = true;
      const unstarted = (jobs || []).filter((x) => x.conclusion === "failure" && !jobStarted(x)), asked = unstarted.slice(0, 3);
      if (asked.length) { const got = await Promise.all(asked.map((x) => api(`/repos/${repo}/check-runs/${x.id}/annotations`)));
        ann = got.some((a) => a.ok) ? got.filter((a) => a.ok).flatMap((a) => a.json || []) : null;
        complete = got.every((a) => a.ok) && unstarted.length === asked.length; }   // a job unread or beyond the cap: evidence incomplete
      classified.push(classifyRun(run, jobs, ann, { complete }));
    }
    return { alert: alertFor(classified), classified };
  }
  /* Only the newest check may draw, and only for the repository and token it was started with: a slow answer that arrives
     after the viewer changed either (or started another check) is dropped. key() reads the current repo + token. */
  function latestOnly(key) {
    let gen = 0;
    return { start() { const g = ++gen, k = key(); return (draw) => (value) => { if (g === gen && k === key()) draw(value); }; }, invalidate() { gen++; } };
  }
  const api = { classifyRun, alertFor, check, latestOnly, BILLING };
  if (typeof module === "object" && module.exports) module.exports = api; else root.CollectorRuns = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
