#!/usr/bin/env node
// Colour facts: parse CSS colours, WCAG 2.2 contrast, OKLCH <-> sRGB, gamut, and the palette generator
// from rulebook 20-bootstrap (Colour algorithm). No dependencies.
//
//   node contrast.mjs ratio '<colourA>' '<colourB>'    WCAG contrast ratio of two colours (hex, rgb(), hsl(), oklch(), oklab();
//                                                      quote them: an unquoted #fff is a shell comment). Exit 1 with a usage line
//                                                      when fewer than two colours arrive or one does not parse.
//   node contrast.mjs hex '<colour>' […]               each colour as lowercase #rrggbb, one per line (alpha dropped, oklch
//                                                      clipped to sRGB); exit 1 naming any colour it cannot parse.
//   node contrast.mjs pairs <design-index.json>        token pair contrast (light + dark)
//   node contrast.mjs palette <seed> [--css]           generated scales + semantic map + gate report

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// ---------- parsing ----------

const NAMED = { white: "#ffffff", black: "#000000", transparent: "#00000000" };

/** Parse a CSS colour literal into { r, g, b, alpha } in 0..1 sRGB (unclamped for oklch out of gamut). */
export function parseColor(input) {
  if (input == null) return null;
  let s = String(input).trim().toLowerCase();
  if (NAMED[s]) s = NAMED[s];
  let m = s.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join("");
    if (h.length !== 6 && h.length !== 8) return null;
    const n = (i) => parseInt(h.slice(i, i + 2), 16) / 255;
    return { r: n(0), g: n(2), b: n(4), alpha: h.length === 8 ? n(6) : 1 };
  }
  m = s.match(/^(rgba?|hsla?|oklch|oklab)\((.*)\)$/);
  if (!m) return null;
  const fn = m[1];
  const parts = m[2].replace(/,/g, " ").replace(/\//g, " / ").split(/\s+/).filter(Boolean);
  const slash = parts.indexOf("/");
  const comps = slash >= 0 ? parts.slice(0, slash) : parts.slice(0, 3);
  let alphaStr = slash >= 0 ? parts[slash + 1] : parts[3];
  if (comps.length < 3 || comps.some((c) => c.startsWith("var("))) return null;
  const num = (v, scale = 1) => (v.endsWith("%") ? (parseFloat(v) / 100) * scale : parseFloat(v));
  const alpha = alphaStr == null ? 1 : num(alphaStr, 1);
  if (fn.startsWith("rgb")) {
    const [r, g, b] = comps.map((c) => (c.endsWith("%") ? parseFloat(c) / 100 : parseFloat(c) / 255));
    return { r, g, b, alpha };
  }
  if (fn.startsWith("hsl")) {
    const h = parseFloat(comps[0]), sat = num(comps[1], 1), l = num(comps[2], 1);
    const f = (n) => {
      const k = (n + h / 30) % 12;
      return l - sat * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return { r: f(0), g: f(8), b: f(4), alpha };
  }
  if (fn === "oklch") {
    const L = num(comps[0], 1), C = num(comps[1], 0.4), H = comps[2] === "none" ? 0 : parseFloat(comps[2]);
    return { ...oklchToRgb({ l: L, c: C, h: H }), alpha };
  }
  const L = num(comps[0], 1), a = num(comps[1], 0.4), b = num(comps[2], 0.4);
  return { ...oklabToRgb({ l: L, a, b }), alpha };
}

// ---------- conversions (Ottosson OKLab) ----------

const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

export function oklabToRgb({ l, a, b }) {
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;
  const L = l_ ** 3, M = m_ ** 3, S = s_ ** 3;
  return {
    r: fromLinear(4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S),
    g: fromLinear(-1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S),
    b: fromLinear(-0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S),
  };
}

export function oklchToRgb({ l, c, h }) {
  const rad = (h * Math.PI) / 180;
  return oklabToRgb({ l, a: c * Math.cos(rad), b: c * Math.sin(rad) });
}

export function rgbToOklch({ r, g, b }) {
  const R = toLinear(r), G = toLinear(g), B = toLinear(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const Bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.hypot(A, Bb);
  let H = (Math.atan2(Bb, A) * 180) / Math.PI;
  if (H < 0) H += 360;
  return { l: L, c: C, h: C < 1e-4 ? 0 : H };
}

export function toOklch(color) {
  const rgb = typeof color === "string" ? parseColor(color) : color;
  return rgb ? { ...rgbToOklch(rgb), alpha: rgb.alpha ?? 1 } : null;
}

const EPS = 1e-4;
export const inGamut = ({ r, g, b }) => [r, g, b].every((v) => v >= -EPS && v <= 1 + EPS);

/** Largest chroma at (L, H) that stays inside sRGB. */
export function maxChroma(l, h) {
  let lo = 0, hi = 0.4;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (inGamut(oklchToRgb({ l, c: mid, h }))) lo = mid; else hi = mid;
  }
  return lo;
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));
export function toHex(color) {
  const rgb = typeof color === "string" ? parseColor(color) : "l" in color ? oklchToRgb(color) : color;
  return "#" + [rgb.r, rgb.g, rgb.b].map((v) => Math.round(clamp01(v) * 255).toString(16).padStart(2, "0")).join("");
}

