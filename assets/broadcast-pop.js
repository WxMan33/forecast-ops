/* Regional ensemble sampling for broadcast planning, separate from the point blend. */
(function(root){'use strict';
 const H=3600000,systems=[{id:'ecmwf_ifs025_ensemble',source:'ecmwf_ens',name:'Euro ENS',members:51},{id:'ncep_gefs025',source:'gefs',name:'GEFS',members:31}];
 function grid(p){const dy=80/111.2,dx=80/(111.2*Math.cos(p.lat*Math.PI/180));return [-1,0,1].flatMap(y=>[-1,0,1].map(x=>({lat:+(p.lat+y*dy).toFixed(4),lon:+(p.lon+x*dx).toFixed(4)})));}
 function parse(json,points,spec,D){const a=Array.isArray(json)?json:[];if(a.length!==points.length)throw Error('Regional point count mismatch');return a.map((j,i)=>{
  if(j.location_id!=null&&j.location_id!==i)throw Error('Regional point identity mismatch');
  const km=Math.hypot((j.latitude-points[i].lat)*111.2,(j.longitude-points[i].lon)*111.2*Math.cos(points[i].lat*Math.PI/180));
  if(!Number.isFinite(km)||km>40||!Array.isArray(j.hourly?.time)||!j.timezone)throw Error('Regional grid/time mismatch');
  const keys=Object.keys(j.hourly).filter(k=>k==='precipitation'||/^precipitation_member\d+$/.test(k));
  if(keys.some(k=>!Array.isArray(j.hourly[k])||j.hourly[k].length!==j.hourly.time.length))throw Error('Regional member axis mismatch');
  const members=keys.map(k=>{const u=String(j.hourly_units?.[k]||'').toLowerCase(),scale=['inch','in'].includes(u)?1:u==='mm'?1/25.4:null;return j.hourly[k].map(x=>scale!=null&&typeof x==='number'&&Number.isFinite(x)&&x>=0?x*scale:null);});
  if(keys.length!==spec.members)throw Error('Regional member count incomplete');
  return D.withAxis({times:j.hourly.time,tz:j.timezone,offset:j.utc_offset_seconds,members});
 });}
 async function load(where,days,D){if(Math.abs(where.lat)>65)return {systems:[],points:[],status:'outside supported latitude range'};const points=grid(where),out=[];
  await Promise.allSettled(systems.map(async s=>{const q=new URLSearchParams({latitude:points.map(p=>p.lat).join(','),longitude:points.map(p=>p.lon).join(','),models:s.id,hourly:'precipitation',forecast_days:Math.min(16,days+1),timezone:'UTC',precipitation_unit:'inch',cell_selection:'nearest',elevation:points.map(()=> 'nan').join(',')});const j=await D.getJSON('https://ensemble-api.open-meteo.com/v1/ensemble?'+q);const sites=parse(j,points,s,D);out.push({...s,sites,retrievedAt:j.__retrievedAt||null,fromCache:!!j.__fromCache});}));
  return {systems:out.sort((a,b)=>a.id.localeCompare(b.id)),points,status:out.length?'ready':'unavailable'};
 }
 /* Commercial preview (?data=commercial): our own GEFS and ECMWF ENS point files, the site plus its eight ring points
    (tools/points/points.json, precipitation only). Their precipitation exists only as 3- or 6-hour windows, which are
    never split into hours. A day counts the windows that END inside it (after the current hour for today), so the span
    covered can start before local midnight; the span is returned for the label. A member missing a window in the span is
    left out; under 90% of members left, a gap in the windows, or no ring here, and that system is not used (one system
    left = partial). ECMWF's open ENS stream has no control member: 50 members, against Open-Meteo's 51. */
 const FILE_SYSTEMS=[{file:'ens',source:'ecmwf_ens',name:'Euro ENS',members:50,maxAgeH:24},{file:'gefs',source:'gefs',name:'GEFS',members:31,maxAgeH:30}];
 const kmOf=(a,b)=>Math.hypot((a.lat-b.lat)*111.2,(a.lon-b.lon)*111.2*Math.cos(a.lat*Math.PI/180));
 function fromFiles(where,files,now=Date.now()){
  const systems=[],missing=[];let points=[];
  for(const sys of FILE_SYSTEMS){const f=files&&files[sys.file],miss=why=>missing.push({id:'broadcast_'+sys.file,name:'Broadcast PoP '+sys.name,why});
   if(!f||f.error||!Array.isArray(f.points)){miss(f&&f.httpStatus===404?'not published yet':'not available');continue;}
   if(f.sample){miss('sample run, not current');continue;}
   const init=Date.parse(f.cycle);if(!Number.isFinite(init)||now-init>sys.maxAgeH*H||init>now){miss('older than allowed');continue;}
   if((f.units||{}).precipitation!=='mm'){miss('precipitation unit not accepted');continue;}
   const site=f.points.find(p=>!/-r[a-z]+$/.test(p.id)&&kmOf(where,p)<=3);
   if(!site){miss('no site within 3 km');continue;}
   const ring=f.points.filter(p=>p.id.startsWith(site.id+'-r'));
   if(ring.length!==8){miss('no ring at this site');continue;}
   const keys=Object.keys(site.members||{}).filter(k=>k==='control'||/^member\d+$/.test(k)).sort((a,b)=>a==='control'?-1:b==='control'?1:a.localeCompare(b));
   const sites=[site,...ring].map(p=>({id:p.id,members:keys.map(k=>((p.members[k]||{}).intervals||{}).precipitation||[]).map(a=>a.map(x=>({s:Date.parse(x.s),e:Date.parse(x.e),v:typeof x.v==='number'&&Number.isFinite(x.v)&&x.v>=0?x.v/25.4:null})))}));
   systems.push({id:sys.file,source:sys.source,name:sys.name,members:sys.members,sites,cycle:f.cycle});points=[site,...ring].map(p=>({lat:p.lat,lon:p.lon}));
  }
  return {windows:true,systems,points,missing,status:systems.length?'ready':'unavailable'};
 }
 function assessWindows(area,day,C,weights,rules,reference,now=Date.now()){
  const tz=area.tz||'America/New_York',next=new Date(Date.parse(day+'T12:00Z')+86400000).toISOString().slice(0,10),dayEnd=C.time.toUtc(next+'T00:00',tz),lo=Math.max(C.time.toUtc(day+'T00:00',tz),Math.floor(now/H)*H);
  if(dayEnd<=lo)return null;const out=[];let spanS=Infinity,spanE=-Infinity;
  for(const s of area.systems){if(s.sites.length!==9)continue;let wet=0,heavy=0,valid=true,used=0,burst=false;const amounts=[0,0,0,0];
   for(const site of s.sites){
    // the windows ending in (lo, dayEnd], from every member, as one chain without gaps
    const keys=new Map();site.members.forEach(a=>a.forEach(x=>{if(x.e>lo&&x.e<=dayEnd&&x.e>x.s)keys.set(x.s+'|'+x.e,{s:x.s,e:x.e});}));
    const wins=[...keys.values()].sort((a,b)=>a.e-b.e);
    // the chain must cover the whole day: from at or before its start to the window ending at (or within one window of)
    // local midnight. A run that stops partway through the day, or starts after it began, leaves the day unread, not dry.
    const last=wins[wins.length-1]||{s:0,e:0};
    if(!wins.length||wins.some((w,i)=>i&&w.s!==wins[i-1].e)||wins[0].s>lo||last.e<=dayEnd-(last.e-last.s)){valid=false;break;}
    const members=site.members.map(a=>wins.map(w=>{const x=a.find(y=>y.s===w.s&&y.e===w.e);return x&&x.v!=null?x.v:null;})).filter(v=>v.every(x=>x!=null));
    if(members.length<Math.ceil(s.members*.9)){valid=false;break;}
    let sw=0,sh=0;const am=[0,0,0,0],bin=wins.map(w=>Math.floor(+C.time.toLocal((w.s+w.e)/2,tz).slice(11,13)/6));
    if(wins.some(w=>w.e-w.s===3*H))burst=true;
    for(const v of members){if(v.reduce((x,y)=>x+y,0)>=.01-1e-9)sw++;if(v.some((x,i)=>wins[i].e-wins[i].s===3*H&&x>=.5))sh++;v.forEach((x,i)=>{am[bin[i]]+=x/members.length;});}
    wet+=sw/members.length/s.sites.length;heavy+=sh/members.length/s.sites.length;am.forEach((v,i)=>amounts[i]+=v/s.sites.length);used+=members.length;
    spanS=Math.min(spanS,wins[0].s);spanE=Math.max(spanE,wins[wins.length-1].e);
   }
   if(!valid)continue;
   const ms=Array.from({length:Math.max(1,Math.round((dayEnd-lo)/H))},(_,i)=>lo+(i+1)*H),axis={ms,viewedAt:reference},w=C.blend.w(weights,C.blend.periodRules(axis,rules,ms.map((_,i)=>i)),s.source,'precipitation');
   if(w>0)out.push({name:s.name,w,wet,heavy,amounts,used,burst});
  }
  if(!out.length)return null;const total=out.reduce((a,s)=>a+s.w,0),probability=Math.max(0,Math.min(100,100*out.reduce((a,s)=>a+s.w*s.wet,0)/total)),hb=out.filter(s=>s.burst),hbw=hb.reduce((a,s)=>a+s.w,0),heavyShare=hbw?Math.max(0,Math.min(1,hb.reduce((a,s)=>a+s.w*s.heavy,0)/hbw)):null;
  const amounts=[0,1,2,3].map(i=>out.reduce((a,s)=>a+s.w*s.amounts[i],0)/total),max=Math.max(...amounts),bins=amounts.map((v,i)=>({v,i})).filter(p=>max>0&&p.v>=max*.6).map(p=>['Overnight','AM','PM','Evening'][p.i]);
  const hr=ms=>{const h=+C.time.toLocal(ms,tz).slice(11,13);return (h%12||12)+(h<12?' AM':' PM');},WDS=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'],wd=ms=>WDS[new Date(C.time.toLocal(ms,tz).slice(0,10)+'T12:00Z').getUTCDay()];
  return {probability,heavyShare,timing:bins.length>2?'Several windows':bins.join(' / ')||'Mostly dry',systems:out.map(s=>s.name),points:area.points.length,members:out.reduce((a,s)=>a+s.used,0),
   start:spanS,end:spanE,span:{start:spanS,end:spanE},spanLabel:hr(spanS)+'–'+hr(spanE),partial:out.length<2,areaLabel:'160-km regional sample, 3-6 h windows ending this day ('+wd(spanS)+' '+hr(spanS)+' to '+wd(spanE)+' '+hr(spanE)+')'+(heavyShare==null?'; heavier-burst signal not available (6 h windows only)':'')};
 }
 function assess(area,day,C,weights,rules,reference,now=Date.now()){
  if(!area?.systems?.length)return null;
  if(area.windows)return assessWindows(area,day,C,weights,rules,reference,now);
  const tz=area.tz||'America/New_York',start=Math.max(C.time.toUtc(day+'T00:00',tz),Math.floor(now/H)*H),next=new Date(Date.parse(day+'T12:00Z')+86400000).toISOString().slice(0,10),end=C.time.toUtc(next+'T00:00',tz);
  if(end<=start)return null;const hours=(end-start)/H,out=[],hourMs=Array.from({length:hours},(_,i)=>start+(i+1)*H),binsByHour=hourMs.map(ms=>Math.floor(+C.time.toLocal(ms-1,tz).slice(11,13)/6));
  for(const s of area.systems){if(s.sites.length!==9||area.points.length!==9)continue;let wet=0,heavy=0;const amounts=[0,0,0,0];let valid=true,used=0;
   for(const site of s.sites){const ix=site.ms.map((ms,i)=>({ms,i})).filter(p=>p.ms>start&&p.ms<=end);
    if(ix.length!==hours||ix.some((p,i)=>p.ms!==start+(i+1)*H)){valid=false;break;}
    const members=site.members.filter(a=>ix.every(p=>typeof a[p.i]==='number'&&Number.isFinite(a[p.i])&&a[p.i]>=0));
    if(members.length<Math.ceil(s.members*.9)){valid=false;break;}
    let sw=0,sh=0;const am=[0,0,0,0];
    for(const a of members){const v=ix.map(p=>a[p.i]);if(v.reduce((x,y)=>x+y,0)>=.01-1e-9)sw++;if(v.some((_,i)=>i>=2&&v[i]+v[i-1]+v[i-2]>=.5))sh++;
     v.forEach((value,i)=>{am[binsByHour[i]]+=value/members.length;});}
    wet+=sw/members.length/s.sites.length;heavy+=sh/members.length/s.sites.length;am.forEach((v,i)=>amounts[i]+=v/s.sites.length);used+=members.length;
   }
   const axis={ms:hourMs,viewedAt:reference},w=C.blend.w(weights,C.blend.periodRules(axis,rules,axis.ms.map((_,i)=>i)),s.source,'precipitation');
   if(valid&&w>0)out.push({name:s.name,w,wet,heavy,amounts,used});
  }
  if(!out.length)return null;const total=out.reduce((a,s)=>a+s.w,0),probability=Math.max(0,Math.min(100,100*out.reduce((a,s)=>a+s.w*s.wet,0)/total)),heavyShare=Math.max(0,Math.min(1,out.reduce((a,s)=>a+s.w*s.heavy,0)/total));
  const amounts=[0,1,2,3].map(i=>out.reduce((a,s)=>a+s.w*s.amounts[i],0)/total),max=Math.max(...amounts),bins=amounts.map((v,i)=>({v,i})).filter(p=>max>0&&p.v>=max*.6).map(p=>['Overnight','AM','PM','Evening'][p.i]);
  return {probability,heavyShare,timing:bins.length>2?'Several windows':bins.join(' / ')||'Mostly dry',systems:out.map(s=>s.name),points:area.points.length,members:out.reduce((a,s)=>a+s.used,0),start,end,partial:out.length<2,areaLabel:'160-km regional sample'};
 }
 const api={grid,parse,load,assess,systems,fromFiles,assessWindows,FILE_SYSTEMS};if(typeof module==='object'&&module.exports)module.exports=api;else root.BroadcastPoP=api;
})(typeof globalThis==='object'?globalThis:this);
