/* Derive our radar palettes (assets/radar-palettes.json) from reference colour tables used as a VISUAL REFERENCE only.
   The references are GR2Analyst .pal tables the user supplied (from https://www.dgnoahwx.com/files/gr2analyst/gr2-color-tables).
   They aren't committed: that page states no licence, and some tables are labelled recreations of commercial palettes. Each
   product below is our own table:
     - its own stop positions;
     - colours sampled from the reference's gradient at those positions;
     - then our adjustments for our maps: visible weak echoes, no near-black colours that vanish on the dark basemap, smooth
       steps, and Threats' reserved colours (blue = snow, purple = sleet and mix, pink = freezing rain).
   Usage: node tools/radar-palette-derive.js <dir with the .pal files>  -> writes assets/radar-palettes.json
   The output format is shared with Predictable (heads-up), which copies the JSON unchanged. */
"use strict";
const fs = require("fs"), path = require("path");

/* ---- GR .pal reader: Color (gradient to the next stop or to an explicit end colour), Color4 (with alpha), SolidColor[4]
   (flat until the next stop), Scale (file units = internal x scale; ignored: we keep the file's units), RF (range folded) ---- */
function parsePal(text) {
  const out = { product: null, units: null, stops: [], rf: null };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/;.*$/, "").trim(); if (!line) continue;
    const m = /^([A-Za-z0-9]+)\s*:\s*(.*)$/.exec(line); if (!m) continue;
    const key = m[1].toLowerCase(), v = m[2].trim().split(/\s+/).map(Number);
    if (key === "product") out.product = m[2].trim(); else if (key === "units") out.units = m[2].trim();
    else if (key === "rf") out.rf = v.slice(0, 3);
    else if (/^(solid)?color4?$/.test(key)) { const a = key.endsWith("4"), solid = key.startsWith("solid"), n = a ? 4 : 3;
      const rgb = v.slice(1, 4), alpha = a ? v[4] : 255, rest = v.slice(1 + n);
      const end = solid ? { rgb, a: alpha } : rest.length >= 3 ? { rgb: rest.slice(0, 3), a: a && rest.length >= 4 ? rest[3] : alpha } : null;
      out.stops.push({ v: v[0], rgb, a: alpha, end, solid }); }
  }
  out.stops.sort((x, y) => x.v - y.v);
  return out;
}
/* the reference colour at a value (GR semantics: below the first stop transparent; above the last, the last colour) */
function sample(pal, x) {
  const S = pal.stops; if (x < S[0].v) return { rgb: [0, 0, 0], a: 0 };
  for (let i = 0; i < S.length; i++) { const s = S[i], n = S[i + 1];
    if (!n || x < n.v) { if (!n) return { rgb: s.rgb.slice(), a: s.a };
      const to = s.end || { rgb: n.rgb, a: n.a }, t = (x - s.v) / (n.v - s.v), l = (a, b) => Math.round(a + (b - a) * t);
      return { rgb: [0, 1, 2].map((k) => l(s.rgb[k], to.rgb[k])), a: l(s.a, to.a) }; } }
}
const load = (dir, name) => { const f = fs.readdirSync(dir).find((x) => x.replace(/^[0-9a-f]+-/, "") === name); if (!f) throw Error("missing reference " + name); return parsePal(fs.readFileSync(path.join(dir, f), "utf8")); };
/* our adjustment: lift colours too dark to see on the dark basemap (CARTO #0e0e0e) to a floor, keeping their hue */
const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
function floor(rgb, min) { const L = lum(rgb); if (L >= min) return rgb; if (L < 1) return [min, min, min].map(Math.round); const k = min / L; return rgb.map((c) => Math.min(255, Math.round(c * k))); }
const even = (rgb) => rgb.map((c) => Math.min(255, Math.round(c / 2) * 2)); // our own rounding: every channel even
/* a table from a reference: our positions, sampled colours, then a per-stop adjustment */
function derive(pal, positions, adjust = (s) => s) {
  return positions.map((p) => { const v = Array.isArray(p) ? p[0] : p, s = sample(pal, v), o = adjust({ v, rgb: s.rgb, a: s.a }, p);
    const st = [o.v, even(o.rgb), o.a]; if (o.end) st.push(even(o.end)); return st; });
}

