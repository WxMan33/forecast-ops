#!/usr/bin/env python3
"""Cost report for one run of the NOAA points job (noaa-points.yml): wall time, minutes billed, bytes downloaded and
how much the published files grew. Local and read-only: it only reads the GitHub REST API through `gh api` and starts
nothing. Kept apart from the workflow so the job itself (PR #234) stays as approved.

Usage: points-run-report.py [--run RUN_ID] [--repo WxMan33/forecast-ops] [--json]
Without --run it reports the newest completed run of noaa-points.yml.

Where each number comes from:
- wall time: the run's own start and end, and each step's (Actions jobs API);
- minutes billed: the Actions timing API. GitHub bills no minutes on public repositories, so 0 is expected there;
  any other value is shown as is;
- bytes downloaded and decode time: the `stats` block each point file records (bytes fetched by range request);
  only files the run published are in the commit, so kept or failed models show as "not published";
- storage growth: the size of every feeds/points file at the run's commit minus its size at the parent commit, and
  the repository size the API reports (in KB, updated by GitHub with some delay)."""
import argparse, base64, datetime, json, subprocess, sys

WORKFLOW = "noaa-points.yml"
COMMITTER = "forecast-ops NOAA points collector"


def gh(path):
    out = subprocess.run(["gh", "api", path], check=True, capture_output=True, text=True).stdout
    return json.loads(out)


def when(s):
    return datetime.datetime.fromisoformat(s.replace("Z", "+00:00"))


def secs(a, b):
    return round((when(b) - when(a)).total_seconds()) if a and b else None


def tree_sizes(api, repo, sha):
    """{path: (size, blob sha)} for feeds/points/* at a commit"""
    t = api(f"repos/{repo}/git/trees/{sha}?recursive=1")
    if t.get("truncated"): sys.exit(f"tree {sha} is truncated by the API: sizes would be incomplete")
    return {e["path"]: (e["size"], e["sha"]) for e in t.get("tree", [])
            if e["type"] == "blob" and e["path"].startswith("feeds/points/")}


def report(api, repo, run_id=None):
    if run_id is None:
        runs = api(f"repos/{repo}/actions/workflows/{WORKFLOW}/runs?status=completed&per_page=1")["workflow_runs"]
        if not runs: sys.exit(f"no completed runs of {WORKFLOW} yet")
        run_id = runs[0]["id"]
    run = api(f"repos/{repo}/actions/runs/{run_id}")
    timing = api(f"repos/{repo}/actions/runs/{run_id}/timing")
    jobs = api(f"repos/{repo}/actions/runs/{run_id}/jobs")["jobs"]
    billed = {os_: v.get("total_ms", 0) for os_, v in (timing.get("billable") or {}).items()}
    r = {"run": run_id, "event": run["event"], "conclusion": run["conclusion"], "started": run["run_started_at"],
         "wallSeconds": secs(run["run_started_at"], run["updated_at"]),
         "billedMs": billed, "billedMinutes": round(sum(billed.values()) / 60000, 2),
         "steps": [{"name": s["name"], "seconds": secs(s.get("started_at"), s.get("completed_at")), "conclusion": s["conclusion"]}
                   for j in jobs for s in j.get("steps", [])]}
    # the collector's commit: on main, by the job's committer, inside the run's time window
    since, until = run["run_started_at"], run["updated_at"]
    commits = [c for c in api(f"repos/{repo}/commits?sha=main&since={since}&until={until}&per_page=20")
               if c["commit"]["committer"]["name"] == COMMITTER or c["commit"]["author"]["name"] == COMMITTER]
    if not commits:  # the commit's time can fall just outside the window: look at main's next commit after the run's head
        later = api(f"repos/{repo}/commits?sha=main&since={since}&per_page=20")
        commits = [c for c in later if c["commit"]["author"]["name"] == COMMITTER
                   and any(p["sha"] == run.get("head_sha") for p in c["parents"])]
    r["files"], r["storage"] = [], {"bytesAdded": 0, "repoSizeKb": api(f"repos/{repo}")["size"]}
    if not commits:
        r["commit"] = None
        return r
    c = commits[-1]  # the API lists newest first; one run makes one commit
    r["commit"] = c["sha"]
    new, old = tree_sizes(api, repo, c["sha"]), tree_sizes(api, repo, c["parents"][0]["sha"])
    for path in sorted(set(new) | set(old)):
        n, o = new.get(path, (0, None)), old.get(path, (0, None))
        if n[1] == o[1]:
            r["files"].append({"file": path, "status": "not published"})
            continue
        if n[1] is None:
            r["files"].append({"file": path, "status": "removed", "growthBytes": -o[0]})
            r["storage"]["bytesAdded"] -= o[0]
            continue
        blob = api(f"repos/{repo}/git/blobs/{n[1]}")
        st = json.loads(base64.b64decode(blob["content"])).get("stats", {})
        r["files"].append({"file": path, "status": "published", "sizeBytes": n[0], "growthBytes": n[0] - o[0],
                           "downloadedBytes": st.get("bytes"), "decodeSeconds": st.get("seconds"),
                           "messages": st.get("messages"), "errors": st.get("errorCount")})
        r["storage"]["bytesAdded"] += n[0] - o[0]
    return r


def text(r):
    mb = lambda b: f"{b / 1e6:.1f} MB" if b is not None else "n/a"
    out = [f"Run {r['run']} ({r['event']}, {r['conclusion']}), started {r['started']}",
           f"- wall time: {r['wallSeconds']} s",
           f"- minutes billed: {r['billedMinutes']}" + ("  (public repository: none expected)" if r["billedMinutes"] == 0 else "  (CHECK: billed)"),
           f"- commit: {r['commit'] or 'none (nothing published)'}"]
    pub = [f for f in r["files"] if f["status"] == "published"]
    if pub:
        out.append("| File | Downloaded | Decode | File size | Growth |")
        out.append("|---|---|---|---|---|")
        for f in pub:
            out.append(f"| {f['file'].split('/')[-1]} | {mb(f['downloadedBytes'])} | {f['decodeSeconds']} s | {mb(f['sizeBytes'])} | {f['growthBytes']:+,} B |")
        out.append(f"- total downloaded: {mb(sum(f['downloadedBytes'] or 0 for f in pub))}")
    for f in r["files"]:
        if f["status"] == "removed": out.append(f"- {f['file'].split('/')[-1]}: REMOVED this run ({f['growthBytes']:+,} B)")
        elif f["status"] != "published": out.append(f"- {f['file'].split('/')[-1]}: not published this run")
    out.append(f"- storage: {r['storage']['bytesAdded']:+,} B in feeds/points this run; repository {r['storage']['repoSizeKb']:,} KB (GitHub's figure, lags)")
    slow = sorted((s for s in r["steps"] if s["seconds"]), key=lambda s: -s["seconds"])[:3]
    out.append("- slowest steps: " + ", ".join(f"{s['name']} {s['seconds']} s" for s in slow))
    return "\n".join(out)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--run", type=int)
    ap.add_argument("--repo", default="WxMan33/forecast-ops")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()
    r = report(gh, a.repo, a.run)
    print(json.dumps(r, indent=1) if a.json else text(r))


if __name__ == "__main__":
    main()
