#!/usr/bin/env python3
"""The two preview-branch publish steps (Day 2 feed, report records), run for real against a local bare repo
(no network, no Actions). Each runs the exact step script from .github/workflows/severe-conus-preview.yml with bash -e,
as Actions does. Remote movement is injected by a pre-push hook that commits to the bare repo just before our first
push; transient failures by a git shim on PATH; `sleep` is a no-op. BASE_REF (default c909b983) documents the old
behaviour."""
import json, os, shutil, stat, subprocess, tempfile, unittest
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[1]
WF = ".github/workflows/severe-conus-preview.yml"
BASE = os.environ.get("BASE_REF", "c909b983")
STEPS = {"feed": ("build", "Push the feed to the preview branch", "assets/severe-conus/index.json", "CONUS feed"),
         "reports": ("reports", "Push to the preview branch", "assets/severe-conus/reports-x.json", "report records")}
REAL_GIT = shutil.which("git")


def script(text, kind):
    job, name, _, _ = STEPS[kind]
    return next(s["run"] for s in yaml.safe_load(text)["jobs"][job]["steps"] if s.get("name") == name)


def sh(*a, cwd, check=True, env=None):
    return subprocess.run(list(a), cwd=cwd, check=check, capture_output=True, text=True, env=env)


def exe(path, body):
    path.write_text(body); path.chmod(path.stat().st_mode | stat.S_IEXEC)


class Base(unittest.TestCase):
    kind = "feed"

    def setUp(self):
        self.t = Path(tempfile.mkdtemp())
        os.environ.update({"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t"})
        self.bare, seed, self.work = self.t / "origin.git", self.t / "seed", self.t / "work"
        sh("git", "init", "-q", "--bare", "-b", "main", str(self.bare), cwd=self.t)
        sh("git", "init", "-q", "-b", "preview", str(seed), cwd=self.t)
        (seed / "tools").mkdir()
        (seed / "tools/build-conus-display.py").write_text(
            "from pathlib import Path\nd = Path('assets/severe-conus-display'); d.mkdir(exist_ok=True)\n"
            "(d / 'manifest.json').write_text(Path('assets/severe-conus/index.json').read_text())\n")
        (seed / "assets/severe-conus").mkdir(parents=True); (seed / "assets/severe-conus-display").mkdir()
        for f in ("assets/severe-conus/index.json", "assets/severe-conus-display/manifest.json", "assets/severe-conus/reports-x.json"):
            (seed / f).write_text('{"old": true}')
        sh("git", "add", "-A", cwd=seed); sh("git", "commit", "-qm", "old feed", cwd=seed)
        sh("git", "push", "-q", str(self.bare), "preview", cwd=seed)
        sh("git", "init", "-q", "-b", "main", str(self.work), cwd=self.t)
        (self.work / "research/severe/conus-preview").mkdir(parents=True)
        (self.work / "research/severe/conus-preview/request.json").write_text(json.dumps({"preview_branch": "preview"}))
        sh("git", "add", "-A", cwd=self.work); sh("git", "commit", "-qm", "w", cwd=self.work)
        sh("git", "remote", "add", "origin", str(self.bare), cwd=self.work)
        self.bin = self.t / "bin"; self.bin.mkdir()
        exe(self.bin / "sleep", "#!/bin/sh\nexit 0\n")
        self.hooks = self.t / "hooks"; self.hooks.mkdir()
        sh("git", "config", "core.hooksPath", str(self.hooks), cwd=self.work)
        self.prepare('{"new": true}')

    def prepare(self, body):
        """What the previous step leaves: the feed in tests/out/feed (feed step) or edited records in ../preview (reports)."""
        if self.kind == "feed":
            d = self.work / "tests/out/feed"; d.mkdir(parents=True, exist_ok=True)
            (d / "index.json").write_text(body)
            (d / "reports-x.json").write_text('{"old": true}')  # the build output also carries the report records
        else:
            if not (self.t / "preview").exists():
                sh("git", "fetch", "-q", "origin", "preview", cwd=self.work)
                sh("git", "worktree", "add", "-q", "../preview", "origin/preview", cwd=self.work)
            (self.t / "preview/assets/severe-conus/reports-x.json").write_text(body)

    def run_step(self, text=None):
        f = self.t / "step.sh"; f.write_text(script(text or (ROOT / WF).read_text(), self.kind))
        env = {**os.environ, "GITHUB_RUN_ID": "1", "PATH": f"{self.bin}:{os.environ['PATH']}"}
        return subprocess.run(["bash", "-e", str(f)], cwd=self.work, capture_output=True, text=True, env=env)

    def published(self, f=None):
        return sh("git", "show", f"preview:{f or STEPS[self.kind][2]}", cwd=self.bare).stdout

    def commits(self):
        return int(sh("git", "rev-list", "--count", "preview", cwd=self.bare).stdout)

    def move_remote_before_first_push(self, path, body):
        """pre-push hook: on our first push, another writer commits `path` to the remote first (non-fast-forward)."""
        exe(self.hooks / "pre-push", f"""#!/bin/sh
[ -f "{self.t}/moved" ] && exit 0; touch "{self.t}/moved"
env -i PATH="$PATH" HOME="$HOME" GIT_AUTHOR_NAME=m GIT_AUTHOR_EMAIL=m@m GIT_COMMITTER_NAME=m GIT_COMMITTER_EMAIL=m@m sh -c '
  cd "{self.t}" && rm -rf mover && git clone -q -b preview "{self.bare}" mover && cd mover &&
  mkdir -p "$(dirname {path})" && printf %s {json.dumps(body)} > {path} && git add -A && git commit -qm "other writer" &&
  git push -q origin preview' >/dev/null 2>&1
exit 0
""")

    def fail_nth(self, **nth):
        """git shim: the nth call of each named verb fails once (transient), e.g. fail_nth(push=1, fetch=2)."""
        lines = "".join(f"""  if [ "$1" = "{v}" ]; then c=$(cat "{self.t}/n-{v}" 2>/dev/null || echo 0); c=$((c+1)); echo $c > "{self.t}/n-{v}"
    if [ $c -eq {n} ]; then echo "shim: transient {v} failure" >&2; exit 1; fi; fi
""" for v, n in nth.items())
        exe(self.bin / "git", "#!/bin/sh\n" + lines + f'exec "{REAL_GIT}" "$@"\n')

    def reject_all_pushes(self):
        exe(self.bare / "hooks/pre-receive", "#!/bin/sh\necho rejected >&2\nexit 1\n")