function build(dir) {
  const R = (n) => load(dir, n), P = {};
  /* the shipped file names no third-party source (user, Nov 30: names "reflect the Predictable program"); which reference
     each table was drawn from is recorded here and in docs/threats/RADAR.md only */
  const provenance = (file, note) => ({ method: "original stops; a visual reference was consulted, values not copied" + (note ? "; " + note : "") });

  /* Reflectivity (both apps): the Z-Storm TWC look. Grey translucent weak echoes, bright green to deep green, yellow to orange,
     red to dark red, magenta to purple, white to purple. Ours: weak grey visible from 5 dBZ (the reference starts fully
     transparent); the deep greens and reds stop at a floor so they stay visible on the dark basemap; the green -> yellow change
     spread over 33-36 dBZ instead of 34-36; edges kept at 21 (grey -> green), 60 (red -> magenta) and 70 (purple -> white). */
  const br = R("BR_ZStorm_TWC.pal");
  P.REFLECTIVITY = { label: "Predictable Reflectivity", units: "dBZ", usedBy: ["threats", "predictable"], below: "transparent", ...provenance("BR_ZStorm_TWC.pal", "weak grey visible from 5 dBZ; dark greens and reds floored for the dark basemap; 33-36 dBZ transition"),
    stops: [[5, [116, 116, 116], 95], [13, [126, 126, 126], 120, [132, 132, 132]], // translucent grey (user, Nov 30: "transparent-ish grey"), held to the edge at 21
      ...derive(br, [21, 25, 29], (s) => ({ ...s, rgb: floor(s.rgb, 92), a: 255 })),
      [33, even(floor(sample(br, 33).rgb, 92)), 255], [36, even(sample(br, 36).rgb), 255], ...derive(br, [42, 49], (s) => ({ ...s, a: 255 })),
      /* each core band holds its own hue to its edge: red to dark red until 60, magenta to dark purple until 70 */
      [51, even(sample(br, 51).rgb), 255], [55, even(floor(sample(br, 55).rgb, 40)), 255, even(floor(sample(br, 59).rgb, 40))],
      [60, even(sample(br, 60).rgb), 255], [65, even(floor(sample(br, 65).rgb, 40)), 255, even(floor(sample(br, 69).rgb, 40))],
      [70, [216, 206, 242], 255] /* the reference's white core vanishes on the light basemap: a pale lilac core instead */, [80, even(sample(br, 80).rgb), 255], [95, even(floor(sample(br, 95).rgb, 40)), 255]] };

  /* Rain (Threats precipitation type; MRMS rain): the Rain TWC look, light bright green deepening to dark green, a smooth turn to
     yellow at 30-35, orange, red deepening to dark red. Ours: translucent weak rain; greens floored at luminance 70 and reds at
     40 so heavy rain doesn't vanish on the dark basemap (the reference runs to near black). No blue, purple or pink. */
  const ra = R("RA_TWC.pal");
  P.RAIN = { label: "Predictable Rain", units: "dBZ", usedBy: ["threats", "predictable"], below: "transparent", ...provenance("RA_TWC.pal", "translucent weak rain; greens and reds floored for the dark basemap"),
    stops: derive(ra, [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 70], (s) => {
      const alpha = { 5: 150, 10: 185, 15: 210, 20: 228, 25: 242 }[s.v] || 255, green = s.rgb[1] > s.rgb[0] && s.v < 35;
      return { ...s, rgb: floor(s.rgb, green ? 70 : s.v >= 45 ? 40 : 0), a: alpha }; }) };

  /* Snow: the Snow Blue look, bright cyan-blue to navy. Ours: translucent light snow; navy floored so heavy snow shows on the dark basemap. */
  const sn = R("SN_Blue.pal");
  P.SNOW = { label: "Predictable Snow", units: "dBZ", usedBy: ["threats", "predictable"], below: "transparent", ...provenance("SN_Blue.pal", "translucent light snow; navy floored for the dark basemap"),
    stops: [...derive(sn, [5, 15, 25, 35], (s) => ({ ...s, rgb: floor(s.rgb, 40), a: { 5: 170, 15: 210, 25: 235 }[s.v] || 255 })), [50, [24, 40, 188], 255]] }; // the reference's navy (0,0,137) lifted toward a visible deep blue

  /* Sleet and mix: purple (Threats convention; the reference "ZR Purple" ramp's look). Freezing rain: pink (the "IP Pink" ramp's look).
     The GR2 tables use the opposite assignment; the user kept Threats' (Nov 30). Swapping is one line here. */
  P.SLEET_MIX = { label: "Predictable Sleet and mix", units: "dBZ", usedBy: ["threats", "predictable"], below: "transparent", ...provenance("ZR_Purple.pal", "used for sleet and mix (Threats convention)"),
    stops: derive(R("ZR_Purple.pal"), [5, 25, 50], (s) => ({ ...s, a: { 5: 170, 25: 235 }[s.v] || 255 })) };
  P.FREEZING_RAIN = { label: "Predictable Freezing rain", units: "dBZ", usedBy: ["threats", "predictable"], below: "transparent", ...provenance("IP_Pink.pal", "used for freezing rain (Threats convention)"),
    stops: derive(R("IP_Pink.pal"), [5, 25, 50], (s) => ({ ...s, a: { 5: 170, 25: 235 }[s.v] || 255 })) };

  /* Predictable-only products: sampled at our own positions; Predictable reviews them on its real scans */
  const only = (name, label, units, positions, extra = {}) => { const ref = R(name); return { label: "Predictable " + label, units, usedBy: ["predictable"], below: extra.below || "transparent", ...provenance(name, extra.note),
    stops: derive(ref, positions, extra.adjust), ...(ref.rf ? { rangeFolded: even(ref.rf.map((c) => Math.round(c * 0.96))) } : {}) }; };
  const vel = [-160, -140, -120, -100, -80, -60, -58, -50, -45, -30, -15, -10, -5, 0, 5, 10, 15, 30, 45, 50, 58, 60, 70, 80, 100, 120, 140, 160];
  P.VELOCITY = only("BV_Enhanced.pal", "Base velocity", "mph", vel, { below: "first", note: "inbound negative, outbound positive" });
  P.VELOCITY.rangeFolded = [124, 44, 156]; // the reference has no range-folded colour; ours is a violet no velocity colour uses (SRV has none: its decoder drops range folding)
  P.SRV = only("SRV_Enhanced.pal", "Storm-relative velocity", "mph", vel, { below: "first" });
  P.SPECTRUM_WIDTH = { ...only("SW_Enhanced.pal", "Spectrum width", "kt", [0, 4, 8, 12, 16, 20, 26, 30, 35, 40]), interpolation: "step" };
  P.CC = only("CC_Shine.pal", "Correlation coefficient", "%", [20, 30, 45, 65, 72, 80, 85, 90, 93, 95, 96, 97.5, 99, 100, 102, 103, 104, 105], { note: "units are percent (0.97 = 97)" });
  P.ZDR = only("ZDR_Clean.pal", "Differential reflectivity", "dB", [-4, -2, 0, 0.25, 0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8]);
  P.KDP = only("KDP_Enhanced.pal", "Specific differential phase", "deg/km", [-2, -1, -0.5, 0.25, 0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 7, 10]);
  P.ECHO_TOPS = only("ET_Enhanced.pal", "Echo tops", "kft", [10, 15, 20, 25, 30, 35, 40, 45, 50, 52, 55, 57, 59, 63, 65, 66, 70]);
  P.VIL = only("VIL_Enhanced.pal", "Vertically integrated liquid", "kg/m2", [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70]);
  P.MEHS = { ...only("MEHS_Blue_Green.pal", "Maximum expected hail size", "in", [0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5]), interpolation: "step" };
  P.POSH = only("POSH_Enhanced.pal", "Probability of severe hail", "%", [20, 30, 40, 50, 60, 70, 80, 90, 100]);
  P.NROT = only("NROT_Orange_Green.pal", "Normalized rotation", "NROT", [-4, -3, -2.5, -2.25, -2, -1.5, -1.25, -1, -0.1, 0, 0.1, 1, 1.25, 1.5, 2, 2.25, 2.5, 3, 4]);
  P.PTDS = only("PTDS_Thermal.pal", "Probability of tornadic debris signature", "%", [60, 65, 70, 75, 80, 85, 90, 95, 100]);

  /* the weak end is undecided (user, Nov 30: "lighter or semi transparent green, or transparent-ish grey"): REFLECTIVITY has the
     grey; this candidate has a pale translucent green blending into the 21 dBZ green, everything above 21 dBZ identical */
  const candidates = { REFLECTIVITY_GREEN_WEAK: { ...P.REFLECTIVITY, label: "Predictable Reflectivity (green weak echoes, candidate)", method: P.REFLECTIVITY.method.replace("weak grey visible from 5 dBZ", "pale translucent green weak echoes blending into 21 dBZ"),
    stops: [[5, [150, 230, 140], 95], [13, [120, 214, 112], 125], ...P.REFLECTIVITY.stops.filter((st) => st[0] >= 21)] } };
  return { name: "Predictable radar palettes", version: 1, updated: "2026-11-30",
    format: "stops are [value, [r,g,b], alpha 0-255, optional end [r,g,b]]: the colour at value, linear to the end colour (or the next stop's colour) just before the next stop; alpha runs linearly to the next stop's alpha, except that a stop with its own end colour holds its own alpha (a deliberate edge); interpolation 'step' holds each colour flat; below the first stop transparent (or the first colour where below is 'first'); above the last stop, the last colour",
    owner: "WxMan33/forecast-ops (canonical); every product copies this file unchanged",
    reserved: { snow: "blue", sleetMix: "purple", freezingRain: "pink", note: "Threats reserves these for precipitation type and its observed-report markers" },
    exceptions: [],
    products: P,
    candidates };
}
if (require.main === module) {
  const dir = process.argv[2]; if (!dir) { console.error("usage: node tools/radar-palette-derive.js <dir with the reference .pal files>"); process.exit(2); }
  const spec = build(dir), out = path.join(__dirname, "..", "assets", "radar-palettes.json");
  fs.writeFileSync(out, JSON.stringify(spec, null, 1) + "\n"); console.log("wrote", out, Object.keys(spec.products).join(", "), "| candidates:", Object.keys(spec.candidates).join(", "));
}
module.exports = { parsePal, sample, build };
