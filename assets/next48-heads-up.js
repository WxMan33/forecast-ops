/* A compact, time-bounded investigation line; never changes the point forecast. */
(function(root){'use strict';
 const H=3600000,Impact=root.ImpactFlags||(typeof require==='function'?require('./impact-flags.js'):null);
 function collect({data,rows,impacts,records=[],gusts={},C,now=Date.now()}){
   const start=now,end=now+48*H,items=[];
   const within=times=>times.filter(t=>t>=start&&t<end);
   for(const row of rows){const day=row.k;
     for(const f of impacts.get(day)||[]){
       const key=day+'-'+f.kind+'-'+(f.signal||f.origin||'model')+(f.alertId?'-'+f.alertId:'');
       if(f.kind==='snow'&&f.origin==='nws-point'){
         // NWS point-forecast snow window: its own hours, clipped to the next 48 hours (heads-up#76 7996239685)
         const s=Math.max(now,f.start),e=Math.min(end,f.end);
         if(e>s)items.push({key,day,kind:'snow',label:f.chipLabel,part:f.part,origin:'nws-point',start:s,end:e,flag:f});
       }else if(f.origin==='nws'){
         const morningStart=C.time.toUtc(day+'T00:00',data.tz),morningEnd=C.time.toUtc(day+'T09:00',data.tz);
         const s=Math.max(now,f.start,morningStart),e=Math.min(end,f.end,morningEnd,f.expires);
         if(e>s)items.push({key,day,kind:f.kind,label:f.label,origin:'nws',start:s,end:e,flag:f});
       }else if(f.kind==='frost'||f.kind==='freeze'){
         const sources=f.sources.map(s=>({...s,times:Impact.consecutive(within(s.times).map(ms=>({ms}))).map(p=>p.ms)})).filter(s=>s.times.length>=2);
         if(sources.length>=2)items.push({key,day,kind:f.kind,label:f.kind==='frost'?'Frost possible':'Freeze possible',origin:'model',start:Math.min(...sources.flatMap(s=>s.times)),end:Math.min(end,Math.max(...sources.flatMap(s=>s.times))+H),flag:{...f,sources}});
       }else if(f.kind==='fog'){
         const signal=f.signal||(f.label.startsWith('AM fog')?'fog':'visibility');
         const visibility=(f.visibility||[]).map(v=>({...v,lowMin:v.lowSamples?.some(p=>p.ms>=start&&p.ms<end)?Math.min(...v.lowSamples.filter(p=>p.ms>=start&&p.ms<end).map(p=>p.value)):v.lowMin,lowTimes:Impact.consecutive(within(v.lowTimes).map(ms=>({ms}))).map(p=>p.ms),fogTimes:Impact.consecutive(within(v.fogTimes).map(ms=>({ms}))).map(p=>p.ms)}));
         const qualifying=visibility.filter(v=>(signal==='fog'?v.fogTimes:v.lowTimes).length>=2&&(signal==='fog'||!(f.visibility||[]).some(other=>other.site===v.site&&other.fogTimes.length)));
         const sites=[...new Set(qualifying.map(v=>v.site))],times=qualifying.flatMap(v=>signal==='fog'?v.fogTimes:v.lowTimes);
         // Plain wording (heads-up#76, Dec 8): no airport codes on the chip; the details name the sites. The day label already says AM.
         const here=sites.includes((f.visibility||[])[0]?.site);
         if(sites.length)items.push({key,day,kind:'fog',label:(signal==='fog'?'Fog':'Low visibility')+(here?'':' nearby'),origin:'model',start:Math.min(...times),end:Math.min(end,Math.max(...times)+H),flag:{...f,visibility}});
       }
     }
     // Reaggregate only the part of this date inside the 48-hour window.
     const g=gusts[day],gustTimes=g?within(g.times):[];if(g&&Number.isFinite(g.value)&&g.value>=20&&gustTimes.length){
       items.push({key:day+'-wind',day,kind:'wind',label:'Gusts '+Math.round(g.value)+' mph',origin:'model',start:gustTimes[0],end:Math.min(end,gustTimes.at(-1)+H),flag:{kind:'wind',label:'Gusts '+Math.round(g.value)+' mph',gust:g.value,sources:[],criteria:'Blended peak gust '+g.value.toFixed(0)+' mph over the upcoming part of this date inside the next 48 hours. This is an investigation cue, not an NWS wind advisory.'}});
     }
   }
   // One visibility headline per morning (heads-up#84 8188883297), display only: point fog, then low visibility at the
   // point, then nearby fog, then nearby low visibility. The lower cues stay in the details; a window that doesn't
   // overlap the headline's keeps its own chip.
   const RANK={'Fog':3,'Low visibility':2,'Fog nearby':1,'Low visibility nearby':0};
   for(const day of new Set(items.filter(i=>i.kind==='fog'&&i.origin==='model').map(i=>i.day))){
     const fogs=items.filter(i=>i.kind==='fog'&&i.origin==='model'&&i.day===day).sort((a,b)=>(RANK[b.label]??-1)-(RANK[a.label]??-1));
     const top=fogs[0],folded=fogs.slice(1).filter(i=>i.start<top.end&&top.start<i.end);
     if(folded.length){top.flags=[top.flag,...folded.map(i=>i.flag)];for(const i of folded)items.splice(items.indexOf(i),1);}
   }
   for(const r of records){const times=within(r.times||[]);if(times.length)items.push({...r,times,origin:'record',start:Math.min(...times),end:Math.min(end,Math.max(...times)+H)});}
   return items.sort((a,b)=>a.start-b.start||((a.origin==='nws'?0:1)-(b.origin==='nws'?0:1))||a.key.localeCompare(b.key));
 }
 function mount({O,C,host,details}){
   let active=null,current=[],zone='America/New_York';
   const labelDay=item=>{const d=new Date(C.time.toUtc(item.day+'T12:00',zone)).toLocaleDateString('en-US',{weekday:'short',timeZone:zone});return d+(item.kind==='frost'||item.kind==='freeze'||item.kind==='fog'?' AM':item.part?' '+item.part:'');};
   function select(key){active=active===key?null:key;draw();if(active)host.querySelector('.heads-up-detail')?.focus({preventScroll:true});}
   function draw(){
     const selected=current.find(i=>i.key===active);
     const chips=host.querySelector('.heads-up-chips');
     chips.innerHTML=current.map((i,n)=>`<button type="button" class="heads-up-chip impact-${O.esc(i.kind)} ${i.origin==='nws'||i.origin==='nws-point'?'impact-official':''}" data-heads-up="${n}" aria-expanded="${i.key===active}" aria-controls="next48Detail">${i.origin==='nws'||i.origin==='nws-point'?'<span class="impact-agency">NWS</span> ':''}<span class="heads-up-day">${O.esc(labelDay(i))}</span><span>${O.esc(i.label)}</span></button>`).join('');
     const panel=host.querySelector('.heads-up-detail');panel.hidden=!selected;
     if(selected){panel.innerHTML=`<div class="heads-up-detail-head"><strong>${O.esc(labelDay(selected)+' · '+selected.label)}</strong><button class="btn ghost sm" type="button" data-close-heads-up aria-label="Close heads-up details">Close</button></div>`+(selected.origin==='record'?`<p>${O.esc(selected.detail)}</p>`:details(selected));panel.querySelector('[data-close-heads-up]').onclick=()=>{active=null;draw();host.querySelector(`[data-heads-up="${current.indexOf(selected)}"]`)?.focus();};}
     chips.querySelectorAll('[data-heads-up]').forEach(b=>b.onclick=()=>select(current[+b.dataset.headsUp].key));
   }
   function render(args){zone=args.data.tz;current=collect({...args,C});host.hidden=false;
     if(!host.querySelector('.heads-up-chips'))host.innerHTML='<div class="heads-up-line"><span class="heads-up-label">Next 48 hours</span><div class="heads-up-chips"></div><span class="heads-up-status msg"></span></div><div class="heads-up-detail" id="next48Detail" tabindex="-1" hidden></div>';
     const status=host.querySelector('.heads-up-status');status.textContent=args.modelStatus==='unavailable'?'Model guidance unavailable.':current.length?'':'No additional flags in available guidance.';
     if(args.recordStatus==='loading')status.textContent+=(status.textContent?' ':'')+'Checking records…';
     if(args.recordStatus==='unavailable')status.textContent+=(status.textContent?' ':'')+'Record checks incomplete.';
     if(args.alertStatus==='loading')status.textContent+=(status.textContent?' ':'')+'Checking NWS alerts…';
     if(args.alertStatus==='unavailable')status.textContent+=(status.textContent?' ':'')+'NWS alert check unavailable.';
     draw();
   }
   return {render};
 }
 const api={collect,mount};if(typeof module==='object'&&module.exports)module.exports=api;else root.Next48HeadsUp=api;
})(typeof globalThis==='object'?globalThis:this);
