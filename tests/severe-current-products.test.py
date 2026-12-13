#!/usr/bin/env python3
"""Plumbing test for `conus_preview_build.py current-products` (six current CONUS products, no labels).

No network and no HRRR data: the S3 listing, the extraction and the audit are replaced by fakes that write
predictors of the frozen model's exact shape (random values). This checks wiring, windows, null masks, explicit
missing states and the download cap only. It says nothing about forecast skill.

  pip install -r tools/severe/requirements.txt scikit-learn==1.9.1
"""
import json
import sys
import tempfile
import unittest
from argparse import Namespace
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools/severe"))
import conus_preview_build as B  # noqa: E402
from conus_calibration import check_frozen  # noqa: E402

FITTED, MODEL_SHA = check_frozen(B.MODELS, B.MANIFEST)
COORDS, KEEP, NAMES = FITTED["coords"], FITTED["keep"], FITTED["names"]
ISSUE = "2026-12-13"


def full_listing(day, cyc):
    first, last = (6, 30) if cyc == 6 else (24, 48)
    return {f"hrrr.{day}/conus/hrrr.t{cyc:02d}z.wrfsfcf{h:02d}.grib2{s}": f"{day[:4]}-{day[4:6]}-{day[6:]}T{cyc + 1:02d}:{h % 60:02d}:00.000Z"
            for h in range(first, last + 1) for s in ("", ".idx")}


def no_day1_f30(day, cyc):
    objs = full_listing(day, cyc)
    if cyc == 6:
        objs.pop(f"hrrr.{day}/conus/hrrr.t06z.wrfsfcf30.grib2")
    return objs


class Fake:
    """Writes manifest + predictor npz like extract(), and a raw-audit file like audit()."""

    def __init__(self, mb=230, shift=0.0):
        self.calls, self.mb, self.x, self.raws, self.shift = [], mb, {}, {}, shift

    def extract(self, issue, dest, raw, budget_mb, days, target_windows, bounds, extra_samples):
        self.calls.append((issue.hour, days, budget_mb)); self.raws[issue.hour] = Path(raw)
        if self.mb > budget_mb:
            raise ValueError("Download budget exhausted")
        dest = Path(dest); dest.mkdir(parents=True, exist_ok=True)
        rng = np.random.default_rng(issue.hour)
        x = rng.gamma(2.0, 1.0, size=(1, len(COORDS), len(NAMES))).astype(np.float32)
        self.x[days[0]] = x[0]
        np.savez(dest / "p.npz", features=x, coordinates=COORDS + self.shift, feature_names=np.array(NAMES), days=np.array(days))
        (dest / "manifest.json").write_text(json.dumps({"products": [{"file": "p.npz", "sha256": "f" * 64}], "downloaded_bytes": self.mb * 1_000_000}))

    def audit(self, dest, raw, path, extra_samples):
        Path(path).write_text("{}")


def run(listing, fake, budget=1000, raw=None):
    with tempfile.TemporaryDirectory() as t:
        a = Namespace(issue_date=ISSUE, work=Path(t) / "w", budget_mb=budget, output=Path(t) / "out.json", raw=raw)
        B.current_products(a, extract_fn=fake.extract, audit_fn=fake.audit, listing=listing,
                           now=lambda: datetime(2026, 12, 13, 15, 30, tzinfo=timezone.utc))
        fake.work = a.work
        return json.loads(a.output.read_text())


