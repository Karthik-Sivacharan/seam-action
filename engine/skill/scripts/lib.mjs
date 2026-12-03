// Shared fact helpers for index.mjs and diff-facts.mjs. Regexes and file walking only; no judgement.

import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative, sep } from "node:path";

export const SKIP_DIRS = new Set(["node_modules", ".git", ".next", "dist", "build", "out", ".seam", ".turbo", "coverage", ".vercel", "storybook-static"]);
export const UI_EXT = /\.(tsx|jsx|ts|js|mjs|css|scss|html|vue|svelte|astro|mdx)$/;
export const MARKUP_EXT = /\.(tsx|jsx|vue|svelte|astro|html|mdx)$/;

export function walk(root, dir = root, out = []) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name.startsWith(".") && e.name !== ".storybook") { if (e.isDirectory()) continue; }
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(root, p, out); }
    else if (e.isFile()) out.push(relative(root, p).split(sep).join("/"));
  }
  return out;
}

export const read = (p) => { try { return readFileSync(p, "utf8"); } catch { return ""; } };
export const readJson = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };
export const exists = (p) => existsSync(p);
export const size = (p) => { try { return statSync(p).size; } catch { return 0; } };

/** Rulebook P-7 heuristic. DESIGN.md seam.surfaces wins when present (the model applies that). */
export function surfaceOf(path) {
  if (/(\.test\.|\.spec\.|\.stories\.|__tests__|\/fixtures?\/|\/emails?\/|^scripts\/|\.d\.ts$)/.test(path)) return "other";
  if (/(\(marketing\)|\/marketing\/|\/landing\/|\/pricing\/|\/blog\/|^marketing\/|^landing\/)/.test(path)) return "marketing";
  return "product";
}

export const isTestish = (p) => surfaceOf(p) === "other";

/** Rulebook P-1, the one definition diff-facts and lint-facts share: an added line is introduced when its trimmed text
 * is not blank, was not already in the file on base (`baseLines`), and was not removed elsewhere in the diff (moved). */
export const isIntroduced = (text, baseLines, allRemoved) => {
  const t = String(text ?? "").trim();
  return !!t && !baseLines.has(t) && !allRemoved.has(t);
};

/** A path as git prints it in diff headers and --name-status: C-quoted when it has unusual characters
 * (`"\303\251.tsx"`), and followed by a tab in `---` / `+++` headers when it has a space. Returns the plain path. */
export function gitPath(raw) {
  const s = String(raw ?? "").replace(/\t$/, "");
  if (!(s.length >= 2 && s.startsWith('"') && s.endsWith('"'))) return s;
  const bytes = [];
  const esc = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, "\\": 92 };
  const body = s.slice(1, -1);
  for (let i = 0; i < body.length; i++) {
    if (body[i] !== "\\") { bytes.push(...Buffer.from(body[i])); continue; }
    const oct = body.slice(i + 1, i + 4);
    if (/^[0-7]{3}$/.test(oct)) { bytes.push(parseInt(oct, 8)); i += 3; continue; }
    bytes.push(esc[body[i + 1]] ?? body.charCodeAt(i + 1)); i++;
  }
  return Buffer.from(bytes).toString("utf8");
}

/** `git diff --name-status` output → [{ status, paths: [path] or [from, to] }], paths unquoted. */
export const parseNameStatus = (text) => String(text ?? "").split("\n").filter(Boolean).map((row) => {
  const [status, ...paths] = row.split("\t");
  return { status, paths: paths.map(gitPath) };
});

// --- colour + value literals ---------------------------------------------------------------------------------

export const TW_PALETTE = "slate|gray|grey|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
export const COLOR_UTIL = "bg|text|border|ring|from|to|via|fill|stroke|outline|divide|placeholder|decoration|shadow|accent|caret|border-[trblxy]";
export const RE = {
  hex: /(?<![\w&-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g,
  fn: /\b(?:rgba?|hsla?|oklch|oklab)\([^)]*\)/g,
  arbitraryColor: new RegExp(`\\b(?:${COLOR_UTIL})-\\[(?:#|rgb|hsl|oklch)[^\\]]*\\]`, "g"),
  palette: new RegExp(`(?<![\\w-])(?:[a-z-]+:)*(?:${COLOR_UTIL})-(?:${TW_PALETTE})-(?:50|[1-9]00|950)(?:\\/\\d+)?\\b`, "g"),
  arbitrarySize: /(?<![\w-])(?:[a-z-]+:)*(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y|space-x|space-y|w|h|min-w|min-h|max-w|max-h|size|text|rounded(?:-[trbl]{1,2})?|leading|tracking|top|left|right|bottom|inset)-\[-?\d*\.?\d+(?:px|rem|em)\]/g,
  zArbitrary: /(?<![\w-])z-\[\d+\]|z-index:\s*\d{3,}/g,
  duration: /(?<![\w-])duration-(\d+)\b|(?<![\w.])(\d{3,4})ms\b/g,
  cubic: /cubic-bezier\([^)]*\)/g,
  transitionAll: /\btransition-all\b|transition(?:-property)?:\s*all\b/g,
  easeIn: /(?<![\w-])ease-in(?!-out)\b|easeIn\b(?!Out)/g,
  scaleZero: /\bscale-0(?![.\d])\b|scale\(\s*0\s*\)|scale:\s*0(?![.\d])/g, // not scale: 0.9 (MO-5 is about appearing from nothing)
  outlineNone: /\b(?:focus:)?outline-none\b|outline:\s*none/g,
  hScreen: /\bh-screen\b|100vh/g,
};

