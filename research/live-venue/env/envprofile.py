"""Storm-environment features from one numerical sounding (research only, local).

Built on MetPy (CLEAR in ws11's register r1, #84 8257418735). Inputs are plain
arrays with units, surface first: pressure, height above sea level,
temperature, dewpoint, u and v. Heights used for layers are above ground (AGL).

Nothing here is tuned. Definitions follow the cited literature:
- effective inflow layer: Thompson et al. 2007 (CAPE >= 100 J/kg, CIN >= -250 J/kg);
- effective bulk shear: effective base to half the MU parcel's EL height (Thompson et al. 2007);
- storm motion: the observed radar motion when given, Bunkers et al. (2000; 2014) otherwise, flagged;
- Corfidi upwind and downwind vectors: Corfidi 2003.
"""
from __future__ import annotations

import numpy as np
import metpy.calc as mpcalc
from metpy.units import units

LAYERS_KM = (0.5, 1, 3, 6, 8)
SRH_KM = (0.5, 1, 3)


def _mag(x, u):
    return float(x.to(u).magnitude) if x is not None and np.isfinite(x.to(u).magnitude) else None


def _vec(u, v, unit="m/s"):
    return [round(float(u.to(unit).magnitude), 3), round(float(v.to(unit).magnitude), 3)]


def _interp(zq, z, x):
    """x at height zq (AGL, metres) by linear interpolation in height."""
    return np.interp(zq, z, x)


def _pmean(p, x):
    """Pressure-weighted layer mean of x (m/s), trapezoidal; works on sparse real levels."""
    pm, xm = p.to("hPa").magnitude, x.to("m/s").magnitude
    return float(abs(np.trapezoid(xm, pm)) / abs(pm[0] - pm[-1]))


def _level_parcel(p, T, Td, i):
    """CAPE and CIN of a parcel lifted from level i."""
    pp, TT, DD = p[i:], T[i:], Td[i:]
    if len(pp) < 3:
        return 0.0, 0.0
    prof = mpcalc.parcel_profile(pp, TT[0], DD[0])
    cape, cin = mpcalc.cape_cin(pp, TT, DD, prof)
    return float(cape.to("J/kg").magnitude), float(cin.to("J/kg").magnitude)


def effective_layer(p, z_agl, T, Td, cape_min=100.0, cin_min=-250.0, search_hpa=300.0):
    """(bottom_index, top_index) of the effective inflow layer, or None.

    Searched upward from the surface over the lowest `search_hpa`; the bottom
    is the first level meeting both limits, the top the last level of that
    contiguous run (Thompson et al. 2007).
    """
    p_hpa = p.to("hPa").magnitude
    lim = p_hpa[0] - search_hpa
    bot = top = None
    for i in range(len(p_hpa)):
        if p_hpa[i] < lim and bot is None:
            break
        cape, cin = _level_parcel(p, T, Td, i)
        ok = cape >= cape_min and cin >= cin_min
        if ok and bot is None:
            bot = i
        if bot is not None:
            if ok:
                top = i
            else:
                break
    return None if bot is None else (bot, top)


