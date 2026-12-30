"use strict";
const assert = require("node:assert/strict"), U = require("../assets/event-briefing-ui.js");
let n=0; const check=(name,f)=>{f();n++;console.log("PASS "+name)};
check("overnight ranges name both dates",()=>{const s=U.dateSpan(Date.parse("2026-11-13T03:00Z"),Date.parse("2026-11-13T05:00Z"),"America/New_York");assert.match(s,/Nov 12/);assert.match(s,/Nov 13/);assert.match(s,/10 PM/);assert.match(s,/12 AM EST/)});
check("repeated hour names both offsets",()=>assert.match(U.hourWindow(Date.parse("2026-11-01T05:00Z"),"America/New_York"),/1 AM EDT–1 AM EST/));
check("phase-wide rain plan does not claim a particular hour",()=>assert.equal(U.headline({top:{key:"rain",level:2,from:null,phases:["Setup"]}},"old"),"Have a rain plan for setup."));
check("timed rain and other hazards keep engine wording",()=>{assert.equal(U.headline({top:{key:"rain",level:2,from:3}},"timed"),"timed");assert.equal(U.headline({top:{key:"wind",level:2,from:null}},"wind"),"wind")});
check("missing sources are named without disguising reduced coverage",()=>{const x=U.coverage({feeds:{used:["GFS"],missing:[{name:"HRRR"}]}});assert.equal(x.text,"1 of 2 model sources available");assert.match(x.detail,/HRRR/);assert.equal(x.limited,true)});
check("tiny precipitation is retained",()=>{assert.equal(U.rainAmount(.002),"<0.01");assert.equal(U.rainAmount(0),"0");assert.equal(U.rainAmount(null),"No data")});