class CurrentProducts(unittest.TestCase):
    def test_six_products_on_the_frozen_grid(self):
        fake = Fake(); d = run(full_listing, fake)
        self.assertEqual((d["status"], d["operational_forecast_eligible"], d["complete"], d["model_sha256"]),
                         ("current_conus_research_run", False, True, MODEL_SHA))
        self.assertEqual([(w["day"], w["model_init_time"], w["valid_start"], w["valid_end"], w["first_forecast_hour"], w["last_forecast_hour"]) for w in d["windows"]],
                         [(1, "2026-12-13T06:00:00+00:00", "2026-12-13T12:00:00+00:00", "2026-12-14T12:00:00+00:00", 6, 30),
                          (2, "2026-12-13T12:00:00+00:00", "2026-12-14T12:00:00+00:00", "2026-12-15T12:00:00+00:00", 24, 48)])
        for w in d["windows"]:
            self.assertEqual(w["status"], "ok")
            self.assertEqual(w["inputs"]["objects"], 50); self.assertEqual(w["inputs"]["missing"], [])
            self.assertEqual(sorted(w["probabilities"]), ["hail", "tornado", "wind"])
            for hz, v in w["probabilities"].items():
                self.assertEqual(len(v), len(COORDS))
                self.assertEqual([x is None for x in v], [not k for k in KEEP.tolist()], f"day{w['day']} {hz}: nulls exactly where unsupported")
                self.assertTrue(all(0 <= x <= 1 for x in v if x is not None))
        self.assertEqual([c[:2] for c in fake.calls], [(6, (1,)), (12, (2,))])

    def test_day2_wind_matches_the_existing_current_path(self):
        fake = Fake(); d = run(full_listing, fake)
        ref = B.gbt(FITTED, json.loads(B.BASELINE.read_text()), fake.x[2])
        got = np.array([np.nan if x is None else x for x in d["windows"][1]["probabilities"]["wind"]])
        self.assertTrue(np.allclose(np.nan_to_num(got, nan=-1), np.nan_to_num(np.round(ref, 6), nan=-1), atol=1e-6))

    def test_incomplete_cycle_is_missing_not_substituted(self):
        fake = Fake(); d = run(no_day1_f30, fake)
        w1, w2 = d["windows"]
        self.assertEqual((w1["status"], w1["probabilities"], d["complete"]), ("missing", None, False))
        self.assertIn("1 of 50 HRRR objects not listed", w1["reason"])
        self.assertEqual(w1["inputs"]["missing"], ["hrrr.20261213/conus/hrrr.t06z.wrfsfcf30.grib2"])
        self.assertEqual(w2["status"], "ok")
        self.assertEqual([c[0] for c in fake.calls], [12], "no extraction for the incomplete cycle, and no other cycle tried")

    def test_one_download_cap_across_both_cycles(self):
        fake = Fake(mb=300); d = run(full_listing, fake, budget=500)
        self.assertEqual([c[2] for c in fake.calls], [500, 200])
        self.assertEqual((d["windows"][0]["status"], d["windows"][1]["status"]), ("ok", "missing"))
        self.assertIn("Download budget exhausted", d["windows"][1]["reason"])

    def test_one_grib_cache_per_cycle(self):
        # The cache is keyed by forecast hour: 06Z f24 and 12Z f24 must never share a directory.
        fake = Fake(); run(full_listing, fake)
        self.assertEqual({h: r.relative_to(fake.work).as_posix() for h, r in fake.raws.items()}, {6: "raw/t06z", 12: "raw/t12z"})
        fake = Fake(); run(full_listing, fake, raw=Path("/cache/day2-wind-12z"))
        self.assertEqual(fake.raws[12], Path("/cache/day2-wind-12z"), "--raw is the 12Z wind cache")
        self.assertEqual(fake.raws[6].relative_to(fake.work).as_posix(), "raw/t06z", "--raw is never used for the 06Z cycle")

    def test_grid_round_off_accepted_real_mismatch_refused(self):
        d = run(full_listing, Fake(shift=6e-14))
        self.assertTrue(d["complete"], "float round-off on the grid is the same grid")
        d = run(full_listing, Fake(shift=1e-3))
        self.assertEqual([w["status"] for w in d["windows"]], ["missing", "missing"])
        self.assertTrue(all("differ from the frozen model" in w["reason"] for w in d["windows"]))

    def test_archived_years_refused(self):
        with self.assertRaises(ValueError):
            B.current_products(Namespace(issue_date="2024-05-25", work=Path("/nonexistent"), budget_mb=1, output=Path("/nonexistent/x")))


if __name__ == "__main__":
    unittest.main()
