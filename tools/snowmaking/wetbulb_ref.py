#!/usr/bin/env python3
"""Reference wet-bulb cases for the Snowmaking Outlook (forecast-ops #223). Offline; writes
tests/fixtures/snowmaking/wetbulb-ref.json. Needs MetPy only for the independent cross-check column.

Reference value (wetBulbF): the isobaric (thermodynamic) wet-bulb temperature over liquid water. Water is evaporated
into the air at constant pressure until it is saturated: (cpd + r cpv)(T - Tw) = (rs(Tw) - r) Lv(Tw), solved by
bisection to 1e-10 C. Saturation vapour pressure: Bolton (1980) Magnus form over water, 6.112 exp(17.67 T / (T + 243.5)) hPa.
Over water even below 32 F, as snowmaking wet-bulb charts use.
Cross-checks: MetPy 1.7 wet_bulb_temperature (the adiabatic wet bulb via the LCL and moist adiabat, a different method;
agrees within 0.2 F here) and Stull (2011, J. Appl. Meteor. Climatol. 50, 2267-2269), a sea-level fit. The paper's
example, 20 C and 50% to 13.7 C, is reproduced. Stull runs up to 2.4 F off in cold, dry air, so it is shown for information only.
Usage: python3 tools/snowmaking/wetbulb_ref.py"""
import json, math, itertools
import numpy as np
from metpy.calc import wet_bulb_temperature, dewpoint_from_relative_humidity
from metpy.units import units
# Saturation vapour pressure over liquid water, Bolton (1980) form of Magnus, hPa (T in C); valid -35..35 C
es = lambda t: 6.112 * math.exp(17.67 * t / (t + 243.5))
Rd, Rv, cpd, cpv, cw = 287.04, 461.5, 1005.7, 1875.0, 4186.0
eps = Rd / Rv
r_of = lambda e, p: eps * e / (p - e)
Lv = lambda t: 2.501e6 - 2370.0 * t  # J/kg, linear in C
def tw_exact(tc, rh, p):
    e = rh / 100 * es(tc); r = r_of(e, p)
    f = lambda tw: (cpd + r * cpv) * (tc - tw) - (r_of(es(tw), p) - r) * Lv(tw)
    lo, hi = -60.0, tc
    for _ in range(80):
        m = (lo + hi) / 2
        if f(m) > 0: lo = m
        else: hi = m
    return (lo + hi) / 2
def stull(tc, rh):
    return (tc * math.atan(0.151977 * (rh + 8.313659) ** 0.5) + math.atan(tc + rh) - math.atan(rh - 1.676331)
            + 0.00391838 * rh ** 1.5 * math.atan(0.023101 * rh) - 4.686035)
def metpy_tw(tc, rh, p):
    td = dewpoint_from_relative_humidity(tc * units.degC, rh / 100 * units.dimensionless)
    return float(wet_bulb_temperature(p * units.hPa, tc * units.degC, td).m_as('degC'))
F = lambda c: c * 9 / 5 + 32; C = lambda f: (f - 32) * 5 / 9

def main():
    import itertools, json, platform, metpy
    cases = []
    for tf, rh, p in itertools.product([14, 20, 24, 27, 28, 30, 32, 34, 36, 40], [20, 40, 60, 80, 100], [960, 985, 1013.25]):
        tc = C(tf)
        cases.append({'tempF': tf, 'rh': rh, 'pressureHpa': p, 'wetBulbF': round(F(tw_exact(tc, rh, p)), 2),
                      'metpyF': round(F(metpy_tw(tc, rh, p)), 2), 'stullF': round(F(stull(tc, rh)), 2) if p == 1013.25 else None})
    out = {
        'about': 'Reference wet-bulb temperatures for the Snowmaking Outlook (forecast-ops #223). Computed offline by tools/snowmaking/wetbulb_ref.py. Not forecasts.',
        'method': 'Isobaric (thermodynamic) wet bulb over liquid water: (cpd + r*cpv)(T - Tw) = (rs(Tw) - r)*Lv(Tw), bisection; es = 6.112*exp(17.67*T/(T+243.5)) hPa (Bolton 1980), over water below 32 F as snowmaking charts use; inputs are same-hour 2 m temperature, relative humidity and surface pressure (not sea-level pressure).',
        'tolerance_F': 0.3,
        'crosscheck': {'metpy': 'MetPy ' + metpy.__version__ + ' wet_bulb_temperature (adiabatic wet bulb via LCL and moist adiabat), max |diff| ' + str(round(max(abs(c['wetBulbF'] - c['metpyF']) for c in cases), 2)) + ' F',
                       'stull2011': 'Stull 2011 JAMC 50:2267 sea-level fit; paper example 20 C 50% -> 13.7 C reproduced (' + str(round(stull(20, 50), 2)) + ' C); off by up to ' + str(round(max(abs(c['wetBulbF'] - c['stullF']) for c in cases if c['stullF'] is not None), 1)) + ' F in cold dry air, information only'},
        'cases': cases,
        'edge': [{'tempF': None, 'rh': 60, 'pressureHpa': 985, 'wetBulbF': None, 'why': 'missing temperature'},
                 {'tempF': 30, 'rh': None, 'pressureHpa': 985, 'wetBulbF': None, 'why': 'missing humidity'},
                 {'tempF': 30, 'rh': 60, 'pressureHpa': None, 'wetBulbF': None, 'why': 'missing pressure'},
                 {'tempF': 30, 'rh': 0, 'pressureHpa': 985, 'wetBulbF': None, 'why': 'RH 0 is not a physical 2 m value; treat as unavailable'},
                 {'tempF': 30, 'rh': 100, 'pressureHpa': 985, 'wetBulbF': 30.0, 'why': 'saturated: wet bulb equals temperature'}]}
    txt = json.dumps({k: v for k, v in out.items() if k not in ('cases', 'edge')}, indent=1)[:-2]
    rows = lambda xs: ',\n'.join('  ' + json.dumps(x) for x in xs)
    txt += ',\n "cases": [\n' + rows(cases) + '\n ],\n "edge": [\n' + rows(out['edge']) + '\n ]\n}\n'
    assert json.loads(txt) == out
    open('tests/fixtures/snowmaking/wetbulb-ref.json', 'w').write(txt)
    print(len(cases), 'cases;', out['crosscheck']['metpy'])

if __name__ == '__main__':
    main()
