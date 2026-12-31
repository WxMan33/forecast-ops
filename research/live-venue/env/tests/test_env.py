"""Synthetic-fixture checks for the environment extractor. No real data is read.

Each check has an answer known in advance (analytic, or by construction), so
it fails if the rule it guards is removed or broken.
"""
import math
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pytest
from metpy.units import units

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from availability import latency_min, latest_cycle, pick  # noqa: E402
from envprofile import effective_layer, features  # noqa: E402

UTC = timezone.utc
G, RD = 9.80665, 287.04


def sounding(t_of_z, td_of_z, wind_of_z, z_top=16000.0, dz=100.0, p0=1000.0):
    """Hydrostatic sounding from temperature (degC) and dewpoint (degC) as functions of height (m AGL)."""
    z = np.arange(0.0, z_top + dz, dz)
    T = np.array([t_of_z(h) for h in z])
    Td = np.minimum(np.array([td_of_z(h) for h in z]), T)
    p = np.empty_like(z)
    p[0] = p0
    for i in range(1, len(z)):
        tbar = 0.5 * (T[i] + T[i - 1]) + 273.15
        p[i] = p[i - 1] * math.exp(-G * (z[i] - z[i - 1]) / (RD * tbar))
    u, v = np.array([wind_of_z(h) for h in z]).T
    return (p * units.hPa, z * units.m, T * units.degC, Td * units.degC,
            u * units("m/s"), v * units("m/s"))


def moist_unstable(h):  # 30 C at the surface, 7 K/km to the tropopause at 11 km
    return 30 - 7 * min(h, 11000) / 1000


def moist_dew(h):
    return 22 - 2 * h / 1000 if h < 1500 else 19 - 6 * (h - 1500) / 1000


# ---------------------------------------------------------------- availability
def test_cycle_published_by_issue_only():
    # RAP f00 bound 90 min: at 14:30 the 13Z analysis (published 14:30) is usable; at 14:29 it is not
    assert latest_cycle("rap", datetime(2026, 6, 1, 14, 30, tzinfo=UTC)).hour == 13
    assert latest_cycle("rap", datetime(2026, 6, 1, 14, 29, tzinfo=UTC)).hour == 12


def test_publication_boundary_inclusive():
    # HRRR f00 bound 80 min: published exactly at issue counts
    assert latest_cycle("hrrr", datetime(2026, 6, 1, 14, 20, tzinfo=UTC)).hour == 13
    assert latest_cycle("hrrr", datetime(2026, 6, 1, 14, 19, tzinfo=UTC)).hour == 12


def test_latency_table_bounds_the_measured_maxima():
    # measured maxima (#84, 120 cycles): a bound below any of them would leak
    measured = {("rap", 0): 83.2, ("rap", 5): 84.3, ("rap", 18): 98.3, ("rap", 21): 97.6,
                ("hrrr", 0): 63.8, ("hrrr", 4): 70.7, ("hrrr", 5): 104.3, ("hrrr", 18): 104.8}
    for (m, lead), mx in measured.items():
        assert latency_min(m, lead) >= mx + 5, (m, lead)
    with pytest.raises(ValueError):
        latency_min("hrrr", 19)


def test_late_lead_falls_back_to_the_older_cycle():
    issue = datetime(2026, 6, 1, 13, 20, tzinfo=UTC)          # 12Z f00-f04 out (80 min); f05+ not (115)
    p = pick("hrrr", issue, datetime(2026, 6, 1, 14, 0, tzinfo=UTC))
    assert (p.cycle.hour, p.lead_h) == (12, 2)
    p = pick("hrrr", issue, datetime(2026, 6, 1, 22, 0, tzinfo=UTC))
    assert (p.cycle.hour, p.lead_h, round(p.age_min)) == (11, 11, 25)  # 11Z f11 out at 12:55
    with pytest.raises(ValueError):                             # 12Z f18 not out; 11Z would need f19
        pick("hrrr", issue, datetime(2026, 6, 2, 6, 0, tzinfo=UTC))


def test_analysis_vs_forecast_label_and_age():
    a = pick("hrrr", datetime(2026, 6, 1, 14, 40, tzinfo=UTC), datetime(2026, 6, 1, 13, 0, tzinfo=UTC))
    assert (a.kind, a.lead_h, round(a.age_min)) == ("analysis", 0, 20)
    f = pick("hrrr", datetime(2026, 6, 1, 14, 40, tzinfo=UTC), datetime(2026, 6, 1, 15, 30, tzinfo=UTC))
    assert (f.kind, f.lead_h, f.valid.hour) == ("forecast", 2, 15)


