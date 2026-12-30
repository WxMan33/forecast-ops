'use strict';
const assert=require('node:assert/strict'),C=require('../assets/ops-core.js'),I=require('../assets/impact-flags.js'),N=require('../assets/next48-heads-up.js'),R=require('../assets/record-watch.js'),fixture=require('./fixtures/impact/frost-advisory-cvg-2026-11-07.json');
const H=3600000,now=Date.parse('2026-11-07T00:30Z'),day='2026-11-07',tz='America/New_York',real=fixture.models;
assert.deepEqual(I.assess(real,day,C,now),[],'captured model-only case reproduces the missing flag');
const fixed=I.assess(real,day,C,now,null,fixture.alerts);
assert.equal(fixed.length,1);assert.equal(fixed[0].label,'Frost Advisory');assert.equal(fixed[0].origin,'nws');assert.equal(fixed[0].sources.length,1,'official advisory remains valid without two model sources');
assert.equal(fixed[0].sources[0].id,'gem_seamless');
const advisory=fixture.alerts[0],clone=p=>({...advisory,...p});
assert.equal(I.officialCold([advisory], '2026-11-06',C,tz,now).length,0,'tag belongs to the morning, not the evening when issued');
for(const p of [{status:'Test'},{status:'Exercise'},{messageType:'Cancel'},{expires:new Date(now).toISOString()},{ends:new Date(now-H).toISOString()},{onset:'invalid'},{effective:new Date(now+H).toISOString()}])assert.equal(I.officialCold([clone(p)],day,C,tz,now).length,0,JSON.stringify(p));
assert.equal(I.officialCold([clone({event:'Freeze Warning'})],day,C,tz,now)[0].kind,'freeze');
assert.equal(I.officialCold([clone({event:'Freeze Watch'})],day,C,tz,now)[0].label,'Freeze Watch');
assert.equal(I.officialCold([advisory,advisory],day,C,tz,now).length,1,'duplicate official entries produce one tag');
assert.equal(I.officialCold([advisory],day,C,tz,Date.parse('2026-11-07T07:00Z')).length,0,'message expiration is not the hazard ending time');
const dst={...advisory,effective:'2026-10-31T12:00:00-04:00',onset:'2026-10-31T23:00:00-04:00',ends:'2026-11-01T09:00:00-05:00',expires:'2026-11-01T10:00:00-05:00'};
assert.equal(I.officialCold([dst],'2026-11-01',C,tz,Date.parse('2026-11-01T04:00Z')).length,1);
const E=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),ui=I.mount({O:{esc:E,fmtDay:x=>x},C});
const html=ui.content(day,[{...fixed[0],description:'<script>bad</script>'}],{},tz,false);assert(html.includes('&lt;script&gt;'));assert(html.includes('9:00 AM EST'));assert(!html.includes('<script>'));assert(ui.badges(day,fixed).includes('NWS'));
const collect=(impacts,extra={})=>N.collect({data:{tz},rows:[{k:day},{k:'2026-11-08'},{k:'2026-11-09'}],impacts,C,now,...extra});
let result=collect(new Map([[day,fixed]]));assert.equal(result[0].label,'Frost Advisory');assert(result[0].start>=now&&result[0].end<=now+48*H);
assert.equal(collect(new Map([[day,[{...fixed[0],start:now+49*H,end:now+50*H}]]])).length,0);
const cold={kind:'frost',label:'Frost?',sources:[{id:'a',times:[now+H,now+2*H]},{id:'b',times:[now+H,now+2*H]}]};
assert.equal(collect(new Map([[day,[cold]]]))[0].label,'Frost possible');
assert.equal(collect(new Map([[day,[{...cold,sources:cold.sources.map(s=>({...s,times:[now+47*H,now+48*H]}))}]]])).length,0,'a pair straddling 48 hours does not qualify');
assert.equal(collect(new Map([[day,[{...cold,sources:[cold.sources[0]]}]]])).length,0);
const v={site:'LUK',siteName:'Lunken',lowTimes:[now+H,now+2*H],fogTimes:[now+H,now+2*H]},fog={kind:'fog',signal:'fog',visibility:[v],sources:[]};
assert.equal(collect(new Map([[day,[fog]]]))[0].label,'Fog','fog at the selected point (first visibility row)');
assert.equal(collect(new Map([[day,[{...fog,visibility:[{site:'CVG',siteName:'Cincinnati',lowTimes:[],fogTimes:[]},v]}]]]))[0].label,'Fog nearby','fog only at a nearby airport, no code on the chip');
assert.equal(collect(new Map([[day,[{...fog,visibility:[{...v,lowTimes:[now-H],fogTimes:[now-H]}]}]]])).length,0);
result=collect(new Map(),{gusts:{[day]:{value:29,times:[now+H,now+2*H]}}});assert.equal(result[0].label,'Gusts 29 mph');assert.equal(result[0].flag.gust,29);
assert.equal(collect(new Map(),{gusts:{[day]:{value:19.9,times:[now+H]}}}).length,0);
assert.equal(collect(new Map(),{records:[{key:'r',day,kind:'record',label:'Record high?',times:[now+H]}]})[0].kind,'record');
console.log('Next48: captured frost advisory regression, official status/expiry/day/DST, escaping, time bounds, airport fog, wind bands and record chips pass');
// Exercise cached record summaries without making an ACIS request.
(async()=>{
 const recordDay='2026-11-03',start=C.time.toUtc(recordDay+'T12:00',tz),end=start+48*H,ms=Array.from({length:24},(_,i)=>C.time.toUtc(recordDay+'T'+String(i).padStart(2,'0')+':00',tz));
 const rec={highMax:{value:81,years:[1946],n:100},lowMax:{value:30,years:[1900],n:100},lowMin:{value:12,years:[1900],n:100},highMin:{value:65,years:[1900],n:100}};
 const watch=R.mount({O:{store:{get:()=>({date:recordDay,at:Date.now(),records:rec})}},C,rerender:()=>{},station:{sid:'CVGthr',faa:'CVG',name:'Cincinnati Area threaded record',since:1871}}),rows=[{k:recordDay,hours:24,hi:81,lo:40}],loc={lat:39.04456,lon:-84.67229};watch.prepare(rows,loc,tz);await new Promise(r=>setImmediate(r));
 let temp=ms.map((_,i)=>i===6?81:50);assert.equal(watch.summary(rows,loc,tz,start,end,ms,temp).length,0,'elapsed record-level high does not enter upcoming line');temp[15]=80;assert.equal(watch.summary(rows,loc,tz,start,end,ms,temp)[0].kind,'record');assert.equal(watch.summary(rows,loc,tz,start,end,ms,temp)[0].label,'Near record high');{const tie=temp.slice();tie[15]=81;assert.equal(watch.summary(rows,loc,tz,start,end,ms,tie)[0].label,'Record high possible','plain wording, no question mark');}temp[20]=null;assert.equal(watch.summary(rows,loc,tz,start,end,ms,temp).length,0,'incomplete upcoming temperatures do not invent a record window');assert.equal(watch.status(rows,loc,tz,start,end),'ready');console.log('Next48 record summary: cached records, future-only extrema, completeness and status pass');
// NWS point-forecast snow window (heads-up#76 7996239685): its own hours, clipped to the next 48 hours, tagged NWS, one chip
{const t0=Date.parse('2026-12-24T15:00Z'),snow={kind:'snow',origin:'nws-point',label:'PM · Light snow possible',chipLabel:'Light snow possible',part:'PM',start:t0,end:t0+9*H,sources:[]};
 const rows=[{k:'2026-12-23'},{k:'2026-12-24'},{k:'2026-12-25'}],impacts=new Map([['2026-12-24',[snow]]]);
 const at=Date.parse('2026-12-23T15:00Z'),items=N.collect({data:{tz},rows,impacts,C,now:at});
 assert.equal(items.length,1);assert.equal(items[0].kind,'snow');assert.equal(items[0].label,'Light snow possible');assert.equal(items[0].part,'PM');assert.equal(items[0].origin,'nws-point');
 assert.equal(items[0].start,t0);assert.equal(items[0].end,t0+9*H,'the NWS window keeps its own hours, not the morning clip used for cold alerts');
 const late=N.collect({data:{tz},rows,impacts,C,now:t0+3*H});assert.equal(late[0].start,t0+3*H,'an elapsed part of the window is dropped');
 assert.equal(N.collect({data:{tz},rows,impacts,C,now:t0-60*H}).length,0,'outside the next 48 hours: no chip');
 assert.equal(I.plain([snow])[0].official,true);assert.equal(I.plain([snow])[0].text,'PM · Light snow possible');}
})().catch(e=>{console.error(e);process.exitCode=1;});
