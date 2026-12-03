#!/usr/bin/env python3
"""Shadow publication test for the data-only CONUS feed branch (heads-up #76 feed-path plan). Offline: a local bare
repository stands in for GitHub; nothing is pushed anywhere real. Uses the feed committed on this checkout as the
'built feed' and checks that tools/publish-conus-feed.sh, run from this source checkout, publishes exactly what the
preview branch serves today, to the data paths only."""
import hashlib, json, os, shutil, subprocess, tempfile, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUB = ROOT / "tools/publish-conus-feed.sh"
DATA_PATHS = ("assets/severe-conus/", "assets/severe-conus-display/", "assets/severe-conus-land.json")
BR = "severe-conus-feed"
sha = lambda b: hashlib.sha256(b).hexdigest()


def git(cwd, *a, check=True):
    env = {**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t"}
    return subprocess.run(["git", "-C", str(cwd), *a], check=check, capture_output=True, text=True, env=env).stdout.strip()


class Shadow(unittest.TestCase):
    def setUp(self):
        self.t = Path(tempfile.mkdtemp())
        self.remote = self.t / "remote.git"
        git(self.t, "init", "-q", "--bare", str(self.remote))
        # Seed the data-only branch (orphan): yesterday's feed shape + land mask, nothing else.
        seed = self.t / "seed"
        git(self.t, "init", "-q", "-b", BR, str(seed))
        (seed / "assets/severe-conus").mkdir(parents=True)
        shutil.copy(ROOT / "assets/severe-conus-land.json", seed / "assets/severe-conus-land.json")
        (seed / "assets/severe-conus/current-2026-12-02.json").write_text('{"stale": true}')
        git(seed, "add", "-A"); git(seed, "commit", "-qm", "seed")
        git(seed, "remote", "add", "origin", str(self.remote)); git(seed, "push", "-q", "origin", BR)
        self.data = self.t / "data"
        git(self.t, "clone", "-q", "-b", BR, str(self.remote), str(self.data))
        self.feed = self.t / "feed"
        shutil.copytree(ROOT / "assets/severe-conus", self.feed)

    def tearDown(self):
        shutil.rmtree(self.t, ignore_errors=True)

    def publish(self, msg="CONUS research preview feed (run 1)"):
        return subprocess.run(["bash", str(PUB), str(self.feed), str(self.data), str(ROOT), BR, msg], capture_output=True, text=True)

    def remote_tree(self):
        return git(self.remote, "ls-tree", "-r", "--name-only", BR).splitlines()

    def test_publishes_exactly_the_served_feed_to_data_paths_only(self):
        r = self.publish(); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        tree = self.remote_tree()
        self.assertTrue(all(p.startswith(DATA_PATHS) for p in tree), tree)
        self.assertNotIn("assets/severe-conus/current-2026-12-02.json", tree)  # yesterday's case removed
        for sub in ("assets/severe-conus", "assets/severe-conus-display"):  # byte-identical to what the preview branch serves
            for f in (ROOT / sub).glob("*.json"):
                self.assertEqual(git(self.remote, "rev-parse", f"{BR}:{sub}/{f.name}"), git(ROOT, "hash-object", str(f)), f.name)
        self.assertEqual(sorted(p for p in tree if p.startswith("assets/severe-conus/")),
                         sorted(f"assets/severe-conus/{f.name}" for f in (ROOT / "assets/severe-conus").glob("*.json")))

    def test_published_feed_is_self_consistent(self):
        self.assertEqual(self.publish().returncode, 0)
        d = self.data / "assets"
        idx = json.loads((d / "severe-conus/index.json").read_text()); man = json.loads((d / "severe-conus-display/manifest.json").read_text())
        self.assertEqual(sha((d / "severe-conus/grid.json").read_bytes()), idx["grid"]["sha256"])
        self.assertEqual(man["land_sha256"], sha((d / "severe-conus-land.json").read_bytes()))
        for c in idx["cases"]:
            self.assertEqual(sha((d / "severe-conus" / c["file"]).read_bytes()), c["sha256"], c["id"])
            e = man["cases"][c["id"]]
            self.assertEqual(e["case_sha256"], c["sha256"])
            self.assertEqual(sha((d / "severe-conus-display" / e["file"]).read_bytes()), e["sha256"])
            for k in ("model_init_time", "valid_start", "valid_end"):
                self.assertTrue(c.get(k), (c["id"], k))
        self.assertTrue(idx.get("built_at"))

    def test_republish_same_feed_is_a_no_op(self):
        self.assertEqual(self.publish().returncode, 0)
        head = git(self.remote, "rev-parse", BR)
        r = self.publish("run 2"); self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("nothing to publish", r.stdout)
        self.assertEqual(git(self.remote, "rev-parse", BR), head)

    def test_concurrent_writer_is_rebased_not_overwritten(self):
        other = self.t / "other"
        git(self.t, "clone", "-q", "-b", BR, str(self.remote), str(other))
        (other / "assets/severe-conus-display").mkdir(parents=True, exist_ok=True)
        (other / "assets/severe-conus-display/.keep").write_text("")
        git(other, "add", "-A"); git(other, "commit", "-qm", "concurrent"); git(other, "push", "-q", "origin", BR)
        r = self.publish(); self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        log = git(self.remote, "log", "--format=%s", BR).splitlines()
        self.assertEqual(log[:3], ["CONUS research preview feed (run 1)", "concurrent", "seed"])

    def test_refuses_non_data_paths(self):
        (self.data / "README.md").write_text("not data")
        r = self.publish(); self.assertNotEqual(r.returncode, 0)
        self.assertIn("non-data", r.stdout + r.stderr)
        self.assertEqual(git(self.remote, "log", "--format=%s", "-1", BR), "seed")

    def test_source_checkout_untouched(self):
        before = git(ROOT, "status", "--porcelain", "--", "assets")
        self.assertEqual(self.publish().returncode, 0)
        self.assertEqual(git(ROOT, "status", "--porcelain", "--", "assets"), before)


if __name__ == "__main__":
    unittest.main(verbosity=2)