/* attention model: synthetic briefing, engine-shaped hazard rules (thresholds come from the rules passed in, not from this file) */
const H=3600e3,t0=Date.parse("2026-11-12T17:00Z"),tz="America/New_York";
const S={HAZARDS:{rain:{label:"Rain",hour:h=>(Number.isFinite(h.qpf)&&h.qpf>=.01)||(Number.isFinite(h.pop)&&h.pop>=40)},wind:{label:"Wind",hour:(h,t)=>Number.isFinite(h.gust)&&h.gust>=(t.gust||25)},lightning:{label:"Lightning",hour:()=>false}}};
function fixture({gusts=[],pops=[],qpf=[],missing=[],light=[],levels={},concerns=[]}){
  const span=Array.from({length:6},(_,i)=>t0+i*H);
  const hrs=span.map((ms,i)=>missing.includes(i)?{ms,state:"missing"}:{ms,state:"ok",pop:pops[i]??5,qpf:qpf[i]??0,gust:gusts[i]??10});
  const lc=span.map((_,i)=>missing.includes(i)?{state:"missing"}:light[i]?{state:"concern",text:light[i],tier:"monitor"}:{state:"clear",text:"Low"});
  const phases=[{key:"setup",label:"Setup",startMs:t0,endMs:t0+2*H,r:{},levels:levels.setup||{}},{key:"event",label:"Event",startMs:t0+2*H,endMs:t0+6*H,r:{},levels:levels.event||{}}];
  return {b:{phases,all:{startMs:t0,endMs:t0+6*H},concerns},V:{span,hrs,rows:[{key:"lightning",cells:lc}]},S,thr:{gust:25}};
}
check("quiet event has no items and no rule hits",()=>{const A=U.attention(fixture({}));assert.equal(A.items.length,0);assert.ok(A.hours.every(x=>!x.rain.signal&&!x.wind.signal&&!x.lightning.signal));assert.match(U.attentionList(A,tz),/Nothing in the schedule needs weather attention/)});
check("gusts at the venue limit are a window even below the briefing's own wind rating",()=>{const f=fixture({gusts:[10,10,25,30,12,10]});f.thr={gust:22};const A=U.attention(f);assert.equal(A.items.length,1);assert.equal(A.items[0].key,"wind");assert.equal(A.items[0].windows.length,1);assert.equal(A.items[0].windows[0].from,t0+2*H);assert.equal(A.items[0].windows[0].to,t0+4*H);assert.match(U.attentionText(A.items[0],tz).what,/Gusts reach your 22 mph limit \(up to 30 mph\)/)});
check("a gust one mph under the limit does not cross it",()=>{const A=U.attention(fixture({gusts:[24,24,24,24,24,24]}));assert.ok(A.hours.every(x=>!x.wind.signal))});
check("rain during setup only is placed in setup",()=>{const A=U.attention(fixture({qpf:[.05,.05],levels:{setup:{rain:2}},concerns:[{key:"rain",label:"Rain",level:2,word:"Plan for it",tier:"prepare"}]}));const t=U.attentionText(A.items[0],tz);assert.deepEqual(A.items[0].phases,["Setup"]);assert.match(t.when,/^Setup · Thu /);assert.equal(A.items[0].phaseOnly.length,0)});
check("a rated phase without a qualifying hour is named with timing uncertain",()=>{const A=U.attention(fixture({pops:[30,30],levels:{setup:{rain:1}},concerns:[{key:"rain",label:"Rain",level:1,word:"Watch",tier:"monitor"}]}));assert.deepEqual(A.items[0].phaseOnly,["Setup"]);assert.equal(A.items[0].windows.length,0);assert.equal(U.attentionText(A.items[0],tz).when,"Setup · exact time uncertain");assert.doesNotMatch(U.attentionHtml(A,{tz}),/at-hit/)});
check("missing guidance is never a value or a hit",()=>{const A=U.attention(fixture({missing:[3],gusts:[30,30,30,30,30,30]}));const x=A.hours[3];assert.equal(x.rain.v,null);assert.equal(x.wind.v,null);assert.equal(x.lightning.v,null);assert.equal(x.wind.signal,false);assert.equal(A.items[0].windows.length,2);const html=U.attentionHtml(A,{tz});assert.equal((html.match(/at-gap/g)||[]).length,3)});
check("lightning windows say forecast, not detected",()=>{const A=U.attention(fixture({light:[null,null,null,"Marginal","Elevated"],levels:{event:{lightning:1}},concerns:[{key:"lightning",label:"Lightning",level:1,word:"Watch",tier:"monitor"}]}));assert.match(U.attentionText(A.items[0],tz).what,/Lightning potential elevated \(a forecast, not detected lightning\)/)});
check("page 2 follows window 1 only when it falls beyond the first 24 hours",()=>{const span=Array.from({length:60},(_,i)=>t0+i*H),V={span};assert.equal(U.pageHours({primary:{windows:[{from:span[5]}]}},V).start,0);const late=U.pageHours({primary:{windows:[{from:span[40]}]}},V);assert.equal(late.start,36);assert.equal(late.count,24);assert.equal(late.fromStart,false);assert.equal(U.pageHours({primary:null},{span:span.slice(0,10)}).clipped,false)});
check("printed NWS block: event period first, at most two, thunder kept, nothing reworded",()=>{const T=Date.parse("2026-11-12T14:00Z"),P=[{s:T,e:T+15*H,name:"Thursday",short:"Rain showers likely before 4pm, then a chance of showers and drizzle in the evening. Cloudy, high near 54. Isolated thunderstorms."},{s:T+15*H,e:T+24*H,name:"Thursday night",short:"Showers likely."},{s:T+24*H,e:T+40*H,name:"Friday",short:"Mostly cloudy."}];
  const x=U.nwsPrint(P,{startMs:T+8*H,endMs:T+12*H},{startMs:T,endMs:T+40*H});assert.equal(x.shown.length,2);assert.equal(x.shown[0].name,"Thursday");assert.equal(x.omitted,1);assert.equal(x.cut,true);assert.ok(x.shown[0].text.length<=66);assert.ok(P[0].short.startsWith(x.shown[0].text.replace(/…$/,"")));assert.equal(x.shown[0].thunder,true);
  const y=U.nwsPrint(P.slice(1,2),{startMs:T+16*H,endMs:T+18*H},{startMs:T+15*H,endMs:T+20*H});assert.equal(y.cut,false);assert.equal(y.omitted,0);assert.equal(y.shown[0].text,"Showers likely.")});
