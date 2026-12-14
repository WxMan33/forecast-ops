// Offline checks for the live-test diagnosis (heads-up#76): real Open-Meteo responses captured 2026-12-14 00:14-00:15Z.
const A = require("node:assert/strict");
const C = require("../assets/ops-core.js"), D = require("../assets/ops-data.js");
const ifs = require("./fixtures/live-fixes/om-ecmwf-ifs025-cvg-2026-12-14.json");
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok - " + name); };

/* 1. ECMWF IFS daily max: the provider's value for Dec 13 (53.2) is the Dec 12 9-10 p.m. EST value, not a Dec 13 local-day max */
const blendSpec = { ...C.config.blend, hourly: ["temperature_2m"], daily: ["temperature_2m_max"], models: C.config.blend.models.filter((m) => m.id === "ecmwf_ifs025") };
t("fixture: provider daily max for 2026-12-13 is 53.2 while the local-day hourly max is 49.1", () => {
  const k = ifs.daily.time.indexOf("2026-12-13"); A.equal(ifs.daily.temperature_2m_max[k], 53.2);
  A.equal(Math.max(...ifs.hourly.time.map((x, i) => (x.startsWith("2026-12-13") ? ifs.hourly.temperature_2m[i] : -Infinity))), 49.1);
});
t("config: ECMWF IFS takes its daily max from its local-day hourly series", () => A.deepEqual(blendSpec.models[0].dailyFromHourly, ["temperature_2m_max"]));
const B = D.buildModels(blendSpec, { ecmwf_ifs025: { status: "fulfilled", value: JSON.parse(JSON.stringify(ifs)) } });
t("loader: the provider daily max is not loaded for ECMWF IFS", () => A.ok(B.models.ecmwf_ifs025.d.temperature_2m_max.every((x) => x == null)));
t("blend: ECMWF IFS high for 2026-12-13 is 49.1, the local-day hourly max (was 53.2)", () => {
  const d = C.time.dayGroups(B.times).find((g) => g.k === "2026-12-13");
  A.equal(C.blend.modelDay(B.models.ecmwf_ifs025, d, "temperature_2m", "temperature_2m_max", "max", B.dtimes), 49.1);
});
t("loader: models without the flag still load the provider daily max", () => {
  const spec = { ...blendSpec, models: [{ id: "ecmwf_ifs025", name: "ECMWF IFS", w: 1 }] };
  const B2 = D.buildModels(spec, { ecmwf_ifs025: { status: "fulfilled", value: JSON.parse(JSON.stringify(ifs)) } });
  A.equal(B2.models.ecmwf_ifs025.d.temperature_2m_max[B2.dtimes.indexOf("2026-12-13")], 53.2);
});

console.log(`${n} passed`);
