/* Frost/freeze program status by NWS forecast office and zone (heads-up#76, Dec 15).
   An office that has ended its growing season issues no Frost Advisories or Freeze Warnings, so a routine model-only
   "Frost?"/"Freeze?" cue there is noise. This file is reviewed data plus one shared decision, used by the Model Blend
   calendar and the next-48-hours line through impact-flags.js. It makes no network requests.

   Rules
   - A record changes status only from a confirmed official notice for that office (and, when scoped, those zones or
     counties). Nothing is inferred from dates, latitude or the absence of alerts.
   - The latest record in effect on the date wins; a zone/county-scoped record beats an office-wide one on the same date.
   - An inactive record has no end date. It stays in effect, across New Year and into spring, until a later confirmed
     record says the program is active again. A record that has not been re-confirmed for STALE_DAYS is reported as
     stale for review; it does not change status on its own.
   - No record for the point's office, or no office (NWS point lookup failed): status unknown, cues are shown as before.
   - Official NWS alerts are never affected (impact-flags.js shows them separately and first).

   Record fields: office (WFO id), zones (null = whole forecast area, else UGC codes such as OHZ077 or OHC061),
   status ('inactive' | 'active'), effective (local date the notice takes effect), product, issued (UTC), productId,
   source (link), verifiedText (where the text was read), ugc (the notice's UGC line, verbatim), note (quoting the
   notice), confirmed (date a reviewer last checked the source). */
(function (root) {
  'use strict';
  const STALE_DAYS = 45;
  const RECORDS = [
    { office: 'ILN', zones: null, status: 'inactive', effective: '2026-11-09', product: 'PNS', issued: '2026-11-09T16:08Z',
      productId: '202611091608-KILN-NOUS41-PNSILN',
      source: 'https://forecast.weather.gov/product.php?format=CI&glossary=0&issuedby=ILN&product=PNS&site=NWS&version=43',
      verifiedText: 'Iowa Environmental Mesonet AFOS archive, product 202611091608-KILN-NOUS41-PNSILN (api.weather.gov no longer holds it); quoted in heads-up#76 7739495472',
      // the notice's UGC line, verbatim; it covers the whole forecast area, so the record is office-wide (zones: null)
      ugc: 'INZ050-058-059-066-073>075-080-KYZ089>100-OHZ026-034-035-042>046-051>056-060>065-070>074-077>082-088-100415-',
      note: 'NWS Wilmington, OH Public Information Statement, 1108 AM EST Mon Nov 9 2026: "GROWING SEASON HAS ENDED FOR THE ENTIRE WILMINGTON OHIO FORECAST AREA ... will no longer issue Frost/Freeze headlines for the remainder of 2026. The program will resume in spring of 2027." No exact restart date.',
      confirmed: '2026-12-15' }
  ];
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const office = x => (typeof x === 'string' ? x.trim().toUpperCase().replace(/^K(?=[A-Z]{3}$)/, '') : '');
  const ugc = x => (typeof x === 'string' ? (x.trim().toUpperCase().match(/[A-Z]{2}[CZ]\d{3}$/) || [''])[0] : '');
  const days = (a, b) => (Date.parse(b + 'T00:00Z') - Date.parse(a + 'T00:00Z')) / 86400000;
  /* point: { office, zone, county } from the api.weather.gov points response (gridId, forecastZone, county). */
  function decide(point, day, records = RECORDS) {
    const id = office(point && point.office), codes = [ugc(point && point.zone), ugc(point && point.county)].filter(Boolean);
    if (!id || !DATE.test(day || '')) return { status: 'unknown', eligible: true, record: null, stale: false, reason: id ? 'no date' : 'NWS office unknown' };
    const inForce = records.filter(r => office(r.office) === id && DATE.test(r.effective) && r.effective <= day
      && (!r.zones || r.zones.some(z => codes.includes(ugc(z)))));
    if (!inForce.length) return { status: 'unknown', eligible: true, record: null, stale: false, reason: 'no status record for ' + id };
    const record = inForce.slice().sort((a, b) => a.effective.localeCompare(b.effective) || (a.zones ? 1 : 0) - (b.zones ? 1 : 0)).at(-1);
    const stale = !DATE.test(record.confirmed || '') || days(record.confirmed, day) > STALE_DAYS;
    return { status: record.status, eligible: record.status !== 'inactive', record, stale, reason: record.note };
  }
  const api = { decide, RECORDS, STALE_DAYS };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.ColdSeason = api;
})(typeof globalThis === 'object' ? globalThis : this);
