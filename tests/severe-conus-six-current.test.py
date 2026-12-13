#!/usr/bin/env python3
"""End-to-end check of a current six-product case in the CONUS preview feed, on a temporary copy of the feed.

Builds a SYNTHETIC current research run (the values of the archived 2024-05-15 products, re-labelled with 2026
windows; Day 1 marked missing), merges it with `tools/build-conus-six.py --merge`, builds the prebuilt contours
with `tools/build-conus-display.py --six`, and checks: the replay cases and their files are unchanged, the current
case carries 3 drawn products and 3 explicit missing ones, the index status says current + replay, and a second
merge replaces the first current case (its files are deleted). Nothing in the repository is modified.

  pip install shapely==2.2.0
"""
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sha = lambda b: hashlib.sha256(b).hexdigest()
COPY = ["assets/severe-conus", "assets/severe-conus-six", "assets/severe-conus-six-display", "assets/severe-conus-land.json",
        "tools/build-conus-six.py", "tools/build-conus-display.py", "tools/conus-contours-raw.js", "assets/vendor/d3-delaunay-6.0.4.js",
        "assets/severe-research-contours.js"]


def synthetic_run(root, issue, day1_missing):
    grid = json.loads((root / "assets/severe-conus/grid.json").read_text())
    six = json.loads((root / "assets/severe-conus-six/index.json").read_text())
    src = next(c for c in six["cases"] if c["id"] == "six-2024-05-15")
    y, m, d = issue.split("-"); nxt = f"{y}-{m}-{int(d) + 1:02d}"; nxt2 = f"{y}-{m}-{int(d) + 2:02d}"
    spans = {1: (f"{issue}T06:00:00+00:00", f"{issue}T12:00:00+00:00", f"{nxt}T12:00:00+00:00", 6, 30),
             2: (f"{issue}T12:00:00+00:00", f"{nxt}T12:00:00+00:00", f"{nxt2}T12:00:00+00:00", 24, 48)}
    windows = []
    for day in (1, 2):
        init, start, end, f0, f1 = spans[day]
        w = {"day": day, "model": "hrrr-v4", "model_init_time": init, "valid_start": start, "valid_end": end, "first_forecast_hour": f0,
             "last_forecast_hour": f1, "historical_public_availability_verified": False,
             "inputs": {"cycle": init, "hours": [f0, f1], "objects": 50, "missing": [], "first_listed": f"{issue}T07:00:00.000Z", "last_listed": f"{issue}T07:38:08.000Z"}}
        if day == 1 and day1_missing:
            windows.append({**w, "status": "missing", "reason": "1 of 50 HRRR objects not listed on S3", "probabilities": None})
            continue
        probs = {hz: json.loads((root / "assets/severe-conus-six" / src["products"][f"day{day}-{hz}"]["file"]).read_text())["probabilities"][hz]
                 for hz in ("tornado", "wind", "hail")}
        windows.append({**w, "status": "ok", "predictor_sha256": "a" * 64, "audit_sha256": "b" * 64, "downloaded_bytes": 229_000_000, "probabilities": probs})
    return {"schema_version": 1, "status": "current_conus_research_run", "operational_forecast_eligible": False, "issue_date": issue,
            "model": "conus_gbt", "model_sha256": six["model"]["sha256"], "source_model": "hrrr-v4 only (no RRFS, no blend)",
            "coordinates": grid["coordinates"], "supported": [bool(x) for x in grid["supported"]], "windows": windows,
            "complete": not day1_missing, "generated_at": f"{issue}T15:30:00+00:00"}


