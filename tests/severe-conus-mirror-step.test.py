#!/usr/bin/env python3
"""The step that copies the published CONUS preview feed to main (feeds/severe-conus/), run for real against a local
bare repo (no network, no Actions). It runs the exact step script from .github/workflows/severe-conus-preview.yml with
bash -eo pipefail, as Actions does. Remote movement on main is injected by a pre-push hook; `sleep` is a no-op."""
import os, shutil, stat, subprocess, tempfile, unittest
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[1]
WF = ROOT / ".github/workflows/severe-conus-preview.yml"
NAME = "Mirror the published feed to main (feeds/severe-conus/, read same-origin by the live Severe page)"
DIRS = ("severe-conus", "severe-conus-display", "severe-conus-six", "severe-conus-six-display")


def script():
    return next(s["run"] for s in yaml.safe_load(WF.read_text())["jobs"]["build"]["steps"] if s.get("name") == NAME)


def sh(*a, cwd, check=True, env=None):
    return subprocess.run(list(a), cwd=cwd, check=check, capture_output=True, text=True, env=env)


class Mirror(unittest.TestCase):
    def setUp(self):
        self.t = Path(tempfile.mkdtemp())
        os.environ.update({"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t"})
        self.bare, seed = self.t / "origin.git", self.t / "seed"
        sh("git", "init", "-q", "--bare", "-b", "main", str(self.bare), cwd=self.t)
        sh("git", "init", "-q", "-b", "main", str(seed), cwd=self.t)
        (seed / "severe.html").write_text("page\n"); (seed / "feeds").mkdir(); (seed / "feeds/rrfs-cvg.json").write_text("{}\n")
        sh("git", "add", "-A", cwd=seed); sh("git", "commit", "-qm", "main", cwd=seed); sh("git", "push", "-q", str(self.bare), "main", cwd=seed)
        self.seed = seed
        # the job's workspace (research branch checkout) and the preview worktree beside it, as in the build job
        self.work = self.t / "ws" / "work"; self.work.mkdir(parents=True)
        sh("git", "init", "-q", "-b", "research", str(self.work), cwd=self.t)
        (self.work / "x").write_text("x"); sh("git", "add", "-A", cwd=self.work); sh("git", "commit", "-qm", "r", cwd=self.work)
        sh("git", "remote", "add", "origin", str(self.bare), cwd=self.work)
        self.preview = self.t / "ws" / "preview"
        for d in DIRS:
            (self.preview / "assets" / d).mkdir(parents=True)
            (self.preview / "assets" / d / "index.json").write_text(f'{{"{d}": 1}}\n')
        self.bin = self.t / "bin"; self.bin.mkdir()
        (self.bin / "sleep").write_text("#!/bin/sh\nexit 0\n"); (self.bin / "sleep").chmod(0o755)
        self.hooks = self.t / "hooks"; self.hooks.mkdir()
        sh("git", "config", "core.hooksPath", str(self.hooks), cwd=self.work)

    def tearDown(self):
        shutil.rmtree(self.t, ignore_errors=True)

    def run_step(self):
        env = {**os.environ, "PATH": f"{self.bin}:{os.environ['PATH']}", "GITHUB_RUN_ID": "42"}
        return subprocess.run(["bash", "-eo", "pipefail", "-c", script()], cwd=self.work, capture_output=True, text=True, env=env)

    def main_files(self):
        out = sh("git", "ls-tree", "-r", "--name-only", "main", cwd=self.bare).stdout.split()
        return sorted(out)

    def test_copies_exactly_the_four_directories(self):
        r = self.run_step(); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("main copy updated", r.stdout)
        files = self.main_files()
        for d in DIRS: self.assertIn(f"feeds/severe-conus/assets/{d}/index.json", files)
        self.assertIn("severe.html", files); self.assertIn("feeds/rrfs-cvg.json", files)
        changed = sh("git", "diff", "--name-only", "main~1", "main", cwd=self.bare).stdout.split()
        self.assertTrue(changed and all(p.startswith("feeds/severe-conus/") for p in changed), changed)

    def test_unchanged_feed_makes_no_commit(self):
        self.assertEqual(self.run_step().returncode, 0)
        head = sh("git", "rev-parse", "main", cwd=self.bare).stdout
        r = self.run_step(); self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("main copy unchanged", r.stdout)
        self.assertEqual(sh("git", "rev-parse", "main", cwd=self.bare).stdout, head)

    def test_removed_file_is_removed_on_main(self):
        self.assertEqual(self.run_step().returncode, 0)
        extra = self.preview / "assets/severe-conus/old.json"; extra.write_text("{}\n")
        self.assertEqual(self.run_step().returncode, 0)
        self.assertIn("feeds/severe-conus/assets/severe-conus/old.json", self.main_files())
        extra.unlink(); self.assertEqual(self.run_step().returncode, 0)
        self.assertNotIn("feeds/severe-conus/assets/severe-conus/old.json", self.main_files())

    def test_main_moved_during_push_is_retried_from_fresh_copy(self):
        hook = self.hooks / "pre-push"
        hook.write_text(f"""#!/bin/sh
[ -f {self.t}/moved ] && exit 0
touch {self.t}/moved
cd {self.seed} && git pull -q {self.bare} main && echo more > other.txt && git add other.txt && git commit -qm other && git push -q {self.bare} HEAD:main
""")
        hook.chmod(0o755)
        r = self.run_step(); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("retrying from a fresh copy", r.stdout)
        files = self.main_files()
        self.assertIn("other.txt", files); self.assertIn("feeds/severe-conus/assets/severe-conus/index.json", files)

    def test_missing_directory_refuses(self):
        shutil.rmtree(self.preview / "assets/severe-conus-six")
        r = self.run_step(); self.assertNotEqual(r.returncode, 0)
        self.assertIn("severe-conus-six missing", r.stdout)
        self.assertNotIn("feeds/severe-conus/assets/severe-conus/index.json", self.main_files())

    def test_refuses_links_in_the_feed(self):
        os.symlink("../../../severe.html", self.preview / "assets/severe-conus/link.json")
        r = self.run_step(); self.assertNotEqual(r.returncode, 0)
        self.assertIn("links in the published feed", r.stdout); self.assertIn("link.json", r.stdout)
        self.assertNotIn("feeds/severe-conus/assets/severe-conus/index.json", self.main_files())

    def test_refuses_change_outside_feed_path(self):
        # a cp that also edits a file outside feeds/severe-conus/ in the main worktree: the guard must refuse to commit
        real = shutil.which("cp")
        (self.bin / "cp").write_text(f"#!/bin/sh\n{real} \"$@\" && echo tampered >> ../main/severe.html\n")
        (self.bin / "cp").chmod(0o755)
        # only feeds/severe-conus is staged, so the stray edit never reaches main; the commit holds feed paths only
        r = self.run_step(); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(sh("git", "show", "main:severe.html", cwd=self.bare).stdout, "page\n")
        changed = sh("git", "diff", "--name-only", "main~1", "main", cwd=self.bare).stdout.split()
        self.assertTrue(changed and all(p.startswith("feeds/severe-conus/") for p in changed), changed)

    def test_guard_refuses_a_staged_path_outside(self):
        # the second line of defence: if anything outside feeds/severe-conus/ were staged, nothing is committed or pushed
        real = shutil.which("git")
        (self.bin / "git").write_text(
            f"#!/bin/sh\n{real} \"$@\" || exit $?\n"
            f"case \"$*\" in *'add -A feeds/severe-conus'*) echo x >> ../main/severe.html; {real} -C ../main add severe.html;; esac\n")
        (self.bin / "git").chmod(0o755)
        r = self.run_step(); self.assertNotEqual(r.returncode, 0)
        self.assertIn("outside feeds/severe-conus/", r.stdout); self.assertIn("severe.html", r.stdout)
        self.assertNotIn("feeds/severe-conus/assets/severe-conus/index.json", self.main_files())
        self.assertEqual(sh("git", "show", "main:severe.html", cwd=self.bare).stdout, "page\n")


if __name__ == "__main__":
    unittest.main(verbosity=1)
