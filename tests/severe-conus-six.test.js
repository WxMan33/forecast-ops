// Six-product CONUS replays: product-state logic (REPLAY / SAVED FORECAST / UNAVAILABLE / STALE), selector markup,
// feed and prebuilt display integrity, and (with CONUS_SIX_FEED_BASE) that the published Day 2 wind feed is byte-identical to a base commit.
// Optional: CONUS_SIX_SOURCE=DIR compares every product file with the replay-products exports in DIR.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),read=f=>JSON.parse(fs.readFileSync(path.join(root,f))),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const P=require('../assets/severe-conus-six-core.js');let n=0;const ok=(c,m)=>{assert(c,m);n++;};
const legacy=read('assets/severe-conus/index.json'),six=read('assets/severe-conus-six/index.json');
const display=read('assets/severe-conus-display/manifest.json'),sixDisplay=read('assets/severe-conus-six-display/manifest.json');
const ctx={display,sixDisplay,sixModelSha256:six.model.sha256,now:Date.parse('2026-12-12T15:00:00Z')};

// ---- state logic ----
ok(P.key(1,'tornado')==='day1-tornado'&&P.productName(2,'hail')==='Day 2 severe hail','product keys and names');
const cur=legacy.cases.find(c=>c.kind==='current'),rep=legacy.cases.find(c=>c.id==='replay-2024-05-25');
for(const c of six.cases.filter(c=>c.kind!=='current'))for(const d of P.DAYS)for(const h of P.HAZARDS){const s=P.productState(c,d,h,ctx);
  ok(s.state==='replay'&&s.text.startsWith('REPLAY · '+P.productName(d,h))&&/not a forecast/.test(s.text),c.id+' '+d+h+' is REPLAY');}
for(const d of P.DAYS)for(const h of P.HAZARDS){const s=P.productState(cur,d,h,ctx),w=d===2&&h==='wind';
  ok(s.state===(w?'current':'unavailable'),'saved forecast '+d+h+': '+s.state);
  if(!w)ok(s.text.startsWith('UNAVAILABLE · ')&&/not a zero-risk result/.test(s.text),'unavailable text');
  ok(P.productState(rep,d,h,ctx).state===(w?'replay':'unavailable'),'Day 2 wind replay '+d+h);}
ok(P.productState(cur,2,'wind',{...ctx,now:Date.parse(cur.valid_end)+1}).state==='stale','saved forecast past valid_end is STALE (freshness rule)');
ok(/^STALE · .*valid window ended/.test(P.productState(cur,2,'wind',{...ctx,now:Date.parse(cur.valid_end)+1}).text),'stale text names the reason');
const c15=six.cases.find(c=>c.id==='six-2024-05-15');
const tampered=JSON.parse(JSON.stringify(sixDisplay));tampered.products['six-2024-05-15:day1-tornado'].case_sha256='0'.repeat(64);
let s=P.productState(c15,1,'tornado',{...ctx,sixDisplay:tampered});ok(s.state==='stale'&&s.reasons.includes('geometry')&&s.text.startsWith('STALE · '),'geometry hash mismatch is STALE');
ok(P.productState(c15,1,'wind',{...ctx,sixDisplay:tampered}).state==='replay','only the tampered product is stale');
ok(P.productState(c15,1,'tornado',{...ctx,sixDisplay:null}).state==='stale','missing display manifest is STALE');
ok(P.productState(c15,1,'tornado',{...ctx,geometryFailed:new Set(['six-2024-05-15:day1-tornado'])}).state==='stale','geometry file that failed its check is STALE');
ok(P.productState(c15,1,'tornado',{...ctx,sixModelSha256:'f'.repeat(64)}).reasons.includes('model'),'model checksum drift is STALE');
const missing={...c15,products:{...c15.products}};delete missing.products['day1-hail'];ok(P.productState(missing,1,'hail',ctx).state==='unavailable','a six-product case missing a product shows UNAVAILABLE');
ok(new Set(['replay','current','unavailable','stale'].map(k=>({replay:P.productState(c15,1,'wind',ctx),current:P.productState(cur,2,'wind',ctx),unavailable:P.productState(cur,1,'hail',ctx),stale:P.productState(c15,1,'tornado',{...ctx,sixDisplay:tampered})})[k].text.split(' · ')[0])).size===4,'each state has its own leading word (not color only)');
ok(P.reportNote(c15)&&/not included/.test(P.reportNote(c15))&&/does not mean no storms were reported/.test(P.reportNote(c15))&&P.reportNote(rep)===null,'reports-not-included wording');
ok(P.cases(legacy,six).length===legacy.cases.length+six.cases.length&&P.cases(legacy,null).length===legacy.cases.length,'case list: current six-product cases, then published cases, then six-product replays');
ok(P.caseLabel(cur,ctx.now)===P.caseLabel(cur,ctx.now)&&P.caseLabel(rep)==='REPLAY · '+rep.label,'Day 2 wind case labels unchanged');

