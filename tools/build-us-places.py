#!/usr/bin/env python3
"""Builds data/census/us-places.json: [name, state, lat, lon, pop] for every U.S. Census place.
pop is the Vintage 2023 estimate. Places without one (mostly CDPs) take their 2020 Census count when a third file is
given: places2020.psv from the 2020 PL 94-171 redistricting files (summary level 160), matched by state, normalized name
and nearest internal point (same name within 0.15 deg first; then, for the rest, a similar name
within 0.01 deg among 2020 places not already matched). Unmatched places (created
after 2020) stay 0.
Sources (U.S. Census Bureau, public domain; credit "U.S. Census Bureau"):
  2024 Gazetteer places: https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_place_national.zip
  Vintage 2023 population estimates: https://www2.census.gov/programs-surveys/popest/datasets/2020-2023/cities/totals/sub-est2023.csv
The Gazetteer NAME ends in one lower-case legal description ("Kansas City city", "Metairie CDP", "Boise City city");
exactly that one is removed, case-sensitively, so "Kansas City" keeps "City". Consolidated governments get the common
name ("Nashville-Davidson metropolitan government (balance)" -> "Nashville"). Inactive places (FUNCSTAT I) are skipped, and a nonfunctioning place with no population (FUNCSTAT N, e.g. the pre-merger "Louisville city", KY) is dropped when a living place has the same name and state. CDPs have no population estimate (0 unless the 2020 fill finds them).
Sorted by population, descending.
Usage: build-us-places.py 2024_Gaz_place_national.txt sub-est2023.csv [places2020.psv] > us-places.json
places2020.psv: build-us-places.py --pl2020 xxgeo2020.pl ... > places2020.psv, from every state's zip (50 states, DC, PR) at
  https://www2.census.gov/programs-surveys/decennial/2020/data/01-Redistricting_File--PL_94-171/<State>/<st>2020.pl.zip"""
import csv,json,math,re,sys,unicodedata,collections
if sys.argv[1]=='--pl2020':
    # geo header rows, pipe-separated: SUMLEV 160 (place), GEOCOMP 00; STUSAB, GEOCODE, BASENAME, NAME, POP100, INTPTLAT, INTPTLON
    for f in sys.argv[2:]:
        for l in open(f,encoding='latin-1'):
            x=l.rstrip('\r\n').split('|')
            if x[2]=='160' and x[4]=='00': print('|'.join(x[i] for i in (1,9,86,87,90,92,93)))
    sys.exit()
gaz,pe=sys.argv[1],sys.argv[2]
pop={}
for r in csv.DictReader(open(pe,encoding='latin-1')):
    if r['SUMLEV'] in ('162','170','172') and r['PLACE']!='00000':
        pop[r['STATE']+r['PLACE']]=int(r['POPESTIMATE2023'])
# one trailing legal description, lower case as the Census writes it (an optional "(balance)" after it)
LEGAL=re.compile(r' (?:city and borough|consolidated government|metropolitan government|unified government|metro government|urban county|municipality|city|town|village|borough|CDP|comunidad|zona urbana)(?: \(balance\))?$')
# consolidated city-county names: the common city name the public searches for
COMMON={('TN','Nashville-Davidson'):'Nashville',('KY','Louisville/Jefferson County'):'Louisville',('KY','Lexington-Fayette'):'Lexington',
        ('GA','Athens-Clarke County'):'Athens',('GA','Augusta-Richmond County'):'Augusta',('GA','Macon-Bibb County'):'Macon',
        ('HI','Urban Honolulu'):'Honolulu',('MT','Butte-Silver Bow'):'Butte',('MT','Anaconda-Deer Lodge County'):'Anaconda',
        ('ID','Boise City'):'Boise'}
# a Gazetteer internal point off the mainland, where a search would open the forecast over water: the place's Natural Earth
# 10m populated-places point instead (public domain; the same file as the places in assets/maps/basemap-conus.json).
# San Francisco's polygon takes in the Farallon Islands and the bay, so its internal point is about 31 km offshore, near the
# Farallones. Corpus Christi's takes in the bay and part of the barrier islands, so its point is about 22 km east of
# downtown, at the bay's far edge. tests/core.test.js checks both.
POINT_FIX={('CA','San Francisco'):(37.784,-122.4),('TX','Corpus Christi'):(27.743,-97.402)}
out=[]
for r in csv.reader(open(gaz,encoding='utf-8'),delimiter='\t'):
    if r[0]=='USPS':continue
    r=[x.strip() for x in r]
    if r[5]=='I': continue  # inactive places
    n=LEGAL.sub('',r[3]); n=COMMON.get((r[0],n),n)
    la,lo=POINT_FIX.get((r[0],n),(round(float(r[10]),4),round(float(r[11]),4)))
    out.append([n,r[0],la,lo,pop.get(r[1],0),r[5]])
seen={(x[0],x[1]) for x in out if x[4]}
out=[x for x in out if not (x[5]=='N' and not x[4] and (x[0],x[1]) in seen)]
out=[x[:5] for x in out]
out.sort(key=lambda x:-x[4])
def norm(s):
    s=unicodedata.normalize('NFKD',s).encode('ascii','ignore').decode().lower()
    return ''.join(c for c in s if c.isalnum())
if len(sys.argv)>3:  # 2020 counts for places with no estimate; the sort below is stable, so ties keep their order
    by=collections.defaultdict(list)
    for l in open(sys.argv[3],encoding='latin-1'):
        st,geo,base,name,p,la,lo=l.rstrip('\n').split('|')
        by[st].append((norm(base),int(p),float(la),float(lo),geo))
    d2=lambda c,la,lo:(c[2]-la)**2+(c[3]-lo)**2
    zero=[r for r in out if r[4]<=0]; match={}; taken=set()
    for i,r in enumerate(zero):  # pass 1: same normalized name, nearest, within 0.15 deg
        nn=norm(r[0]); m=[c for c in by.get(r[1],[]) if c[0]==nn]
        if m:
            c=min(m,key=lambda c:d2(c,r[2],r[3]))
            if math.hypot(c[2]-r[2],c[3]-r[3])<=0.15: match[i]=c; taken.add(c[4])
    for i,r in enumerate(zero):  # pass 2: nearest 2020 place not already taken, within 0.01 deg, similar name
        if i in match: continue
        nn=norm(r[0]); cands=[c for c in by.get(r[1],[]) if c[4] not in taken]
        if not cands: continue
        c=min(cands,key=lambda c:d2(c,r[2],r[3]))
        if math.hypot(c[2]-r[2],c[3]-r[3])<0.01 and (c[0].startswith(nn[:4]) or nn.startswith(c[0][:4])): match[i]=c; taken.add(c[4])
    for i,c in match.items(): zero[i][4]=c[1]
    filled=len(match)
    print(f'2020 counts: {filled} matched, {sum(1 for r in out if r[4]==0)} places at 0',file=sys.stderr)
    out.sort(key=lambda x:-x[4])
sys.stdout.buffer.write(json.dumps(out,separators=(',',':'),ensure_ascii=False).encode())
