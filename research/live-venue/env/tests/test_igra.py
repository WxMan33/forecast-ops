"""IGRA v2 reader checks on a made-up file built column by column (no real data)."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from igra import parse  # noqa: E402


def put(buf, a, b, val):
    """Right-justify val into 1-based columns a..b of a character list."""
    s = str(val).rjust(b - a + 1)
    assert len(s) == b - a + 1
    buf[a - 1:b] = list(s)


def header(sid="USM00072426", y=2026, m=12, d=28, h=12, n=3, lat=394200, lon=-838200):
    b = [" "] * 71
    b[0] = "#"
    b[1:12] = list(sid.ljust(11))
    put(b, 14, 17, y); put(b, 19, 20, f"{m:02d}"); put(b, 22, 23, f"{d:02d}"); put(b, 25, 26, f"{h:02d}")
    put(b, 28, 31, 1105); put(b, 33, 36, n); put(b, 56, 62, lat); put(b, 64, 71, lon)
    return "".join(b)


def level(t1="2", t2="0", p=100000, z=317, t=52, dpd=31, wd=270, ws=55):
    b = [" "] * 51
    b[0], b[1] = t1, t2
    put(b, 4, 8, -9999); put(b, 10, 15, p); put(b, 17, 21, z); put(b, 23, 27, t)
    put(b, 29, 33, -9999); put(b, 35, 39, dpd); put(b, 41, 45, wd); put(b, 47, 51, ws)
    return "".join(b)


FILE = "\n".join([
    header(),
    level(t2="1", p=99300, z=274, t=60, dpd=20, wd=180, ws=30),   # surface
    level(p=85000, z=1520, t=-15, dpd=45, wd=270, ws=100),
    level(p=50000, z=5640, t=-215, dpd=-9999, wd=-9999, ws=-9999),  # dewpoint and wind missing
    header(h=99, n=1),  # no nominal hour: skipped
    level(p=85000, z=1500, t=0, dpd=10, wd=0, ws=10),
])


def test_header_and_units():
    s = parse(FILE)
    assert len(s) == 1
    s = s[0]
    assert (s.station, s.time.isoformat(), s.lat, s.lon) == ("USM00072426", "2026-12-28T12:00:00+00:00", 39.42, -83.82)
    sfc = s.levels[0]
    assert sfc["p_hpa"] == 993.0 and sfc["z_m"] == 274 and sfc["t_c"] == 6.0 and sfc["td_c"] == 4.0
    assert sfc["surface"] is True and s.levels[1]["surface"] is False


def test_wind_direction_convention():
    s = parse(FILE)[0]
    # 180 deg at 3 m/s blows from the south: u = 0, v = +3
    assert s.levels[0]["u"] == pytest.approx(0.0, abs=1e-9) and s.levels[0]["v"] == pytest.approx(3.0)
    # 270 deg at 10 m/s blows from the west: u = +10
    assert s.levels[1]["u"] == pytest.approx(10.0) and s.levels[1]["v"] == pytest.approx(0.0, abs=1e-9)


def test_missing_values_are_none_and_thermo_drops_them():
    s = parse(FILE)[0]
    assert s.levels[2]["td_c"] is None and s.levels[2]["u"] is None
    th = s.thermo()
    assert [x["p_hpa"] for x in th] == [993.0, 850.0]


def test_profile_fills_height_and_wind_in_log_pressure():
    text = "\n".join([
        header(n=4),
        level(t2="1", p=100000, z=0, t=200, dpd=50, wd=270, ws=100),     # surface
        level(p=90000, z=-9999, t=120, dpd=60, wd=-9999, ws=-9999),       # no height, no wind
        level(p=81000, z=1800, t=60, dpd=80, wd=270, ws=200),
        level(p=70000, z=3000, t=-20, dpd=-9999, wd=270, ws=300),         # no dewpoint: not a thermo level
    ])
    pr = parse(text)[0].profile()
    assert list(pr["p_hpa"]) == [1000.0, 900.0, 810.0]
    # 900 hPa sits halfway between 1000 and 810 in log-pressure
    assert pr["z_msl_m"][1] == pytest.approx(900.0, abs=1)
    assert pr["u"][1] == pytest.approx(15.0, abs=0.01) and pr["td_c"][1] == pytest.approx(6.0)


def test_profile_needs_a_surface_level():
    text = "\n".join([header(n=2), level(p=85000, z=1500, t=0, dpd=10), level(p=70000, z=3000, t=-10, dpd=10)])
    assert parse(text)[0].profile() is None
