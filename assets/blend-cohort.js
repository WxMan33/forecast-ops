/* Beta entry guides for Model Blend (?cohort=grounds|pro|venue). A short card above the forecast: three steps that
   use the existing views, and one feedback question for that group's decision. Pure presentation: it changes no
   recipe, weight, request or calculation. With ?demo=1 the card also says that settings changed here are not saved. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.BlendCohort = factory();
})(typeof self !== "undefined" ? self : globalThis, function () {
  "use strict";
  const GUIDES = {
    grounds: {
      title: "Grounds and turf crews: which window to review",
      steps: [
        ["Daily table", "daily", "Find the days with a rain or gust flag."],
        ["Hourly forecast", "hourlyCard", "Check when it starts and stops on the day you would work."],
        ["Model chart", "forecastChartCard", "If the models disagree, plan a second look before committing."],
      ],
      note: "Forecast guidance only. This page does not estimate turf or soil conditions.",
      ask: "Which weather window would you review first for grounds work this week, and what on this page made you pick it (or what was missing)?",
    },
    pro: {
      title: "Meteorologists and advanced testers: explain a forecast change",
      steps: [
        ["Recipe tabs", "presetTabs", "Switch recipes and note which days move."],
        ["Sources & freshness", "forecastControls", "Check each source's run time, and which ones failed or are stale."],
        ["Model changes", "modelTrendCard", "Pick one change and trace it to the sources driving it."],
      ],
      note: "",
      ask: "Which forecast change could you explain from the recipe and source views, and what would you still need to explain it to a client?",
    },
    venue: {
      title: "Venue and event operations: Blend as a companion",
      steps: [
        ["Hourly forecast", "hourlyCard", "Look at setup, public hours and teardown separately."],
        ["Official hazards", "officialHazards", "Check NWS alerts and outlooks for the event days."],
        ["Event Manager", null, "Open the event briefing for the team summary."],
      ],
      note: "",
      ask: "Did Blend change any setup, public-hours or teardown decision compared with the Event Manager briefing alone?",
    },
  };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  function html(id, demo) {
    const g = GUIDES[id]; if (!g) return "";
    return `<div class="section-title" style="margin:0 0 6px">${esc(g.title)}</div>` +
      `<ol class="msg" style="margin:0 0 6px 18px;padding:0">${g.steps.map(([k, target, t]) => `<li><b>${target ? `<a href="#${target}">${esc(k)}</a>` : `<a href="event-beta.html">${esc(k)}</a>`}</b>: ${esc(t)}</li>`).join("")}</ol>` +
      (g.note ? `<p class="msg" style="margin:0 0 6px">${esc(g.note)}</p>` : "") +
      (demo ? `<p class="msg" style="margin:0 0 6px" data-demo-note>Demo link: recipe and location changes stay in this tab and are not saved to your browser.</p>` : "") +
      `<p class="msg" style="margin:0" data-feedback-ask><b>Feedback question:</b> ${esc(g.ask)}</p>` +
      `<button class="btn ghost sm" type="button" data-cohort-hide style="margin-top:6px">Hide guide</button>`;
  }
  function mount({ O, cohort, demo, doc = document }) {
    if (!GUIDES[cohort]) return null;
    let hidden = false; try { hidden = sessionStorage.getItem("blend_cohort_hidden") === cohort; } catch (e) { /* no storage */ }
    if (hidden) return null;
    const el = doc.createElement("section"); el.className = "card tight"; el.id = "cohortGuide"; el.setAttribute("aria-label", "Beta guide"); el.dataset.cohort = cohort;
    el.innerHTML = html(cohort, demo);
    const anchor = doc.querySelector(".forecast-toolbar"); if (!anchor) return null;
    anchor.parentNode.insertBefore(el, anchor);
    el.querySelector("[data-cohort-hide]").addEventListener("click", () => { el.remove(); try { sessionStorage.setItem("blend_cohort_hidden", cohort); } catch (e) { /* no storage */ } });
    return el;
  }
  return { GUIDES, html, mount };
});
