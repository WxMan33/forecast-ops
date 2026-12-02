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
        now = datetime(2026, 12, 1, 15, 23, tzinfo=UTC)
        hrrr_fallback_date = date(2026, 11, 30)
        self.assertEqual(M.rrfs_collection_date(now), date(2026, 12, 1))
        self.assertNotEqual(M.rrfs_collection_date(now), hrrr_fallback_date)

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
        self.assertEqual(status, "missed")
        self.assertIn("wrfsfcf48.grib2", detail["reason"])
        self.assertIn("retry window ended 15:53 UTC", detail["reason"])
        self.assertLessEqual(clock.now(), datetime(2026, 12, 1, 15, 53, tzinfo=UTC))

    def test_retry_never_crosses_publication_deadline(self):
        # A run starting at 17:45 may only poll until 18:00 UTC, never later.
        clock = Clock(datetime(2026, 12, 1, 17, 45, tzinfo=UTC))
        check = lambda d: ["x"]  # noqa: E731
        status, detail = M.wait_for_hrrr(date(2026, 12, 1), check, clock.now, clock.sleep)
        self.assertEqual(status, "missed")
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


if __name__ == "__main__":
    unittest.main(verbosity=2)