// ---- current six-product case (in memory: the 2024-05-15 product files re-labelled with 2026 windows) ----
{const W={1:['2026-12-13T06:00:00+00:00','2026-12-13T12:00:00+00:00','2026-12-14T12:00:00+00:00'],2:['2026-12-13T12:00:00+00:00','2026-12-14T12:00:00+00:00','2026-12-15T12:00:00+00:00']};
 const cur6={...c15,id:'cur6-2026-12-13',kind:'current',label:'Current run · Dec 13, 2026 (Day 1 and Day 2)',generated_at:'2026-12-13T15:30:00Z',products:{}},dsp={...sixDisplay,products:{...sixDisplay.products}};
 for(const [k,p] of Object.entries(c15.products)){const [i,s0,e0]=W[p.day];cur6.products[k]={...p,status:'ok',model_init_time:i,valid_start:s0,valid_end:e0,inputs_listed:'2026-12-13T13:51:11.000Z'};dsp.products['cur6-2026-12-13:'+k]=sixDisplay.products['six-2024-05-15:'+k];}
 cur6.products['day1-hail']={status:'missing',reason:'1 of 50 HRRR objects not listed on S3',day:1,hazard:'hail',model_init_time:W[1][0],valid_start:W[1][1],valid_end:W[1][2]};
 const at=t=>({...ctx,sixDisplay:dsp,now:Date.parse(t)}),afternoon=at('2026-12-13T16:00:00Z'),nextDay=at('2026-12-14T13:00:00Z'),later=at('2026-12-15T13:00:00Z');
 let s=P.productState(cur6,1,'tornado',afternoon);
 ok(s.state==='current'&&s.text.startsWith('SAVED FORECAST · Day 1 tornado research run from the HRRR Dec 13 06Z cycle, valid Dec 13 12Z – Dec 14 12Z.')&&/HRRR only \(no RRFS or blend\)/.test(s.text)&&/Not an official forecast/.test(s.text),'current Day 1 product names its cycle and valid window: '+s.text);
 ok(/HRRR Dec 13 12Z cycle, valid Dec 14 12Z – Dec 15 12Z/.test(P.productState(cur6,2,'hail',afternoon).text),'current Day 2 product names the 12Z cycle');
 s=P.productState(cur6,1,'hail',afternoon);
 ok(s.state==='unavailable'&&s.reasons.join()==='missing'&&s.text==='UNAVAILABLE · Day 1 severe hail: 1 of 50 HRRR objects not listed on S3. No other cycle or model is substituted. Nothing is shaded; this is not a zero-risk result.','an explicit missing product says why and that nothing is substituted');
 ok(P.product(cur6,1,'hail')===null&&P.missing(cur6,1,'hail').reason.startsWith('1 of 50')&&P.missing(cur6,1,'wind')===null,'missing entries are never drawn');
 ok(P.productState(cur6,1,'wind',nextDay).state==='stale'&&P.productState(cur6,1,'wind',nextDay).reasons.join()==='expired'&&P.productState(cur6,2,'wind',nextDay).state==='current','per-product expiry: Day 1 ends a day before Day 2');
 ok(!P.allEnded(cur6,nextDay.now)&&P.allEnded(cur6,later.now)&&!P.allEnded(c15,later.now),'a current case has ended only when every product has');
 ok(P.caseLabel(cur6,afternoon.now)==='SAVED FORECAST · '+cur6.label&&P.caseLabel(cur6,later.now)==='SAVED FORECAST · EXPIRED · '+cur6.label,'current case label, EXPIRED once all products ended');
 const list=P.cases(legacy,{...six,cases:[...six.cases.filter(c=>c.kind!=='current'),cur6]});
 ok(list[0].id==='cur6-2026-12-13'&&list.slice(1,1+legacy.cases.length).map(c=>c.id).join()===legacy.cases.map(c=>c.id).join()&&list.length===legacy.cases.length+4,'current products first, then the published cases unchanged, then the replays');
 ok(/not been verified/.test(P.reportNote(cur6)),'current case: no storm reports yet');
 ok(P.productState(cur6,1,'tornado',{...afternoon,sixDisplay})?.reasons.includes('geometry'),'a current product without prebuilt geometry is STALE, as for replays');}

// ---- selectors in the page ----
const html=fs.readFileSync(path.join(root,'severe.html'),'utf8');
ok(/<select class="input" id="scDay"><option value="1">Day 1<\/option><option value="2" selected>Day 2<\/option><\/select>/.test(html),'Day 1 / Day 2 selector');
for(const [h,l] of [['tornado','TORNADO'],['wind','DAMAGING WIND'],['hail','SEVERE HAIL']])ok(html.includes('data-sc-hazard="'+h+'" aria-pressed="'+(h==='wind')+'">'+l+'<'),'hazard button '+l);
ok(html.includes('id="scProductState"')&&html.indexOf('severe-conus-six-core.js')<html.indexOf('assets/severe-conus.js'),'state line and core script load before the viewer');
ok(/Storm reports are not included for these replays/.test(html),'about text says reports are not included');

