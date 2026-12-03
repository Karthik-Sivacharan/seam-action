// Builder guidance: the "Seam design system" section for AGENTS.md / CLAUDE.md, written by onboarding.
// Deterministic: built from design-index.json plus the onboarding proposal (new tokens file, canonical components),
// so it names the repo's real components and token file. Coding agents read it before they write UI.
//
//   builderGuide({ index, files, consolidation, source, designMd })  → markdown section (between seam markers);
//     `source(path)` reads a repo file (optional): duplicates whose source composes the system component are dropped
//   upsertSection(text, section)                              → text with the section appended or replaced
//   agentFileUpdates(read, section)                           → [{ path, content, action }] for AGENTS.md / CLAUDE.md
//
//   CLI: node agents-md.mjs <repo>   → prints the section from <repo>/.seam/design-index.json and .seam/proposal/

import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { walk, read, readJson, exists } from "./lib.mjs";
import { buildIndex } from "./index.mjs";
import { lintCommand, packageManager } from "./lint-detect.mjs";

export const START = "<!-- seam:design-system:start -->";
export const END = "<!-- seam:design-system:end -->";
const ALL_STATES = "hover, focus-visible, active, disabled, loading, empty, error";
const SEMANTIC_HINTS = ["--primary", "--background", "--foreground", "--muted-foreground", "--border", "--destructive", "--ring", "--radius", "--accent", "--muted", "--card"];

const uniq = (xs) => [...new Set(xs.filter(Boolean))];
const tick = (s) => "`" + s + "`";

/** "components/ui/button.tsx <Button>" → { name: "Button", path: "components/ui/button.tsx" } */
export function parseCanonical(s) {
  const str = String(s ?? "");
  const path = str.match(/[\w@./-]+\.(?:tsx|jsx|ts|js|vue|svelte|astro)\b/)?.[0];
  const name = str.match(/<\s*([A-Z][\w.]*)/)?.[1] ?? (path ? path.split("/").pop().replace(/\.\w+$/, "").replace(/(^|[-_])(\w)/g, (_, __, c) => c.toUpperCase()) : null);
  return name ? { name, path } : null;
}

function variantText(variants) {
  const axes = Object.entries(variants ?? {}).filter(([, vs]) => vs?.length && !(vs.length === 2 && vs.includes("true")));
  return axes.length ? ` (${axes.slice(0, 2).map(([k, vs]) => `${k}: ${vs.slice(0, 6).join("/")}`).join("; ")})` : "";
}

/**
 * The system's primitives: indexed ui components, plus the proposal's canonical components (ui files in `files`).
 * A canonical file in the proposal wins over a same-named component outside the ui path (a hand-rolled
 * components/Button.tsx does not hide the new components/ui/button.tsx). A consolidation canonical is listed only
 * when its file is in the proposal or already indexed under the ui path: "not in PR 1" stays out of the guide.
 */
export function systemComponents({ index, consolidation = [], files = [] }) {
  const uiPath = index?.stack?.uiPath;
  const indexed = (index?.components ?? []).filter((c) => c.layer === "primitive" || (uiPath && c.path.startsWith(uiPath + "/")));
  const out = indexed.map((c) => ({ name: c.name, path: c.path, variants: c.variants, usages: c.usages ?? 0, proposed: false, ...(c.asChild ? { asChild: true } : {}) }));
  if (!out.length && !consolidation.length) {
    // No system yet: the components the app already shares (2+ usages) are still better than a new one.
    for (const c of index?.components ?? []) if ((c.usages ?? 0) >= 2) out.push({ name: c.name, path: c.path, variants: c.variants, usages: c.usages, shared: true });
  }
  const isUiFile = (p) => /\.(tsx|jsx|vue|svelte)$/.test(p) && (uiPath ? p.startsWith(uiPath + "/") : /\/ui\/[^/]+$/.test(p));
  const canonicalFiles = files.filter((f) => isUiFile(f.path)).map((f) => ({ ...parseCanonical(f.path), path: f.path, asChild: exposesAsChild(f.content) }));
  const variantsFor = (c) => consolidation.find((k) => { const pc = parseCanonical(k.canonical); return pc && (pc.path === c.path || (!pc.path && pc.name === c.name)); })?.variants;
  for (const c of canonicalFiles) {
    if (!c.name || out.some((o) => o.name === c.name && !o.shared)) continue; // already a system component
    const shared = out.findIndex((o) => o.name === c.name && o.shared);
    if (shared >= 0) out.splice(shared, 1); // the canonical replaces the hand-rolled one it supersedes
    out.push({ name: c.name, path: c.path, variants: variantsFor(c), usages: 0, proposed: true, ...(c.asChild ? { asChild: true } : {}) });
  }
  return out;
}

