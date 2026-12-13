// CONUS preview, six-product replays: drive the real page in Chromium against a local server.
// Checks the Day / Hazard / Case selectors, the REPLAY / SAVED FORECAST / UNAVAILABLE / STALE product states, prebuilt
// contours on phones, the existing Day 2 wind replay (with its storm reports) and the Regional view.
// "Stale" is simulated by serving a tampered COPY of the six-product display manifest; the committed file is not touched.
// Every request that is not to the local server is answered with an empty 200 (no network; basemap fonts and tiles
// from other hosts are therefore absent, which the map tolerates).
// Usage: node tests/severe-conus-six-browser.js [SCREENSHOT_DIR]   (default tests/out)
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {chromium,devices}=require('playwright');
const root=path.resolve(__dirname,'..'),shots=path.resolve(process.argv[2]||path.join(root,'tests/out'));fs.mkdirSync(shots,{recursive:true});
const TYPES={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.gz':'application/gzip','.pbf':'application/x-protobuf'};
const server=http.createServer((req,res)=>{const p=path.join(root,decodeURIComponent(new URL(req.url,'http://x').pathname));
  if(!p.startsWith(root)||!fs.existsSync(p)||fs.statSync(p).isDirectory()){res.writeHead(404);return res.end();}
  res.writeHead(200,{'content-type':TYPES[path.extname(p)]||'application/octet-stream'});fs.createReadStream(p).pipe(res);});
const external=new Set();let checks=0;const ok=(c,m)=>{assert(c,m);checks++;};

async function page(browser,opts,{tamper=false}={}){
  const ctx=await browser.newContext(opts),origin='http://127.0.0.1:'+server.address().port;
  await ctx.route('**/*',async r=>{const u=r.request().url();
    if(!u.startsWith(origin)){external.add(new URL(u).host);return r.fulfill({status:200,body:''});}
    if(tamper&&new URL(u).pathname==='/assets/severe-conus-six-display/manifest.json'){
      const m=JSON.parse(fs.readFileSync(path.join(root,'assets/severe-conus-six-display/manifest.json')));
      m.products['six-2024-05-15:day1-tornado'].case_sha256='0'.repeat(64);   // geometry "built from another file"
      return r.fulfill({status:200,contentType:'application/json',body:JSON.stringify(m)});}
    return r.continue();});
  const p=await ctx.newPage(),errs=[];p.on('pageerror',e=>errs.push(e.message));
  await p.goto(origin+'/severe.html#severe-conus');
  await p.waitForFunction(()=>window.SevereConusPreview&&window.SevereConusPreview.state().ready&&window.SevereConusPreview.state().case,null,{timeout:120000});
  return{p,ctx,errs};
}
const S=p=>p.evaluate(()=>window.SevereConusPreview.state());
async function choose(p,{caseId,day,hazard}){
  if(caseId)await p.selectOption('#scCase',caseId);
  if(day)await p.selectOption('#scDay',String(day));
  if(hazard)await p.click('[data-sc-hazard="'+hazard+'"]');
  await p.waitForFunction(([c,d,h])=>{const s=window.SevereConusPreview.state();return s.case===c&&s.day===d&&s.hazard===h&&s.product;},[caseId||(await S(p)).case,day||(await S(p)).day,hazard||(await S(p)).hazard],{timeout:60000});
}
const shaded=p=>p.waitForFunction(()=>{const s=window.SevereConusPreview.contourSource();return s&&s!=='withheld'?window.SevereConusPreview.rendered('sc-fill')>0:!!s;},null,{timeout:120000}).then(()=>p.waitForTimeout(600));
async function shot(p,name){await p.locator('#scBody').scrollIntoViewIfNeeded();await p.evaluate(()=>{const r=document.querySelector('#scBody .sc-controls').getBoundingClientRect();scrollBy(0,r.top-12);});await p.waitForTimeout(300);const f=path.join(shots,name);await p.screenshot({path:f});return f;}

(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const browser=await chromium.launch(),desk={viewport:{width:1280,height:900},deviceScaleFactor:2},files=[];
  const index=JSON.parse(fs.readFileSync(path.join(root,'assets/severe-conus-six/index.json')));
  // The six-product feed may carry one current case (from the daily research shadow) beside the 2024 replays.
  const replays=index.cases.filter(c=>c.kind!=='current'),cur6=index.cases.find(c=>c.kind==='current'),
    live=!!cur6&&!Object.values(cur6.products).every(x=>Date.parse(x.valid_end)<Date.now()),
    CUR=JSON.parse(fs.readFileSync(path.join(root,'assets/severe-conus/index.json'))).cases.find(c=>c.kind==='current').id;
  try{
    // 1. Default (unchanged): the active Day 2 wind replay with its 776 storm reports.
    let {p,ctx,errs}=await page(browser,desk);
    if(live){await p.waitForFunction(()=>window.SevereConusPreview.state().case!=null,null,{timeout:60000});
      ok((await S(p)).case===cur6.id,'a live current six-product case opens first');await choose(p,{caseId:'replay-2024-05-25',day:2,hazard:'wind'});}
    await p.waitForFunction(()=>window.SevereConusPreview.state().reports!=null,null,{timeout:60000});
    let s=await S(p);ok(s.case==='replay-2024-05-25'&&s.day===2&&s.hazard==='wind'&&s.product==='replay',(live?'after the current case, ':'default case is ')+'the Day 2 wind active replay');
    ok(s.reports===776,'existing replay still loads its 776 storm reports');
    ok(/^REPLAY · Day 2 damaging wind/.test(await p.textContent('#scProductState')),'state line says REPLAY');
    const opts=await p.$$eval('#scCase option',o=>o.map(x=>x.value));
    ok(index.cases.every(c=>opts.includes(c.id))&&opts.includes(CUR)&&opts.length===4+index.cases.length,'case picker lists the 4 Day 2 wind cases and the 3 six-product replays');
    // Day 2 wind replay: other products are UNAVAILABLE for it.
    await choose(p,{day:1});s=await S(p);ok(s.product==='unavailable'&&await p.isVisible('#scUnavailable'),'Day 2 wind replay: Day 1 wind is unavailable');
    await choose(p,{day:2});
    // 2. Every six-product case x product: REPLAY, prebuilt contours, a value file of the right identity.
    if(cur6)for(const day of [1,2])for(const hazard of ['tornado','wind','hail']){
      const pr=cur6.products['day'+day+'-'+hazard],name='Day '+day+' '+{tornado:'tornado',wind:'damaging wind',hail:'severe hail'}[hazard];
      await choose(p,{caseId:cur6.id,day,hazard});
      if(pr.status==='missing'){s=await S(p);ok(s.product==='unavailable'&&await p.isVisible('#scUnavailable')&&(await p.textContent('#scProductState')).includes(pr.reason),cur6.id+' '+name+': UNAVAILABLE with its reason');continue;}
      await shaded(p);s=await S(p);const ended=Date.parse(pr.valid_end)<Date.now();
      ok(s.product===(ended?'stale':'current')&&(await p.textContent('#scProductState')).startsWith((ended?'STALE · ':'SAVED FORECAST · ')+name),cur6.id+' '+name+': '+(ended?'STALE (window ended)':'SAVED FORECAST'));
      ok(await p.evaluate(()=>window.SevereConusPreview.contourSource())==='prebuilt',cur6.id+' '+name+': prebuilt contours');
      ok(/HRRR .* run \(f\d\d–\d\d\) · Day \d/.test(await p.textContent('#scCycle'))&&/HRRR only/.test(await p.textContent('#scCycle')),cur6.id+' '+name+': cycle line names the HRRR run');
    }
    for(const c of replays)for(const day of [1,2])for(const hazard of ['tornado','wind','hail']){
      await choose(p,{caseId:c.id,day,hazard});await shaded(p);s=await S(p);
      ok(s.product==='replay',c.id+' day'+day+' '+hazard+': REPLAY');
      ok(await p.evaluate(()=>window.SevereConusPreview.contourSource())==='prebuilt',c.id+' day'+day+' '+hazard+': prebuilt contours');
      ok(await p.isHidden('#scUnavailable'),'no unavailable panel');
      ok(/not included/.test(await p.textContent('#scReportNote'))&&await p.isHidden('#scReportsWrap'),'reports not included, said plainly');
      ok((await p.textContent('#scProductState')).startsWith('REPLAY · Day '+day+' '+{tornado:'tornado',wind:'damaging wind',hail:'severe hail'}[hazard]),'state names the product');
      ok((await p.getAttribute('[data-sc-hazard="'+hazard+'"]','aria-pressed'))==='true'&&(await p.inputValue('#scDay'))===String(day),'selectors reflect the product');
    }
    // A point read on the May 15 Day 1 tornado product equals the file value.
    await choose(p,{caseId:'six-2024-05-15',day:1,hazard:'tornado'});await shaded(p);
    const d1t=JSON.parse(fs.readFileSync(path.join(root,'assets/severe-conus-six/2024-05-15-day1-tornado.json'))).probabilities.tornado;
    const land=new Set(JSON.parse(fs.readFileSync(path.join(root,'assets/severe-conus-land.json'))).grid_on_land);
    let peak=-1;d1t.forEach((v,i)=>{if(v!=null&&land.has(i)&&(peak<0||v>d1t[peak]))peak=i;});await p.click('#scPeak');await p.waitForTimeout(800);s=await S(p);
    ok(s.selected===peak&&Math.abs(s.value-d1t[peak])<1e-12,'highest on-land sample matches the product file');
    // Screenshots: May 15 Day 1 tornado, Day 2 wind, Day 1 hail (desktop).
    await p.click('#scWhole');await p.waitForTimeout(800);files.push(await shot(p,'six-may15-day1-tornado-desktop.png'));
    await choose(p,{day:2,hazard:'wind'});await shaded(p);files.push(await shot(p,'six-may15-day2-wind-desktop.png'));
    await choose(p,{day:1,hazard:'hail'});await shaded(p);files.push(await shot(p,'six-may15-day1-hail-desktop.png'));
    // 3. Saved forecast: Day 2 wind only; the other five products are UNAVAILABLE.
    for(const day of [1,2])for(const hazard of ['tornado','wind','hail']){
      await choose(p,{caseId:CUR,day,hazard});s=await S(p);
      const want=day===2&&hazard==='wind'?['current','stale']:['unavailable'];
      ok(want.includes(s.product),'saved forecast day'+day+' '+hazard+': '+want.join('/'));
      ok(await p.isVisible('#scUnavailable')===(s.product==='unavailable'),'unavailable panel matches the state');
    }
    await choose(p,{caseId:CUR,day:1,hazard:'hail'});
    ok(/^UNAVAILABLE · Day 1 severe hail has no data for this case/.test(await p.textContent('#scProductState')),'unavailable state is spelled out');
    ok(/not a zero-risk result/.test(await p.textContent('#scUnavailable p')),'unavailable panel does not read as zero risk');
    files.push(await shot(p,'six-current-day1-hail-unavailable-desktop.png'));
    // 4. Regional view still works and the round trip back restores CONUS.
    await p.click('[data-sc-view="regional"]');ok(await p.isVisible('.sd-regional')&&await p.isHidden('#scBody'),'Regional view shown');
    await p.click('[data-sc-view="conus"]');ok(await p.isVisible('#scBody'),'CONUS view back');
    ok(!errs.length,'no page errors: '+errs.join('; '));await ctx.close();

    // 5. STALE: tampered copy of the display manifest. Desktop falls back to browser contours and says STALE.
    ({p,ctx,errs}=await page(browser,desk,{tamper:true}));
    await choose(p,{caseId:'six-2024-05-15',day:1,hazard:'tornado'});await shaded(p);s=await S(p);
    ok(s.product==='stale'&&/^STALE · Day 1 tornado: prebuilt map geometry does not match/.test(s.productText),'tampered manifest shows STALE');
    ok(await p.evaluate(()=>window.SevereConusPreview.contourSource())==='browser','stale geometry is not used; desktop computes contours');
    await p.click('#scWhole');await p.waitForTimeout(800);files.push(await shot(p,'six-may15-day1-tornado-stale-desktop.png'));
    await choose(p,{day:1,hazard:'wind'});s=await S(p);ok(s.product==='replay','other products of the same case stay REPLAY');
    ok(!errs.length,'no page errors (stale): '+errs.join('; '));await ctx.close();

    // 6. Phone (iPhone 13 emulation): prebuilt contours; a stale product withholds shading instead of building it.
    ({p,ctx,errs}=await page(browser,{...devices['iPhone 13']}));
    await choose(p,{caseId:'six-2024-05-15',day:1,hazard:'wind'});await shaded(p);
    ok(await p.evaluate(()=>window.SevereConusPreview.contourSource())==='prebuilt'&&!await p.evaluate(()=>window.SevereConusPreview.meshBuilt()),'phone uses prebuilt contours, no in-browser mesh');
    ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no horizontal scroll on the phone');
    await p.click('#scWhole');await p.waitForTimeout(800);
    await p.evaluate(()=>document.getElementById('scWindow').scrollIntoView({block:'start'}));await p.waitForTimeout(300);
    const phone=path.join(shots,'six-may15-day1-wind-iphone13.png');await p.screenshot({path:phone});files.push(phone);
    ok(!errs.length,'no page errors (phone): '+errs.join('; '));await ctx.close();
    ({p,ctx,errs}=await page(browser,{...devices['iPhone 13']},{tamper:true}));
    await choose(p,{caseId:'six-2024-05-15',day:1,hazard:'tornado'});await shaded(p);
    ok((await S(p)).product==='stale'&&await p.evaluate(()=>window.SevereConusPreview.contourSource())==='withheld'&&!await p.evaluate(()=>window.SevereConusPreview.meshBuilt()),'phone: stale geometry withholds shading');
    await ctx.close();
  }finally{await browser.close();server.close();}
  console.log('Severe CONUS six-product browser: '+checks+' checks passed; external hosts answered empty: '+([...external].sort().join(', ')||'none'));
  console.log('screenshots:\n'+files.join('\n'));
})().catch(e=>{console.error('FAIL',e.message);server.close();process.exit(1);});
