"""Independent liquid-water wet bulb for the Snowmaking science gate (forecast-ops #223, comment 8041044228). Offline;
writes tests/fixtures/snowmaking/wetbulb-indep.json. Needs SciPy, and MetPy for the method cross-check column.
Formulations deliberately different from both the fixture generator (Bolton Magnus, linear Lv) and the core
(Magnus 17.62/243.12 + psychrometer A=6.6e-4(1+0.00115Tw)):
  es: Murphy & Koop (2005, QJRMS 131:1539) eq. 10, liquid water, valid 123-332 K (supercooled included)
  f : enhancement factor, Buck (1981) for water, f = 1.0007 + 3.46e-6 p[hPa]
  THERMO: isobaric (thermodynamic) wet bulb from a full enthalpy balance per kg dry air:
          cpd T + r (L0 + cpv T) + (rs - r) cw Tw = cpd Tw + rs (L0 + cpv Tw), T in C, L0 = 2.501e6
  WMO   : ventilated psychrometer, WMO-No. 8 (2018) Annex 4.B: e = f ew(Tw) - 6.53e-4 (1 + 0.000944 Tw) p (T - Tw)
  METPY : MetPy 1.7 wet_bulb_temperature (adiabatic, via LCL and moist adiabat), method cross-check only
  STULL : Stull 2011, sea level only, information only"""
import math, json, sys
from scipy.optimize import brentq
def es_mk(tc):
    T = tc + 273.15
    return math.exp(54.842763 - 6763.22/T - 4.210*math.log(T) + 0.000367*T + math.tanh(0.0415*(T-218.8))*(53.878 - 1331.22/T - 9.44523*math.log(T) + 0.014025*T)) / 100.0
f_enh = lambda p: 1.0007 + 3.46e-6 * p
Rd, Rv, cpd, cpv, cw, L0 = 287.04, 461.5, 1005.7, 1875.0, 4186.0, 2.501e6
eps = Rd / Rv
r_of = lambda e, p: eps * e / (p - e)
def e_from(tc, rh=None, tdc=None, p=1013.25):
    return (rh / 100.0) * f_enh(p) * es_mk(tc) if tdc is None else f_enh(p) * es_mk(tdc)
def thermo(tc, p, e):
    r = r_of(e, p)
    g = lambda tw: cpd*tc + r*(L0 + cpv*tc) + (r_of(f_enh(p)*es_mk(tw), p) - r)*cw*tw - (cpd*tw + r_of(f_enh(p)*es_mk(tw), p)*(L0 + cpv*tw))
    return tc if abs(e - f_enh(p)*es_mk(tc)) < 1e-12 else brentq(g, -80, tc, xtol=1e-10)
def wmo(tc, p, e):
    g = lambda tw: f_enh(p)*es_mk(tw) - 6.53e-4*(1 + 0.000944*tw)*p*(tc - tw) - e
    return tc if abs(g(tc)) < 1e-12 else brentq(g, -80, tc, xtol=1e-10)
def metpy_tw(tc, p, e):
    from metpy.calc import wet_bulb_temperature, dewpoint
    from metpy.units import units
    td = dewpoint(e * units.hPa)
    return float(wet_bulb_temperature(p*units.hPa, tc*units.degC, td).m_as('degC'))
F = lambda c: c*9/5 + 32; C = lambda f: (f - 32)*5/9
PRESSURES = [1013.25, 960, 900, 800, 700, 662.4, 620]   # 662.4 hPa: standard atmosphere at 3,444 m (Berthoud Summit)
def main():
    import metpy, scipy, platform
    assert abs(es_mk(0) - 6.1121) < 0.002 and abs(thermo(5, 1000, f_enh(1000) * es_mk(5)) - 5) < 1e-9
    cases = []
    for p in PRESSURES:
        for tf in range(10, 46):
            for rh in range(20, 101, 10):
                tc = C(tf); e = e_from(tc, rh=rh, p=p)
                cases.append({'tempF': tf, 'rh': rh, 'pressureHpa': p, 'thermoF': round(F(thermo(tc, p, e)), 3), 'wmoF': round(F(wmo(tc, p, e)), 3),
                              'metpyF': round(F(metpy_tw(tc, p, e)), 3) if tf % 5 == 0 and rh % 20 == 0 else None})
    # near-threshold set: inputs whose thermodynamic wet bulb is within 0.5 F of 25, 27 or 29 F (demo lance/fan limits)
    near = []
    for p in (985.0, 662.4):
        for rh in range(30, 101, 5):
            for thr in (25, 27, 29):
                for off in (-0.5, -0.2, -0.05, 0.05, 0.2, 0.5):
                    target = C(thr + off); tf = None
                    lo, hi = target, target + 25
                    for _ in range(80):
                        mid = (lo + hi) / 2
                        if thermo(mid, p, e_from(mid, rh=rh, p=p)) < target: lo = mid
                        else: hi = mid
                    tc = (lo + hi) / 2; e = e_from(tc, rh=rh, p=p)
                    near.append({'tempF': round(F(tc), 4), 'rh': rh, 'pressureHpa': p, 'threshold': thr, 'thermoF': round(F(thermo(tc, p, e)), 4), 'wmoF': round(F(wmo(tc, p, e)), 4)})
    out = {'about': 'Independent wet-bulb references for the Snowmaking science gate (forecast-ops #223 8041044228). Computed offline by tools/snowmaking/wetbulb_indep.py. Not forecasts.',
           'method': {'es': 'Murphy and Koop (2005) eq. 10, liquid water (supercooled included), with Buck (1981) enhancement factor 1.0007 + 3.46e-6 p',
                      'thermoF': 'isobaric (thermodynamic) wet bulb, full enthalpy balance per kg dry air with sensible heat of the evaporated water',
                      'wmoF': 'ventilated psychrometer, WMO-No. 8 Annex 4.B: e = f ew(Tw) - 6.53e-4 (1 + 0.000944 Tw) p (T - Tw)',
                      'metpyF': 'MetPy ' + metpy.__version__ + ' wet_bulb_temperature (adiabatic wet bulb via LCL and moist adiabat): method cross-check only',
                      'inputs': 'tempF, rh (percent over liquid water, as Open-Meteo and the Blend path supply), pressureHpa = surface (station) pressure'},
           'versions': {'python': platform.python_version(), 'scipy': scipy.__version__, 'metpy': metpy.__version__},
           'pressures': PRESSURES, 'cases': cases, 'near': near}
    rows = lambda xs: ',\n'.join('  ' + json.dumps(x) for x in xs)
    head = json.dumps({k: v for k, v in out.items() if k not in ('cases', 'near')}, indent=1)[:-2]
    txt = head + ',\n "cases": [\n' + rows(cases) + '\n ],\n "near": [\n' + rows(near) + '\n ]\n}\n'
    assert json.loads(txt) == out
    open('tests/fixtures/snowmaking/wetbulb-indep.json', 'w').write(txt)
    print(len(cases), 'grid cases,', len(near), 'near-threshold cases')

if __name__ == '__main__':
    main()
