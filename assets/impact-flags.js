/* Investigation cues, not calibrated probabilities or official advisories. No blend weights change. */
(function (root) {
  'use strict';
  const H = 3600000, finite = x => typeof x === 'number' && Number.isFinite(x);
  /* "Thu 5:00 PM EST": weekday and time formatted apart, since older ICU joins them with a comma */
  const wkTime = (ms, tz) => new Date(ms).toLocaleString('en-US', { timeZone: tz, weekday: 'short' }) + ' ' + new Date(ms).toLocaleString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  const criteria = {
    fog: 'Sustained visibility of 3 miles or less in the upcoming 3–9 AM window.',
    frost: 'Frost screen: midnight–9 AM local, temperature ≤36°F, dew-point spread 0–8°F, wind 0–5 mph and cloud cover 0–50% for at least two consecutive hourly samples in each of at least two sources. Exposed surfaces can freeze above a 32°F air temperature. Ground conditions and sheltered valleys are not resolved.',
    freeze: 'Freeze screen: air temperature ≤32°F during midnight–9 AM local for at least two consecutive hourly samples in each of at least two sources. This is an air-temperature heads-up, not a frost diagnosis or an official growing-season advisory.'
  };
  // Office/zone frost-freeze season status: one shared decision (cold-season.js), never a network request.
  const Season = root.ColdSeason || (typeof require === 'function' ? require('./cold-season.js') : null);
  function consecutive(points) {
    return points.filter((p, i) => (i && p.ms - points[i - 1].ms === H) || (points[i + 1] && points[i + 1].ms - p.ms === H));
  }
  const MILE = 1609.344;
  function visibility(data, day, C, now = Date.now()) {
    const start = Math.floor(now / H) * H;
    const morning = (data.ms || []).map((ms, i) => ({ ms, i, local: C.time.toLocal(ms, data.tz) })).filter(p => p.ms >= start && p.local.slice(0, 10) === day && +p.local.slice(11, 13) >= 3 && +p.local.slice(11, 13) < 9);
    return [['gfs_hrrr', 'HRRR'], ['ncep_rrfs_conus', 'RRFS 3 km'], ['ecmwf_ifs', 'ECMWF IFS 9 km']].map(([id, name]) => {
      // a visibility-only source (IFS visibility; HRRR on the commercial profile, which doesn't blend it) comes first
      const model = data.visibilitySources?.[id] || data.models?.[id], h = model?.h || {};
      const points = morning.map(p => ({ ...p, value: h.visibility?.[p.i] })).filter(p => finite(p.value) && p.value >= 0 && p.value <= 200000);
      const rawLow = consecutive(points.filter(p => p.value <= 3 * MILE));
      const dry = p => { const rain=h.precipitation?.[p.i], snow=h.snowfall?.[p.i], code=h.weather_code?.[p.i];return finite(rain)&&rain>=0&&rain<=.001&&!(finite(snow)&&snow>.001)&&!(finite(code)&&code>=51&&code<=99); };
      const low = consecutive(rawLow.filter(dry));
      const fog = consecutive(low.filter(p => { const t = h.temperature_2m?.[p.i], td = h.dew_point_2m?.[p.i]; return [t, td].every(finite) && t - td >= 0 && t - td <= 3.6; }));
      const min = points.length ? Math.min(...points.map(p => p.value)) : null;
      const minTimes = points.filter(p => p.value === min).map(p => p.ms);
      const first = low[0]?.ms;
      const prior = first == null ? [] : (data.ms || []).map((ms, i) => ({ ms, value: h.visibility?.[i] })).filter(p => p.ms < first && p.ms >= first - 6 * H && finite(p.value) && p.value >= 0 && p.value <= 200000);
      const before = prior.length ? Math.max(...prior.map(p => p.value)) : null;
      return { id, name, min, lowMin: low.length ? Math.min(...low.map(p => p.value)) : null, minTimes, count: points.length, expected: morning.length, lowTimes: low.map(p => p.ms), lowSamples: low.map(p=>({ms:p.ms,value:p.value})), fogTimes: fog.map(p => p.ms), excludedTimes:rawLow.filter(p=>!dry(p)).map(p=>p.ms), before: before != null && min != null && before - min >= MILE ? before : null, retrievedAt: model?.retrievedAt || null, cycle: model?.provenance?.cycle || null };
    });
  }
  function officialCold(alerts,day,C,tz,now=Date.now()) {
    const start=C.time.toUtc(day+'T00:00',tz),end=C.time.toUtc(day+'T09:00',tz),seen=new Set();
    return (alerts||[]).filter(p=>p.status==='Actual'&&['Alert','Update'].includes(p.messageType)&&/^(Frost Advisory|Freeze Watch|Freeze Warning|Hard Freeze Warning)$/.test(p.event)).sort((a,b)=>Date.parse(b.sent||b.effective)-Date.parse(a.sent||a.effective)).flatMap(p=>{
      const s=Date.parse(p.onset||p.effective),e=Date.parse(p.ends||p.expires),expiry=Date.parse(p.expires),issued=Date.parse(p.effective),key=p.event;
      if(![s,e,expiry,issued].every(Number.isFinite)||e<=s||expiry<=now||issued>now||Math.min(e,end)<=Math.max(s,start,now)||seen.has(key))return [];
      seen.add(key);return [{kind:p.event==='Frost Advisory'?'frost':'freeze',label:p.event,origin:'nws',agency:'NWS',alertId:p.id||null,start:s,end:e,expires:expiry,sources:[],checked:0,criteria:'Official NWS '+p.event+' for the selected forecast point. This tag does not depend on the model frost screen.',headline:p.headline||p.event,description:p.description||'',sender:p.senderName||'National Weather Service'}];
    });
  }
  function assess(data, day, C, now = Date.now(), gust = null, alerts = [], { point: nwsPoint = null } = {}) {
    const by = { frost: [], freeze: [] }, coverage = { frost: 0, freeze: 0 };
    const start = Math.floor(now / H) * H;
    const axis = (data.ms || []).map((ms, i) => {
      const local = C.time.toLocal(ms, data.tz);
      return { ms, i, hour: +local.slice(11, 13), day: local.slice(0, 10) };
    }).filter(p => p.day === day && p.ms >= start);
    const at = (h, v, i) => h[v]?.[i];
    for (const [id, model] of Object.entries(data.models || {})) {
      // Hourly ensemble means cannot diagnose a joint event in individual members.
      if (model.kind === 'ens') continue;
      const h = model.h || {}, available = { frost: [], freeze: [] }, hits = { frost: [], freeze: [] };
      for (const p of axis) {
        if (p.hour >= 9) continue;
        const t = at(h, 'temperature_2m', p.i), td = at(h, 'dew_point_2m', p.i), w = at(h, 'wind_speed_10m', p.i), cloud = at(h, 'cloud_cover', p.i);
        if (finite(t)) { available.freeze.push(p); if (t <= 32) hits.freeze.push(p); }
        if (![t, td, w].every(finite) || w < 0 || td > t) continue;
        if (finite(cloud) && cloud >= 0 && cloud <= 100) {
          available.frost.push(p);
          if (t <= 36 && t - td <= 8 && w <= 5 && cloud <= 50) hits.frost.push(p);
        }
      }
      for (const kind of Object.keys(by)) {
        if (consecutive(available[kind]).length) coverage[kind]++;
        const points = consecutive(hits[kind]);
        if (points.length) by[kind].push({ id, times: points.map(p => p.ms) });
      }
    }
    const out = [], point=data.visibilityPoint||{id:'POINT',name:'Selected point'};
    const sites=[{...point,data},...(data.visibilitySites||[]).map(s=>({...s,data:s}))];
    const vis=sites.flatMap(s=>visibility(s.data,day,C,now).map(v=>({...v,site:s.id,siteName:s.name})));
    const fogSites=[...new Set(vis.filter(v=>v.fogTimes.length).map(v=>v.site))];
    const visSites=[...new Set(vis.filter(v=>v.lowTimes.length&&!fogSites.includes(v.site)).map(v=>v.site))];
    for(const [ids,label] of [[fogSites,'AM fog?'],[visSites,'AM vis↓']])if(ids.length){
      const suffix=ids.length===1&&ids[0]==='POINT'?'':' · '+ids.slice(0,2).join('/')+(ids.length>2?' +'+(ids.length-2):'');
      out.push({kind:'fog',signal:label==='AM fog?'?'fog':'visibility',label:label+suffix,sources:[],checked:0,visibility:vis,criteria:criteria.fog});
    }
    const cold = by.freeze.length >= 2 ? 'freeze' : 'frost';
    const official=officialCold(alerts,day,C,data.tz,now);
    if(official.length)out.push(...official.map(f=>({...f,sources:by[f.kind],checked:coverage[f.kind]})));
    // Official alerts above always show. Where the point's office/zone has ended its frost/freeze season, the model-only
    // cue is left out; the temperatures stay in the table.
    else if (by[cold].length >= 2 && (!Season || Season.decide(nwsPoint, day).eligible)) out.push({ kind: cold, label: cold === 'freeze' ? 'Freeze?' : 'Frost?', sources: by[cold], checked: coverage[cold], criteria: criteria[cold] });
    if (axis.length && finite(gust) && gust >= 20) out.push({ kind: 'wind', label: 'G:' + Math.floor(gust / 10) * 10 + '+', gust, sources: [], criteria: 'Upcoming blended peak hourly gust ' + gust.toFixed(0) + ' mph. The badge groups gusts into 10-mph bands starting at 20 mph; it is not an NWS wind-advisory threshold.' });
    return out;
  }
  /* Display only (heads-up#76, Dec 8): plain-language text for the closed row under each date. The flags, their gates
     and their labels are unchanged; this only decides what the one quiet line says. Order: NWS alerts, fog/visibility,
     model cold, gusts. Fog and low-visibility cues merge into one item; the details keep them apart. */
  function plain(flags) {
    const items = [];
    for (const f of flags) if (f.origin === 'nws') items.push({ kind: f.kind, official: true, text: f.label, flags: [f] });
    // WPC winter outlook chances (official outlooks, not model guidance), after NWS alerts (heads-up#76 7995874514)
    // NWS point-forecast snow windows (the official hourly wording), after alerts (heads-up#76 7996239685)
    for (const f of flags) if (f.kind === 'snow' && f.origin === 'nws-point') items.push({ kind: 'snow', official: true, text: f.label, title: 'NWS point forecast · ' + f.label + (f.part ? ', ' + f.part : ''), flags: [f] });
    for (const f of flags) if (f.kind === 'winter' && f.origin === 'wpc') items.push({ kind: 'winter', text: f.label, title: 'WPC winter outlook · ' + f.label, flags: [f] });
    const vis = flags.filter(f => f.kind === 'fog' && f.origin !== 'nws');
    if (vis.length) {
      const rows = vis.find(f => f.visibility)?.visibility || [], point = rows[0]?.site;
      const fogHere = rows.some(v => v.site === point && v.fogTimes.length), fogAny = vis.some(f => f.signal === 'fog');
      const lowHere = rows.some(v => v.site === point && v.lowTimes.length);
      // The selected point's own cue always leads. Nearby fog is added after it, never in its place.
      const text = fogHere ? 'AM fog' : lowHere ? 'Low AM visibility' : fogAny ? 'AM fog nearby' : 'Low AM visibility nearby';
      items.push({ kind: 'fog', text, flags: vis });
      if (!fogHere && lowHere && fogAny) { items.at(-1).title = text + ' · AM fog nearby'; items.push({ kind: 'fog', text: 'AM fog nearby', flags: vis, sameDetails: true }); }
    }
    for (const f of flags) if ((f.kind === 'frost' || f.kind === 'freeze') && f.origin !== 'nws') items.push({ kind: f.kind, text: f.kind === 'freeze' ? 'Freeze possible' : 'Frost possible', flags: [f] });
    for (const f of flags) if (f.kind === 'wind' && f.origin !== 'nws') items.push({ kind: 'wind', text: finite(f.gust) ? 'Gusts ' + Math.round(f.gust) + ' mph' : 'Gusts', flags: [f] });
    // Anything else keeps its own label rather than disappearing from the line or the details.
    for (const f of flags) if (!items.some(i => i.flags.includes(f))) items.push({ kind: f.kind, text: f.label, flags: [f] });
    return items;
  }
  function mount({ O, C }) {
    const E = O.esc;
    function badges(day, flags) {
      const items = plain(flags);
      if (!items.length) return '';
      const said = i => (i.official ? 'NWS ' : '') + i.text;
      const more = (k, cls) => k > 0 ? `<span class="impact-more ${cls}">+${k}</span>` : '';
      return `<div class="impact-flags"><button type="button" class="impact-toggle" data-impact-day="${E(day)}" aria-expanded="false" aria-controls="impact-${E(day)}" aria-label="${E('Heads-up for ' + O.fmtDay(day) + ': ' + items.map(said).join(', ') + '. Show details')}"><span class="impact-line">${items.map((i, k) => `<span class="impact-item impact-${E(i.kind)}${i.official ? ' impact-official' : ''}${k === 1 ? ' impact-second' : k > 1 ? ' impact-extra' : ''}">${i.official ? '<span class="impact-agency">NWS</span> ' : ''}${E(i.text).replace(/(\d+) (mph|°F|in\b)/g, '<span class="impact-nw">$1 $2</span>')}</span>`).join('')}</span>${more(items.length - 2, 'impact-more-wide')}${more(items.length - 1, 'impact-more-narrow')}<span class="impact-chevron" aria-hidden="true"></span></button></div>`;
    }
    function content(day, flags, names, tz, title=true) {
      if (!flags.length) return '';
      const time = ms => new Date(ms).toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
      const times = a => { const groups = []; for (const ms of a) { const g = groups.at(-1); if (g && ms - g.at(-1) === H) g.push(ms); else groups.push([ms]); } return groups.map(g => time(g[0]) + (g.length > 1 ? '–' + time(g.at(-1)) : '')).join('; '); };
      const miles = m => m == null ? 'Unavailable' : (m / MILE).toFixed(m < MILE ? 2 : 1) + ' mi';
      const fullVisTable = rows => `<div class="impact-visibility-table"><div class="tablewrap"><table><thead><tr><th scope="col">Source</th><th scope="col">Morning minimum</th><th scope="col">Supporting forecast hours</th></tr></thead><tbody>${rows.map(v => `<tr><th scope="row">${E(v.name)}<br><span class="msg">${E(v.site)} · ${E(v.siteName)}</span></th><td>${E(miles(v.min))}${v.minTimes.length ? '<br>' + E(times(v.minTimes)) : ''}</td><td>${E(v.lowTimes.length ? 'Dry-hour ≤3 mi: ' + times(v.lowTimes) : v.excludedTimes.length ? 'Low visibility excluded: rain/snow or unknown precipitation' : v.count ? 'No sustained dry-hour ≤3 mi signal in available hours' : 'Visibility unavailable for this morning')}${v.fogTimes.length ? '<br>Fog ingredients: ' + E(times(v.fogTimes)) : v.lowTimes.length ? '<br>Fog cause unconfirmed; inspect precipitation and other guidance' : ''}${v.before != null ? '<br>Earlier forecast ' + E(miles(v.before)) + ' → morning minimum ' + E(miles(v.min)) + ' (same series; prior 6 h)' : ''}<br><span class="msg">${v.count}/${v.expected} upcoming morning samples${v.cycle ? '; confirmed NOAA cycle ' + E(v.cycle) : '; exact run not confirmed'}${v.retrievedAt ? '; retrieved ' + E(v.retrievedAt) : ''}</span></td></tr>`).join('')}</tbody></table></div></div>`;
      const visTable = rows => {
        const sites = [...new Set(rows.map(v => v.site))];
        const active = sites.filter(site => rows.some(v => v.site === site && v.lowTimes.length));
        const inactive = sites.filter(site => !active.includes(site));
        return `<div class="impact-visibility"><div class="impact-airports">${active.map(site => {
          const supporting = rows.filter(v => v.site === site && v.lowTimes.length);
          return `<section class="impact-airport"><b>${E(site)} · ${E(supporting[0].siteName)}</b><ul>${supporting.map(v => `<li><strong>${E(v.name)}</strong>: ${E(miles(v.lowMin))} minimum · ${E(times(v.lowTimes))}${v.fogTimes.length ? '' : ' · cause uncertain'}</li>`).join('')}</ul></section>`;
        }).join('')}</div>${inactive.length ? `<p class="msg">No qualifying signal: ${inactive.map(E).join(', ')}. Coverage varies.</p>` : ''}<details class="impact-visibility-diagnostics"><summary>Full values &amp; source details</summary><p class="msg">Model grid guidance, not airport observations. Missing hours are unavailable.</p>${fullVisTable(rows)}</details></div>`;
      };
      const visibilityRows = flags.find(f => f.visibility)?.visibility;
      const heading = i => i.title ? i.title : i.official ? 'NWS ' + i.text : i.kind === 'wind' ? i.text + ' (blended peak)' : i.kind === 'frost' || i.kind === 'freeze' ? i.text + ' (model screen)' : i.text;
      const fogSites = item => {
        const rows = item.flags.find(f => f.visibility)?.visibility || [], name = site => site + ' · ' + (rows.find(v => v.site === site)?.siteName || site);
        const fog = [...new Set(rows.filter(v => v.fogTimes.length).map(v => v.site))], low = [...new Set(rows.filter(v => v.lowTimes.length).map(v => v.site))].filter(x => !fog.includes(x));
        return `${fog.length ? `<p>Fog ingredients with low visibility: ${E(fog.map(name).join('; '))}</p>` : ''}${low.length ? `<p>Low visibility, cause uncertain: ${E(low.map(name).join('; '))}</p>` : ''}`;
      };
      return `${title?`<strong>Heads-up · ${E(O.fmtDay(day))}</strong>`:''}<p class="msg">NWS tags are official point alerts${flags.some(f => f.origin === 'nws-point') ? '; NWS snow lines are the official point forecast' : ''}${flags.some(f => f.origin === 'wpc') ? '; WPC winter lines are official outlooks' : ''}; other flags are model guidance for investigation. No flag is not an all-clear.</p>${plain(flags).filter(item => !item.sameDetails).map(item => { const f = item.flags[0]; return `<div class="impact-explanation"><b>${E(heading(item))}</b>${item.kind === 'fog' ? fogSites(item) : ''}<p>${E(item.kind === 'wind' && finite(f.gust) ? 'Upcoming blended peak hourly gust ' + f.gust.toFixed(0) + ' mph, from the same weights and aggregation as the daily table. Not an NWS wind-advisory threshold.' : f.criteria)}</p>${f.origin==='wpc'&&f.url?`<p><a href="${E(f.url)}" target="_blank" rel="noopener">WPC WSSI-P source<span class="sr-only"> (opens in a new tab)</span></a></p>`:''}${f.origin==='nws'?`<p><strong>${E(f.sender)}</strong> · ${E(wkTime(f.start,tz))}–${E(wkTime(f.end,tz))}</p><p>${E(f.description)}</p>`:''}${f.sources.length ? `<p>${f.sources.length} of ${f.checked} sources with at least two consecutive usable samples support the temperature screen. Partial mornings can qualify; these counts do not measure full-window coverage.</p><ul>${f.sources.map(s => `<li>${E(names[s.id] || s.id)}: ${E(times(s.times))}</li>`).join('')}</ul>` : ''}</div>`; }).join('')}${visibilityRows ? visTable(visibilityRows) : ''}<p class="msg">Morning flags refer to this date. Times are hourly samples; refresh to update.</p>`;
    }
    function details(day,flags,names,tz,columns){return flags.length?`<tr class="impact-detail" id="impact-${E(day)}" hidden><td colspan="${columns}">${content(day,flags,names,tz)}</td></tr>`:'';}
    function wire(table) {
      table.querySelectorAll('[data-impact-day]').forEach(b => {
        b.onclick = e => { e.stopPropagation(); const row = table.querySelector('#impact-' + b.dataset.impactDay); row.hidden = !row.hidden; table.querySelectorAll(`[data-impact-day="${b.dataset.impactDay}"]`).forEach(x => x.setAttribute('aria-expanded', String(!row.hidden))); };
        b.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); };
      });
      fit(table);
      if (!table.dataset.impactFit) { table.dataset.impactFit = '1'; let t = 0; addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => fit(table), 150); }); }
    }
    /* Desktop shows two items; when the capped line cannot fit the second, it is dropped for a +N count, as on phones, so a
       second hazard is never hidden behind an ellipsis alone. */
    function fit(table) {
      table.querySelectorAll('.impact-toggle').forEach(b => {
        b.classList.remove('is-cut'); const line = b.querySelector('.impact-line');
        if (line && b.querySelector('.impact-second') && line.scrollWidth > line.clientWidth + 1) b.classList.add('is-cut');
      });
    }
    return { badges, details, wire, content };
  }
  const api = { assess, consecutive, visibility, officialCold, plain, mount };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.ImpactFlags = api;
})(typeof globalThis === 'object' ? globalThis : this);
