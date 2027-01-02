#!/usr/bin/env python3
"""Synthetic tests for the missed-day hardening prototype (tools/severe/missed_day.py). No network, no archive writes."""
import json
import sys
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools/severe"))
import missed_day as M  # noqa: E402

UTC = timezone.utc


class Clock:
    def __init__(self, start):
        self.t = start

    def now(self):
        return self.t

    def sleep(self, seconds):
        self.t += timedelta(seconds=seconds)


class MissedDay(unittest.TestCase):
    def test_rrfs_date_is_independent_of_hrrr_fallback(self):
        # 2026-12-01 15:23 UTC: HRRR "auto" fell back to 2026-11-30; RRFS must still collect 2026-12-01.
        bound = M.bound_issue_date(datetime(2026, 12, 1, 15, 14, tzinfo=UTC))
        hrrr_fallback_date = date(2026, 11, 30)
        self.assertEqual(M.rrfs_collection_date(bound), date(2026, 12, 1))
        self.assertNotEqual(M.rrfs_collection_date(bound), hrrr_fallback_date)

    def test_missing_hrrr_file_appears_within_retry(self):
        clock = Clock(datetime(2026, 12, 1, 15, 23, tzinfo=UTC))
        ready_at = datetime(2026, 12, 1, 15, 35, tzinfo=UTC)
        check = lambda d: [] if clock.now() >= ready_at else ["hrrr.20261201/conus/hrrr.t12z.wrfsfcf48.grib2"]  # noqa: E731
        status, detail = M.wait_for_hrrr(date(2026, 12, 1), check, clock.now, clock.sleep)
        self.assertEqual(status, "ready")
        self.assertEqual(len(detail["polls"]), 4)  # 15:23, 15:28, 15:33, 15:38
        self.assertLessEqual(clock.now(), datetime(2026, 12, 1, 15, 53, tzinfo=UTC))

    def test_missing_hrrr_file_never_appears_is_recorded_missed_with_reason(self):
        clock = Clock(datetime(2026, 12, 1, 15, 23, tzinfo=UTC))
        check = lambda d: ["hrrr.20261201/conus/hrrr.t12z.wrfsfcf48.grib2"]  # noqa: E731
        status, detail = M.wait_for_hrrr(date(2026, 12, 1), check, clock.now, clock.sleep)
        self.assertEqual(status, "retry_exhausted")  # our 30-min budget, not a frozen deadline
        self.assertEqual(detail["ended_by"], "retry_window")
        self.assertIn("wrfsfcf48.grib2", detail["reason"])
        self.assertIn("retry budget ended the retry at 15:53 UTC", detail["reason"])
        self.assertLessEqual(clock.now(), datetime(2026, 12, 1, 15, 53, tzinfo=UTC))

    def test_retry_never_crosses_publication_deadline(self):
        # A run starting at 17:45 may only poll until 18:00 UTC, never later.
        clock = Clock(datetime(2026, 12, 1, 17, 45, tzinfo=UTC))
        check = lambda d: ["x"]  # noqa: E731
        status, detail = M.wait_for_hrrr(date(2026, 12, 1), check, clock.now, clock.sleep)
        self.assertEqual(status, "deadline_reached")  # the frozen publication deadline ended it
        self.assertEqual(detail["ended_by"], "publication_deadline")
        self.assertEqual(detail["deadline"], "2026-12-01T18:00:00+00:00")
        self.assertLessEqual(clock.now(), datetime(2026, 12, 1, 18, 0, tzinfo=UTC))

    def test_retry_never_crosses_record_cutoff(self):
        d = date(2026, 12, 1)
        self.assertLessEqual(M.retry_deadline(d, datetime(2026, 12, 2, 11, 50, tzinfo=UTC)), M.record_cutoff(d))

    def test_ledger_reason_only_with_blocker_and_never_on_time(self):
        with tempfile.TemporaryDirectory() as tmp:
            rows = [{"issue_date": "2026-11-30", "status": "on_time", "generated_at": "x"},
                    {"issue_date": "2026-12-01", "status": "missed", "generated_at": None},
                    {"issue_date": "2026-12-02", "status": "missed", "generated_at": None}]
            self.assertEqual(M.annotate_ledger(rows, tmp), rows)  # no blocker files: unchanged
            M.write_blocker(tmp, date(2026, 12, 1), {"reason": "12Z HRRR incomplete at 15:53 UTC"})
            out = M.annotate_ledger(rows, tmp)
            self.assertEqual(out[1]["status"], "missed")
            self.assertEqual(out[1]["reason"], "12Z HRRR incomplete at 15:53 UTC")
            self.assertNotIn("reason", out[2])
            self.assertEqual(out[0], rows[0])
            self.assertEqual(json.loads((Path(tmp) / "blockers/2026-12-01.json").read_text())["status"], "missed")

    def test_hrrr_missing_uses_listing(self):
        listed = {f"hrrr.20261201/conus/hrrr.t12z.wrfsfcf{f:02d}.grib2{s}": 1 for f in range(24, 48) for s in ("", ".idx")}
        self.assertEqual(M.hrrr_missing(date(2026, 12, 1), listing=lambda day: listed),
                         ["hrrr.20261201/conus/hrrr.t12z.wrfsfcf48.grib2", "hrrr.20261201/conus/hrrr.t12z.wrfsfcf48.grib2.idx"])