def test_valid_before_usable_cycle_refused():
    with pytest.raises(ValueError):
        pick("rap", datetime(2026, 6, 1, 14, 30, tzinfo=UTC), datetime(2026, 6, 1, 12, 0, tzinfo=UTC))


def test_naive_time_refused():
    with pytest.raises(ValueError):
        latest_cycle("rap", datetime(2026, 6, 1, 14, 30))


# ---------------------------------------------------------------- kinematics
def test_linear_unidirectional_shear():
    # u = 0.004 s^-1 * z: 0-6 km shear 24 m/s, 0-1 km 4 m/s
    s = sounding(moist_unstable, moist_dew, lambda h: (0.004 * h, 0.0))
    f = features(*s, storm_motion=(10 * units("m/s"), 0 * units("m/s")))
    assert f["shear_0_6km"] == pytest.approx(24.0, abs=0.05)
    assert f["shear_0_1km"] == pytest.approx(4.0, abs=0.05)
    # straight hodograph and storm motion on its line: no helicity
    assert abs(f["srh_0_3km"]) < 0.5


def test_quarter_circle_srh_uses_observed_motion():
    # veering quarter circle of radius 10 m/s over 0-3 km, wind constant above;
    # with the storm at the circle's centre SRH = R^2 * pi/2 = 157.1 m2/s2
    R = 10.0

    def wind(h):
        th = math.pi / 2 * (1 - min(h, 3000) / 3000)
        return (R * math.cos(th), R * math.sin(th))
    s = sounding(moist_unstable, moist_dew, wind)
    f = features(*s, storm_motion=(0 * units("m/s"), 0 * units("m/s")))
    assert f["motion_source"] == "observed"
    assert f["srh_0_3km"] == pytest.approx(R * R * math.pi / 2, rel=0.01)
    # the Bunkers column is computed separately and differs from the observed one
    assert f["srh_0_1km_bunkers"] != f["srh_0_1km"]


def test_bunkers_fallback_is_flagged():
    s = sounding(moist_unstable, moist_dew, lambda h: (0.004 * h, 0.0))
    f = features(*s)
    assert f["motion_source"] == "bunkers_right (fallback)"
    assert f["storm_motion"] == f["bunkers_right"]


def test_storm_relative_inflow():
    # constant 10 m/s westerly, storm moving 15 m/s east: inflow -5 m/s (from ahead)
    s = sounding(moist_unstable, moist_dew, lambda h: (10.0, 0.0))
    f = features(*s, storm_motion=(15 * units("m/s"), 0 * units("m/s")))
    assert f["sr_inflow_0_1km"] == pytest.approx([-5.0, 0.0], abs=1e-6)


# ---------------------------------------------------------------- thermodynamics
def test_lapse_rate_and_freezing_level():
    # dewpoint 10 K below temperature everywhere, so the wet-bulb zero sits below the freezing level
    s = sounding(moist_unstable, lambda h: moist_unstable(h) - 10, lambda h: (5.0, 0.0))
    f = features(*s, storm_motion=(5 * units("m/s"), 0 * units("m/s")))
    assert f["lapse_0_3km"] == pytest.approx(7.0, abs=0.01)
    # 30 C - 7 K/km reaches 0 C at 4286 m
    assert f["freezing_level_m"] == pytest.approx(30 / 7 * 1000, abs=2)
    assert f["wbz_m"] < f["freezing_level_m"]
    assert f["warm_cloud_depth_m"] == pytest.approx(f["freezing_level_m"] - f["lcl_m"], abs=0.2)


def test_unstable_has_cape_and_surface_based_inflow():
    s = sounding(moist_unstable, moist_dew, lambda h: (0.004 * h, 0.0))
    f = features(*s, storm_motion=(10 * units("m/s"), 0 * units("m/s")))
    assert f["mlcape"] > 1000 and f["mucape"] >= f["mlcape"]
    assert f["eff_base_m"] == 0.0 and f["elevated"] is False
    assert f["eff_top_m"] > 0 and f["eff_shear"] is not None


def test_dry_stable_profile_has_no_effective_layer():
    s = sounding(lambda h: 10 - 4 * h / 1000, lambda h: -20 - 4 * h / 1000, lambda h: (5.0, 0.0))
    assert effective_layer(s[0], s[1], s[2], s[3]) is None
    f = features(*s, storm_motion=(5 * units("m/s"), 0 * units("m/s")))
    assert f["eff_base_m"] is None and f["eff_srh"] is None


