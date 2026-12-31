"""rap.point_profile on synthetic Lambert GRIB2 files (tests/gribfix.py; no real data)."""
import math
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.append(str(Path(__file__).resolve().parent))
from rap import point_profile  # noqa: E402
import gribfix  # noqa: E402

LAT, LON = 38.5, -89.0      # inside the 6 x 5 fixture grid, about 5.8 deg east of LoV
ANGLE = math.radians(math.sin(math.radians(25.0)) * (270.7777 - 265.0))


def test_packed_uv_is_read_and_rotated(tmp_path):
    pr = point_profile(gribfix.rap_like(tmp_path / "a.grib2"), LAT, LON)
    # grid-relative (10, 0) rotated by +2.44 deg: u = 10 cos a, v = -10 sin a
    assert pr["u"] == pytest.approx([10 * math.cos(ANGLE)] * 6, abs=0.01)
    assert pr["v"] == pytest.approx([-10 * math.sin(ANGLE)] * 6, abs=0.01)
    assert pr["meta"]["rel"] == 1


def test_earth_relative_winds_are_not_rotated(tmp_path):
    pr = point_profile(gribfix.rap_like(tmp_path / "a.grib2", uv_rel=0), LAT, LON)
    assert pr["u"] == pytest.approx([10.0] * 6) and pr["v"] == pytest.approx([0.0] * 6, abs=1e-9)


def test_levels_at_or_below_ground_are_dropped(tmp_path):
    pr = point_profile(gribfix.rap_like(tmp_path / "a.grib2", sp_hpa=925.0), LAT, LON)
    # surface row first, then only levels above it: 1000 (below) and 925 (equal) are gone
    assert list(pr["p_hpa"]) == [925.0, 850.0, 700.0, 500.0, 300.0]
    assert pr["z_msl_m"][0] == 500.0 and pr["t_c"][0] == pytest.approx(20.0)


@pytest.mark.parametrize("key", [("sp", "surface", 0), ("orog", "surface", 0),
                                 ("2t", "heightAboveGround", 2), ("10v", "heightAboveGround", 10)])
def test_missing_surface_field_raises(tmp_path, key):
    # the guard names the file and the missing field, not a bare lookup error
    with pytest.raises(KeyError, match=f"missing .*'{key[0]}'"):
        point_profile(gribfix.rap_like(tmp_path / "a.grib2", drop=(key,)), LAT, LON)


def test_level_without_v_raises(tmp_path):
    with pytest.raises(KeyError, match="incomplete level 700"):
        point_profile(gribfix.rap_like(tmp_path / "a.grib2", drop=(("v", "isobaricInhPa", 700),)), LAT, LON)


def test_unpacked_uv_also_reads(tmp_path):
    pr = point_profile(gribfix.rap_like(tmp_path / "a.grib2", packed=False), LAT, LON)
    assert len(pr["v"]) == 6


@pytest.mark.parametrize("kw", [{"grid_type": "regular_ll"}, {"latin2": 33.0},
                                {"duplicate": ("t", "isobaricInhPa", 500)}, {"sp_hpa": 250.0}])
def test_fails_closed_on_grid_assumptions(tmp_path, kw):
    with pytest.raises(ValueError):
        point_profile(gribfix.rap_like(tmp_path / "a.grib2", **kw), LAT, LON)