class FeedStep(Base):
    kind = "feed"
    what = "CONUS feed"

    def test_normal_publish(self):
        r = self.run_step()
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(self.published(), '{"new": true}')

    def test_unchanged_is_not_an_error(self):
        self.prepare('{"old": true}')
        r = self.run_step()
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("nothing to publish", r.stdout)
        self.assertEqual(self.commits(), 1)

    def test_commit_error_fails(self):
        exe(self.hooks / "pre-commit", "#!/bin/sh\nexit 1\n")
        r = self.run_step()
        self.assertNotEqual(r.returncode, 0)
        self.assertEqual(self.published(), '{"old": true}')

    def test_rejected_pushes_fail_visibly_after_three_attempts(self):
        self.reject_all_pushes()
        r = self.run_step()
        self.assertEqual(r.returncode, 1)
        self.assertIn(f"::error::{self.what} NOT published: push to preview failed 3 times", r.stdout)
        self.assertEqual(self.published(), '{"old": true}')

    def test_recoverable_remote_movement_is_retried(self):
        self.move_remote_before_first_push("assets/other.json", '{"other": true}')
        r = self.run_step()
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(self.published(), '{"new": true}')
        self.assertEqual(self.published("assets/other.json"), '{"other": true}')  # the other writer's commit is kept
        self.assertEqual(self.commits(), 3)

    def test_rebase_conflict_aborts_and_fails_visibly(self):
        self.move_remote_before_first_push(STEPS[self.kind][2], '{"theirs": true}')
        r = self.run_step()
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertIn(f"::error::{self.what} NOT published: local changes conflict with newer commits on preview; rebase aborted, nothing pushed", r.stdout)
        self.assertEqual(self.published(), '{"theirs": true}')  # nothing conflicted (no markers) was pushed
        self.assertEqual(self.commits(), 2)

    def test_transient_push_and_fetch_failures_are_retried(self):
        self.fail_nth(push=1, fetch=2 if self.kind == "feed" else 1)  # the feed step's own first fetch precedes the loop
        r = self.run_step()
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("::warning::fetch of preview failed (attempt 1 of 3); retrying", r.stdout)
        self.assertEqual(self.published(), '{"new": true}')

    def test_base_script_had_the_gaps(self):
        base = subprocess.run(["git", "-C", str(ROOT), "show", f"{BASE}:{WF}"], capture_output=True, text=True)
        if base.returncode:
            self.skipTest(f"{BASE} not available")
        self.fail_nth(push=1, pull=1)  # failed push, then failed pull: bash -e leaves the loop with no annotation
        r = self.run_step(base.stdout)
        self.assertEqual(r.returncode, 1)
        self.assertNotIn("::error::", r.stdout)
        self.assertEqual(self.published(), '{"old": true}')