class CurrentSixFeed(unittest.TestCase):
    def test_merge_build_and_replace(self):
        with tempfile.TemporaryDirectory() as t:
            root = Path(t)
            for c in COPY:
                (root / c).parent.mkdir(parents=True, exist_ok=True)
                (shutil.copytree if (ROOT / c).is_dir() else shutil.copy2)(ROOT / c, root / c)
            six_dir = root / "assets/severe-conus-six"
            before = {p.name: sha(p.read_bytes()) for p in six_dir.glob("2024-*.json")}
            old_index = json.loads((six_dir / "index.json").read_text())
            run1 = root / "current-2026-12-13.json"; run1.write_text(json.dumps(synthetic_run(root, "2026-12-13", True)))
            py = sys.executable
            subprocess.run([py, "tools/build-conus-six.py", "--merge", str(run1)], cwd=root, check=True, capture_output=True)
            subprocess.run([py, "tools/build-conus-display.py", "--six"], cwd=root, check=True, capture_output=True)
            ix = json.loads((six_dir / "index.json").read_text())
            self.assertEqual(ix["status"], "research_current_and_replay")
            self.assertEqual([c["id"] for c in ix["cases"]], [c["id"] for c in old_index["cases"]] + ["cur6-2026-12-13"])
            self.assertEqual([c for c in ix["cases"] if c["kind"] == "replay"], old_index["cases"], "replay cases unchanged")
            self.assertEqual({p.name: sha(p.read_bytes()) for p in six_dir.glob("2024-*.json")}, before, "replay files byte-identical")
            cur = ix["cases"][-1]
            self.assertEqual((cur["kind"], cur["generated_at"], cur["reports"]["status"]), ("current", "2026-12-13T15:30:00+00:00", "not_verified"))
            miss = {k for k, p in cur["products"].items() if p.get("status") == "missing"}
            self.assertEqual(miss, {"day1-tornado", "day1-wind", "day1-hail"})
            self.assertTrue(all(cur["products"][k]["reason"] == "1 of 50 HRRR objects not listed on S3" for k in miss))
            man = json.loads((root / "assets/severe-conus-six-display/manifest.json").read_text())
            for k in ("day2-tornado", "day2-wind", "day2-hail"):
                p = cur["products"][k]; b = (six_dir / p["file"]).read_bytes(); d = json.loads(b)
                self.assertEqual((sha(b), d["status"], d["case_id"], d["product"], d["inputs"]["last_listed"]),
                                 (p["sha256"], "current_conus_research_run", "cur6-2026-12-13", k, "2026-12-13T07:38:08.000Z"))
                self.assertEqual(man["products"]["cur6-2026-12-13:" + k]["case_sha256"], p["sha256"])
            self.assertFalse(any(k.startswith("cur6-2026-12-13:day1") for k in man["products"]), "nothing drawn for missing products")
            self.assertEqual(len(man["products"]), 18 + 3)
            # next day: the earlier current case and its files are replaced
            run2 = root / "current-2026-12-14.json"; run2.write_text(json.dumps(synthetic_run(root, "2026-12-14", False)))
            subprocess.run([py, "tools/build-conus-six.py", "--merge", str(run2)], cwd=root, check=True, capture_output=True)
            ix2 = json.loads((six_dir / "index.json").read_text())
            self.assertEqual([c["id"] for c in ix2["cases"] if c["kind"] == "current"], ["cur6-2026-12-14"])
            self.assertEqual(sorted(p.name for p in six_dir.glob("2026-12-13-*.json")), [], "the earlier current files are deleted")
            self.assertEqual(len([p for p in ix2["cases"][-1]["products"].values() if p.get("status") == "ok"]), 6)
            self.assertEqual({p.name: sha(p.read_bytes()) for p in six_dir.glob("2024-*.json")}, before)
            # a replay file that drifted from its recorded sha256 stops the merge
            victim = next(six_dir.glob("2024-04-15-day1-wind.json")); victim.write_bytes(victim.read_bytes() + b" ")
            r = subprocess.run([py, "tools/build-conus-six.py", "--merge", str(run1)], cwd=root, capture_output=True, text=True)
            self.assertNotEqual(r.returncode, 0); self.assertIn("differs from its recorded sha256", r.stderr)
        self.assertEqual(subprocess.run(["git", "status", "--porcelain", "--", "assets/severe-conus", "assets/severe-conus-six", "assets/severe-conus-six-display"], cwd=ROOT, capture_output=True, text=True).stdout, "")


if __name__ == "__main__":
    unittest.main()
