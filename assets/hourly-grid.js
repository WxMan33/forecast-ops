/* Shared hourly grid: presentation only. It draws whatever rows it is given (values, phases, concerns) against an hour
   axis from HourlyModel.axis, with sticky row labels, responsive pages of hours on phones and desktop, a date row, accessible zone labels on repeated
   or changing hours, and one selected hour that callers can set from outside (a time bus) without redrawing.
   It knows nothing about weather, thresholds or how a cell's state was decided: each cell arrives as
     { text, state: "ok" | "missing" | "partial" | "clear" | "flag" | "concern", tier, icon, title, split: {from, to} }
   and is styled by state and tier (tier colours are the site's --monitor / --prepare / --action tokens). The same cell
   vocabulary is meant to be reusable by other threat displays; nothing here reads or implies any other engine. */
(function (root) {
  "use strict";
  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const DAY = (date) => { const d = new Date(Date.parse(date + "T12:00:00Z")); return d.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }); };
  const STATE_WORD = { missing: "No guidance", partial: "Partial guidance", clear: "No concern found", flag: "", concern: "", ok: "", past: "" }; // each cell's own explanation says the rest

  function cellHtml(c, ms, sel) {
    const cls = ["hg-c", `hg-s-${c.state || "ok"}`]; if (c.tier) cls.push(`hg-t-${c.tier}`); if (ms === sel) cls.push("hg-sel"); if (c.past) cls.push("hg-past"); if (c.out) cls.push("hg-out");
    const split = c.split ? ` style="--hg-from:${(c.split.from / 60) * 100}%;--hg-to:${(c.split.to / 60) * 100}%"` : "";
    const title = c.title || [STATE_WORD[c.state] || "", c.why || ""].filter(Boolean).join(" · ");
    return `<td class="${cls.join(" ")}" data-ms="${ms}"${split}${c.sr ? ` aria-label="${esc(`${c.sr}: ${c.text == null ? "" : c.text}${c.unit ? ` ${c.unit}` : ""}`)}"` : ""}${title ? ` title="${esc(title)}"` : ""}>${c.icon ? `<span class="hg-i" aria-hidden="true">${esc(c.icon)}</span>` : ""}${c.wind ? `<span class="hg-v hg-wind"><span class="hg-wd${c.wind.dir ? "" : " hg-wd-none"}"${c.wind.dir ? "" : ' aria-hidden="true"'}>${c.wind.dir ? esc(c.wind.dir) : "&nbsp;"}</span> <span class="hg-ws">${esc(c.wind.spd)}</span></span>` : `<span class="hg-v">${esc(c.text == null ? "" : c.text)}</span>`}${title && (c.state === "missing" || c.state === "concern" || c.state === "flag" || c.state === "partial") ? `<span class="sr-only"> (${esc(title)})</span>` : ""}</td>`;
  }

  /* opts: { axis, rows: [{key, label, sub, kind, cells}], selected, onSelect(ms), caption, now } -> { setSelected(ms) } */
  /* marks: [{ ms, text, kind, at }] for a column (ms: the column's own time), e.g. the sunset in that hour. The text goes in
     that date's bar ("Wed, Dec 16 · ☀↓ Sunset 5:17 PM"); the column gets only a thin line at the exact time (at: the
     fraction of the column, 0–1), so every hour label stays on one baseline. The line keeps the text for screen readers
     and as a tooltip. */
  /* where a tick at instant t goes (Brad, #84 8256476765): each hour label marks its column's time (axisMs) at the column's
     centre, so t sits by its real fraction between the two adjacent label centres (5:25 PM is 25/60 of the way from the 5 PM
     label to the 6 PM label), never from a column's left edge. Returns { ms: the column it falls in, at: 0–1 across that
     column }, or null when t is more than half a column outside the table. Real time, so DST and skipped hours keep it exact. */
  function markPlace(axisMs, t) {
    const T = (axisMs || []).filter(Number.isFinite), H = 3600e3; if (!T.length || !Number.isFinite(t)) return null;
    let j = -1; for (let k = 0; k < T.length; k++) if (T[k] <= t) j = k;
    const pos = j < 0 ? -(T[0] - t) / (T.length > 1 ? T[1] - T[0] : H) : j + (t - T[j]) / (j < T.length - 1 ? T[j + 1] - T[j] : H); // in columns, 0 = first label
    const c = Math.floor(pos + 0.5), at = +(pos + 0.5 - c).toFixed(6);
    return c < 0 || c >= T.length ? null : { ms: T[c], at };
  }
  function render(host, { axis, rows, selected = null, onSelect = null, caption = "", now = null, label = "Hourly forecast", marks = [] }) {
    if(host._hgDispose)host._hgDispose();
    host.classList.add("hg");
    if (!axis.length) { host.innerHTML = '<p class="hg-empty">No hours in this window.</p>'; return { setSelected() {} }; }
    /* date row: one cell per local day run */
    const days = []; axis.forEach((a) => { if (a.newDay || !days.length) days.push({ date: a.date, n: 1 }); else days[days.length - 1].n++; });
    const dayOf = new Map(axis.map((a) => [a.ms, a.date]));
    /* a mark with its exact time (t) is placed between the label centres; one without keeps its column and fraction */
    const placed = marks.map((m) => { if (!Number.isFinite(m.t)) return { ...m, col: m.ms, frac: Math.min(1, Math.max(0, Number.isFinite(m.at) ? m.at : 0.5)) };
      const q = markPlace(axis.map((a) => a.ms), m.t); return q ? { ...m, col: q.ms, frac: q.at } : null; }).filter(Boolean);
    const dayMarks = (date) => marks.filter((m) => dayOf.get(m.ms) === date).map((m) => `<span class="hg-daymark" data-daymark="${esc(m.kind || "")}"> · ${esc(m.text)}</span>`).join("");
    const head1 = `<tr class="hg-days"><th scope="col" class="hg-lab hg-corner"><span class="sr-only">Local date</span></th>${days.map((d) => `<th scope="colgroup" colspan="${d.n}" class="hg-day">${esc(DAY(d.date))}${dayMarks(d.date)}</th>`).join("")}</tr>`;
    const head2 = `<tr class="hg-hours"><th scope="col" class="hg-lab hg-corner">Local time</th>${axis.map((a) => {
      const cls = ["hg-h"]; if (a.newDay) cls.push("hg-nd"); if (a.ms === selected) cls.push("hg-sel"); if (now != null && a.ms + 3600e3 <= now) cls.push("hg-past");
      return `<th scope="col" class="${cls.join(" ")}" data-ms="${a.ms}"><button type="button" class="hg-hb" data-ms="${a.ms}" aria-pressed="${a.ms === selected}" aria-label="${esc(`${DAY(a.date)} ${a.hourText} ${a.zone}`)}">${esc(a.hourText)}${a.showZone ? ` <span class="sr-only">${esc(a.zone)}</span>` : ""}</button>${placed.filter((m) => m.col === a.ms).map((m) => `<span class="hg-mark" data-mark="${esc(m.kind || "")}"${Number.isFinite(m.t) ? ` data-mark-at="${m.t}"` : ""} title="${esc(m.text)}" style="--hg-at:${(m.frac * 100).toFixed(1)}%"><span class="sr-only">${esc(m.text)}</span></span>`).join("")}</th>`; }).join("")}</tr>`;
    const body = rows.map((r) => `<tr class="hg-row hg-k-${esc(r.kind || "value")}" data-row="${esc(r.key)}"><th scope="row" class="hg-lab">${esc(r.label)}${r.sub ? `<small>${esc(r.sub)}</small>` : ""}</th>${r.cells.map((c, i) => cellHtml(c, axis[i].ms, selected)).join("")}</tr>`).join("");
    host.innerHTML = `<div class="hg-scroll" tabindex="0" role="region" aria-label="${esc(label)}; use Earlier and Later for more hours"><table class="hg-t">${caption ? `<caption class="sr-only">${esc(caption)}</caption>` : ""}<thead>${head1}${head2}</thead><tbody>${body}</tbody></table></div>`;
    const scroller = host.querySelector(".hg-scroll");
    let pageStart=0,pageSize=1,sel=selected,lastWidth=0;
    const nav=document.createElement('div');nav.className='hg-pager';
    nav.innerHTML='<button type="button" class="btn bx-btn ghost sm" data-hg-prev aria-label="Earlier table hours">← Earlier</button><span class="hg-window" aria-live="polite"></span><button type="button" class="btn bx-btn ghost sm" data-hg-next aria-label="Later table hours">Later →</button>';
    host.prepend(nav);
    let sizedFor='';
    function windowLabel(start,end){
      const a=axis[start],z=axis[end-1];
      return `${DAY(a.date)} · ${a.hourText} ${a.zone} – ${z.date!==a.date?DAY(z.date)+' · ':''}${z.hourText} ${z.zone} · ${start+1}–${end} of ${axis.length} hours`;
    }
    function setVisible(start,end){
      const visible=i=>i>=start&&i<end;
      host.querySelectorAll('.hg-hours th[data-ms]').forEach((th,i)=>{th.hidden=!visible(i)});
      host.querySelectorAll('tr.hg-row').forEach(tr=>Array.from(tr.querySelectorAll('td')).forEach((td,i)=>{td.hidden=!visible(i)}));
      let from=0;host.querySelectorAll('.hg-day').forEach(th=>{const full=days[Array.from(th.parentNode.querySelectorAll('.hg-day')).indexOf(th)].n;const n=Math.max(0,Math.min(from+full,end)-Math.max(from,start));th.hidden=!n;th.colSpan=n||1;from+=full;});
    }
    function showPage(target=null){
      const labWidth=host.clientWidth<=560?92:128;
      pageSize=Math.max(1,Math.min(12,Math.floor((host.clientWidth-labWidth-2)/70)));
      if(target!==null){const i=axis.findIndex(a=>a.ms===target);if(i>=0&&(i<pageStart||i>=pageStart+pageSize))pageStart=Math.floor(i/pageSize)*pageSize;}
      pageStart=Math.max(0,Math.min(pageStart,Math.max(0,axis.length-pageSize)));
      const end=Math.min(axis.length,pageStart+pageSize);
      /* every row keeps its tallest height across all pages of this width, so paging never moves the page below */
      if(sizedFor!==host.clientWidth+':'+pageSize){
        sizedFor=host.clientWidth+':'+pageSize;
        const trs=Array.from(host.querySelectorAll('tr')),tall=trs.map(()=>0);
        const lastStart=Math.max(0,axis.length-pageSize),starts=new Set([0,lastStart,pageStart]);
        // A clamped final page creates a second alignment when paging backward.
        for(const seed of Array.from(starts)){
          for(let offset=seed;offset>=0;offset-=pageSize)starts.add(offset);
          for(let offset=seed;offset<=lastStart;offset+=pageSize)starts.add(offset);
        }
        trs.forEach(tr=>{tr.style.height='';});
        for(const offset of starts){
          setVisible(offset,Math.min(axis.length,offset+pageSize));
          trs.forEach((tr,k)=>{tall[k]=Math.max(tall[k],tr.getBoundingClientRect().height);});
        }
        trs.forEach((tr,k)=>{if(tall[k])tr.style.height=Math.ceil(tall[k])+'px';});
        // The pager itself can gain a line when its range spans two dates.
        const range=nav.querySelector('.hg-window');
        range.style.minHeight='';
        let rangeHeight=0;
        for(let offset=0;offset<=lastStart;offset++){
          range.textContent=windowLabel(offset,Math.min(axis.length,offset+pageSize));
          rangeHeight=Math.max(rangeHeight,range.getBoundingClientRect().height);
        }
        range.style.minHeight=Math.ceil(rangeHeight)+'px';
      }
      setVisible(pageStart,end);
      nav.querySelector('.hg-window').textContent=windowLabel(pageStart,end);
      nav.querySelector('[data-hg-prev]').disabled=pageStart===0;nav.querySelector('[data-hg-next]').disabled=end===axis.length;
      host.dataset.pageStart=String(pageStart);host.dataset.pageSize=String(pageSize);
    }
    nav.querySelector('[data-hg-prev]').onclick=()=>{pageStart=Math.max(0,pageStart-pageSize);showPage()};
    nav.querySelector('[data-hg-next]').onclick=()=>{pageStart=Math.min(axis.length-pageSize,pageStart+pageSize);showPage()};
    /* re-page on the next frame, not inside the observer callback: a synchronous re-render can trip Chrome's
       "ResizeObserver loop" notice, which the page's load guard would report as a script error */
    let rzFrame=null;
    const resize=new ResizeObserver(()=>{if(Math.abs(host.clientWidth-lastWidth)>1){lastWidth=host.clientWidth;if(rzFrame!==null)cancelAnimationFrame(rzFrame);rzFrame=requestAnimationFrame(()=>{rzFrame=null;showPage(sel)})}});resize.observe(host);
    host._hgDispose=()=>{resize.disconnect();if(rzFrame!==null)cancelAnimationFrame(rzFrame)};

    const setSelected = (ms, { scroll = true } = {}) => {
      host.querySelectorAll(".hg-sel").forEach((el) => el.classList.remove("hg-sel"));
      host.querySelectorAll('.hg-hb[aria-pressed="true"]').forEach((b) => b.setAttribute("aria-pressed", "false"));
      if (ms == null) return;
      host.querySelectorAll(`[data-ms="${ms}"]`).forEach((el) => { if (el.tagName !== "BUTTON") el.classList.add("hg-sel"); });
      const b = host.querySelector(`.hg-hb[data-ms="${ms}"]`); if (b) b.setAttribute("aria-pressed", "true");
      sel=ms;if(scroll)showPage(ms);
    };
    host.querySelector("table").addEventListener("click", (e) => {
      const t = e.target.closest("[data-ms]"); if (!t || !onSelect) return;
      const ms = +t.dataset.ms; setSelected(ms, { scroll: false }); onSelect(ms);
    });
    showPage(selected);
    if (selected != null) setSelected(selected);
    return { setSelected };
  }

  /* a legend line in the same vocabulary as the cells */
  function legend(items) {
    return `<div class="hg-legend">${items.map((x) => x.state === "note" ? `<span class="hg-lnote">${esc(x.text)}</span>` : `<span><i class="hg-sw hg-s-${esc(x.state || "ok")}${x.tier ? ` hg-t-${esc(x.tier)}` : ""}">${x.icon ? esc(x.icon) : ""}</i>${esc(x.text)}</span>`).join("")}</div>`;
  }

  const api = { render, legend, cellHtml, markPlace };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.HourlyGrid = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