class Round4(unittest.TestCase):
    """Round 4 review points: date binding, retry vs deadline, independent RRFS, blocker persistence, Dec 1 replay."""

    def test_slot_date_for_delayed_and_early_starts(self):
        b = M.bound_issue_date
        self.assertEqual(b(datetime(2026, 12, 1, 15, 21, tzinfo=UTC)), date(2026, 12, 1))   # normal 4-11 min delay
        self.assertEqual(b(datetime(2026, 12, 1, 23, 50, tzinfo=UTC)), date(2026, 12, 1))   # 8.7 h delay
        self.assertEqual(b(datetime(2026, 12, 2, 0, 30, tzinfo=UTC)), date(2026, 12, 1))    # delayed past midnight
        self.assertEqual(b(datetime(2026, 12, 2, 15, 10, tzinfo=UTC)), date(2026, 12, 2))   # exactly on the slot
        self.assertEqual(b(datetime(2026, 12, 2, 15, 9, tzinfo=UTC)), date(2026, 12, 1))    # manual start before the slot

    def test_date_bound_once_survives_midnight(self):
        # The run starts 23:58 UTC on Dec 1; its later jobs execute after midnight. Everything uses the bound date.
        bound = M.bound_issue_date(datetime(2026, 12, 1, 23, 58, tzinfo=UTC))
        later = Clock(datetime(2026, 12, 2, 0, 3, tzinfo=UTC))
        self.assertEqual(bound, date(2026, 12, 1))
        self.assertEqual(M.rrfs_collection_date(bound), date(2026, 12, 1))
        status, detail = M.wait_for_hrrr(bound, lambda d: ["x"], later.now, later.sleep)
        # The retry for Dec 1 started after Dec 1's 18:00 publication deadline: it stops at once and says so.
        self.assertEqual(status, "deadline_reached")
        self.assertEqual(detail["ended_by"], "publication_deadline")
        self.assertEqual(len(detail["polls"]), 1)

    def test_dec1_replay_with_actual_listing_times(self):
        # Actual S3 listing (read-only metadata): Dec 1 12Z HRRR f24-f48 complete at 15:34:10 UTC; the run started ~15:23.
        clock = Clock(datetime(2026, 12, 1, 15, 23, tzinfo=UTC))
        complete = datetime(2026, 12, 1, 15, 34, 10, tzinfo=UTC)
        status, detail = M.wait_for_hrrr(date(2026, 12, 1), lambda d: [] if clock.now() >= complete else ["f47"], clock.now, clock.sleep)
        self.assertEqual(status, "ready")
        self.assertEqual(detail["polls"][-1]["at"], "2026-12-01T15:38:00+00:00")
        self.assertGreater(complete, datetime(2026, 12, 1, 15, 10, tzinfo=UTC))  # lagged arms would be NaN (after 15:10)

    def test_blocker_persists_and_is_never_overwritten(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = M.write_blocker(tmp, date(2026, 12, 1), {"reason": "first", "ended_by": "retry_window"})
            M.write_blocker(tmp, date(2026, 12, 1), {"reason": "second"})
            rec = json.loads(p.read_text())
            self.assertEqual(rec["reason"], "first")
            self.assertEqual(rec["ended_by"], "retry_window")

    def test_proposed_workflow_structure(self):
        import yaml
        wf = yaml.safe_load((ROOT / "research/severe/conus-v1/prospective/proposed/severe-conus-preview.yml").read_text())
        # Compared with the workflow as activated (7e7dd72); later reviewed changes to other jobs are tested on their own.
        import subprocess
        r = subprocess.run(["git", "-C", str(ROOT), "show", "7e7dd72:.github/workflows/severe-conus-preview.yml"], capture_output=True, text=True)
        if r.returncode:
            self.skipTest("activation commit 7e7dd72 not available")
        live = yaml.safe_load(r.stdout)
        jobs = wf["jobs"]
        self.assertIn("issue_date", jobs["plan"]["outputs"])
        rr = jobs["rrfs-collect"]
        self.assertEqual(rr["needs"], "plan")  # independent of current: runs if current fails, is skipped or still retrying
        self.assertIn("needs.plan.result == 'success'", rr["if"])
        rr_text = json.dumps(rr)
        self.assertIn("needs.plan.outputs.issue_date", rr_text)
        self.assertNotIn("current-*.json", rr_text)
        self.assertNotIn("date -u", rr_text)  # no job-local clock
        cur = json.dumps(jobs["current"])
        self.assertIn("needs.plan.outputs.issue_date", cur)
        self.assertIn("wait_for_hrrr", cur)
        self.assertIn("write_blocker", cur)
        commit = next(st for st in jobs["current"]["steps"] if st.get("name", "").startswith("Commit the prospective record"))
        self.assertEqual(commit.get("if"), "always()")
        self.assertGreaterEqual(jobs["current"]["timeout-minutes"], M.RETRY_MINUTES + 15)  # retry fits the job timeout
        # Everything else is unchanged from the live workflow.
        self.assertEqual(set(jobs), set(live["jobs"]))
        for name in ("reports", "build", "prospective-score"):
            self.assertEqual(jobs[name], live["jobs"][name])


class ArchivePushes(unittest.TestCase):
    """Concurrent pushes to the shared research branch, using the exact retry loop from the proposed workflow."""

    @classmethod
    def setUpClass(cls):
        import yaml
        wf = yaml.safe_load((ROOT / "research/severe/conus-v1/prospective/proposed/severe-conus-preview.yml").read_text())
        cls.jobs = wf["jobs"]
        step = next(st for st in wf["jobs"]["current"]["steps"] if st.get("name", "").startswith("Commit the prospective record"))
        lines = step["run"].splitlines()
        i = next(k for k, l in enumerate(lines) if l.strip().startswith("for i in 1 2 3 4"))
        # The exact retry loop and the line after it (the loud failure), with a shorter back-off for the test.
        cls.loop = "\n".join(lines[i:i + 2]).replace("sleep $((i*15))", "sleep 0.2")

    def git(self, cwd, *a):
        import subprocess
        return subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@e", *a], cwd=cwd, check=True,
                              capture_output=True, text=True).stdout

    def setup_repos(self, tmp):
        tmp = Path(tmp)
        self.git(tmp, "init", "-q", "--bare", "-b", "main", "remote.git")
        self.git(tmp, "clone", "-q", "remote.git", "seed")
        (tmp / "seed/research/severe/conus-v1/prospective").mkdir(parents=True)
        (tmp / "seed/research/severe/conus-v1/rrfs/collection").mkdir(parents=True)
        (tmp / "seed/research/severe/conus-v1/prospective/ledger.json").write_text("[]\n")
        (tmp / "seed/research/severe/conus-v1/rrfs/collection/tally.json").write_text("{}\n")
        self.git(tmp / "seed", "add", "-A"); self.git(tmp / "seed", "commit", "-qm", "seed"); self.git(tmp / "seed", "push", "-q", "origin", "main")
        for n in ("current", "rrfs"):
            self.git(tmp, "clone", "-q", "remote.git", n)
        return tmp

    def run_loop(self, cwd):
        import subprocess
        return subprocess.Popen(["bash", "-c", "export GITHUB_REF_NAME=main GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@e "
                                 "GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@e; " + self.loop], cwd=cwd,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)

    def test_jobs_writing_the_same_paths_are_sequential(self):
        import re
        writers = {n: re.findall(r"git add ([\w/.-]+)", json.dumps(j)) for n, j in self.jobs.items()}
        self.assertEqual(writers["rrfs-collect"], ["research/severe/conus-v1/rrfs/collection"])
        self.assertEqual(writers["current"], ["research/severe/conus-v1/prospective"])
        self.assertIn("current", self.jobs["prospective-score"]["needs"])  # the only other prospective/ writer waits

    def test_concurrent_disjoint_pushes_both_land_via_retry(self):
        with tempfile.TemporaryDirectory() as tmp:
            t = self.setup_repos(tmp)
            (t / "current/research/severe/conus-v1/prospective/blockers").mkdir()
            (t / "current/research/severe/conus-v1/prospective/blockers/2026-12-01.json").write_text('{"status": "missed"}\n')
            (t / "rrfs/research/severe/conus-v1/rrfs/collection/2026-12-01.json").write_text("{}\n")
            self.git(t / "current", "add", "-A"); self.git(t / "current", "commit", "-qm", "record")
            self.git(t / "rrfs", "add", "-A"); self.git(t / "rrfs", "commit", "-qm", "rrfs")
            procs = [self.run_loop(t / "current"), self.run_loop(t / "rrfs")]
            for p in procs:
                out = p.communicate(timeout=60)[0]
                self.assertEqual(p.returncode, 0, out)
            self.git(t, "clone", "-q", "remote.git", "check")
            self.assertTrue((t / "check/research/severe/conus-v1/prospective/blockers/2026-12-01.json").exists())  # blocker persisted
            self.assertTrue((t / "check/research/severe/conus-v1/rrfs/collection/2026-12-01.json").exists())
            self.assertEqual(self.git(t / "check", "rev-list", "--merges", "--count", "main").strip(), "0")  # linear, no force

    def test_same_file_conflict_fails_loudly_without_overwriting(self):
        with tempfile.TemporaryDirectory() as tmp:
            t = self.setup_repos(tmp)
            for n, body in (("rrfs", '["first"]\n'), ("current", '["second"]\n')):
                (t / n / "research/severe/conus-v1/prospective/ledger.json").write_text(body)
                self.git(t / n, "commit", "-qam", n)
            p = self.run_loop(t / "rrfs"); p.communicate(timeout=60); self.assertEqual(p.returncode, 0)
            p = self.run_loop(t / "current"); p.communicate(timeout=60)
            self.assertNotEqual(p.returncode, 0)  # conflict: never resolved silently, never force-pushed
            self.git(t, "clone", "-q", "remote.git", "check")
            self.assertEqual((t / "check/research/severe/conus-v1/prospective/ledger.json").read_text(), '["first"]\n')


