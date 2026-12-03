#!/usr/bin/env python3
"""The Day 2 feed publish step, run for real against a local bare repo (no network, no Actions).
Runs the exact 'Push the feed to the preview branch' script from .github/workflows/severe-conus-preview.yml with
bash -e (as Actions does) and checks: a normal publish lands; a rejected push FAILS the step visibly and leaves the
previous feed; an unchanged feed exits 0 without a commit; a commit error FAILS the step. BASE_REF (default
c909b983) is also run to document the old behaviour (a commit error there exited 0 silently)."""
import json, os, subprocess, tempfile, unittest
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[1]
WF = ".github/workflows/severe-conus-preview.yml"
STEP = "Push the feed to the preview branch"
BASE = os.environ.get("BASE_REF", "c909b983")


def script(text):
    steps = yaml.safe_load(text)["jobs"]["build"]["steps"]
    return next(s["run"] for s in steps if s.get("name") == STEP)


def sh(*a, cwd, check=True):
    return subprocess.run(list(a), cwd=cwd, check=check, capture_output=True, text=True)


class PublishStep(unittest.TestCase):
    def setUp(self):
        self.t = Path(tempfile.mkdtemp())
        bare, seed, self.work = self.t / "origin.git", self.t / "seed", self.t / "work"
        env = {"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t"}
        os.environ.update(env)
        sh("git", "init", "-q", "--bare", "-b", "main", str(bare), cwd=self.t)
        sh("git", "init", "-q", "-b", "preview", str(seed), cwd=self.t)
        (seed / "tools").mkdir(); (seed / "tools/build-conus-display.py").write_text(
            "from pathlib import Path\nd = Path('assets/severe-conus-display'); d.mkdir(exist_ok=True)\n"
            "(d / 'manifest.json').write_text(Path('assets/severe-conus/index.json').read_text())\n")
        (seed / "assets/severe-conus").mkdir(parents=True); (seed / "assets/severe-conus/index.json").write_text('{"old": true}')
        (seed / "assets/severe-conus-display").mkdir(); (seed / "assets/severe-conus-display/manifest.json").write_text('{"old": true}')
        sh("git", "add", "-A", cwd=seed); sh("git", "commit", "-qm", "old feed", cwd=seed)
        sh("git", "push", "-q", str(bare), "preview", cwd=seed)
        sh("git", "init", "-q", "-b", "main", str(self.work), cwd=self.t)
        (self.work / "research/severe/conus-preview").mkdir(parents=True)
        (self.work / "research/severe/conus-preview/request.json").write_text(json.dumps({"preview_branch": "preview"}))
        (self.work / "x").write_text("x"); sh("git", "add", "-A", cwd=self.work); sh("git", "commit", "-qm", "w", cwd=self.work)
        sh("git", "remote", "add", "origin", str(bare), cwd=self.work)
        self.bare = bare
        self.feed('{"new": true}')

    def feed(self, body):
        d = self.work / "tests/out/feed"; d.mkdir(parents=True, exist_ok=True)
        (d / "index.json").write_text(body)

    def run_step(self, text):
        f = self.t / "step.sh"; f.write_text(script(text))
        env = {**os.environ, "GITHUB_RUN_ID": "1"}
        r = subprocess.run(["bash", "-e", str(f)], cwd=self.work, capture_output=True, text=True, env=env)
        sh("git", "worktree", "remove", "--force", "../preview", cwd=self.work, check=False)
        return r

    def published(self):
        return sh("git", "show", "preview:assets/severe-conus/index.json", cwd=self.bare).stdout

    def reject_pushes(self):
        h = self.bare / "hooks/pre-receive"; h.write_text("#!/bin/sh\necho rejected >&2\nexit 1\n"); h.chmod(0o755)

    def fail_commits(self):
        hooks = self.t / "hooks"; hooks.mkdir(exist_ok=True)
        (hooks / "pre-commit").write_text("#!/bin/sh\nexit 1\n"); (hooks / "pre-commit").chmod(0o755)
        sh("git", "config", "core.hooksPath", str(hooks), cwd=self.work)

    def cand(self):
        return (ROOT / WF).read_text()

    def test_normal_publish(self):
        r = self.run_step(self.cand())
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(self.published(), '{"new": true}')

    def test_rejected_push_fails_visibly(self):
        self.reject_pushes()
        r = self.run_step(self.cand())
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("::error::CONUS feed NOT published", r.stdout)
        self.assertEqual(self.published(), '{"old": true}')  # previous feed stays; viewer staleness covers it

    def test_unchanged_feed_is_not_an_error(self):
        self.feed('{"old": true}')
        r = self.run_step(self.cand())
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("feed unchanged: nothing to publish", r.stdout)
        self.assertEqual(sh("git", "rev-list", "--count", "preview", cwd=self.bare).stdout.strip(), "1")

    def test_commit_error_fails(self):
        self.fail_commits()
        r = self.run_step(self.cand())
        self.assertNotEqual(r.returncode, 0)
        self.assertEqual(self.published(), '{"old": true}')

    def test_base_behaviour_documented(self):
        base = subprocess.run(["git", "-C", str(ROOT), "show", f"{BASE}:{WF}"], capture_output=True, text=True)
        if base.returncode:
            self.skipTest(f"{BASE} not available")
        self.fail_commits()
        r = self.run_step(base.stdout)
        self.assertEqual(r.returncode, 0)  # the old '|| exit 0' reported success with nothing published
        self.assertEqual(self.published(), '{"old": true}')
        sh("git", "config", "--unset", "core.hooksPath", cwd=self.work)
        self.reject_pushes()
        r = self.run_step(base.stdout)
        self.assertNotEqual(r.returncode, 0)  # a rejected push already failed the step before this fix (silently: no ::error::)
        self.assertNotIn("::error::", r.stdout)


if __name__ == "__main__":
    unittest.main(verbosity=2)
