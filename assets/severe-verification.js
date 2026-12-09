/* Preliminary SPC report parsing and one-window NadoCast neighborhood verification. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.SevereReportVerification=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const RADIUS_KM=40.2336, EARTH_KM=6371.0088;
  const dayKey=run=>run&&run.valid_start?run.valid_start.slice(2,4)+run.valid_start.slice(5,7)+run.valid_start.slice(8,10):null;
  function parse(text,filename,run){
    const wanted=dayKey(run),match=/^(\d{6})_rpts_filtered\.csv$/i.exec(filename||'');
    if(!match||match[1]!==wanted)throw Error('keep the SPC filename (YYMMDD_rpts_filtered.csv); this forecast needs '+wanted+'_rpts_filtered.csv');
    if(typeof text!=='string')throw Error('not an SPC filtered storm-report CSV');text=text.replace(/^\uFEFF/,'');if(!/^Time,(F_Scale|Speed|Size),/m.test(text.trim()))throw Error('not an SPC filtered storm-report CSV');
    const start=Date.parse(run.valid_start),end=Date.parse(run.valid_end),mid=Date.parse(run.valid_start.slice(0,10)+'T00:00:00Z');let section=null,rows=[];
    for(const line of text.split(/\r?\n/)){if(!line.trim())continue;const head=/^Time,(F_Scale|Speed|Size),/.exec(line);if(head){section={F_Scale:'tornado',Speed:'wind',Size:'hail'}[head[1]];continue;}if(!section)continue;
      const f=line.split(','),tm=f[0],raw=f[1],lat=+f[5],lon=+f[6],hh=+String(tm).slice(0,2),mm=+String(tm).slice(2,4);if(!/^\d{4}$/.test(tm)||!Number.isFinite(lat)||!Number.isFinite(lon)||hh>23||mm>59||Math.abs(lat)>90||Math.abs(lon)>180)continue;
      const observed=mid+(hh<12?86400000:0)+hh*3600000+mm*60000;if(observed<start||observed>=end)continue;const rawText=String(raw||'').trim(),mag=rawText.toUpperCase()==='UNK'||rawText===''?null:Number(rawText);if(mag!==null&&!Number.isFinite(mag))continue;
      const qualifies=section==='tornado'||section==='wind'&&mag!==null&&mag*.868976>=50||section==='hail'&&mag!==null&&mag>=1,unknown=section!=='tornado'&&mag===null;
      rows.push({id:section+'-'+observed+'-'+lat+'-'+lon,hazard:section,hazard_label:{tornado:'Tornado',wind:'Wind',hail:'Hail'}[section],time_utc:new Date(observed).toISOString().replace(/\.\d{3}Z$/,'Z'),lat,lon,magnitude:mag,magnitude_text:mag===null?'magnitude not given':section==='wind'?mag+' mph':section==='hail'?(mag/100).toFixed(2)+' in':String(raw),location:f[2]||'',county:f[3]||'',state:f[4]||'',comments:f.slice(7).join(','),target_state:unknown?'unknown':qualifies?'qualifying':'below',target_label:unknown?'unknown magnitude':qualifies?'meets target':'below target'});
    }
    return{day:wanted,rows};
  }
  function distanceKm(a,b){const rad=x=>x*Math.PI/180,dl=rad(b[0]-a[0]),dp=rad(b[1]-a[1]),q=Math.sin(dp/2)**2+Math.cos(rad(a[1]))*Math.cos(rad(b[1]))*Math.sin(dl/2)**2;return 2*EARTH_KM*Math.asin(Math.min(1,Math.sqrt(q)));}
  function score(probability,grid,rows,hazard,hidden=new Set()){
    const relevant=rows.filter(r=>r.hazard===hazard&&r.target_state!=='below'),positive=relevant.filter(r=>r.target_state==='qualifying'),unknown=relevant.filter(r=>r.target_state==='unknown');let n=0,pos=0,sum=0,mean=0,unknownPoints=0;const labels=[];
    for(let i=0;i<grid.length;i++){if(hidden.has(i)||probability[i]==null){labels.push(null);continue;}const coord=grid[i],hit=positive.some(r=>distanceKm(coord,[r.lon,r.lat])<=RADIUS_KM),unk=!hit&&unknown.some(r=>distanceKm(coord,[r.lon,r.lat])<=RADIUS_KM);if(unk){labels.push(null);unknownPoints++;continue;}const y=hit?1:0;labels.push(y);n++;pos+=y;sum+=(probability[i]-y)**2;mean+=probability[i];}
    return{brier:n?sum/n:null,scored:n,positive:pos,unknownPoints,meanProbability:n?mean/n:null,labels,radiusKm:RADIUS_KM};
  }
  return{RADIUS_KM,dayKey,parse,score};
});