/** Any CSS colour literal → lowercase #rrggbb (alpha dropped, out-of-gamut clipped); null when it does not parse. */
export function hexOf(input) {
  const rgb = parseColor(input);
  return rgb ? toHex(rgb) : null;
}

export const fmtOklch = ({ l, c, h }) =>
  `oklch(${+l.toFixed(3)} ${+c.toFixed(3)} ${+(c < 1e-4 ? 0 : h).toFixed(2)})`;

// ---------- WCAG ----------

export function luminance(color) {
  const rgb = typeof color === "string" ? parseColor(color) : "l" in color && !("r" in color) ? oklchToRgb(color) : color;
  const [r, g, b] = [rgb.r, rgb.g, rgb.b].map((v) => toLinear(clamp01(v)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.x contrast ratio of two opaque colours (alpha ignored here: `composite` first; tokenPairs does). */
export function contrast(a, b) {
  const la = luminance(a), lb = luminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

/** `top` painted over an opaque `under` (source-over in sRGB, as browsers blend). */
export function composite(top, under) {
  const a = top.alpha ?? 1;
  if (a >= 1) return top;
  const mix = (k) => clamp01(top[k]) * a + clamp01(under[k]) * (1 - a);
  return { r: mix("r"), g: mix("g"), b: mix("b"), alpha: 1 };
}

// ---------- token pairs ----------

/** Resolve var(--x) aliases against a { "--x": value } map. */
export function resolveVar(value, vars, depth = 0) {
  if (value == null || depth > 8) return value;
  const m = String(value).trim().match(/^var\(\s*(--[\w-]+)\s*(?:,\s*(.+))?\)$/);
  if (!m) return value;
  return resolveVar(vars[m[1]] ?? m[2], vars, depth + 1);
}

/** The pairs the gate checks (rulebook 20-bootstrap step 7), filtered to tokens that exist. */
export function defaultPairs(names) {
  const has = (n) => names.has(n);
  const out = [];
  for (const n of names) {
    const fg = `${n}-foreground`;
    if (has(fg)) out.push({ fg, bg: n, min: 4.5, kind: "text" });
  }
  const push = (fg, bg, min, kind) => has(fg) && has(bg) && out.push({ fg, bg, min, kind });
  push("--foreground", "--background", 4.5, "text");
  push("--muted-foreground", "--background", 4.5, "text");
  push("--muted-foreground", "--muted", 4.5, "text");
  push("--muted-foreground", "--card", 4.5, "text");
  push("--ring", "--background", 3, "non-text");
  push("--ring", "--card", 3, "non-text");
  push("--primary", "--background", 3, "non-text");
  push("--input", "--background", 3, "report-only");
  // dedupe
  const seen = new Set();
  return out.filter((p) => (seen.has(p.fg + p.bg) ? false : seen.add(p.fg + p.bg)));
}

/**
 * Contrast for every gated token pair, per mode.
 * vars = { light: { "--x": value }, dark: { ... } } (dark falls back to light values).
 */
export function tokenPairs(vars) {
  const names = new Set([...Object.keys(vars.light ?? {}), ...Object.keys(vars.dark ?? {})]);
  const results = [];
  for (const p of defaultPairs(names)) {
    for (const mode of ["light", "dark"]) {
      if (mode === "dark" && !vars.dark) continue;
      const map = mode === "dark" ? { ...vars.light, ...vars.dark } : vars.light;
      const fg = parseColor(resolveVar(map[p.fg], map));
      let bg = parseColor(resolveVar(map[p.bg], map));
      if (!fg || !bg) continue;
      // Alpha: a translucent background sits on the page background; a translucent foreground on its background.
      // Neither may be read as opaque (oklch(1 0 0 / 15%) on a dark page is ~1.3:1, not 17:1).
      if ((bg.alpha ?? 1) < 1) {
        const page = p.bg === "--background" ? null : parseColor(resolveVar(map["--background"], map));
        if (!page || (page.alpha ?? 1) < 1) { results.push({ ...p, mode, ratio: null, pass: null, alpha: true, note: `${p.bg} is translucent and the page background is unknown: contrast not measured` }); continue; }
        bg = composite(bg, page);
      }
      const translucent = (fg.alpha ?? 1) < 1 || (parseColor(resolveVar(map[p.bg], map)).alpha ?? 1) < 1;
      const ratio = contrast(composite(fg, bg), bg);
      results.push({ ...p, mode, ratio, pass: p.kind === "report-only" ? null : ratio >= p.min, ...(translucent ? { alpha: true } : {}) });
    }
  }
  return results;
}

// ---------- palette generator (rulebook 20-bootstrap › Colour algorithm) ----------

const L_LIGHT = [0.993, 0.982, 0.962, 0.94, 0.915, 0.885, 0.84, 0.77];
const L_DARK = [0.16, 0.19, 0.23, 0.26, 0.295, 0.335, 0.39, 0.47];
const CURVE = [0.03, 0.06, 0.14, 0.22, 0.3, 0.38, 0.5, 0.7];
const STATUS = {
  destructive: { l: 0.577, c: 0.245, h: 27 },
  warning: { l: 0.84, c: 0.16, h: 84 },
  success: { l: 0.527, c: 0.154, h: 150 },
  info: { l: 0.546, c: 0.245, h: 260 },
};

const STEP_GAP = 0.02; // minimum OKLCH L between steps 10, 11 and 12
const capC = (l, c, h) => ({ l, c: Math.min(c, maxChroma(l, h)), h });

/** Move L in `dir` (+1 / -1) until contrast against `against` reaches `min`. */
function solveL(start, dir, against, min) {
  let col = capC(start.l, start.c, start.h);
  for (let i = 0; i < 200 && contrast(col, against) < min; i++) {
    const l = Math.min(1, Math.max(0, col.l + dir * 0.005));
    col = capC(l, start.c, start.h);
    if (l <= 0 || l >= 1) break;
  }
  return col;
}

/** 12-step scale for a seed {l,c,h} in a mode. Index 0 = step 1. */
export function scale(seed, mode = "light") {
  const Ls = mode === "light" ? L_LIGHT : L_DARK;
  const steps = Ls.map((l, i) => capC(l, seed.c * CURVE[i], seed.h));
  let s9 = capC(seed.l, seed.c, seed.h);
  if (mode === "dark") s9 = solveL(s9, +1, steps[0], 3);
  const dir = mode === "light" ? -1 : +1;
  const s10 = capC(s9.l + dir * 0.045, seed.c, seed.h);
  // Steps 11 and 12 start past the previous step and only move further, so 9 → 12 stays monotonic
  // (light mode: darker each step; dark mode: lighter). Solving from s9 let step 11 land lighter than step 10.
  const s11 = solveL({ l: s10.l + dir * STEP_GAP, c: Math.min(seed.c, 0.2), h: seed.h }, dir, steps[2], 4.5);
  const s12 = solveL({ l: s11.l + dir * STEP_GAP, c: Math.min(seed.c, 0.08), h: seed.h }, dir, steps[2], 11);
  return [...steps, s9, s10, s11, s12];
}

const hueDist = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

/** Step 1: pick the brand from colour usages [{ value, count, name? }]. Returns {l,c,h,value} or null (ink). */
export function findBrand(usages) {
  const buckets = new Map();
  for (const u of usages) {
    const o = toOklch(u.value);
    if (!o || o.alpha < 1 || o.l > 0.97 || o.l < 0.08 || o.c < 0.03) continue;
    const w = (u.count ?? 1) * (/primary|brand|accent/i.test(u.name ?? "") ? 3 : 1);
    const k = Math.floor(o.h / 20);
    const b = buckets.get(k) ?? { weight: 0, members: [] };
    b.weight += w;
    b.members.push({ ...o, value: u.value, count: u.count ?? 1 });
    buckets.set(k, b);
  }
  if (!buckets.size) return null;
  const heaviest = [...buckets.values()].sort((a, b) => b.weight - a.weight)[0];
  return heaviest.members.sort((a, b) => b.count - a.count)[0];
}

const WHITE = { r: 1, g: 1, b: 1 };

/** Step 5: choose a foreground for a fill and nudge the fill until it reaches 4.5:1. */
export function onColour(fill, darkInk) {
  const fgs = [WHITE, darkInk];
  const fg = fgs.sort((a, b) => contrast(fill, b) - contrast(fill, a))[0];
  const fgIsLight = luminance(fg) > luminance(fill);
  let adjusted = fill;
  for (let i = 0; i < 100 && contrast(adjusted, fg) < 4.5; i++) {
    adjusted = capC(adjusted.l + (fgIsLight ? -0.01 : 0.01), fill.c, fill.h);
  }
  return { fill: adjusted, foreground: fg, ratio: contrast(adjusted, fg), adjusted: adjusted !== fill };
}

const asCss = (c) => ("l" in c && !("r" in c) ? fmtOklch(c) : fmtOklch(rgbToOklch(c)));

/** Full generator: seed colour (string) or null for ink. Returns scales, semantic tokens and the gate. */
export function generatePalette(seedInput) {
  const seed = seedInput ? (typeof seedInput === "string" ? toOklch(seedInput) : seedInput) : null;
  if (!seed) return { ink: true, note: "No chromatic brand colour: ship the base neutral theme as is." };
  const out = { seed: fmtOklch(seed), brandHue: +seed.h.toFixed(1), modes: {} };
  const statusSeeds = {};
  for (const [name, s] of Object.entries(STATUS)) {
    let h = s.h;
    if (hueDist(h, seed.h) < 25) h = (seed.h + (((h - seed.h + 540) % 360) - 180 >= 0 ? 25 : -25) + 360) % 360;
    statusSeeds[name] = { ...s, h };
  }
  for (const mode of ["light", "dark"]) {
    const brand = scale(seed, mode);
    const neutral = scale({ l: 0.55, c: 0.02, h: seed.h }, mode);
    const status = Object.fromEntries(Object.entries(statusSeeds).map(([k, s]) => [k, scale(s, mode)]));
    const ink = neutral[11];
    const bg = mode === "light" ? WHITE : neutral[0];
    const card = mode === "light" ? WHITE : neutral[1];
    const primary = onColour(brand[8], ink);
    const ringOk = (c) => contrast(c, bg) >= 3 && contrast(c, card) >= 3;
    const ring = [brand[8], brand[9], brand[10]].find(ringOk) ?? solveL(brand[8], mode === "light" ? -1 : 1, card, 3);
    const sem = {
      "--background": bg, "--foreground": ink, "--card": card, "--card-foreground": ink,
      "--popover": card, "--popover-foreground": ink,
      "--primary": primary.fill, "--primary-foreground": primary.foreground,
      "--secondary": neutral[2], "--secondary-foreground": ink,
      "--muted": neutral[2], "--muted-foreground": neutral[10],
      "--accent": neutral[2], "--accent-foreground": ink,
      "--border": neutral[5], "--input": neutral[6], "--ring": ring, "--link": brand[10],
    };
    for (const [k, sc] of Object.entries(status)) {
      const oc = onColour(sc[8], ink);
      sem[`--${k}`] = oc.fill;
      sem[`--${k}-foreground`] = oc.foreground;
    }
    [0, 60, 150, 210, 285].forEach((d, i) =>
      (sem[`--chart-${i + 1}`] = i === 0 ? brand[8] : capC(brand[8].l, brand[8].c, (seed.h + d) % 360)));
    const css = Object.fromEntries(Object.entries(sem).map(([k, v]) => [k, asCss(v)]));
    const gate = [
      ["--foreground", "--background", 4.5], ["--foreground", "--card", 4.5],
      ["--muted-foreground", "--background", 4.5], ["--muted-foreground", "--muted", 4.5],
      ["--primary-foreground", "--primary", 4.5], ["--link", "--background", 4.5],
      ...Object.keys(STATUS).map((k) => [`--${k}-foreground`, `--${k}`, 4.5]),
      ["--ring", "--background", 3], ["--ring", "--card", 3],
    ].map(([fg, b, min]) => {
      const ratio = contrast(sem[fg], sem[b]);
      return { fg, bg: b, min, ratio, pass: ratio >= min };
    });
    gate.push({ fg: "--input", bg: "--background", min: 3, ratio: contrast(sem["--input"], bg), pass: null, note: "report only" });
    out.modes[mode] = {
      brand: brand.map(asCss), neutral: neutral.map(asCss),
      status: Object.fromEntries(Object.entries(status).map(([k, v]) => [k, v.map(asCss)])),
      semantic: css, primaryAdjusted: primary.adjusted, gate,
    };
  }
  out.allPass = ["light", "dark"].every((m) => out.modes[m].gate.every((g) => g.pass !== false));
  return out;
}

export function paletteCss(p) {
  if (p.ink) return `/* ${p.note} */\n`;
  const block = (sel, m) => {
    const lines = [];
    m.brand.forEach((v, i) => lines.push(`  --brand-${i + 1}: ${v};`));
    m.neutral.forEach((v, i) => lines.push(`  --neutral-${i + 1}: ${v};`));
    for (const [k, v] of Object.entries(m.semantic)) lines.push(`  ${k}: ${v};`);
    return `${sel} {\n${lines.join("\n")}\n}`;
  };
  return `/* Generated from seed ${p.seed} (rulebook 20-bootstrap › Colour algorithm). */\n${block(":root", p.modes.light)}\n\n${block(".dark", p.modes.dark)}\n`;
}

// ---------- CLI ----------

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [cmd, a, b] = process.argv.slice(2);
  const rest = process.argv.slice(3);
  const fail = (msg) => { console.error(msg); process.exit(1); };
  if (cmd === "ratio") {
    if (rest.length < 2) fail("usage: contrast.mjs ratio '<colourA>' '<colourB>': two colours are needed (quote them: an unquoted #fff is a shell comment)");
    const pa = parseColor(a), pb = parseColor(b);
    if (!pa || !pb) fail(`cannot parse colour: ${!pa ? a : b} (expected hex, rgb(), hsl(), oklch() or oklab())`);
    console.log(contrast(pa, pb));
  } else if (cmd === "hex") {
    if (!rest.length) fail("usage: contrast.mjs hex '<colour>' […]");
    const out = rest.map((c) => [c, hexOf(c)]);
    const bad = out.filter(([, h]) => !h).map(([c]) => c);
    if (bad.length) fail(`cannot parse colour: ${bad.join(", ")} (expected hex, rgb(), hsl(), oklch() or oklab())`);
    console.log(out.map(([, h]) => h).join("\n"));
  } else if (cmd === "palette") {
    const p = generatePalette(a);
    console.log(process.argv.includes("--css") ? paletteCss(p) : JSON.stringify(p, null, 2));
  } else if (cmd === "pairs") {
    const idx = JSON.parse(readFileSync(a, "utf8"));
    const vars = { light: {}, dark: {} };
    for (const t of idx.tokens ?? []) {
      if (!t.css) continue;
      const v = typeof t.value === "object" ? t.value : { light: t.value };
      vars.light[t.css] = v.light;
      if (v.dark != null) vars.dark[t.css] = v.dark;
    }
    console.log(JSON.stringify(tokenPairs(vars), null, 2));
  } else {
    console.error("usage: contrast.mjs ratio '<a>' '<b>' | hex '<colour>' […] | pairs <design-index.json> | palette <seed> [--css]");
    process.exit(1);
  }
}
