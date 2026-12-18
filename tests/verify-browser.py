"""Browser contract test using explicitly synthetic forecasts, never private archive data."""
import json, threading, http.server, functools
from datetime import datetime, timezone
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
handler=functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(root))
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
threading.Thread(target=server.serve_forever,daemon=True).start()
t=1793725200000
cap={'captureId':'synthetic_midday','slot':'midday','trigger':'scheduled','retrievedAt':'2026-11-03T17:00:00Z','file':'reports/dashboard/synthetic.json','sources':{'nws':{},'ecmwf_ens':{}},'classes':{'nws':'primary','ecmwf_ens':'primary'}}
D={'sourceLabels':{},'defaultId':'blend:default-v2','defaultCaptured':False,'minDates':30,'minimumLeadMinutes':60,'matchToleranceMinutes':15,'captures':[cap],'observed':[{'valid':t+7200000,'measuredAt':t+7140000,'value':62,'src':'synthetic METAR','status':'preliminary'}],'history':[{'captureId':cap['captureId'],'id':i,'date':'2026-11-04','target':'tmax_clim','value':v,'slot':'midday','cls':'primary','retrievedAt':cap['retrievedAt'],'window':[1,2],'hash':None,'contributors':[[i,1]],'normVersion':'synthetic'} for i,v in [('nws',64),('ecmwf_ens',65)]],'dailyPairs':[],'hourlyPairs':[]}
D['loc']={'lstOffsetMin':-300}
cap.update({'bundle':'normalized/CVG/2026/synthetic.normalize-v4.json.gz','normalizer':'normalize-v4'})
cap['sources']['blend:default-v2']={'hash':'synthetic-hash'}
D['sourceLabels']['blend:default-v2']='Synthetic Default v2'
idx={'at':'synthetic fixture','loc':{'name':'CVG'},'reviewQueue':0,'health':{'expected':0,'slots':[],'gaps':[],'manual':0},'lastRuns':{},'captures':[],'runs':[],'latestBlendInfo':{},'tvLatest':[]}
history=D.pop('history');history += [{'captureId':cap['captureId'],'id':'blend:default-v2','date':'2026-11-04','target':target,'value':value,'slot':'midday','cls':'primary','retrievedAt':cap['retrievedAt'],'window':[1,2],'hash':'synthetic-hash','contributors':[['nws',1]],'normVersion':'synthetic'} for target,value in [('tmax_clim',65),('tmin_clim',45),('precip_clim',0.25)]];D['historyFiles']={'2026-11-04':'reports/dashboard/history-2026-11-04.json'}
files={'reports/my-forecast.json':{'entries':[],'pairs':[],'pending':[]},'reports/dashboard/history-2026-11-04.json':history,'reports/index.json':idx,'reports/scores.json':{'pairsCount':0,'pendingCount':0,'summary':[],'comparisons':[],'hourly':[],'minDates':30},'reports/review-queue.json':{'items':[]},'reports/dashboard/index.json':D,'reports/dashboard/synthetic.json':{**cap,'bundle':'synthetic fixture','normalizer':'synthetic','hourly':{'t0':t,'stepMs':3600000,'n':5,'temperature_2m':{'nws':[60,61,62,63,64],'ecmwf_ens':[61,62,None,64,65]}}}}
rainbase={'captureId':'synthetic_midday','date':'2026-11-04','slot':'midday','lead':1,'leadHours':12,'cls':'primary','period':'climate-day-LST','window':[1793768400000,1793854800000],'normVersion':'normalize-v4','flags':[]}
rainpairs=[{**rainbase,'id':id,'target':'precip_clim','v':v,'o':0.3} for id,v in [('nws',0.2),('ecmwf_ens',0.4)]]
rainpairs += [{**rainbase,'id':id,'target':'pop01_clim','v':v,'o':1,'thresholdIn':0.01,'probabilityMethod':'ensemble-frequency'} for id,v in [('ecmwf_ens',0.3),('gefs',0.6)]]
files['reports/precip.json']={'schema':1,'at':'synthetic fixture','minDates':30,'pairs':rainpairs,'excluded':{},'pendingCount':0}
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=__import__('os').environ.get('CHROMIUM_PATH') or None)
 page=browser.new_page()
 page.clock.install(time=datetime(2026,11,3,17,5,tzinfo=timezone.utc))
 writes=[];allow_write=False
 errors=[]
 page.on('pageerror',lambda e:errors.append(str(e)))
 def route(r):
  if '/contents/' not in r.request.url:   # the collector run check (Actions API): this synthetic token has no Actions: read
   r.fulfill(status=403,content_type='application/json',body='{"message":"Resource not accessible by personal access token"}');return
  rel=r.request.url.split('/contents/')[1].split('?')[0]
  if r.request.method=='PUT':
   if not allow_write:
    r.fulfill(status=403,body='read-only token');return
   assert rel.startswith('personal-forecasts/CVG/')
   assert 'sha' not in r.request.post_data_json,'must never overwrite'
   writes.append(r.request.post_data_json)
   r.fulfill(status=201,content_type='application/json',body=json.dumps({'commit':{'committer':{'date':'2026-11-03T17:05:00Z'}}}));return
  r.fulfill(status=200 if rel in files else 404,content_type='application/json',body=json.dumps(files.get(rel,{})))
 page.route('https://api.github.com/**',route)
 page.goto(f'http://127.0.0.1:{server.server_port}/verify.html')
 page.evaluate('localStorage.setItem("vf_tok","legacy-synthetic-token")')
 page.reload()
 assert page.evaluate('localStorage.getItem("vf_tok")') is None, 'legacy remembered token removed'
 assert page.locator('#tok').input_value()=='legacy-synthetic-token'
 page.locator('#tok').fill('synthetic-test-token')
 page.locator('#load').click()
 # the run check says it is unavailable with this token, and never claims to notify anyone
 page.wait_for_selector('#runAlert p')
 rc=page.locator('#runAlert').inner_text()
 assert 'Run check unavailable' in rc and 'cannot read workflow runs' in rc and 'nobody is notified' in rc, rc
 assert 'Actions: read' not in rc and 'Checks: read' not in rc, rc   # no extra token scope is asked for
 # editing the repository clears the banner (a check for the old repository never draws again); put it back after
 page.locator('#repo').press('End'); page.locator('#repo').type('x')
 assert page.locator('#runAlert').inner_text().strip()=='', 'banner kept after the repository changed'
 page.locator('#repo').press('Backspace')
 # token persistence is opt-in: the default keeps it in page memory only
 assert page.evaluate('[localStorage.getItem("vf_tok"),sessionStorage.getItem("vf_tok")]')==[None,None]
 page.locator('#tokMode').select_option('session')
 assert page.evaluate('[localStorage.getItem("vf_tok"),sessionStorage.getItem("vf_tok")]')==[None,'synthetic-test-token']
 page.locator('#tokMode').select_option('device')
 assert page.evaluate('localStorage.getItem("vf_tok")')=='synthetic-test-token'
 page.locator('#tokMode').select_option('page')
 assert page.evaluate('[localStorage.getItem("vf_tok"),sessionStorage.getItem("vf_tok")]')==[None,None]
 page.get_by_role('button',name='My Forecast',exact=True).click()
 page.get_by_role('button',name='Use this blend',exact=True).click()
 page.get_by_label('2026-11-04 hi',exact=True).fill('63')
 page.locator('#mf-note').fill('Synthetic adjustment')
 assert page.evaluate('JSON.parse(localStorage.vf_personal_draft_v1).days[0].hi')==63
 page.get_by_role('button',name='Save frozen edition',exact=True).click()
 page.locator('#mf-message').filter(has_text='Save not confirmed').wait_for()
 assert page.get_by_label('2026-11-04 hi',exact=True).input_value()=='63'
 allow_write=True
 page.get_by_role('button',name='Save frozen edition',exact=True).click()
 page.locator('#mf-message').filter(has_text='Submitted').wait_for()
 assert len(writes)==1
 import base64
 saved=json.loads(base64.b64decode(writes[0]['content']))
 assert saved['days'][0]['hi']==63 and saved['days'][0]['lo']==45
 assert saved['days'][0]['precip']==0.25
 assert page.evaluate('localStorage.getItem("vf_personal_draft_v1")') is None
 page.locator('.mf-saved summary').click()
 page.get_by_role('button',name='Copy into new draft',exact=True).click()
 assert page.evaluate('JSON.parse(localStorage.vf_personal_draft_v1).id')!=saved['id']
 assert 'Revision of' in page.locator('#mf-note').input_value()
 Path(root/'tests/out').mkdir(exist_ok=True)
 for width in [360,1280]:
  page.set_viewport_size({'width':width,'height':900})
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
  page.screenshot(path=str(root/f'tests/out/dashboard-personal-{width}.png'),full_page=True)
 page.get_by_role('button',name='Temperature tracking',exact=True).click()
 page.locator('.vchart').wait_for()
 assert page.locator('#thour').count()==1
 page.locator('#thour').focus()
 page.keyboard.press('ArrowRight')
 assert page.locator('#thour').evaluate('(e)=>document.activeElement===e')
 page.get_by_role('button',name='Daily verification',exact=True).click()
 assert '0 matched cases' in page.locator('#pane').inner_text()
 page.get_by_role('button',name='Forecast history',exact=True).click()
 page.locator('#hdate').wait_for()
 page.locator('#hdate').fill('2026-11-04')
 page.locator('#hdate').dispatch_event('change')
 assert '64.0' in page.locator('#pane').inner_text()
 for width in [360,390,1280,1440]:
  page.set_viewport_size({'width':width,'height':900})
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),str((width,page.evaluate('[...document.querySelectorAll("body *")].filter(e=>e.getBoundingClientRect().right>innerWidth+1).map(e=>[e.tagName,e.id,e.className,e.getBoundingClientRect().width]).slice(0,12)')))
  Path(root/'tests/out').mkdir(exist_ok=True)
  page.screenshot(path=str(root/f'tests/out/dashboard-{width}.png'),full_page=True)
 page.get_by_role('button',name='Precipitation',exact=True).click()
 page.locator('#rp-kind').wait_for()
 assert '1 matched cases' in page.locator('#pane').inner_text()
 assert 'Wet-frequency bias' in page.locator('#pane').inner_text()
 page.locator('#rp-kind').select_option('probability')
 assert page.locator('.rp-chart').count()==2
 assert 'Brier score 0.490' in page.locator('#pane').inner_text()
 for width in [360,1280]:
  page.set_viewport_size({'width':width,'height':900})
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
  page.screenshot(path=str(root/f'tests/out/dashboard-precip-{width}.png'),full_page=True)
 page.locator('#rp-lead').select_option('2')
 assert 'No common verified cases' in page.locator('#pane').inner_text()
 page.get_by_role('button',name='TV products & review',exact=True).click()
 assert 'Nothing to review.' in page.locator('#pane').inner_text()
 page.get_by_role('button',name='Blend recipes',exact=True).click()
 page.get_by_role('button',name='Exports',exact=True).click()
 assert not errors,errors
 browser.close()
server.shutdown()
print('Dashboard browser: chart, keyboard, daily/history, review, export and four viewport widths passed with synthetic fixtures.')
