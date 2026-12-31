"""RAP reader pure-function checks (no GRIB file needed)."""
import math
import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from rap import dewpoint_from_rh, nearest_index, rotate_to_earth  # noqa: E402


def test_no_rotation_on_the_central_meridian():
    u, v = rotate_to_earth(10.0, 0.0, 265.0, 265.0, 25.0)
    assert (u, v) == pytest.approx((10.0, 0.0))


def test_rotation_angle_and_sense_east_of_centre():
    # 30 deg east of LoV on a 25 deg tangent grid: angle = sin(25)*30 = 12.68 deg.
    # Meridians converge toward the projection centre, so east of LoV grid north
    # points east of true north: a wind toward grid north has a positive true u.
    a = math.sin(math.radians(25)) * 30
    u, v = rotate_to_earth(0.0, 10.0, 295.0, 265.0, 25.0)
    assert u == pytest.approx(10 * math.sin(math.radians(a)))
    assert v == pytest.approx(10 * math.cos(math.radians(a)))
    # west of centre the sense reverses
    u2, _ = rotate_to_earth(0.0, 10.0, 235.0, 265.0, 25.0)
    assert u2 == pytest.approx(-u)
    # longitudes given as -65 and 295 are the same place
    assert rotate_to_earth(0.0, 10.0, -65.0, 265.0, 25.0)[0] == pytest.approx(u)


def test_rotation_preserves_speed():
    u, v = rotate_to_earth(np.array([3.0, -7.0]), np.array([4.0, 2.0]), 250.0, 265.0, 25.0)
    assert np.hypot(u, v) == pytest.approx(np.hypot([3.0, -7.0], [4.0, 2.0]))


def test_nearest_index_crosses_longitude_conventions():
    lat = np.array([[39.0, 39.0], [40.0, 40.0]])
    lon = np.array([[275.0, 276.0], [275.0, 276.0]])   # 0..360 grid
    j, i, km = nearest_index(lat, lon, 39.9, -84.1)    # -84.1 == 275.9
    assert (j, i) == (1, 1) and km < 15


def test_dewpoint_from_rh():
    assert dewpoint_from_rh(20.0, 100.0) == pytest.approx(20.0, abs=1e-6)
    assert dewpoint_from_rh(20.0, 50.0) == pytest.approx(9.3, abs=0.1)
    assert dewpoint_from_rh(-10.0, 70.0) < -10.0