E2E_SCRIPT = r"""
import argparse, json, sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
import conus_prospective as C
import missed_day as M
arch = Path(sys.argv[1]); out = {}
today = datetime.now(timezone.utc).date()
D, prev, old = today, today - timedelta(days=1), today - timedelta(days=2)
(arch / "forecasts").mkdir(parents=True)
# The fallback date already has its on-time record (the HRRR fallback builds it again but never overwrites it).
(arch / "forecasts" / f"{prev}.json").write_text(json.dumps({"on_time": True, "generated_at": f"{prev}T15:20:00+00:00"}))
rec_before = (arch / "forecasts" / f"{prev}.json").read_bytes()
# current job, proposed: bound date D; the 12Z HRRR never completes -> retry_exhausted -> blocker persisted.
t = [datetime(D.year, D.month, D.day, 15, 23, tzinfo=timezone.utc)]
st, det = M.wait_for_hrrr(D, lambda d: ["hrrr.t12z.wrfsfcf48.grib2"], lambda: t[0], lambda s: t.__setitem__(0, t[0] + timedelta(seconds=s)))
M.write_blocker(arch, D, det)
M.write_blocker(arch, old, {"reason": "older blocked day", "ended_by": "publication_deadline"})
ns = argparse.Namespace(archive=arch, now=None)
for job in ("current", "prospective_score"):   # both jobs rewrite the ledger
    C.ledger(ns)
    out[job] = {r["issue_date"]: r for r in json.loads((arch / "ledger.json").read_text())}
out["status"] = st
out["blocker"] = {d: json.loads((arch / "blockers" / f"{d}.json").read_text()) for d in (str(D), str(old))}
out["fallback_record_unchanged"] = (arch / "forecasts" / f"{prev}.json").read_bytes() == rec_before
out["dates"] = {"D": str(D), "prev": str(prev), "old": str(old)}
print(json.dumps(out))
"""


