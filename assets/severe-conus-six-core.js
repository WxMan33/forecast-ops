/* CONUS Severe preview: per-product state for the selected case, day and hazard (no DOM; shared by the viewer
   and tests/severe-conus-six.test.js). Research only.

   States (always shown as words, never color alone):
     replay       archived 2024 case; research only, not a forecast
     current      a saved research run (fixed snapshot, not an official forecast): the Day 2 wind run, or a current
                  six-product case (HRRR only; each product carries its own cycle and valid window)
     unavailable  the selected case has no data for this day/hazard (e.g. the saved forecast and the Day 2 wind
                  replays carry Day 2 damaging wind only), or a current six-product case marks the product missing
                  (its cycle was incomplete or its extraction failed; no other cycle or model is substituted)
     stale        freshness rule broken:
                    - saved forecast: its valid window has ended (six-product current cases: per product, so Day 1
                      expires a day before Day 2);
                    - any product: its prebuilt display geometry was built from a different data file (manifest
                      case_sha256 differs from the file's sha256, or the geometry file failed its own check);
                    - six-product replay: its model sha256 differs from the six-product index's frozen model.
                  Replays have no clock expiry: they describe a fixed 2024 window. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.SevereConusSix=factory();
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const HAZARDS=['tornado','wind','hail'],DAYS=[1,2];
  const HZ={tornado:'Tornado',wind:'Damaging wind',hail:'Severe hail'};
  const LABEL={replay:'REPLAY',current:'SAVED FORECAST',unavailable:'UNAVAILABLE',stale:'STALE'};
  const key=(day,hazard)=>'day'+Number(day)+'-'+hazard;
  const productName=(day,hazard)=>'Day '+Number(day)+' '+(HZ[hazard]||hazard).toLowerCase();
  const isSix=c=>!!(c&&c.products&&typeof c.products==='object');
  // The product a case carries for this day/hazard, or null. Day 2 wind feed cases carry only day2-wind.
  function product(c,day,hazard){if(!c)return null;if(isSix(c)){const e=c.products[key(day,hazard)];return e&&e.status!=='missing'?e:null;}
    return Number(day)===2&&hazard==='wind'?{file:c.file,sha256:c.sha256,day:2,hazard:'wind',valid_start:c.valid_start,valid_end:c.valid_end,model_init_time:c.model_init_time}:null;}
  // Key of the prebuilt display entry (Day 2 wind feed: case id; six-product feed: "case id:dayD-hazard").
  const displayKey=(c,day,hazard)=>isSix(c)?c.id+':'+key(day,hazard):c&&c.id;
  function displayEntry(c,day,hazard,ctx){const m=isSix(c)?ctx.sixDisplay&&ctx.sixDisplay.products:ctx.display&&ctx.display.cases;return m?m[displayKey(c,day,hazard)]||null:null;}
  // A current six-product case's explicit missing entry for this day/hazard (with its reason), or null.
  const missing=(c,day,hazard)=>{const e=isSix(c)?c.products[key(day,hazard)]:null;return e&&e.status==='missing'?e:null;};
  const utcText=t=>{const d=new Date(t);return d.toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric'})+' '+String(d.getUTCHours()).padStart(2,'0')+'Z';};
  const dateText=t=>new Date(t).toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric',year:'numeric'});
  /* ctx: {display, sixDisplay, sixModelSha256, now (ms), geometryFailed (Set of display keys whose geometry file failed)} */
  function productState(c,day,hazard,ctx={}){
    const now=ctx.now==null?Date.now():ctx.now,p=product(c,day,hazard),name=productName(day,hazard);
    if(!c)return{state:'unavailable',label:LABEL.unavailable,product:null,reasons:[],text:'UNAVAILABLE · No case selected.'};
    if(!p){const m=missing(c,day,hazard);
      if(m)return{state:'unavailable',label:LABEL.unavailable,product:null,reasons:['missing'],text:'UNAVAILABLE · '+name+': '+m.reason+'. No other cycle or model is substituted. Nothing is shaded; this is not a zero-risk result.'};
      const only=isSix(c)?'':' This case carries Day 2 damaging wind only; pick a six-product case for the other days and hazards.';
      return{state:'unavailable',label:LABEL.unavailable,product:null,reasons:['no_data'],text:'UNAVAILABLE · '+name+' has no data for this case.'+only+' Nothing is shaded; this is not a zero-risk result.'};}
    const reasons=[];
    const end=isSix(c)?p.valid_end:c.valid_end;
    if(c.kind==='current'&&Date.parse(end)<now)reasons.push({code:'expired',text:'valid window ended '+dateText(end)+'; the saved forecast was not refreshed'});
    if(isSix(c)&&ctx.sixModelSha256&&p.model_sha256!==ctx.sixModelSha256)reasons.push({code:'model',text:'model checksum differs from the frozen CONUS model'});
    const e=displayEntry(c,day,hazard,ctx),dk=displayKey(c,day,hazard);
    if(!e||e.case_sha256!==p.sha256||(ctx.geometryFailed&&ctx.geometryFailed.has(dk)))reasons.push({code:'geometry',text:'prebuilt map geometry does not match this product’s data file, so shading is computed in the browser on desktops and withheld on phones'});
    if(reasons.length)return{state:'stale',label:LABEL.stale,product:p,reasons:reasons.map(r=>r.code),text:'STALE · '+name+': '+reasons.map(r=>r.text).join('; ')+'. Values still read on click. Research only, not a forecast.'};
    if(c.kind==='current'&&isSix(c))return{state:'current',label:LABEL.current,product:p,reasons:[],text:'SAVED FORECAST · '+name+' research run from the HRRR '+utcText(p.model_init_time)+' cycle, valid '+utcText(p.valid_start)+' – '+utcText(p.valid_end)+'. Fixed snapshot that does not update; HRRR only (no RRFS or blend). Not an official forecast.'};
    if(c.kind==='current')return{state:'current',label:LABEL.current,product:p,reasons:[],text:'SAVED FORECAST · '+name+' research run, fixed snapshot that does not update. Not an official forecast.'};
    return{state:'replay',label:LABEL.replay,product:p,reasons:[],text:'REPLAY · '+name+', archived '+(c.issue_date||'2024')+' case. Research only, not a forecast.'};
  }
  // Case list for the picker: current six-product cases first, then the published Day 2 wind cases (unchanged),
  // then the six-product replays.
  function cases(index,six){const s=six&&six.cases||[];return s.filter(c=>c.kind==='current').concat(index&&index.cases||[],s.filter(c=>c.kind!=='current'));}
  // A wind-only Day 2 saved forecast is superseded by a current six-product case with the same issue date (the six-product
  // case carries the same Day 2 wind run plus the other five products). Returns that case, or null.
  function successor(c,index,six){if(!c||isSix(c)||c.kind!=='current')return null;return (six&&six.cases||[]).find(x=>x.kind==='current'&&x.issue_date===c.issue_date)||null;}
  // The picker list: cases() without superseded wind-only saved forecasts (old links to them still resolve; see successor).
  const pickerCases=(index,six)=>cases(index,six).filter(c=>!successor(c,index,six));
  // True once every product of a current six-product case has passed its valid_end.
  const allEnded=(c,now=Date.now())=>isSix(c)&&c.kind==='current'&&Object.values(c.products).every(p=>Date.parse(p.valid_end)<now);
  function caseLabel(c,now=Date.now()){
    if(isSix(c)&&c.kind==='current')return 'SAVED FORECAST'+(allEnded(c,now)?' · EXPIRED':'')+' · '+c.label;
    if(isSix(c))return 'REPLAY · '+c.label;
    if(c.kind==='current')return 'SAVED FORECAST'+(Date.parse(c.valid_end)<now?' · EXPIRED':'')+' · valid '+new Date(c.valid_start).toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric'})+'–'+new Date(c.valid_end).toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric',year:'numeric'});
    return 'REPLAY · '+c.label;}
  // What the reports line says for a case (six-product replays have no report data in this preview).
  function reportNote(c){if(isSix(c)&&c.kind==='current')return 'No storm reports shown: this saved run has not been verified yet.';if(isSix(c))return 'Storm reports not included for this replay (no report data in this preview). This does not mean no storms were reported.';return null;}
  const DEFINITION={tornado:'Chance of a tornado report within 25 miles of a point during the 24-hour window.',
    wind:'Chance of a ≥50 kt thunderstorm wind report within 25 miles of a point during the 24-hour window.',
    hail:'Chance of a ≥1 inch hail report within 25 miles of a point during the 24-hour window.'};
  return{HAZARDS,DAYS,HZ,LABEL,DEFINITION,key,productName,isSix,product,displayKey,displayEntry,productState,cases,pickerCases,successor,caseLabel,reportNote,missing,allEnded};
});