/** Source exposes an `asChild` prop (or imports Radix Slot, which exists for that). */
export const exposesAsChild = (src) => /\basChild\b/.test(src ?? "") || /from\s+["']@radix-ui\/react-slot["']/.test(src ?? "");

/** `asChild` is guidance only when at least one system component actually has the prop. */
export const hasAsChild = (comps) => comps.some((c) => c.asChild && !c.shared);

/** `src` (a component's source) imports or renders the system component `sys` ({ name, path }): composition, not a duplicate. */
export function composes(src, sys) {
  if (!src || !sys) return false;
  const stem = sys.path.replace(/\.\w+$/, "");
  const file = stem.split("/").pop();
  if (src.includes(stem.split("/").slice(-2).join("/")) || src.includes(`/${file}"`) || src.includes(`/${file}'`)) return true;
  return new RegExp(`<${sys.name}\\b`).test(src);
}

/** The tokens file agents should use: where the index's tokens live, plus the proposal's new tokens file. */
export function tokenFiles({ index, files = [] }) {
  const counts = new Map();
  for (const t of index?.tokens ?? []) {
    const p = t.source?.split(":")[0];
    if (p) counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  const existing = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([p]) => p);
  const proposed = files.filter((f) => /\.(css|scss)$/.test(f.path) && /--[\w-]+\s*:/.test(f.content ?? "")).map((f) => f.path);
  return uniq([...proposed, ...existing]).slice(0, 2);
}

/** A few real token names (semantic first) and the Tailwind classes that resolve to them. */
export function tokenExamples({ index, files = [] }) {
  const names = new Map();
  for (const t of index?.tokens ?? []) if (t.css) names.set(t.css, t.tailwind ?? []);
  for (const f of files) {
    if (!/\.(css|scss)$/.test(f.path)) continue;
    for (const m of String(f.content ?? "").matchAll(/(--[\w-]+)\s*:/g)) if (!names.has(m[1])) names.set(m[1], []);
  }
  const norm = (n) => n.replace(/^--color-/, "--");
  const picked = [];
  for (const h of SEMANTIC_HINTS) {
    const hit = [...names.keys()].find((n) => norm(n) === h);
    if (hit && !picked.includes(hit)) picked.push(hit);
  }
  for (const n of names.keys()) if (picked.length < 4 && !picked.includes(n) && !/-\d+$/.test(n)) picked.push(n);
  const vars = picked.slice(0, 4);
  const tw = (index?.stack?.tailwind ?? "none") !== "none";
  const classes = tw ? vars.flatMap((v) => {
    const b = norm(v).slice(2);
    const want = /foreground$/.test(b) ? /^text-/ : /^(border|ring)$/.test(b) ? /^(border|ring)-/ : /^(bg|rounded)-/;
    const own = (names.get(v) ?? []).find((c) => want.test(c));
    if (own) return [own];
    if (/^radius/.test(b)) return [b === "radius" ? "rounded-lg" : `rounded-${b.replace(/^radius-/, "")}`];
    if (/foreground$/.test(b)) return [`text-${b}`];
    if (/^(primary|background|muted|accent|card|destructive|secondary)$/.test(b)) return [`bg-${b}`];
    if (/^(border|ring)$/.test(b)) return [b === "ring" ? "ring-ring" : "border-border"];
    return [];
  }).slice(0, 3) : [];
  return { vars, classes };
}

/**
 * Old → new pointers: the consolidation map, else index duplicates of a system component's role.
 * A component composed from the system component (index `composes`, or its source imports / renders it when `source(path)`
 * can read it) is reuse, never a duplicate: `ProjectCard` wrapping `<Card>` is not "use <Card> instead".
 */
export function replacements({ index, consolidation = [], source = null }, max = 3) {
  const out = [];
  // Component swaps only (`CTAButton` → `<Button size="lg">`); class or token migrations belong in DESIGN.md.
  const componentish = (s) => /^<?[A-Z][\w.]*(?:\s+[\w-]+)?\s*\/?>?$/.test(String(s ?? "").replace(/`/g, "").trim());
  const code = (s) => tick(String(s).replace(/`/g, "").trim());
  for (const k of consolidation) {
    const to = parseCanonical(k.canonical)?.name;
    for (const r of k.replaces ?? []) if (componentish(r.from) && (r.to ? /^`?</.test(String(r.to).trim()) : to)) out.push(`${code(r.from)} → ${code(r.to || `<${to}>`)}`);
  }
  {
    const sys = new Map((index?.components ?? []).filter((c) => c.layer === "primitive").map((c) => [c.role, { name: c.name, path: c.path }]));
    for (const c of index?.components ?? []) {
      if (c.layer === "primitive" || !c.duplicates?.length || !sys.has(c.role)) continue;
      const s = sys.get(c.role);
      if (c.composes?.includes(s.path) || composes(source?.(c.path), s)) continue;
      out.push(`${tick(c.name)} (${c.path}) → ${tick(`<${s.name}>`)}`);
    }
  }
  return uniq(out).slice(0, max);
}

/** The lint lines of the section (80-lint › LNT-8), or [] when the repo has no design lint to run. */
export function lintLines(index, pm = null) {
  const cmd = lintCommand(index?.lint, ["<files you touched>"], pm);
  if (!cmd) return [];
  const order = ["TOK", "CMP", "LAY", "MO", "ST", "CPY", "A11Y"];
  const rules = (index.lint.designRules ?? []).filter((r) => !r.implicit && r.linter === cmd.linter)
    .sort((a, b) => order.indexOf(a.family) - order.indexOf(b.family) || (/raw-html|interactive|palette|restyle/.test(b.rule) - /raw-html|interactive|palette|restyle/.test(a.rule)));
  const firsts = order.map((f) => rules.find((r) => r.family === f)).filter(Boolean); // one per family first
  const ranked = uniq([...firsts, ...rules].map((r) => r.rule));
  const shown = ranked.slice(0, 3).map(tick).join(", ") + (ranked.length > 3 ? `, +${ranked.length - 3} more` : "");
  return [
    `Lint enforces part of the system (${shown}): run ${[cmd, ...(cmd.more ?? [])].map((c) => `${tick(c.command)}${c.script ? ` (or ${tick(c.script)})` : ""}`).join(" and ")} and fix every`,
    "error before you finish. Never add a disable comment to pass; the self-check below covers what lint can't see.",
  ];
}

export function builderGuide({ index, files = [], consolidation = [], source = null, designMd = "DESIGN.md", indexPath = ".seam/design-index.json", pm = null } = {}) {
  const comps = systemComponents({ index, consolidation, files });
  const tokenFile = tokenFiles({ index, files });
  const { vars, classes } = tokenExamples({ index, files });
  const uiPath = index?.stack?.uiPath ?? uniq(comps.filter((c) => !c.shared).map((c) => c.path?.split("/").slice(0, -1).join("/")))[0] ?? "components/ui";
  const shared = comps.length > 0 && comps.every((c) => c.shared);
  const ranked = [...comps].sort((a, b) => b.usages - a.usages || a.name.localeCompare(b.name));
  const detailed = new Set(ranked.slice(0, 3).map((c) => c.name));
  const compLine = comps.length
    ? ranked.slice(0, 14).map((c) => `${tick(c.name)}${detailed.has(c.name) ? variantText(c.variants) : ""}`).join(", ") + (comps.length > 14 ? `, +${comps.length - 14} more` : "")
    : "none yet: the first shared component you need goes in " + tick(uiPath + "/");
  const proposed = comps.some((c) => c.proposed);
  const repl = replacements({ index, consolidation, source });
  const asChild = hasAsChild(comps);
  const tokenWhere = tokenFile.length ? tokenFile.map(tick).join(" and ") : "the tokens file named in " + designMd;
  const tw = (index?.stack?.tailwind ?? "none") !== "none";

  const lines = [
    START,
    "## Seam design system",
    "",
    `UI here follows a design system. Before writing UI, read ${tick(designMd)} (intent, variants, states, do's and don'ts)`,
    `and ${tick(indexPath)} (every token, component, variant and file path).`,
    "",
    shared
      ? `Components: no ${tick(uiPath + "/")} primitives yet. Shared today: ${ranked.slice(0, 8).map((c) => `${tick(c.name)} (${c.path})`).join(", ")}.`
      : `Components (${tick(uiPath + "/")}${proposed ? ", some proposed in the onboarding PR" : ""}): ${compLine}.`,
    `Tokens: ${tokenWhere}${vars.length ? `, e.g. ${vars.map(tick).join(", ")}` : ""}${classes.length ? ` (${classes.map(tick).join(", ")})` : ""}.`,
    "",
    "Before adding UI, in this order, stop at the first that fits:",
    `1. **Reuse** an existing component. Props for behaviour, ${tick("className")} for layout only${asChild ? `, ${tick("asChild")} for a different element` : ""}.`,
    "2. **Add a variant** to an existing component (same element and behaviour, different look or size): extend its",
    "   variant map. Only if 2+ places need it; a one-off stays a className at the call site.",
    `3. **Create a new component** in ${tick(uiPath + "/")} only for new behaviour, ARIA role or keyboard model. It ships with:`,
    `   every state that applies (${ALL_STATES}); variants with defaults;`,
    `   ${tick("className")} passthrough; a ${tick(designMd)} › Components entry and Changelog line; and an updated`,
    `   ${tick(indexPath)} (regenerate it, don't hand-edit).`,
    "",
    `Tokens, never raw values: no hex / rgb / oklch literals${tw ? ", no palette classes (`bg-blue-500`), no arbitrary values (`p-[13px]`)" : ", no off-scale px values"}.`,
    "If a value has no token, ask, or propose one in DESIGN.md; don't inline it.",
    "Building from a screenshot of another app: take its structure and hierarchy, never its colours, sizes, fonts or",
    "radii; map each to this repo's token by role, and list the gaps and questions before you code.",
    ...(repl.length ? [`Known duplicates, use the system instead: ${repl.join("; ")}.`] : []),
    "",
    ...lintLines(index, pm),
    "Self-check before finishing: no raw values in your diff; every interactive element has hover, focus-visible and",
    "disabled; every async or list view has loading, empty and error; new components are in DESIGN.md and the index.",
    END,
  ];
  return lines.join("\n") + "\n";
}

/** Append the section, or replace an earlier Seam section in place. */
export function upsertSection(text, section) {
  const body = section.trim();
  if (!text || !text.trim()) return body + "\n";
  const a = text.indexOf(START), b = text.indexOf(END);
  if (a >= 0 && b > a) return text.slice(0, a) + body + text.slice(b + END.length);
  return text.replace(/\s*$/, "") + "\n\n" + body + "\n";
}

/**
 * Updates for AGENTS.md and CLAUDE.md. `read(path)` returns the file's text or null when it does not exist.
 * CLAUDE.md that already imports AGENTS.md (`@AGENTS.md`) is left alone, so agents don't read the section twice.
 */
export function agentFileUpdates(read, section) {
  const out = [];
  for (const path of ["AGENTS.md", "CLAUDE.md"]) {
    const cur = read(path);
    if (path === "CLAUDE.md" && cur && /(^|\s)@\.?\/?AGENTS\.md\b/m.test(cur)) continue;
    const next = upsertSection(cur ?? "", section);
    if (next !== cur) out.push({ path, content: next, action: cur == null ? "create" : "append" });
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const repo = process.argv[2] ?? ".";
  const index = readJson(join(repo, ".seam/design-index.json")) ?? buildIndex(repo).index;
  const prop = join(repo, ".seam/proposal");
  const files = exists(prop) ? walk(prop).filter((f) => /\.(css|scss|tsx|jsx|vue|svelte)$/.test(f)).map((f) => ({ path: f, content: read(join(prop, f)) })) : [];
  const consolidation = readJson(join(prop, "consolidation.json"))?.consolidation ?? [];
  const source = (p) => (exists(join(repo, p)) ? read(join(repo, p)) : null);
  process.stdout.write(builderGuide({ index, files, consolidation, source, pm: packageManager(repo) }));
}