// ---- six-product feed ----
const replays=six.cases.filter(c=>c.kind==='replay'),currents=six.cases.filter(c=>c.kind==='current');
ok(six.status===(currents.length?'research_current_and_replay':'research_replay')&&currents.length<=1&&six.operational_forecast_eligible===false&&six.model.sha256===legacy.model.sha256,'six index is research-only, same frozen model');
ok(six.grid.file==='../severe-conus/grid.json'&&six.grid.sha256===legacy.grid.sha256&&sha(fs.readFileSync(path.join(root,'assets/severe-conus/grid.json')))===six.grid.sha256,'grid reference');
ok(JSON.stringify(replays.map(c=>c.issue_date))==='["2024-04-15","2024-05-15","2024-06-15"]','three 2024 replay dates');
const supported=read('assets/severe-conus/grid.json').supported.map(Boolean);let files=0,bytes=0;
let drawn=0;
for(const c of six.cases){const cur=c.kind==='current';
  ok(Object.keys(c.products).length===6&&c.reports.status===(cur?'not_verified':'not_included'),'six products, reports '+(cur?'not verified':'not included')+': '+c.id);
  if(cur)ok(c.issue_date>='2026-'&&c.id==='cur6-'+c.issue_date&&!isNaN(Date.parse(c.generated_at)),'current case identity '+c.id);
  for(const [k,p] of Object.entries(c.products)){
    if(cur&&p.status==='missing'){ok(p.reason&&!p.file&&!sixDisplay.products[c.id+':'+k],'missing product has a reason, no file and no geometry '+c.id+':'+k);continue;}
    drawn++;const b=fs.readFileSync(path.join(root,'assets/severe-conus-six',p.file));files++;bytes+=b.length;
    ok(sha(b)===p.sha256,'product sha256 '+p.file);const d=JSON.parse(b),v=d.probabilities[p.hazard];
    ok(d.case_id===c.id&&d.product===k&&d.day===p.day&&d.hazard===p.hazard&&d.operational_forecast_eligible===false,'product identity '+p.file);
    ok(v.length===supported.length&&v.every((x,i)=>(x===null)===!supported[i]&&(x===null||(x>=0&&x<=1))),'values null exactly where unsupported, in [0,1] '+p.file);
    const e=sixDisplay.products[c.id+':'+k];ok(e&&e.case_sha256===p.sha256,'display manifest case_sha256 matches '+c.id+':'+k);
    const db=fs.readFileSync(path.join(root,'assets/severe-conus-six-display',e.file));ok(sha(db)===e.sha256,'display file sha256 '+e.file);
    const g=JSON.parse(db);ok(g.case_id===c.id+':'+k&&g.case_sha256===p.sha256&&g.fills.features.length>0,'display file records the product it was built from');
    ok(Math.max(...g.fills.features.map(f=>f.properties.threshold))<=p.max,'no band above the product maximum '+e.file);
    if(process.env.CONUS_SIX_SOURCE){const src=JSON.parse(fs.readFileSync(path.join(process.env.CONUS_SIX_SOURCE,c.source.file)));
      ok(sha(fs.readFileSync(path.join(process.env.CONUS_SIX_SOURCE,c.source.file)))===c.source.sha256,'source sha256 '+c.source.file);
      ok(JSON.stringify(src.windows.find(w=>w.day===p.day).probabilities[p.hazard])===JSON.stringify(v),'values equal the export '+p.file);}}}
ok(files===drawn&&Object.keys(sixDisplay.products).length===drawn&&replays.every(c=>Object.values(c.products).every(p=>p.file)),drawn+' product files and display files (18 replay + '+(drawn-18)+' current)');

// ---- published Day 2 wind feed unchanged against a base commit (pre-push check) ----
/* CONUS_SIX_FEED_BASE=<commit> (e.g. the preview branch tip before this change) requires the published feed to be byte-identical
   to that commit. Off by default: CI checks out one commit, and the daily feed refresh changes these files on purpose. */
const git=(...a)=>execFileSync('git',a,{cwd:root,stdio:['ignore','pipe','pipe']}).toString(),feedBase=process.env.CONUS_SIX_FEED_BASE;
if(feedBase){git('diff','--exit-code',feedBase,'--','assets/severe-conus/','assets/severe-conus-display/');n++;}
ok(git('status','--porcelain','--','assets/severe-conus/','assets/severe-conus-display/').trim()==='','no uncommitted changes to the published feed');
for(const c of legacy.cases)ok(sha(fs.readFileSync(path.join(root,'assets/severe-conus',c.file)))===c.sha256&&display.cases[c.id].case_sha256===c.sha256,'Day 2 wind case and display unchanged '+c.id);
console.log('Severe CONUS six-product: '+n+' checks passed ('+files+' product files, '+(bytes/1e6).toFixed(1)+' MB; source comparison '+(process.env.CONUS_SIX_SOURCE?'on':'skipped')+'; feed base '+(feedBase||'not checked')+')');
