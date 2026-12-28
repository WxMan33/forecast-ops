#!/usr/bin/env python3
"""Builds assets/geo/county-tz.json: each U.S. county's IANA time zone(s), keyed like assets/geo/county-labels.json
(5-digit FIPS id). Threat Map uses it for a venue's time zone when the NWS point record can't be had: the nearest county
centroid in county-labels.json gives the county, and this file its zone (IANA, so daylight time is right).
Source: NWS county zones (National Weather Service, public domain), one request, no geometry:
  curl -s -A "(forecast-ops, github.com/WxMan33/forecast-ops)" "https://api.weather.gov/zones?type=county&include_geometry=false" > zones.json
An NWS county zone id is the state, "C" and the county's 3-digit FIPS code (OHC061, Hamilton County, Ohio). A county
whose zone lists two time zones is split; both are kept, in NWS's order, and the page decides (assets/threats-core.js).
Labels whose county has no NWS zone (none today) are listed on stderr and left out.
Usage: build-county-tz.py zones.json assets/geo/county-labels.json > assets/geo/county-tz.json"""
import json,sys
zones,labels=json.load(open(sys.argv[1])),json.load(open(sys.argv[2]))
by={}
for f in zones['features']:
    p=f['properties']
    if p.get('type')=='county' and p.get('timeZone'): by[p['id']]=p['timeZone']
names=[];idx={};out={};missing=[]
for f in labels['features']:
    p=f['properties'];key=p['s']+'C'+p['id'][2:];tz=by.get(key)
    if not tz: missing.append(p['id']+' '+p['n']+', '+p['s']);continue
    v=[]
    for z in tz:
        if z not in idx: idx[z]=len(names);names.append(z)
        v.append(idx[z])
    out[p['id']]=v[0] if len(v)==1 else v
if missing: print('no NWS county zone: '+'; '.join(missing),file=sys.stderr)
print(json.dumps({'source':'NWS county zones (api.weather.gov/zones?type=county), public domain','zones':names,
  'county':dict(sorted(out.items()))},separators=(',',':')))
