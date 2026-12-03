// Precomputed lookups for diff-facts (facts, not findings; the model still judges):
//   1. nearest token for each raw value on an added line (colour, spacing/size, radius, font-size, shadow, duration,
//      easing), with a distance and a verdict;
//   2. which existing component a new component or raw element re-implements (role + class Jaccard + props).
// Ported in spirit from v1 packages/graph (nearest.ts, `replaces`), no dependency on it.

import { classTokens, jaccard, roleOf, braceBlock, parseVariants, RE, TW_PALETTE, COLOR_UTIL } from "./lib.mjs";
import { parseColor, rgbToOklch, resolveVar, findBrand } from "./contrast.mjs";
import { twColor } from "./tw-palette.mjs";

/** Every threshold in one place. */
export const LOOKUP_CONFIG = {
  colour: {
    scale: "OKLab Euclidean ΔE ×100 (L in 0–100; ~2 is a just-noticeable difference)",
    exact: 0.5, // ΔE below this: same colour written raw
    nearDuplicate: 3, // ΔE below this: a near-duplicate of the token (drift)
    normalizeForMatch: 10, // component matching maps raw colours to a token class below this ΔE
  },
  easingExact: 0.01, // max control-point difference
  maxSizePx: 384, // w-/h-/max-w- values above the spacing scale are one-off layout sizes: not looked up
  provisional: { minUses: 2, max: 8 }, // no colour tokens: base-side brand + raw colours used ≥ minUses times
  component: { threshold: 0.6, weights: { role: 0.45, element: 0.15, classes: 0.3, props: 0.1 }, maxCombos: 80 },
  prompt: { maxTokenRows: 40, maxComponentRows: 12, maxLinesPerRow: 6 },
};

const SPACING_STEPS = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, ...Array.from({ length: 93 }, (_, i) => i + 4)];
const TW_DEFAULTS = {
  radius: { xs: 2, sm: 4, md: 6, lg: 8, xl: 12, "2xl": 16, "3xl": 24, "4xl": 32 },
  fontSize: { xs: 12, sm: 14, base: 16, lg: 18, xl: 20, "2xl": 24, "3xl": 30, "4xl": 36, "5xl": 48, "6xl": 60, "7xl": 72, "8xl": 96, "9xl": 128 },
  shadow: {
    "2xs": "0 1px rgb(0 0 0 / 0.05)", xs: "0 1px 2px 0 rgb(0 0 0 / 0.05)",
    sm: "0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)", md: "0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)",
    lg: "0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)", xl: "0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)",
    "2xl": "0 25px 50px -12px rgb(0 0 0 / 0.25)",
  },
  easing: { in: [0.4, 0, 1, 1], out: [0, 0, 0.2, 1], "in-out": [0.4, 0, 0.2, 1] },
};
const NAMED_EASING = { linear: [0, 0, 1, 1], ease: [0.25, 0.1, 0.25, 1], "ease-in": [0.42, 0, 1, 1], "ease-out": [0, 0, 0.58, 1], "ease-in-out": [0.42, 0, 0.58, 1] };

const r2 = (n) => Math.round(n * 100) / 100;

// ---------- value parsing ----------