const SCRIM = /^(?:bg|from|to|via)-(?:black|white)\/\d+$/;

/** Colour + value facts found on one line of source. */
export function lineFacts(text) {
  const facts = [];
  const add = (kind, value) => facts.push({ kind, value });
  for (const m of text.matchAll(RE.arbitraryColor)) add("raw-colour", m[0]);
  const stripped = text.replace(RE.arbitraryColor, "");
  for (const m of stripped.matchAll(RE.hex)) add("raw-colour", m[0]);
  for (const m of stripped.matchAll(RE.fn)) if (!/var\(/.test(m[0])) add("raw-colour", m[0]);
  for (const m of text.matchAll(RE.palette)) if (!SCRIM.test(m[0])) add("palette-class", m[0]);
  for (const m of text.matchAll(RE.arbitrarySize)) add("arbitrary-value", m[0]);
  for (const m of text.matchAll(RE.zArbitrary)) add("z-index", m[0]);
  for (const m of text.matchAll(RE.duration)) { const ms = +(m[1] ?? m[2]); if (ms > 0) add("duration", `${m[0]}${ms > 300 ? " (>300ms)" : ""}`); }
  for (const m of text.matchAll(RE.cubic)) add("easing-literal", m[0]);
  for (const m of text.matchAll(RE.transitionAll)) add("transition-all", m[0]);
  for (const m of text.matchAll(RE.easeIn)) add("ease-in", m[0]);
  for (const m of text.matchAll(RE.scaleZero)) add("scale-0", m[0]);
  for (const m of text.matchAll(RE.outlineNone)) if (!/focus-visible:(?:ring|outline)/.test(text)) add("outline-none-without-focus-visible-on-line", m[0]);
  for (const m of text.matchAll(RE.hScreen)) add("100vh", m[0]);
  return facts;
}

export const RAW_ELEMENTS = ["button", "input", "select", "textarea", "a", "img", "dialog", "table"];

/** Role guess from a component name or file name (rulebook B-7). */
export function roleOf(name) {
  const n = name.toLowerCase().replace(/[-_]/g, "");
  const roles = [
    ["button", /(button|btn|cta)/], ["icon-button", /iconbutton/], ["input", /(input|textfield|field)$/],
    ["select", /(select|dropdown|picker)/], ["textarea", /textarea/], ["checkbox", /checkbox/], ["toggle", /toggle(button|group)?$/], ["switch", /(switch|toggle)/],
    ["dialog", /(dialog|modal|sheet|drawer)/], ["popover", /(popover|menu|tooltip)/], ["toast", /(toast|snackbar|notification)/],
    ["alert", /(alert|banner|callout)/], ["card", /card/], ["badge", /(badge|chip|pill|tag)$/], ["avatar", /avatar/],
    ["table", /(table|datagrid|grid)$/], ["list", /list$/], ["tabs", /tabs?$/], ["empty-state", /(empty|zerostate|blankslate)/],
    ["skeleton", /(skeleton|shimmer|placeholder)/], ["spinner", /(spinner|loader|loading)/], ["progress", /progress/],
    ["nav", /(nav|navbar|sidebar|header|menu)/], ["footer", /footer/], ["form", /form$/], ["label", /label$/],
  ];
  if (/iconbutton/.test(n)) return "icon-button";
  for (const [role, re] of roles) if (re.test(n)) return role;
  return null;
}

export function classTokens(src) {
  const out = new Set();
  for (const m of src.matchAll(/class(?:Name)?\s*=\s*(?:"([^"]*)"|'([^']*)'|\{`([^`]*)`\})|["'`]([a-z0-9:[\]/#.%()-]+(?:\s+[a-z0-9:[\]/#.%()-]+){2,})["'`]/g)) {
    for (const t of (m[1] ?? m[2] ?? m[3] ?? m[4] ?? "").split(/\s+/)) if (t && !t.includes("${")) out.add(t);
  }
  return out;
}

export const jaccard = (a, b) => {
  if (!a.size || !b.size) return 0;
  let i = 0;
  for (const x of a) if (b.has(x)) i++;
  return Math.round((i / (a.size + b.size - i)) * 100) / 100;
};

/** First JSX element a component returns, e.g. "button" or "Link". */
export function rootElement(src) {
  const m = src.match(/return\s*\(?\s*<([A-Za-z][\w.]*)/);
  return m ? m[1] : null;
}

/** Matching-brace slice starting at the `{` at index i. */
export function braceBlock(src, i) {
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}" && --depth === 0) return src.slice(i, j + 1);
  }
  return src.slice(i);
}

/** Top-level keys of an object literal `{ a: …, "b-c": … }`. */
export function topKeys(block) {
  const keys = [];
  let depth = 0, str = null;
  for (let j = 0; j < block.length; j++) {
    const ch = block[j];
    if (str) { if (ch === str && block[j - 1] !== "\\") str = null; continue; }
    if (ch === '"' || ch === "'" || ch === "`") { if (depth === 1) {
      const rest = block.slice(j).match(/^(["'])([^"']+)\1\s*:/);
      if (rest) { keys.push(rest[2]); j += rest[0].length - 1; continue; }
    } str = ch; continue; }
    if (ch === "{" || ch === "[" || ch === "(") depth++;
    else if (ch === "}" || ch === "]" || ch === ")") depth--;
    else if (depth === 1) {
      const rest = block.slice(j).match(/^([A-Za-z_$][\w$-]*)\s*:/);
      if (rest && /[{,\s]/.test(block[j - 1])) { keys.push(rest[1]); j += rest[0].length - 1; }
    }
  }
  return keys;
}

/** cva()/tv() variant axes -> values. Returns [] list of { exportName?, variants }. */
export function parseVariants(src) {
  const out = [];
  for (const m of src.matchAll(/(?:const\s+(\w+)\s*=\s*)?\b(?:cva|tv)\s*\(/g)) {
    const at = src.indexOf("variants", m.index);
    if (at < 0) continue;
    const open = src.indexOf("{", at);
    if (open < 0) continue;
    const block = braceBlock(src, open);
    const variants = {};
    for (const axis of topKeys(block)) {
      const ai = block.search(new RegExp(`(?:^|[\\s{,])["']?${axis}["']?\\s*:\\s*\\{`));
      if (ai < 0) continue;
      const ob = block.indexOf("{", ai + 1);
      variants[axis] = topKeys(braceBlock(block, ob));
    }
    out.push({ name: m[1], variants });
  }
  return out;
}

export function statesIn(src) {
  const s = new Set();
  if (/\bhover:/.test(src)) s.add("hover");
  if (/focus-visible:|:focus-visible/.test(src)) s.add("focus-visible");
  if (/\bactive:|:active\b/.test(src)) s.add("active");
  if (/disabled:|\bdisabled\b/.test(src)) s.add("disabled");
  if (/\bloading\b|aria-busy|isLoading|pending/.test(src)) s.add("loading");
  if (/aria-invalid|invalid:|\berror\b/.test(src)) s.add("invalid");
  if (/data-\[state=open\]|data-state|\bopen\b/.test(src)) s.add("open");
  if (/aria-selected|data-\[state=active\]|selected/.test(src)) s.add("selected");
  // A read-only UI state: the Tailwind variant, JSX readOnly, aria-readonly, or readonly on an HTML tag. Never the
  // TypeScript `readonly` modifier (`{ readonly persist?: boolean }`).
  if (/read-only|\breadOnly\b|aria-readonly|<[a-z][\w-]*\b[^<>]*\sreadonly\b/.test(src)) s.add("read-only");
  return [...s];
}

/** Required states per role (rulebook 30-review › States, condensed for hints). */
export const REQUIRED_STATES = {
  button: ["hover", "focus-visible", "active", "disabled", "loading"],
  "icon-button": ["hover", "focus-visible", "disabled"],
  input: ["focus-visible", "disabled", "invalid"],
  select: ["focus-visible", "disabled", "invalid"],
  textarea: ["focus-visible", "disabled", "invalid"],
  checkbox: ["focus-visible", "disabled"],
  switch: ["focus-visible", "disabled"],
  toggle: ["hover", "focus-visible", "active", "disabled"], // pressed/unpressed via aria-pressed; no loading
  dialog: ["open", "focus-visible"],
  tabs: ["focus-visible", "selected"],
};