class ReportsStep(FeedStep):
    kind = "reports"
    what = "report records"


class SixMerge(Base):
    """The six-product current merge inside the feed step: merged when it works; on failure the six-product files are
    restored and the Day 2 wind feed is still published; no run file leaves them untouched."""
    kind = "feed"

    def setUp(self):
        super().setUp()
        seed = self.t / "seed6"
        sh("git", "clone", "-q", "-b", "preview", str(self.bare), str(seed), cwd=self.t)
        (seed / "assets/severe-conus-six").mkdir(parents=True); (seed / "assets/severe-conus-six-display").mkdir()
        (seed / "assets/severe-conus-six/index.json").write_text('{"six": "old"}')
        (seed / "assets/severe-conus-six-display/manifest.json").write_text('{"six": "old"}')
        # stub merge: writes the new six index; with SIX_FAIL set it leaves a half-written file and fails
        (seed / "tools/build-conus-six.py").write_text(
            "import os, sys\nfrom pathlib import Path\nassert sys.argv[1] == '--merge'  # supports --merge\n"
            "Path('assets/severe-conus-six/index.json').write_text('{\"six\": \"half\"}' if os.environ.get('SIX_FAIL') else Path(sys.argv[2]).read_text())\n"
            "Path('assets/severe-conus-six/stray.json').write_text('{}')\n"
            "sys.exit(1 if os.environ.get('SIX_FAIL') else 0)\n")
        sh("git", "add", "-A", cwd=seed); sh("git", "commit", "-qm", "six feed", cwd=seed); sh("git", "push", "-q", "origin", "preview", cwd=seed)

    def run6(self, run_file=True, fail=False):
        if run_file:
            d = self.work / "tests/out/current"; d.mkdir(parents=True, exist_ok=True); (d / "six-2026-12-13.json").write_text('{"six": "new"}')
        f = self.t / "step.sh"; f.write_text(script((ROOT / WF).read_text(), "feed"))
        env = {**os.environ, "GITHUB_RUN_ID": "1", "GITHUB_WORKSPACE": str(self.work), "PATH": f"{self.bin}:{os.environ['PATH']}"}
        if fail:
            env["SIX_FAIL"] = "1"
        return subprocess.run(["bash", "-e", str(f)], cwd=self.work, capture_output=True, text=True, env=env)

    def test_merged_with_the_feed(self):
        r = self.run6()
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual((self.published(), self.published("assets/severe-conus-six/index.json")), ('{"new": true}', '{"six": "new"}'))

    def test_failed_merge_restores_six_and_still_publishes_day2(self):
        r = self.run6(fail=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("::warning::six-product current case not merged", r.stdout)
        self.assertEqual((self.published(), self.published("assets/severe-conus-six/index.json")), ('{"new": true}', '{"six": "old"}'))
        self.assertNotIn("stray.json", sh("git", "ls-tree", "-r", "--name-only", "preview", cwd=self.bare).stdout)

    def test_no_run_file_leaves_six_untouched(self):
        r = self.run6(run_file=False)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual((self.published(), self.published("assets/severe-conus-six/index.json")), ('{"new": true}', '{"six": "old"}'))


del Base

if __name__ == "__main__":
    unittest.main(verbosity=2)