def features(p, z, T, Td, u, v, storm_motion=None):
    """Feature dictionary for one sounding.

    storm_motion: (u, v) with units from radar tracking, or None. When None,
    the Bunkers right mover is used and `motion_source` says so.
    """
    z_agl = (z - z[0]).to("m")
    zm = z_agl.magnitude
    out = {"n_levels": int(len(p))}

    # --- thermodynamics: three parcels
    for name, fn in (("sb", mpcalc.surface_based_cape_cin),
                     ("mu", mpcalc.most_unstable_cape_cin)):
        cape, cin = fn(p, T, Td)
        out[f"{name}cape"], out[f"{name}cin"] = _mag(cape, "J/kg"), _mag(cin, "J/kg")
    cape, cin = mpcalc.mixed_layer_cape_cin(p, T, Td, depth=100 * units.hPa)
    out["mlcape"], out["mlcin"] = _mag(cape, "J/kg"), _mag(cin, "J/kg")

    sb_prof = mpcalc.parcel_profile(p, T[0], Td[0])
    lcl_p, lcl_t = mpcalc.lcl(p[0], T[0], Td[0])
    out["lcl_m"] = round(float(_interp(-lcl_p.to("hPa").magnitude, -p.to("hPa").magnitude, zm)), 1)
    lfc_p, _ = mpcalc.lfc(p, T, Td, sb_prof)
    el_p, _ = mpcalc.el(p, T, Td, sb_prof)
    for k, pr in (("lfc_m", lfc_p), ("el_m", el_p)):
        out[k] = None if not np.isfinite(pr.magnitude) else round(float(
            _interp(-pr.to("hPa").magnitude, -p.to("hPa").magnitude, zm)), 1)

    # MU parcel EL, for the effective bulk shear depth
    mu_p, mu_T, mu_Td, mu_i = mpcalc.most_unstable_parcel(p, T, Td)
    mu_prof = mpcalc.parcel_profile(p[mu_i:], T[mu_i], Td[mu_i])
    mu_el_p, _ = mpcalc.el(p[mu_i:], T[mu_i:], Td[mu_i:], mu_prof)
    mu_el_m = None if not np.isfinite(mu_el_p.magnitude) else float(
        _interp(-mu_el_p.to("hPa").magnitude, -p.to("hPa").magnitude, zm))
    out["mu_el_m"] = None if mu_el_m is None else round(mu_el_m, 1)

    # --- lapse rates, moisture, freezing levels
    def lapse(z0, z1):
        t0, t1 = _interp(z0, zm, T.to("degC").magnitude), _interp(z1, zm, T.to("degC").magnitude)
        return round((t0 - t1) / ((z1 - z0) / 1000.0), 3)
    out["lapse_0_3km"] = lapse(0, 3000)
    z700, z500 = (float(_interp(-pl, -p.to("hPa").magnitude, zm)) for pl in (700, 500))
    out["lapse_700_500"] = lapse(z700, z500) if p.to("hPa").magnitude[0] > 700 else None
    out["pw_mm"] = round(float(mpcalc.precipitable_water(p, Td).to("mm").magnitude), 2)

    def zero_height(prof_c):
        s = np.where((prof_c[:-1] > 0) & (prof_c[1:] <= 0))[0]
        if not len(s):
            return None
        i = s[0]
        return round(float(zm[i] + (zm[i + 1] - zm[i]) * prof_c[i] / (prof_c[i] - prof_c[i + 1])), 1)
    out["freezing_level_m"] = zero_height(T.to("degC").magnitude)
    wb = mpcalc.wet_bulb_temperature(p, T, Td).to("degC").magnitude
    out["wbz_m"] = zero_height(wb)
    out["warm_cloud_depth_m"] = (None if out["freezing_level_m"] is None
                                 else round(max(0.0, out["freezing_level_m"] - out["lcl_m"]), 1))
    try:
        dc, _, _ = mpcalc.downdraft_cape(p, T, Td)
        out["dcape"] = _mag(dc, "J/kg")
    except Exception:  # profiles too shallow for the downdraft source layer
        out["dcape"] = None

    # --- kinematics
    for d in LAYERS_KM:
        if zm[-1] < d * 1000:
            out[f"shear_0_{d}km"] = None
            continue
        su, sv = mpcalc.bulk_shear(p, u, v, height=z_agl, depth=d * 1000 * units.m)
        out[f"shear_0_{d}km"] = round(float(mpcalc.wind_speed(su, sv).to("m/s").magnitude), 3)

    rm, lm, mean06 = mpcalc.bunkers_storm_motion(p, u, v, z_agl)
    out["bunkers_right"], out["bunkers_left"] = _vec(*rm), _vec(*lm)
    out["mean_wind_0_6km"] = _vec(*mean06)
    if storm_motion is None:
        smu, smv = rm
        out["motion_source"] = "bunkers_right (fallback)"
    else:
        smu, smv = storm_motion
        out["motion_source"] = "observed"
    out["storm_motion"] = _vec(smu, smv)

    for d in SRH_KM:
        _, _, tot = mpcalc.storm_relative_helicity(z_agl, u, v, depth=d * 1000 * units.m,
                                                   storm_u=smu, storm_v=smv)
        out[f"srh_0_{d}km"] = round(float(tot.to("m^2/s^2").magnitude), 2)
    # SRH with Bunkers motion beside the observed one, so the difference is visible
    _, _, tot = mpcalc.storm_relative_helicity(z_agl, u, v, depth=1000 * units.m,
                                               storm_u=rm[0], storm_v=rm[1])
    out["srh_0_1km_bunkers"] = round(float(tot.to("m^2/s^2").magnitude), 2)

    # cloud-layer mean wind (LCL to EL), pressure weighted
    if out["el_m"] is not None and out["el_m"] > out["lcl_m"]:
        m = (zm >= out["lcl_m"]) & (zm <= out["el_m"])
        if m.sum() >= 2:
            out["mean_wind_cloud_layer"] = [round(_pmean(p[m], x[m]), 3) for x in (u, v)]
    # Corfidi needs a low-level jet below 850 hPa: undefined at high stations
    # (surface above about 1.5 km, e.g. the Colorado venues), so it is None there.
    if p.to("hPa").magnitude[0] > 850:
        up, dn = mpcalc.corfidi_storm_motion(p, u, v)
        out["corfidi_upwind"], out["corfidi_downwind"] = _vec(*up), _vec(*dn)
    else:
        out["corfidi_upwind"] = out["corfidi_downwind"] = None

    # storm-relative inflow: 0-1 km mean wind minus storm motion
    m1 = zm <= 1000
    iu, iv = (np.trapezoid(x.to("m/s").magnitude[m1], zm[m1]) / zm[m1][-1] for x in (u, v))
    out["sr_inflow_0_1km"] = [round(iu - float(smu.to("m/s").magnitude), 3),
                              round(iv - float(smv.to("m/s").magnitude), 3)]

    # --- effective inflow layer, effective shear and SRH
    eff = effective_layer(p, z_agl, T, Td)
    if eff is None:
        out.update(eff_base_m=None, eff_top_m=None, elevated=None, eff_shear=None, eff_srh=None)
    else:
        b, t = eff
        out["eff_base_m"], out["eff_top_m"] = round(float(zm[b]), 1), round(float(zm[t]), 1)
        out["elevated"] = bool(zm[b] > 0)
        if mu_el_m is not None and mu_el_m / 2 > zm[b]:
            depth = (mu_el_m / 2 - zm[b]) * units.m
            su, sv = mpcalc.bulk_shear(p, u, v, height=z_agl, bottom=z_agl[b], depth=depth)
            out["eff_shear"] = round(float(mpcalc.wind_speed(su, sv).to("m/s").magnitude), 3)
        else:
            out["eff_shear"] = None
        if zm[t] > zm[b]:
            _, _, tot = mpcalc.storm_relative_helicity(
                z_agl, u, v, bottom=z_agl[b], depth=(zm[t] - zm[b]) * units.m, storm_u=smu, storm_v=smv)
            out["eff_srh"] = round(float(tot.to("m^2/s^2").magnitude), 2)
        else:
            out["eff_srh"] = 0.0
    return out