check("focusOf: hours outside every part of the schedule give the hours alone, never a script error",()=>{const T=Date.parse("2026-12-27T15:00Z"),H=36e5;
  const phases=[{label:"Gates",startMs:T+H,endMs:T+2*H},{label:"Show",startMs:T+2*H,endMs:T+12*H}];
  const it={windows:[{from:T-2*H,to:T,hours:[{ms:T-2*H},{ms:T-H}]}],phaseOnly:[]};
  const f=U.focusOf(it,phases);assert.equal(f.text,"");assert.equal(f.from,T-2*H);assert.equal(f.to,T);
  assert.equal(U.focusOf({windows:[{from:T+3*H,to:T+5*H,hours:[{ms:T+3*H},{ms:T+4*H}]}],phaseOnly:[]},phases).text,"During show")});
check("winter line: guidance first, NWS named official; the TV groups amounts and always names icy types",()=>{
  const W={rows:[["NOAA NBM","0.8 in",null,"Snow up to 70%","guidance"],["NOAA HRRR",null,null,"Sleet 4–8 PM","guidance"],["NWS forecast grid","about 0.7 in","about 0.01 in","Snow 4–8 PM","official"]]};
  assert.equal(U.winterLine(W),"NBM guidance: snow 0.8 in, Snow up to 70%; HRRR guidance: Sleet 4–8 PM; NWS official forecast: snow about 0.7 in, ice about 0.01 in, Snow 4–8 PM");
  assert.equal(U.winterLine(W,{short:true}),"Snow: NBM 0.8 in, NWS ~0.7 in · Ice: NWS ~0.01 in · HRRR Sleet 4–8 PM");
  assert.equal(U.winterLine({rows:[["NOAA NBM","0.3 in",null,"Snow up to 40%, freezing rain up to 30%","guidance"],["NWS forecast grid","0.2 in","0.05 in","Snow 4–6 PM, Freezing rain 6–8 PM","official"]]},{short:true}),
    "Snow: NBM 0.3 in, NWS 0.2 in · Ice: NWS 0.05 in · NBM Freezing rain up to 30% · NWS Freezing rain 6–8 PM");
  assert.equal(U.winterLine({rows:[["NOAA NBM","1.1 in",null,"Under 5%","guidance"],["NWS forecast grid","1.0 in",null,"Snow 4–8 PM","official"]]},{short:true}),"Snow: NBM 1.1 in, NWS 1.0 in");
  assert.equal(U.winterLine({rows:[["NOAA HRRR",null,null,"Snow 4–8 PM","guidance"],["NWS forecast grid",null,null,"None","official"]]},{short:true}),"Type: HRRR Snow 4–8 PM");
  assert.equal(U.winterLine({rows:[]},{short:true}),"");assert.equal(U.winterLine(null),"");
  const D={rows:[["NOAA NBM","1.4 in",null,null,"guidance"],["NWS forecast grid","about 0.2 in",null,null,"official"]],diff:U.snowDiff("1.4 in","about 0.2 in")};
  assert.equal(U.winterLine(D),"NBM guidance: snow 1.4 in; NWS official forecast: snow about 0.2 in. They differ: NBM 1.4 in, NWS about 0.2 in; check the next update")});
check("snow difference: material only when it changes the picture, and only with both amounts",()=>{
  const d=(a,b)=>!!U.snowDiff(a,b);
  assert.equal(d("0.8 in","about 0.7 in"),false); assert.equal(d("1.1 in","1.0 in"),false); assert.equal(d("0.3 in","0.2 in"),false);
  assert.equal(d("2.5 in","1.4 in"),true);                       // 1 inch or more apart
  assert.equal(d("0.6 in","0.0 in"),true); assert.equal(d("0.0 in","about 0.5 in"),true); // accumulating against almost none
  assert.equal(d("0.4 in","0.0 in"),false);
  assert.equal(d("1.6 in","0.8 in"),true); assert.equal(d("1.6 in","0.9 in"),false);    // double, from 1 inch up
  assert.equal(d("1.4 in",null),false); assert.equal(d(null,"1.4 in"),false);
  assert.deepEqual(U.snowDiff("1.4 in","about 0.2 in"),{nbm:"1.4 in",nws:"about 0.2 in"})});
console.log(n+" presentation checks passed");