class EndToEndLedger(unittest.TestCase):
    """Round 6: does a saved blocker's reason reach the FINAL ledger after both the current and scoring jobs?
    Runs the proposed ledger patch on a scratch copy of the tools, and the live (unpatched) code for contrast."""

    def run_e2e(self, patched):
        import shutil
        import subprocess
        with tempfile.TemporaryDirectory() as tmp:
            tools = Path(tmp) / "repo/tools/severe"
            shutil.copytree(ROOT / "tools/severe", tools, ignore=shutil.ignore_patterns("__pycache__"))
            for extra in ("research/severe/conus-v1/frozen", "research/severe/conus-v1/hrrr-lag/frozen"):
                if (ROOT / extra).exists():
                    shutil.copytree(ROOT / extra, Path(tmp) / "repo" / extra)
            wired = "annotate_ledger" in (tools / "conus_prospective.py").read_text()  # already activated?
            if patched and not wired:
                subprocess.run(["git", "apply", str(ROOT / "research/severe/conus-v1/prospective/proposed/conus_prospective-ledger.patch")],
                               cwd=Path(tmp) / "repo", check=True)
            res = subprocess.run([sys.executable, "-c", E2E_SCRIPT, str(Path(tmp) / "archive")], cwd=tmp, capture_output=True,
                                 text=True, env={"PYTHONPATH": str(tools), "PATH": "/usr/bin:/bin"})
            self.assertEqual(res.returncode, 0, res.stderr)
            return json.loads(res.stdout.strip().splitlines()[-1])

    def test_reason_reaches_final_ledger_after_both_jobs_with_patch(self):
        o = self.run_e2e(patched=True)
        D, prev, old = o["dates"]["D"], o["dates"]["prev"], o["dates"]["old"]
        self.assertEqual(o["status"], "retry_exhausted")
        for job in ("current", "prospective_score"):
            led = o[job]
            # Same day: no record yet -> 'pending' (cutoff 12Z D+1 not passed), carrying the blocker's exact reason.
            self.assertEqual(led[D]["status"], "pending")
            self.assertEqual(led[D]["reason"], o["blocker"][D]["reason"])
            self.assertEqual(led[D]["ended_by"], "retry_window")
            # Past day without record: 'missed' + its blocker reason. Status never relabelled.
            self.assertEqual(led[old]["status"], "missed")
            self.assertEqual(led[old]["reason"], "older blocked day")
            # The fallback date keeps its own on-time record and gets no blocker reason.
            self.assertEqual(led[prev]["status"], "on_time")
            self.assertNotIn("reason", led[prev])
        self.assertEqual(o["current"], o["prospective_score"])  # the scoring job's rewrite keeps the reason
        self.assertTrue(o["fallback_record_unchanged"])

    def test_live_code_behaviour(self):
        """Before activation the live ledger drops the reason (the gap flagged in review); after activation the live
        ledger itself must carry it. Works on either side of the switch."""
        o = self.run_e2e(patched=False)
        D = o["dates"]["D"]
        self.assertEqual(o["blocker"][D]["ended_by"], "retry_window")  # the blocker JSON is saved either way
        if "annotate_ledger" in (ROOT / "tools/severe/conus_prospective.py").read_text():
            self.assertEqual(o["prospective_score"][D]["reason"], o["blocker"][D]["reason"])  # activated: carried
        else:
            self.assertNotIn("reason", o["prospective_score"][D])  # not activated: dropped