export function toPx(v) {
  const m = String(v).trim().match(/^(-?\d*\.?\d+)(px|rem|em)?$/);
  if (!m) return null;
  return m[2] === "rem" || m[2] === "em" ? +m[1] * 16 : +m[1];
}
export function toMs(v) {
  const m = String(v).trim().match(/^(\d*\.?\d+)(ms|s)$/);
  return m ? (m[2] === "s" ? +m[1] * 1000 : +m[1]) : null;
}
export function toBezier(v) {
  const s = String(v).trim();
  if (NAMED_EASING[s]) return NAMED_EASING[s];
  const m = s.match(/cubic-bezier\(([^)]*)\)/);
  if (!m) return null;
  const n = m[1].split(/[\s,_]+/).filter(Boolean).map(Number);
  return n.length === 4 && n.every((x) => !Number.isNaN(x)) ? n : null;
}
/** Layers of a box-shadow as [{ px: [x, y, blur, spread], inset }]. */
export function shadowLayers(v) {
  return String(v).replace(/_/g, " ").split(/,(?![^(]*\))/).map((layer) => {
    const nums = (layer.replace(/\b(?:rgba?|hsla?|oklch|oklab)\([^)]*\)|#[0-9a-f]{3,8}|var\([^)]*\)/gi, "").match(/-?\d*\.?\d+(?:px|rem)?/g) ?? []).map(toPx);
    while (nums.length < 4) nums.push(0);
    return { px: nums.slice(0, 4), inset: /\binset\b/.test(layer) };
  });
}
export function shadowDistance(a, b) {
  const A = shadowLayers(a), B = shadowLayers(b);
  let d = Math.abs(A.length - B.length) * 8;
  for (let i = 0; i < Math.min(A.length, B.length); i++) d += A[i].px.reduce((s, x, j) => s + Math.abs(x - B[i].px[j]), 0) + (A[i].inset !== B[i].inset ? 8 : 0);
  return r2(d);
}

/** OKLab of a CSS colour literal, or null. */
export function oklab(value) {
  const rgb = parseColor(value);
  if (!rgb) return null;
  const o = rgbToOklch(rgb);
  const rad = (o.h * Math.PI) / 180;
  return { L: o.l, a: o.c * Math.cos(rad), b: o.c * Math.sin(rad), c: o.c, alpha: rgb.alpha ?? 1 };
}
/** OKLab Euclidean distance ×100. */
export const deltaE = (x, y) => r2(100 * Math.hypot(x.L - y.L, x.a - y.a, x.b - y.b));

// ---------- token pool ----------

const bareTw = (t) => (t.tailwind ?? [])[0]?.replace(/^(bg|text|border|ring|fill|stroke|rounded|shadow|ease|font)-/, "") ?? null;
const lightValue = (v) => (v && typeof v === "object" ? v.light ?? v.dark : v);

/**
 * Lookup pool from the design index. `provisional` = [{ value, count, brand? }] (no colour tokens yet).
 * Colours carry OKLab; numbers carry px / ms; Tailwind defaults fill the scales the repo does not override.
 */
export function buildPool(index, { provisional = [] } = {}) {
  const tokens = index?.tokens ?? [];
  const vars = Object.fromEntries(tokens.filter((t) => t.css).map((t) => [t.css, lightValue(t.value)]));
  const val = (t) => resolveVar(lightValue(t.value), vars);
  const tailwind = (index?.stack?.tailwind ?? "none") !== "none";
  const pool = { colors: [], spacingPx: null, radius: [], fontSize: [], shadow: [], duration: [], easing: [], provisional: false, tailwind };

  for (const t of tokens) {
    const v = val(t);
    if (t.type === "color") {
      const lab = oklab(v);
      if (lab) pool.colors.push({ name: t.css ?? t.name, cls: bareTw(t) ?? t.css?.replace(/^--(color-)?/, ""), value: String(lightValue(t.value)), lab, tier: t.tier });
    } else if (t.css === "--spacing" || /^spacing\./.test(t.name)) {
      const px = toPx(v);
      if (t.css === "--spacing" && px) pool.spacingPx = px;
    } else if (/^--radius/.test(t.css ?? "") || /^borderRadius\./.test(t.name)) {
      const px = toPx(v);
      if (px != null) pool.radius.push({ name: t.css ?? t.name, cls: t.tailwind?.[0] ?? `rounded-${(t.css ?? t.name).replace(/^--radius-?|^borderRadius\./, "") || "DEFAULT"}`, px, value: v });
    } else if (t.type === "fontSize") {
      const px = toPx(v);
      if (px != null) pool.fontSize.push({ name: t.css ?? t.name, cls: t.tailwind?.[0] ?? `text-${(t.css ?? t.name).replace(/^--text-|^fontSize\./, "")}`, px, value: v });
    } else if (t.type === "shadow") pool.shadow.push({ name: t.css ?? t.name, cls: t.tailwind?.[0] ?? null, value: v });
    else if (t.type === "duration") { const ms = toMs(v); if (ms != null) pool.duration.push({ name: t.css ?? t.name, cls: t.tailwind?.[0] ?? `duration-(${t.css})`, ms, value: v }); }
    else if (t.type === "cubicBezier") { const bz = toBezier(v); if (bz) pool.easing.push({ name: t.css ?? t.name, cls: t.tailwind?.[0] ?? null, bz, value: v }); }
  }
  if (tailwind) {
    pool.spacingPx ??= 4;
    const have = (list, cls) => list.some((x) => x.cls === cls);
    for (const [k, px] of Object.entries(TW_DEFAULTS.radius)) if (!have(pool.radius, `rounded-${k}`)) pool.radius.push({ name: `tailwind rounded-${k}`, cls: `rounded-${k}`, px, value: `${px}px`, stock: true });
    for (const [k, px] of Object.entries(TW_DEFAULTS.fontSize)) if (!have(pool.fontSize, `text-${k}`)) pool.fontSize.push({ name: `tailwind text-${k}`, cls: `text-${k}`, px, value: `${px / 16}rem`, stock: true });
    for (const [k, v] of Object.entries(TW_DEFAULTS.shadow)) if (!have(pool.shadow, `shadow-${k}`)) pool.shadow.push({ name: `tailwind shadow-${k}`, cls: `shadow-${k}`, value: v, stock: true });
    for (const [k, bz] of Object.entries(TW_DEFAULTS.easing)) if (!have(pool.easing, `ease-${k}`)) pool.easing.push({ name: `tailwind ease-${k}`, cls: `ease-${k}`, bz, value: `cubic-bezier(${bz.join(", ")})`, stock: true });
  }
  if (!pool.colors.length && provisional.length) {
    pool.provisional = true;
    for (const p of provisional) {
      const lab = oklab(p.value);
      if (lab) pool.colors.push({ name: p.brand ? "provisional:brand" : `provisional:${p.value}`, cls: `[${p.value}]`, value: p.value, lab, tier: "provisional", uses: p.count });
    }
  }
  return pool;
}

/**
 * Provisional colour tokens for a repo with none: the brand (contrast.mjs findBrand) plus raw colours used at
 * least `minUses` times, from base-side usages [{ value, count }].
 */
export function provisionalTokens(usages, cfg = LOOKUP_CONFIG.provisional) {
  const norm = new Map();
  for (const u of usages) { const k = String(u.value).toLowerCase(); norm.set(k, (norm.get(k) ?? 0) + (u.count ?? 1)); }
  const list = [...norm].map(([value, count]) => ({ value, count }));
  const brand = findBrand(list);
  const out = brand ? [{ value: brand.value, count: brand.count, brand: true }] : [];
  for (const u of list.sort((a, b) => b.count - a.count)) {
    if (out.length >= cfg.max) break;
    if (u.count < cfg.minUses || out.some((o) => o.value === u.value)) continue;
    const lab = oklab(u.value);
    if (!lab || lab.alpha < 1) continue;
    out.push(u);
  }
  return out;
}

// ---------- raw values on a line ----------

const VARIANTS = "(?:[a-z0-9-]+(?:-\\[[^\\]]*\\])?:)*";
const PALETTE_RE = new RegExp(`^(${VARIANTS})(${COLOR_UTIL})-(${TW_PALETTE})-(50|[1-9]00|950)(?:\\/(\\d+))?$`);
const CSS_PROP_UTIL = { color: "text", background: "bg", "background-color": "bg", "border-color": "border", border: "border", fill: "fill", stroke: "stroke", "outline-color": "outline", backgroundColor: "bg", borderColor: "border" };
const SIZE_KIND = (u) => (/^(p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y|space-x|space-y)$/.test(u) ? "spacing" : /^rounded/.test(u) ? "radius" : u === "text" ? "fontSize" : /^(leading|tracking)$/.test(u) ? null : "size");
const CSS_LEN = /(?<![\w-])(padding|margin|gap|row-gap|column-gap|border-radius|font-size|padding-(?:top|right|bottom|left|inline|block)|margin-(?:top|right|bottom|left|inline|block)|(?:border-(?:top|bottom)-(?:left|right)-radius))\s*:\s*([^;}{]+)/g;
const JS_LEN = /\b(padding|margin|gap|rowGap|columnGap|borderRadius|fontSize|(?:padding|margin)(?:Top|Right|Bottom|Left|Inline|Block))\s*:\s*(?:["'`]([^"'`]+)["'`]|(\d+(?:\.\d+)?)(?![\w.]))/g;
const lenKind = (prop) => (/radius/i.test(prop) ? "radius" : /font-?size/i.test(prop) ? "fontSize" : "spacing");

/** Raw design values on one line: [{ raw, kind, util?, value, prefix? }]. kind: colour | palette | spacing | size | radius | fontSize | shadow | duration | easing. */
export function rawValues(text, { css = false } = {}) {
  const out = [];
  const arb = [...text.matchAll(new RegExp(`(${VARIANTS})(${COLOR_UTIL})-\\[((?:#|rgb|hsl|oklch|oklab)[^\\]]*)\\]`, "g"))];
  for (const m of arb) out.push({ raw: m[0], kind: "colour", util: m[2], prefix: m[1], value: m[3].replace(/_/g, " ") });
  let stripped = text;
  for (const m of arb) stripped = stripped.replace(m[0], " ");
  stripped = stripped.replace(/(?:shadow|drop-shadow)-\[[^\]]*\]/g, " ");
  for (const re of [RE.hex, RE.fn]) for (const m of stripped.matchAll(re)) {
    if (/var\(/.test(m[0])) continue;
    const before = stripped.slice(0, m.index);
    const prop = before.match(/([a-zA-Z-]+)\s*:\s*["'`]?[^;:,{}]*$/)?.[1];
    out.push({ raw: m[0], kind: "colour", util: CSS_PROP_UTIL[prop] ?? null, value: m[0] });
  }
  for (const m of text.matchAll(RE.palette)) {
    const p = m[0].match(PALETTE_RE);
    if (!p) continue;
    const value = twColor(p[3], p[4]);
    if (value) out.push({ raw: m[0], kind: "palette", util: p[2], prefix: p[1], value, alpha: p[5] ? +p[5] / 100 : 1 });
  }
  for (const m of text.matchAll(RE.arbitrarySize)) {
    const p = m[0].match(/^((?:[a-z-]+:)*)([a-z-]+?)-\[(-?[\d.]+(?:px|rem|em))\]$/);
    if (!p) continue;
    const kind = SIZE_KIND(p[2]);
    if (kind) out.push({ raw: m[0], kind, util: p[2], prefix: p[1], value: p[3] });
  }
  for (const m of text.matchAll(/(?<![\w-])((?:[a-z-]+:)*)shadow-\[([^\]]+)\]/g)) if (/\d/.test(m[2])) out.push({ raw: m[0], kind: "shadow", util: "shadow", prefix: m[1], value: m[2].replace(/_/g, " ") });
  for (const m of text.matchAll(/(?<![\w-])((?:[a-z-]+:)*)duration-(\d+)\b/g)) out.push({ raw: m[0], kind: "duration", util: "duration", prefix: m[1], value: `${m[2]}ms` });
  for (const m of text.matchAll(/(?<![\w.-])(\d*\.?\d+)(ms|s)\b/g)) {
    if (m[2] === "s" && !/transition|animation|duration/i.test(text)) continue;
    if (/duration-\d/.test(text.slice(Math.max(0, m.index - 10), m.index + m[0].length))) continue;
    out.push({ raw: m[0], kind: "duration", value: m[0] });
  }
  for (const m of text.matchAll(RE.cubic)) out.push({ raw: m[0], kind: "easing", value: m[0].replace(/_/g, " ") });
  if (css || /style=|style:\s*\{|styled\.|css`/.test(text)) {
    for (const m of text.matchAll(css ? CSS_LEN : JS_LEN)) {
      const kind = lenKind(m[1]);
      const vals = m[3] != null ? [m[3]] : (m[2] ?? "").trim().split(/\s+/);
      for (const v of vals) { const px = toPx(v); if (px != null && px !== 0 && /\d/.test(v)) out.push({ raw: `${m[1]}: ${v}`, kind, value: /px|rem|em/.test(v) ? v : `${v}px` }); }
    }
    for (const m of text.matchAll(/\b(?:box-shadow|boxShadow)\s*:\s*["'`]?([^;"'`}]+)/g)) if (/\d/.test(m[1]) && !/var\(/.test(m[1]) && m[1].trim() !== "none") out.push({ raw: m[0].trim(), kind: "shadow", value: m[1].trim() });
  }
  return out;
}

// ---------- nearest ----------

const colourClass = (rv, tok) => (rv.util && tok.cls ? `${rv.prefix ?? ""}${rv.util}-${tok.cls}${rv.alpha && rv.alpha < 1 ? `/${Math.round(rv.alpha * 100)}` : ""}` : tok.tier === "provisional" ? tok.value : `var(${tok.name})`);

/** Nearest token for one raw value, or null when the pool has nothing of that kind. */
export function nearestToken(rv, pool, cfg = LOOKUP_CONFIG) {
  if (rv.kind === "colour" || rv.kind === "palette") {
    const lab = oklab(rv.value);
    if (!lab || !pool.colors.length) return null;
    if (lab.alpha < 1 && lab.c < 0.02 && (lab.L < 0.1 || lab.L > 0.95)) return { verdict: "scrim", distance: 0 };
    const ranked = pool.colors.map((t) => ({ t, d: deltaE(lab, t.lab) }))
      .sort((x, y) => x.d - y.d || (x.t.tier === "semantic" ? -1 : 0) - (y.t.tier === "semantic" ? -1 : 0) || x.t.name.length - y.t.name.length);
    const best = ranked[0];
    const same = ranked.filter((x) => x.t !== best.t && deltaE(x.t.lab, best.t.lab) < cfg.colour.exact).map((x) => x.t.name).slice(0, 3);
    const verdict = best.d < cfg.colour.exact ? "exact" : best.d < cfg.colour.nearDuplicate ? "near-duplicate" : "off-palette";
    return { nearestToken: best.t.name, tokenValue: best.t.value, distance: best.d, unit: "ΔE", verdict, use: colourClass(rv, best.t), ...(same.length ? { aliases: same } : {}), ...(best.t.uses ? { uses: best.t.uses } : {}), ...(pool.provisional ? { provisional: true } : {}) };
  }
  if (rv.kind === "spacing" || rv.kind === "size") {
    const px = toPx(rv.value);
    if (px == null || !pool.spacingPx) return null;
    if (rv.kind === "size" && Math.abs(px) > cfg.maxSizePx) return null;
    const ranked = SPACING_STEPS.map((s) => ({ s, d: r2(Math.abs(s * pool.spacingPx - Math.abs(px))) })).sort((a, b) => a.d - b.d || a.s - b.s);
    const best = ranked[0];
    const tie = ranked[1] && ranked[1].d === best.d ? ranked[1] : null;
    const cls = (s) => (rv.util ? `${rv.prefix ?? ""}${px < 0 ? "-" : ""}${rv.util}-${s}` : `calc(var(--spacing) * ${s})`);
    return { nearestToken: `--spacing × ${best.s}`, tokenValue: `${r2(best.s * pool.spacingPx)}px`, distance: best.d, unit: "px", verdict: best.d === 0 ? "exact" : "off-scale", use: cls(best.s), ...(tie ? { alternative: cls(tie.s) } : {}) };
  }
  if (rv.kind === "radius" || rv.kind === "fontSize") {
    const px = toPx(rv.value);
    const list = rv.kind === "radius" ? pool.radius : pool.fontSize;
    if (px == null || !list.length) return null;
    const ranked = list.map((t) => ({ t, d: r2(Math.abs(t.px - px)) })).sort((a, b) => a.d - b.d || (a.t.stock ? 1 : 0) - (b.t.stock ? 1 : 0));
    const best = ranked[0];
    const tie = ranked[1] && ranked[1].d === best.d ? ranked[1].t.cls : null;
    return { nearestToken: best.t.name, tokenValue: best.t.value, distance: best.d, unit: "px", verdict: best.d === 0 ? "exact" : "off-scale", use: `${rv.prefix ?? ""}${best.t.cls}`, ...(tie ? { alternative: tie } : {}), ...(best.t.stock ? { stock: true } : {}) };
  }
  if (rv.kind === "duration") {
    const ms = toMs(rv.value);
    if (ms == null || !pool.duration.length) return null;
    const best = pool.duration.map((t) => ({ t, d: Math.abs(t.ms - ms) })).sort((a, b) => a.d - b.d)[0];
    return { nearestToken: best.t.name, tokenValue: best.t.value, distance: best.d, unit: "ms", verdict: best.d === 0 ? "exact" : "off-scale", use: `${rv.prefix ?? ""}${best.t.cls}` };
  }
  if (rv.kind === "easing") {
    const bz = toBezier(rv.value);
    if (!bz || !pool.easing.length) return null;
    const best = pool.easing.map((t) => ({ t, d: r2(Math.max(...bz.map((x, i) => Math.abs(x - t.bz[i])))) })).sort((a, b) => a.d - b.d || (a.t.stock ? 1 : 0) - (b.t.stock ? 1 : 0))[0];
    return { nearestToken: best.t.name, tokenValue: best.t.value, distance: best.d, unit: "bezier", verdict: best.d < LOOKUP_CONFIG.easingExact ? "exact" : "off-scale", use: best.t.cls ?? `var(${best.t.name})`, ...(best.t.stock ? { stock: true } : {}) };
  }
  if (rv.kind === "shadow") {
    if (!pool.shadow.length) return null;
    const best = pool.shadow.map((t) => ({ t, d: shadowDistance(rv.value, t.value) })).sort((a, b) => a.d - b.d || (a.t.stock ? 1 : 0) - (b.t.stock ? 1 : 0))[0];
    return { nearestToken: best.t.name, tokenValue: best.t.value, distance: best.d, unit: "px", verdict: best.d === 0 ? "exact" : "off-scale", use: `${rv.prefix ?? ""}${best.t.cls ?? `var(${best.t.name})`}`, ...(best.t.stock ? { stock: true } : {}) };
  }
  return null;
}

/** Which raw values are worth a lookup: palette classes only when the repo has its own colour tokens (or they hit a provisional one). */
export function tokenLookups(text, pool, { css = false } = {}) {
  const out = [];
  for (const rv of rawValues(text, { css })) {
    const n = nearestToken(rv, pool);
    if (!n || n.verdict === "scrim") continue;
    if (rv.kind === "palette" && pool.provisional && n.verdict === "off-palette") continue;
    if (rv.kind === "palette" && !pool.colors.length) continue;
    out.push({ raw: rv.raw, kind: rv.kind === "palette" ? "palette-class" : rv.kind, ...n });
  }
  return out;
}

// ---------- components ----------

const INTERACTIVE = { button: "button", input: "input", select: "select", textarea: "textarea", a: "a", Link: "a", dialog: "dialog", table: "table" };
const ELEMENT_ROLE = { button: "button", input: "input", select: "select", textarea: "textarea", dialog: "dialog", table: "table" };

/** Native interactive elements a component body renders (v1 `replaces`), incl. `const Comp = asChild ? Slot : "button"`. */
export function replacesOf(src) {
  const tags = [];
  const vars = new Map();
  for (const m of src.matchAll(/const\s+(\w+)\s*=\s*[^;\n]*?["'](button|input|select|textarea|a|dialog|table)["']/g)) vars.set(m[1], m[2]);
  for (const m of src.matchAll(/<([A-Za-z][\w.]*)\b/g)) {
    const el = INTERACTIVE[m[1]] ?? (vars.has(m[1]) ? INTERACTIVE[vars.get(m[1])] : undefined);
    if (el) tags.push(el);
  }
  return [...new Set(tags)];
}

/** Role from markup when the name says nothing: ARIA role, overlay signature, single native element. */
export function roleFromMarkup(src) {
  const aria = src.match(/\brole=["'](dialog|alertdialog|tablist|progressbar|switch|checkbox|alert|status|menu|listbox|combobox)["']/)?.[1];
  if (aria) return { dialog: "dialog", alertdialog: "dialog", tablist: "tabs", progressbar: "progress", switch: "switch", checkbox: "checkbox", alert: "alert", status: "toast", menu: "popover", listbox: "select", combobox: "select" }[aria];
  if (/aria-modal|\bfixed\b[^"'`]*\binset-0\b/.test(src)) return "dialog";
  const r = replacesOf(src).filter((t) => t !== "a");
  return r.length === 1 ? ELEMENT_ROLE[r[0]] ?? null : null;
}

/** Variant value → class tokens, from cva/tv tables or plain `{ primary: "…", outline: "…" }` maps / ternaries. */
export function variantClasses(src, variants) {
  const out = {};
  for (const [axis, values] of Object.entries(variants ?? {})) {
    out[axis] = {};
    for (const v of values) {
      const esc = v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`(?:["']?\\b${esc}\\b["']?\\s*:\\s*(?:"([^"]*)"|'([^']*)'|\`([^\`]*)\`|\\[([^\\]]*)\\])|===?\\s*["']${esc}["']\\s*\\?\\s*(?:"([^"]*)"|'([^']*)'|\`([^\`]*)\`))`, "g");
      const set = new Set();
      for (const m of src.matchAll(re)) for (const t of (m.slice(1).find((x) => x != null) ?? "").replace(/["',]/g, " ").split(/\s+/)) if (t && !t.includes("${")) set.add(t);
      if (set.size) out[axis][v] = set;
    }
    if (!Object.keys(out[axis]).length) delete out[axis];
  }
  return out;
}

/** Canonical class for matching: raw colours → the nearest token's class (loose ΔE), exact spacing → the step class. */
export function normalizeClass(cls, pool, cfg = LOOKUP_CONFIG) {
  const rv = rawValues(cls)[0];
  if (!rv || rv.raw !== cls) return cls;
  const n = nearestToken(rv, pool, cfg);
  if (!n) return cls;
  if ((rv.kind === "colour" || rv.kind === "palette") && n.distance < cfg.colour.normalizeForMatch) return n.use;
  if (n.verdict === "exact" && n.use) return n.use;
  return cls;
}
const normSet = (set, pool) => new Set([...set].map((c) => normalizeClass(c, pool)));

/** Index component → matching profile (classes from its source, variants with their classes, natives it renders). */
export function componentProfile(c, src, pool) {
  const all = normSet(classTokens(src), pool);
  const variants = parseVariants(src).reduce((a, v) => Object.assign(a, v.variants), {});
  const vmap = variantClasses(src, Object.keys(variants).length ? variants : c.variants);
  for (const axis of Object.keys(vmap)) for (const v of Object.keys(vmap[axis])) vmap[axis][v] = normSet(vmap[axis][v], pool);
  const variantTokens = new Set(Object.values(vmap).flatMap((m) => Object.values(m).flatMap((s) => [...s])));
  const base = new Set([...all].filter((t) => !variantTokens.has(t)));
  const exportNames = [...src.matchAll(/export\s+(?:default\s+)?(?:function|const|class)\s+([A-Z]\w*)/g)].map((m) => m[1]);
  for (const m of src.matchAll(/export\s*\{([^}]+)\}/g)) exportNames.push(...m[1].split(",").map((s) => s.trim().split(/\s+as\s+/).pop()).filter((n) => /^[A-Z]/.test(n)));
  const props = new Set([...Object.keys(c.variants ?? {}), ...((src.match(/\(\s*\{([^}]*)\}/)?.[1] ?? "").split(",").map((s) => s.trim().split(/[\s=:]/)[0].replace(/^\.\.\./, "")).filter(Boolean))]);
  return { c, all, base, vmap, replaces: replacesOf(src), exportNames: exportNames.length ? exportNames : [c.name], props };
}

/** Best class Jaccard of `cls` against a profile: base ∪ one value per variant axis. Returns { j, guess }. */
export function bestVariant(cls, prof, cfg = LOOKUP_CONFIG) {
  const axes = Object.entries(prof.vmap);
  if (!axes.length) return { j: jaccard(cls, prof.all) };
  let combos = [{ set: new Set(prof.base), pick: {} }];
  for (const [axis, values] of axes) {
    const next = [];
    for (const cmb of combos) for (const [v, s] of Object.entries(values)) next.push({ set: new Set([...cmb.set, ...s]), pick: { ...cmb.pick, [axis]: v } });
    combos = next.slice(0, cfg.component.maxCombos);
  }
  let best = { j: jaccard(cls, prof.all) };
  for (const cmb of combos) { const j = jaccard(cls, cmb.set); if (j > best.j || (j === best.j && !best.guess && j > 0)) best = { j, guess: Object.entries(cmb.pick).map(([k, v]) => `${k}="${v}"`).join(" ") }; }
  return best;
}

/**
 * Score a candidate { path, pool, role, classes, replaces, props, composes } against index profiles.
 * Same role: score = w.role + w.element·[renders the same native element] + w.classes·Jaccard + w.props·prop overlap.
 * No role match: score = class Jaccard alone (a copied class signature). Candidates that render the component skip it.
 */
export function matchComponent(cand, profiles, cfg = LOOKUP_CONFIG) {
  const w = cfg.component.weights;
  const cls = normSet(cand.classes, cand.pool);
  let best = null;
  for (const p of profiles) {
    if (p.c.path === cand.path) continue;
    if (cand.composes?.some((n) => p.exportNames.includes(n))) continue;
    const role = cand.role && cand.role === p.c.role ? 1 : 0;
    const element = cand.replaces?.some((t) => p.replaces.includes(t)) ? 1 : 0;
    const { j, guess } = bestVariant(cls, p, cfg);
    const props = cand.props?.length ? cand.props.filter((x) => p.props.has(x)).length / cand.props.length : 0;
    const score = role ? r2(w.role + w.element * element + w.classes * j + w.props * props) : r2(j);
    const rank = { primitive: 0, composition: 1, feature: 2 }[p.c.layer] ?? 3;
    if (!best || score > best.score || (score === best.score && rank < best.rank)) best = { p, score, role, element, j, guess, props, rank };
  }
  if (!best || best.score < cfg.component.threshold) return null;
  const why = [best.role ? `same role (${cand.role})` : null, best.element ? `both render <${cand.replaces.find((t) => best.p.replaces.includes(t))}>` : null,
    `class Jaccard ${r2(best.j)}${best.guess ? ` vs ${best.guess}` : ""}`, best.props ? `props overlap ${r2(best.props)}` : null].filter(Boolean);
  return { matchesComponent: `${best.p.exportNames[0]} (${best.p.c.path}${best.p.c.layer ? `, ${best.p.c.layer}` : ""})`, ...(best.guess && best.j > 0 ? { variantGuess: best.guess } : {}), score: best.score, reason: why.join("; ") };
}

/** Body of the component declared at `line` (1-based) in `src`: up to the next top-level declaration. */
export function declarationSlice(src, line) {
  const lines = src.split("\n");
  let end = lines.length;
  for (let i = line; i < lines.length; i++) if (/^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|const|let|class|type|interface)\s+\w/.test(lines[i])) { end = i; break; }
  return lines.slice(line - 1, end).join("\n");
}

/** Opening tag starting at `line` with tag `tag` (spans lines until the closing `>` at brace depth 0). */
export function openingTag(src, line, tag) {
  const lines = src.split("\n");
  const start = lines.slice(0, line - 1).join("\n").length + (line > 1 ? 1 : 0);
  const at = src.indexOf(`<${tag}`, start);
  if (at < 0) return lines[line - 1] ?? "";
  let depth = 0, q = null;
  for (let i = at; i < Math.min(src.length, at + 4000); i++) {
    const ch = src[i];
    if (q) { if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'" || ch === "`") { q = ch; continue; }
    if (ch === "{") depth++; else if (ch === "}") depth--;
    else if (ch === ">" && depth === 0) return src.slice(at, i + 1);
  }
  return src.slice(at, at + 400);
}

export function propsOf(slice) {
  const m = slice.match(/\(\s*\{([^}]*)\}/);
  return m ? m[1].split(",").map((s) => s.trim().split(/[\s=:]/)[0].replace(/^\.\.\./, "")).filter((x) => /^[a-z]\w*$/.test(x)) : [];
}
