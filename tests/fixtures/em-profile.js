'use strict';
/* Event Manager, Model Blend, Winter and Home open on the commercial data profile by default (NWS, NOAA and ECMWF open data, no
   Open-Meteo), matching assets/ops-data.js. Checks that test the personal profile's
   model blend (answered offline by fixtures standing in for Open-Meteo) open the page through personal(url), which adds
   data=personal unless the URL already names a profile. Shared links carry data=commercial and are opened as they are. */
function personal(url) {
  const s = String(url), hash = s.indexOf('#'), head = hash < 0 ? s : s.slice(0, hash), tail = hash < 0 ? '' : s.slice(hash);
  if (!(/(event-beta|blend|winter|index)\.html/.test(head) || /^https?:\/\/[^/]+\/(forecast-ops\/)?(\?|$)/.test(head)) || /[?&]data=(commercial|personal)(&|$)/.test(head)) return s;
  return head + (head.includes('?') ? (/[?&]$/.test(head) ? '' : '&') : '?') + 'data=personal' + tail;
}
module.exports = { personal };
