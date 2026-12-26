#!/usr/bin/env python3
"""Builds data/us-places.json: [name, state, lat, lon, pop2023] for every U.S. Census place.
Sources (U.S. Census Bureau, public domain; credit "U.S. Census Bureau"):
  2024 Gazetteer places: https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_place_national.zip
  Vintage 2023 population estimates: https://www2.census.gov/programs-surveys/popest/datasets/2020-2023/cities/totals/sub-est2023.csv
CDPs have no population estimate (0). Sorted by population, descending.
Usage: build-us-places.py 2024_Gaz_place_national.txt sub-est2023.csv > us-places.json"""
import csv,json,re,sys
gaz,pe=sys.argv[1],sys.argv[2]
pop={}
for r in csv.DictReader(open(pe,encoding='latin-1')):
    if r['SUMLEV'] in ('162','170','172') and r['PLACE']!='00000':
        pop[r['STATE']+r['PLACE']]=int(r['POPESTIMATE2023'])
suf=re.compile(r' (city|town|village|borough|CDP|municipality|city and borough|urban county|consolidated government.*|metropolitan government.*|unified government.*|metro government.*|\(balance\)|comunidad|zona urbana)$',re.I)
out=[]
for r in csv.reader(open(gaz,encoding='utf-8'),delimiter='\t'):
    if r[0]=='USPS':continue
    r=[x.strip() for x in r]; n=r[3]
    for _ in range(3): n=suf.sub('',n)
    out.append([n,r[0],round(float(r[10]),4),round(float(r[11]),4),pop.get(r[1],0)])
out.sort(key=lambda x:-x[4])
sys.stdout.buffer.write(json.dumps(out,separators=(',',':'),ensure_ascii=False).encode())