class IssuanceAudit(unittest.TestCase):
    """Round 6b: the issuance audit keeps every date a run wrote, reports off-slot writes and fails on them."""

    def make(self, tmp, items):
        import prospective_issuance_audit as A
        arch, rrfs = Path(tmp) / "prospective", Path(tmp) / "rrfs"
        (arch / "forecasts").mkdir(parents=True); rrfs.mkdir()
        ledger = []
        for kind, d, rid in items:
            body = {"generator": {"run_id": rid}} if rid else {}
            if kind == "record":
                D = datetime.fromisoformat(d + "T00:00:00+00:00")
                body.update({"issue_cycle": (D + timedelta(hours=12)).isoformat(), "valid_start": (D + timedelta(days=1, hours=12)).isoformat(),
                             "valid_end": (D + timedelta(days=2, hours=12)).isoformat(), "on_time": True,
                             "generated_at": (D + timedelta(hours=15, minutes=20)).isoformat()})
                (arch / "forecasts" / f"{d}.json").write_text(json.dumps(body))
                ledger.append({"issue_date": d, "status": "on_time"})
            else:
                (rrfs / f"{d}.json").write_text(json.dumps(body))
        (arch / "ledger.json").write_text(json.dumps(ledger))
        runs = [{"run_id": "R1", "event": "workflow_dispatch", "run_started_at": "2026-12-05T15:20:00Z"},
                {"run_id": "R2", "event": "workflow_dispatch", "run_started_at": "2026-12-06T15:20:00Z"}]
        return A.audit(arch, rrfs, runs)

    def test_same_run_correct_and_wrong_date_both_kept_and_mismatch_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            # R1 (slot Dec 5) wrote its own record AND a record + RRFS sidecar for Dec 4 (off-slot); R2 (slot Dec 6) wrote nothing.
            out = self.make(tmp, [("record", "2026-12-05", "R1"), ("record", "2026-12-04", "R1"), ("rrfs", "2026-12-05", "R1"),
                                  ("rrfs", "2026-12-04", "R1"), ("record", "2026-11-24", None)])
            s = out["summary"]
            r1 = next(r for r in out["runs"] if r["run_id"] == "R1")
            self.assertEqual(r1["records_written"], ["2026-12-04", "2026-12-05"])  # both kept, none overwritten
            self.assertEqual(r1["rrfs_written"], ["2026-12-04", "2026-12-05"])
            self.assertEqual(sorted((o["kind"], o["date_written"]) for o in s["off_slot_writes"]),
                             [("records", "2026-12-04"), ("rrfs", "2026-12-04")])
            self.assertEqual(s["confirmed_mismatches"], 2)
            # Visible as their own results, not as failures:
            self.assertEqual([m["slot_date"] for m in s["expected_missing_slots"]], ["2026-12-06"])
            self.assertEqual([(u["kind"], u["date"]) for u in s["unattributed_items"]], [("record", "2026-11-24")])

    def test_clean_archive_has_no_mismatch(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = self.make(tmp, [("record", "2026-12-05", "R1"), ("rrfs", "2026-12-05", "R1"),
                                  ("record", "2026-12-06", "R2"), ("rrfs", "2026-12-06", "R2")])
            self.assertEqual(out["summary"]["confirmed_mismatches"], 0)
            self.assertEqual(out["summary"]["expected_missing_slots"], [])

    def test_exit_status_fails_on_mismatch(self):
        import subprocess
        import shutil
        with tempfile.TemporaryDirectory() as tmp:
            # Run the real command against a scratch copy of the repo layout with one off-slot write injected.
            repo = Path(tmp) / "repo"
            shutil.copytree(ROOT / "tools/severe", repo / "tools/severe", ignore=shutil.ignore_patterns("__pycache__"))
            for sub in ("research/severe/conus-v1/prospective", "research/severe/conus-v1/rrfs/collection"):
                shutil.copytree(ROOT / sub, repo / sub)
            cmd = [sys.executable, str(repo / "tools/severe/prospective_issuance_audit.py")]
            env = {"PYTHONPATH": str(repo / "tools/severe"), "PATH": "/usr/bin:/bin"}
            self.assertEqual(subprocess.run(cmd, env=env, capture_output=True).returncode, 0)  # real archive: clean
            side = repo / "research/severe/conus-v1/rrfs/collection"
            rid = json.loads((side / "2026-12-02.json").read_text())["generator"]["run_id"]
            (side / "2026-11-15.json").write_text(json.dumps({"generator": {"run_id": rid}}))  # off-slot write by that run
            self.assertEqual(subprocess.run(cmd, env=env, capture_output=True).returncode, 1)


STUB_BUILD = r"""
import argparse, json, os, sys
from pathlib import Path
p = argparse.ArgumentParser(); sub = p.add_subparsers(dest="cmd"); c = sub.add_parser("current")
c.add_argument("--issue-date"); c.add_argument("--prospective", type=Path, default=None)
c.add_argument("--work"); c.add_argument("--output")
a = p.parse_args()
if a.issue_date in os.environ.get("HRRR_MISSING", "").split():
    print("HTTP Error 404: Not Found"); sys.exit(1)
Path(a.output).parent.mkdir(parents=True, exist_ok=True); Path(a.output).write_text("{}")
if a.prospective is not None:                       # what conus_preview_build does: write the record if absent
    f = a.prospective / "forecasts" / f"{a.issue_date}.json"
    if not f.exists():
        f.parent.mkdir(parents=True, exist_ok=True); f.write_text(json.dumps({"issue_date": a.issue_date}))
"""


class FallbackNeverWritesArchive(unittest.TestCase):
    """Correction to candidate 14c8a8c (review 7360009676): the previous-date preview fallback must never write to the
    prospective archive, whether or not the previous date already has a record."""

    def loop(self, workflow):
        import yaml
        step = next(st for st in yaml.safe_load(workflow.read_text())["jobs"]["current"]["steps"]
                    if st.get("name", "").startswith("Current audited HRRR extraction"))
        lines = step["run"].splitlines()
        i = next(k for k, l in enumerate(lines) if l.strip().startswith("rm -f tests/out/current/blocker.txt"))
        j = next(k for k in range(i, len(lines)) if lines[k].strip() == "done")
        return "\n".join(lines[i:j + 1])

    def run_case(self, workflow, prev_record_present, hrrr_today_missing=True):
        import subprocess
        with tempfile.TemporaryDirectory() as tmp:
            t = Path(tmp)
            (t / "tools/severe").mkdir(parents=True)
            (t / "tools/severe/conus_preview_build.py").write_text(STUB_BUILD)
            arch = t / "research/severe/conus-v1/prospective/forecasts"
            arch.mkdir(parents=True)
            D, prev = "2026-12-01", "2026-11-30"
            if prev_record_present:
                (arch / f"{prev}.json").write_text('{"issue_date": "2026-11-30", "original": true}')
            before = {f.name: f.read_bytes() for f in arch.glob("*.json")}
            script = (f'set -e; mkdir -p tests/out/current; D="{D}"; days="$D {prev}"\n' + self.loop(workflow))
            env = {"PATH": "/usr/bin:/bin", "HRRR_MISSING": D if hrrr_today_missing else ""}
            r = subprocess.run(["bash", "-c", script], cwd=t, env=env, capture_output=True, text=True)
            after = {f.name: f.read_bytes() for f in arch.glob("*.json")}
            built = sorted(p.name for p in (t / "tests/out/current").glob("current-*.json"))
            return r, before, after, built

    def test_proposed_fallback_never_writes_previous_date_record_absent(self):
        r, before, after, built = self.run_case(ROOT / "research/severe/conus-v1/prospective/proposed/severe-conus-preview.yml", False)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(built, ["current-2026-11-30.json"])  # the preview fallback still builds
        self.assertEqual(after, before)                        # ...but nothing is written to the archive
        self.assertNotIn("2026-11-30.json", after)

    def test_proposed_fallback_never_writes_previous_date_record_present(self):
        r, before, after, built = self.run_case(ROOT / "research/severe/conus-v1/prospective/proposed/severe-conus-preview.yml", True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(built, ["current-2026-11-30.json"])
        self.assertEqual(after, before)                        # the existing record is byte-unchanged

    def test_proposed_bound_date_still_writes_its_own_record(self):
        r, before, after, built = self.run_case(ROOT / "research/severe/conus-v1/prospective/proposed/severe-conus-preview.yml",
                                                False, hrrr_today_missing=False)
        self.assertEqual(built, ["current-2026-12-01.json"])
        self.assertEqual(sorted(after), ["2026-12-01.json"])  # only the bound slot date

    def test_live_loop_has_the_flaw_when_previous_record_absent(self):
        # Documents the pre-existing live behaviour the correction removes (the live workflow is not changed here).
        r, before, after, built = self.run_case(ROOT / ".github/workflows/severe-conus-preview.yml", False)
        if "pros=()" in self.loop(ROOT / ".github/workflows/severe-conus-preview.yml"):
            self.skipTest("live workflow already carries the correction")
        self.assertIn("2026-11-30.json", after)  # live: the fallback writes an after-the-fact previous-date record


class FrozenRules(unittest.TestCase):
    """Round 3 review: the prototype against the frozen 15:10 input cutoff, the publication deadline and the record rule."""

    def test_late_hrrr_after_1510_gives_on_time_record_but_unpaired_lagged_arms(self):
        import numpy as np
        import conus_hrrr_lag as L
        import conus_prospective as C
        self.assertEqual(L.CUTOFF_UTC, (15, 10))  # frozen lagged-input cutoff
        # HRRR f48 appears at 15:35; the bounded retry finds it at the 15:38 poll.
        clock = Clock(datetime(2026, 12, 1, 15, 23, tzinfo=UTC))
        ready_at = datetime(2026, 12, 1, 15, 35, tzinfo=UTC)
        status, _ = M.wait_for_hrrr(date(2026, 12, 1), lambda d: [] if clock.now() >= ready_at else ["f48"], clock.now, clock.sleep)
        self.assertEqual(status, "ready")
        # Frozen record rule (conus_prospective.record): on_time = generated before valid start (12Z D+1).
        generated = clock.now() + timedelta(minutes=5)
        self.assertLess(generated, M.record_cutoff(date(2026, 12, 1)))
        # Lagged arms: a 12Z listing at 15:35 > 15:10 is 'listed_after_cutoff', and lagged_candidates writes NaN.
        orig = L.live_lag
        L.live_lag = lambda d, c: ({"date": d, "status": "listed_after_cutoff", "runs": {"12z": {"latest_listed": "2026-12-01T15:35:00Z",
                                    "listed_before_cutoff": False}}}, None, None)
        try:
            keep = np.ones(5, bool)
            arrays, meta = C.lagged_candidates("2026-12-01", np.zeros((5, 3)), np.zeros((5, 2)), keep)
        finally:
            L.live_lag = orig
        if meta["status"] != "not_frozen":
            self.assertEqual(meta["status"], "listed_after_cutoff")
        self.assertTrue(all(np.isnan(a).all() for a in arrays.values()))

    def test_rrfs_cycles_judged_on_their_own_1510_cutoff_for_today(self):
        import conus_rrfs as R
        self.assertEqual(R.CUTOFF_UTC, (15, 10))
        today = M.rrfs_collection_date(M.bound_issue_date(datetime(2026, 12, 1, 15, 14, tzinfo=UTC))).isoformat()
        keys = lambda cyc: [f"rrfs.20261201/{cyc:02d}/rrfs.t{cyc:02d}z.2dfld.3km.f{f:03d}.conus.grib2{s}"  # noqa: E731
                            for f in range(R.RUNS[cyc], R.RUNS[cyc] + R.HOURS + 1) for s in ("", ".idx")]
        orig = R.listing
        try:
            R.listing = lambda day, cyc: {k: ("2026-12-01T15:40:00.000Z" if cyc == 12 else "2026-12-01T08:20:00.000Z") for k in keys(cyc)}
            st12, arr12 = R.collect_cycle(today, 12, None, {})
            self.assertEqual(st12["status"], "listed_after_cutoff")  # late 12Z: not collected, reason recorded
            self.assertIsNone(arr12)
            R.listing = lambda day, cyc: {}
            st06, _ = R.collect_cycle(today, 6, None, {})
            self.assertEqual(st06["status"], "missing")
        finally:
            R.listing = orig

    def test_no_retrospective_on_time_relabel(self):
        import argparse
        import conus_prospective as C
        with tempfile.TemporaryDirectory() as tmp:
            arch = Path(tmp)
            (arch / "forecasts").mkdir()
            # 2026-11-24: a record generated after its cutoff stays 'late'; 2026-11-25: no record stays 'missed'.
            (arch / "forecasts/2026-11-24.json").write_text(json.dumps({"on_time": False, "generated_at": "2026-11-25T13:00:00+00:00"}))
            M.write_blocker(arch, date(2026, 11, 24), {"reason": "x"})
            M.write_blocker(arch, date(2026, 11, 25), {"reason": "12Z HRRR incomplete"})
            rows = C.ledger(argparse.Namespace(archive=arch, now=date(2026, 11, 26)))
            rows = M.annotate_ledger(rows, arch)
            by = {r["issue_date"]: r for r in rows}
            self.assertEqual(by["2026-11-24"]["status"], "late")
            self.assertNotIn("reason", by["2026-11-24"])
            self.assertEqual(by["2026-11-25"]["status"], "missed")
            self.assertEqual(by["2026-11-25"]["reason"], "12Z HRRR incomplete")
            self.assertFalse((arch / "forecasts/2026-11-25.json").exists())  # nothing is back-filled


if __name__ == "__main__":
    unittest.main(verbosity=2)
