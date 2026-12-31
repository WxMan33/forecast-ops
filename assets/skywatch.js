/* Cincinnati skywatch panel. Uses a refreshed copy of NASA's table because its endpoint has no CORS. */
(function(root){'use strict';
function mount({O,getJSON}){
 const el=O.$('skyCard'),K=root.AstronomyCore,E=O.esc;let generation=0,feed=null,catalog=null;
 /* Return path for curated highlights opened from Coming soon or Upcoming skywatch: back = {from, open, key, to}.
    Only a date change started here keeps it (armed); the date picker, Previous/Next and Today clear it. restore holds
    the list state to put back when the original date has rendered. */
 let back=null,restore=null,armed=false;
 const keyOf=event=>event.from+'|'+event.title;
 const day=d=>new Date(d+'T12:00Z').toLocaleDateString('en-US',{timeZone:'UTC',weekday:'short',month:'short',day:'numeric'});
 const clock=s=>new Date(s).toLocaleTimeString('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit',timeZoneName:'short'});
 function comingSoon(events){
 if(!events.length)return '';
 const rows=events.map(event=>`<li><button type="button" class="sky-date" data-sky-date="${E(event.from)}" data-sky-key="${E(keyOf(event))}"><b>${E(event.title)}</b><span>${E(day(event.from))}</span></button></li>`).join('');
 return `<section class="sky-coming" aria-label="Coming soon"><h4>Coming soon</h4><ul>${rows}</ul></section>`;
 }
 function upcoming(iss,sky){
 const dates=new Map();
 for(const event of sky.upcoming) add(event.from,`<b>${E(event.title)}</b>`,keyOf(event));
 for(const pass of iss.upcoming.slice(0,8)) add(pass.date,`<b>ISS pass</b><span>${E(clock(pass.start))} · ${E(pass.maxElevation)}° high</span>`,'');
 function add(date,label,key){if(!dates.has(date))dates.set(date,[]);dates.get(date).push({label,key});}
 return [...dates.keys()].sort().map(date=>`<li class="sky-day"><span class="sky-day-label">${E(day(date))}</span><ul>${dates.get(date).map(({label,key})=>`<li><button type="button" class="sky-date" data-sky-date="${E(date)}"${key?` data-sky-key="${E(key)}"`:''}>${label}</button></li>`).join('')}</ul></li>`).join('');
 }
 /* Explicit states on the card: data-state="loading" (nothing of any date is shown, no buttons) or "ready" (the
    heading, passes and calendar buttons all belong to data-date). Called synchronously on every date change, so the
    previous date's finished card never stays on screen, or clickable, while the new date loads. Any response
    still in flight for an earlier request is discarded (generation). */
 function loading(date){if(!armed){back=null;restore=null;}else if(restore&&restore.from!==date)restore=null;start(date);}
 function start(date){generation++;el.dataset.state='loading';el.dataset.date=date;el.setAttribute('aria-busy','true');el.innerHTML='<div class="section-title">Cincinnati skywatch</div><p class="msg">Checking the selected date…</p>';}
 async function load(date){if(el.dataset.state!=='loading'||el.dataset.date!==date)start(date);const mine=generation;
 const [f,c]=await Promise.all([getJSON('https://raw.githubusercontent.com/WxMan33/forecast-ops/main/feeds/iss-cincinnati.json').then(async j=>j?.schema===1?j:getJSON('feeds/iss-cincinnati.json')),catalog?Promise.resolve(catalog):getJSON('assets/sky-events.json')]);
 if(mine!==generation)return;feed=f;catalog=c;render(date);
 }
 function render(date){const iss=K.issDay(feed,date),sky=K.skyDay(catalog,date),next=upcoming(iss,sky);
 const status={unavailable:'The NASA schedule is unavailable right now. This does not mean there are no visible passes.',stale:'The saved schedule is too old to use. Check NASA for current sightings.',outside:'The saved NASA table has no coverage for this date.'};
 const passRow=p=>`<article class="iss-pass"><div class="iss-pass-head"><b>${E(clock(p.start))}</b><span>${Date.parse(p.start)<Date.now()?'Past opportunity':''}</span></div><div class="iss-details"><span><small>Duration</small>${E(p.duration)}</span><span><small>Peak height</small>${p.maxElevation}°</span><span><small>Appears</small>${p.appears.elevation}° ${E(p.appears.direction)}</span><span><small>Disappears</small>${p.disappears.elevation}° ${E(p.disappears.direction)}</span></div><button type="button" class="btn ghost sm" ${Date.parse(p.start)<Date.now()?'disabled':''} data-calendar="${E(p.id)}">Add to Calendar · 15 min reminder</button></article>`;
 /* the next pass first (time, duration, peak, where it appears); passes already over fold into a closed list beneath, so
    they never stretch the panel (Brad, #84 8241167715) */
 const ahead=iss.passes.filter(p=>Date.parse(p.start)>=Date.now()),past=iss.passes.filter(p=>Date.parse(p.start)<Date.now());
 const nextMeta=p=>`<span class="sky-next-meta">Duration ${E(p.duration)} · Peak height ${p.maxElevation}° · Appears ${p.appears.elevation}° ${E(p.appears.direction)}</span>`;
 const history=past.length?`<details class="iss-history"><summary>${past.length===1?'Past opportunity':`Past opportunities (${past.length})`}</summary>${past.map(passRow).join('')}</details>`:'';
 const station=`<section class="sky-group"><h3>International Space Station</h3>${iss.next&&!ahead.length?`<button type="button" class="sky-next-pass" data-sky-date="${E(iss.next.date)}">Next listed opportunity: <b>${E(day(iss.next.date))} · ${E(clock(iss.next.start))}</b>${nextMeta(iss.next)}<span aria-hidden="true" class="sky-next-arrow">→</span></button>`:''}${iss.status==='ready'?(iss.passes.length?ahead.map(passRow).join('')+history:'<p class="sky-empty">NASA lists no viewing opportunity for this date in its current table.</p>'):`<p class="state unavail">${E(status[iss.status])}</p>`}<p class="msg">Viewing depends on clouds and your horizon. NASA may revise pass times.</p><details class="sky-help"><summary>Viewing details &amp; sources</summary><p class="msg">Heights are above the horizon; 90° is overhead. Calendar imports include a 15-minute reminder; delivery depends on your calendar settings. Durations are rounded by NASA.</p>${feed?.retrievedAt&&iss.status==='ready'?`<p class="sky-source">NASA table checked ${E(new Date(feed.retrievedAt).toLocaleString('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}))} · listed dates through ${E(day(feed.through))}.</p>`:''}<a href="https://www.nasa.gov/spot-the-station/" target="_blank" rel="noopener">NASA source &amp; official app alerts ↗</a></details><p class="sky-source">ISS sighting times: <a href="https://www.nasa.gov/spot-the-station/" target="_blank" rel="noopener">NASA Spot the Station</a></p></section>`;
 const backBtn=back&&back.to===date&&sky.events.length?`<button type="button" class="sky-back" data-sky-back>← Back to sky highlights</button>`:'';
 const highlights=`<section class="sky-group"><h3>Other sky highlights</h3>${backBtn}${sky.events.length?sky.events.map(e=>`<article class="sky-event"><b>${E(e.title)}</b><p>${E(e.detail)}</p><a href="${E(e.url)}" target="_blank" rel="noopener">${E(e.source)} ↗</a></article>`).join(''):comingSoon(sky.upcoming)||`<p class="sky-empty">${sky.reviewed?'No special event is listed for this date in the reviewed guide.':'A local highlights guide has not been reviewed for this date yet.'}</p>`}<p class="msg">A short curated guide for Cincinnati, not a complete event catalog.${catalog?.reviewedThrough?' Reviewed through '+E(day(catalog.reviewedThrough))+'.':''}</p></section>`;
 el.innerHTML=`<div class="sky-heading"><div><span class="kick">Cincinnati, Ohio · local times</span><h2>Skywatch · ${E(day(date))}</h2></div><span class="sky-label">ISS passes &amp; local highlights</span></div><div class="sky-columns">${sky.events.length||sky.upcoming.length?highlights+station:station+highlights}</div><details class="sky-next"><summary>Upcoming skywatch</summary>${next ? `<ul class="sky-upcoming">${next}</ul>` : '<p class="msg">No upcoming entries in the loaded schedules.</p>'}</details>`;
 el.dataset.state='ready';el.dataset.date=date;el.removeAttribute('aria-busy');
 el.querySelectorAll('[data-calendar]').forEach(b=>b.onclick=()=>{if(el.dataset.state!=='ready'||el.dataset.date!==date)return;const pass=iss.passes.find(p=>p.id===b.dataset.calendar);if(!pass)return;const url=URL.createObjectURL(new Blob([K.calendar(pass)],{type:'text/calendar;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=pass.id+'.ics';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
 const go=(to,keep)=>{const input=O.$('almDate');input.value=to;armed=keep;try{input.dispatchEvent(new Event('change',{bubbles:true}));}finally{armed=false;}};
 el.querySelectorAll('[data-sky-date]').forEach(b=>b.onclick=()=>{if(el.dataset.state!=='ready'||el.dataset.date!==date)return;
  const key=b.dataset.skyKey||'';back=key&&b.dataset.skyDate!==date?{from:date,open:!!el.querySelector('details.sky-next')?.open,key,inList:!!b.closest('details.sky-next'),to:b.dataset.skyDate}:null;restore=null;go(b.dataset.skyDate,!!back);});
 el.querySelectorAll('[data-sky-back]').forEach(b=>b.onclick=()=>{if(el.dataset.state!=='ready'||el.dataset.date!==date||!back)return;restore=back;back=null;go(restore.from,true);});
 if(restore&&restore.from===date){const r=restore;restore=null;const list=el.querySelector('details.sky-next');if(list)list.open=r.open;
  const same=[...el.querySelectorAll('[data-sky-key]')].filter(x=>x.dataset.skyKey===r.key),target=same.find(x=>!!x.closest('details.sky-next')===r.inList)||same[0];
  if(target){const l=target.closest('details.sky-next');if(l)l.open=true;target.focus();}}
 }
 return {load,loading};
}
root.Skywatch={mount};
})(typeof globalThis!=='undefined'?globalThis:this);