def test_elevated_inflow_over_cold_dry_surface_layer():
    # cold, dry 800 m surface layer under a warm, moist unstable layer (overrunning)
    def t(h):
        return 5 + 15 * h / 800 if h <= 800 else moist_unstable(h) - 4

    def td(h):
        return -10 if h < 800 else min(t(h), moist_dew(h) + 2)
    s = sounding(t, td, lambda h: (0.004 * h, 0.0))
    eff = effective_layer(s[0], s[1], s[2], s[3])
    assert eff is not None and s[1][eff[0]].magnitude > 0
    f = features(*s, storm_motion=(10 * units("m/s"), 0 * units("m/s")))
    assert f["elevated"] is True


def test_one_hour_lead_is_a_forecast():
    f = pick("rap", datetime(2026, 6, 1, 14, 30, tzinfo=UTC), datetime(2026, 6, 1, 14, 0, tzinfo=UTC))
    assert (f.lead_h, f.kind) == (1, "forecast")


def test_strong_cap_lifts_the_effective_base():
    # a warm nose (+14 K at 1300 m) gives the surface parcel CAPE but CIN below -250 J/kg,
    # so the effective layer starts above ground although the surface parcel has CAPE
    def t(h):
        return moist_unstable(h) + 14 * max(0.0, 1 - abs(h - 1300) / 500)
    s = sounding(t, lambda h: min(t(h), moist_dew(h)), lambda h: (0.004 * h, 0.0))
    eff = effective_layer(s[0], s[1], s[2], s[3])
    assert eff is not None and eff[0] > 0
    f = features(*s, storm_motion=(10 * units("m/s"), 0 * units("m/s")))
    assert f["sbcape"] >= 100 and f["sbcin"] < -250 and f["elevated"] is True


def test_high_station_has_no_corfidi_but_other_features():
    # surface at 760 hPa (about 2.4 km, like the Colorado venues)
    snd = sounding(lambda h: 5 - 7 * min(h, 9000) / 1000, lambda h: -5 - 2 * h / 1000,
                   lambda h: (5 + 2 * h / 1000, 0.0), z_top=13000, p0=760.0)
    f = features(*snd)
    assert f["corfidi_upwind"] is None and f["corfidi_downwind"] is None
    assert f["shear_0_6km"] is not None and f["lapse_0_3km"] == pytest.approx(7.0, abs=0.01)


def test_low_station_keeps_corfidi():
    snd = sounding(moist_unstable, moist_dew, lambda h: (5 + 2 * h / 1000, 0.0))
    assert features(*snd)["corfidi_upwind"] is not None


def test_pressure_weighted_mean():
    from envprofile import _pmean
    p = np.array([900.0, 800.0, 500.0]) * units.hPa
    # 10 m/s over 900-800, then a linear rise to 40 m/s by 500: (10*100 + 25*300) / 400
    assert _pmean(p, np.array([10.0, 10.0, 40.0]) * units("m/s")) == pytest.approx(21.25)
    assert _pmean(p[:2], np.array([7.0, 7.0]) * units("m/s")) == pytest.approx(7.0)


def test_effective_top_stops_at_cape_100():
    # level CAPE falls through 100 J/kg aloft: the top is the last level with >= 100,
    # and the next level (10..100 J/kg) is outside the layer
    from envprofile import _level_parcel
    s = sounding(moist_unstable, moist_dew, lambda h: (0.004 * h, 0.0))
    b, t = effective_layer(s[0], s[1], s[2], s[3])
    cape_top = _level_parcel(s[0], s[2], s[3], t)[0]
    cape_next = _level_parcel(s[0], s[2], s[3], t + 1)[0]
    assert cape_top >= 100 > cape_next >= 10


def test_shallow_elevated_base_is_flagged():
    # a 200 m cool, dry surface layer: the effective base is 200 m up, so the inflow is elevated
    def t(h):
        return 20 + 8 * h / 200 if h <= 200 else moist_unstable(h)
    s = sounding(t, lambda h: 0 if h < 200 else min(t(h), moist_dew(h)), lambda h: (0.004 * h, 0.0))
    f = features(*s, storm_motion=(10 * units("m/s"), 0 * units("m/s")))
    assert f["eff_base_m"] == 200.0 and f["elevated"] is True
