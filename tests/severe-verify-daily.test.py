import csv
import json
import math
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools.severe.verify_daily import parse_spc, score


class DailyReportVerification(unittest.TestCase):
    def setUp(self):
        self.start = datetime(2026, 12, 6, 12, tzinfo=timezone.utc)
        self.end = datetime(2026, 12, 7, 12, tzinfo=timezone.utc)
        self.grid = [[-90.0, 35.0], [-90.2, 35.0], [-85.0, 40.0], [-90.0, 35.2]]
        self.forecast = {
            "id": "2026120606-day1", "model_sha256": "a" * 64,
            "valid_start": self.start.isoformat(), "valid_end": self.end.isoformat(),
            "probabilities": {"tornado": [.2, .1, .01, .04], "wind": [.5, .3, .1, .02], "hail": [.2, .1, .05, .01]},
        }
        self.csv = """Time,F_Scale,Location,County,State,Lat,Lon,Comments
1200,UNK,Window start,County,MS,35.0,-90.0,(JAN)
1159,UNK,Last minute,County,MS,35.0,-90.0,(JAN)
Time,Speed,Location,County,State,Lat,Lon,Comments
1201,58,Wind meets threshold,County,MS,35.0,-90.0,(JAN)
1202,UNK,Wind unknown,County,MS,40.0,-85.0,(JAN)
1203,55,Wind below threshold,County,MS,35.0,-90.0,(JAN)
Time,Size,Location,County,State,Lat,Lon,Comments
1204,100,Hail meets threshold,County,MS,35.0,-90.0,(JAN)
1205,UNK,Hail unknown,County,MS,40.0,-85.0,(JAN)
"""

    def test_spc_storm_day_edges_and_thresholds(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "reports.csv"
            path.write_text(self.csv)
            rows = parse_spc(path, self.start, self.end)
        self.assertEqual([(r["hazard"], r["magnitude_unknown"]) for r in rows], [
            ("tornado", False), ("tornado", False), ("wind", False), ("wind", True), ("hail", False), ("hail", True),
        ])
        self.assertEqual(rows[0]["time_utc"], "2026-12-06T12:00:00Z")
        self.assertEqual(rows[1]["time_utc"], "2026-12-07T11:59:00Z")

    def test_scores_and_geojson_share_25_mile_neighborhood_and_keep_unknown(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "reports.csv"
            path.write_text(self.csv)
            reports = parse_spc(path, self.start, self.end)
        summary, points, grids = score(self.forecast, self.grid, reports)
        self.assertEqual(len(points["features"]), 6)
        self.assertEqual(summary["reports"]["wind"], {"qualifying_report_count": 1, "unknown_magnitude_report_count": 1})
        wind = summary["hazards"]["wind"]
        self.assertEqual(wind["excluded_unknown_points"], 1)
        self.assertEqual(wind["positive_sample_points"], 3)
        self.assertEqual(wind["scored_sample_points"], 3)
        expected = ((.5 - 1) ** 2 + (.3 - 1) ** 2 + (.02 - 1) ** 2) / 3
        self.assertTrue(math.isclose(wind["brier_snapshot"], expected))
        self.assertEqual(grids["wind"]["features"][0]["properties"]["observed_report_neighborhood"], 1)
        self.assertIsNone(grids["wind"]["features"][2]["properties"]["observed_report_neighborhood"])
        self.assertEqual(grids["wind"]["features"][3]["properties"]["observed_report_neighborhood"], 1)
        self.assertIn("not proof of no hazard", wind["interpretation"])

    def test_mask_excludes_only_requested_grid_indices(self):
        reports = [{"hazard": "tornado", "lon": -90, "lat": 35, "magnitude_unknown": False}]
        summary, _, grids = score(self.forecast, self.grid, reports, hidden=[0])
        self.assertEqual(summary["hazards"]["tornado"]["scored_sample_points"], 3)
        self.assertEqual(len(grids["tornado"]["features"]), 3)
        self.assertEqual(grids["tornado"]["features"][0]["properties"]["observed_report_neighborhood"], 1)

    def test_invalid_window_refused(self):
        forecast = dict(self.forecast)
        forecast["valid_end"] = "2026-12-07T11:59:00+00:00"
        with self.assertRaisesRegex(ValueError, "exact 12Z–12Z"):
            score(forecast, self.grid, [], [])


if __name__ == "__main__":
    unittest.main()
