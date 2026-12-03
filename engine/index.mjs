#!/usr/bin/env node
// DETECT facts (rulebook 10-detect). Scans a repo and writes:
//   .seam/design-index.json  — schema: templates/design-index.schema.json (tokens, components, maturity, …)
//   .seam/design-facts.json  — the census behind it: raw colour/value counts, duplicate candidates,
//                              repeated raw elements, brand seed + generated palette. Facts for the model.
//
//   node index.mjs <repo> [--out <dir>] [--stdout]

import { writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, basename, dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  walk, read, readJson, exists, surfaceOf, UI_EXT, MARKUP_EXT, lineFacts, roleOf, classTokens, jaccard,
  rootElement, parseVariants, statesIn, braceBlock, REQUIRED_STATES, RE, TW_PALETTE,
} from "./lib.mjs";
import { parseColor, tokenPairs, resolveVar, findBrand, generatePalette, paletteCss } from "./contrast.mjs";
import { detectLint } from "./lint-detect.mjs";

const TOKEN_BLOCK = /(@theme(?:\s+inline)?|:root|\.dark|\[data-theme=["']?dark["']?\]|html\.dark)\s*\{/g;

// ---------- tokens ----------

export function parseCssTokens(css, path) {
  const vars = { light: {}, dark: {}, theme: {}, inline: {} };
  const where = {};
  const blocks = [];
  const darkMedia = [...css.matchAll(/@media[^{]*prefers-color-scheme\s*:\s*dark[^{]*\{/g)].map((m) => {
    const open = m.index + m[0].length - 1;
    return [open, open + braceBlock(css, open).length];
  });
  for (const m of css.matchAll(TOKEN_BLOCK)) {
    const open = m.index + m[0].length - 1;
    const block = braceBlock(css, open);
    blocks.push([m.index, open + block.length]);
    const sel = m[1];
    const inDarkMedia = darkMedia.some(([a, b]) => m.index > a && m.index < b);
    const bucket = sel.startsWith("@theme") ? (sel.includes("inline") ? "inline" : "theme") : /dark/.test(sel) || inDarkMedia ? "dark" : "light";
    const startLine = css.slice(0, open).split("\n").length;
    const lines = block.split("\n");
    lines.forEach((ln, i) => {
      for (const d of ln.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
        vars[bucket][d[1]] = d[2].trim();
        where[`${bucket}:${d[1]}`] = `${path}:${startLine + i}`;
      }
    });
  }
  return { vars, where, blocks };
}

export function stripBlocks(css, blocks) {
  let out = css;
  for (const [a, b] of [...blocks].sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + out.slice(a, b).replace(/[^\n]/g, " ") + out.slice(b);
  return out;
}

function tokenType(name, value, resolved) {
  if (/^--(text|font-size)-.*--line-height$|^--leading/.test(name)) return "lineHeight";
  if (/^--tracking|letter-spacing/.test(name)) return "letterSpacing";
  if (/^--font-weight/.test(name)) return "fontWeight";
  if (/^--font/.test(name)) return "fontFamily";
  if (/^--text-/.test(name)) return "fontSize";
  if (/^--(shadow|elevation|inset-shadow|drop-shadow)/.test(name)) return "shadow";
  if (/^--(duration|motion-duration)/.test(name) || /^\d+m?s$/.test(value)) return "duration";
  if (/^--(ease|easing)/.test(name) || /cubic-bezier/.test(value)) return "cubicBezier";
  if (/^--z(-|index)/.test(name)) return "zIndex";
  if (/^--blur/.test(name)) return "blur";
  if (/^--(spacing|radius|container|breakpoint|size)/.test(name)) return "dimension";
  if (/^--color-/.test(name) || parseColor(resolved)) return "color";
  return "other";
}

function dotted(name, type) {
  const bare = name.replace(/^--/, "");
  if (type === "color") return bare.startsWith("color-") ? `color.${bare.slice(6)}` : `color.${bare}`;
  return bare.replace(/-/, ".");
}

function twClasses(name, type, inlineMap) {
  const bare = name.replace(/^--/, "");
  const prefix = (p) => ({
    color: ["bg", "text", "border", "ring", "fill", "stroke"].map((u) => `${u}-${p}`),
    fontSize: [`text-${p}`], fontFamily: [`font-${p}`], shadow: [`shadow-${p}`], cubicBezier: [`ease-${p}`],
  });
  let m;
  if ((m = bare.match(/^color-(.+)/))) return prefix(m[1]).color;
  if ((m = bare.match(/^radius-(.+)/))) return [`rounded-${m[1]}`];
  if ((m = bare.match(/^shadow-(.+)/))) return [`shadow-${m[1]}`];
  if ((m = bare.match(/^text-([\w]+)$/))) return [`text-${m[1]}`];
  if ((m = bare.match(/^font-(.+)/))) return [`font-${m[1]}`];
  if ((m = bare.match(/^ease-(.+)/))) return [`ease-${m[1]}`];
  if ((m = bare.match(/^animate-(.+)/))) return [`animate-${m[1]}`];
  // :root var exposed through @theme inline (--color-primary: var(--primary))
  for (const [k, v] of Object.entries(inlineMap)) {
    if (v.replace(/\s/g, "") === `var(${name})`) return twClasses(k, type, {});
  }
  return type === "zIndex" ? [`z-(${name})`] : type === "duration" ? [`duration-(${name})`] : [];
}

const tierOf = (name) => (/-(\d{2,3}|\d)$/.test(name) ? "primitive" : /^--sidebar/.test(name) ? "component" : "semantic");

/** Tailwind v3 config: pull colour-ish string values from theme / extend (regex, no code execution). */
export function parseTailwindConfig(src, path) {
  const tokens = [];
  for (const key of ["colors", "borderRadius", "boxShadow", "fontFamily", "fontSize", "spacing", "zIndex", "transitionDuration", "transitionTimingFunction"]) {
    for (const m of src.matchAll(new RegExp(`\\b${key}\\s*:\\s*\\{`, "g"))) {
      const block = braceBlock(src, m.index + m[0].length - 1);
      const stack = [];
      for (const kv of block.matchAll(/(['"]?)([\w-]+)\1\s*:\s*(?:(\{)|(['"`])([^'"`]+)\4)/g)) {
        if (kv[3]) { stack.push(kv[2]); continue; }
        const name = [...stack.slice(-1), kv[2]].filter((x) => x !== "DEFAULT").join("-");
        const type = { colors: "color", borderRadius: "dimension", boxShadow: "shadow", fontFamily: "fontFamily", fontSize: "fontSize", spacing: "dimension", zIndex: "zIndex", transitionDuration: "duration", transitionTimingFunction: "cubicBezier" }[key];
        const cssVar = kv[5].match(/var\((--[\w-]+)\)/)?.[1];
        tokens.push({ name: `${type === "color" ? "color" : key}.${name}`, type, value: kv[5], ...(cssVar ? { css: cssVar } : {}), source: path, tier: tierOf(name) });
      }
    }
  }
  return tokens;
}

// ---------- main ----------

export function buildIndex(repoDir) {
  const repo = resolve(repoDir);
  const files = walk(repo);
  const pkgs = files.filter((f) => basename(f) === "package.json").map((f) => readJson(join(repo, f)) ?? {});
  const deps = Object.assign({}, ...pkgs.flatMap((p) => [p.dependencies, p.devDependencies, p.peerDependencies]).filter(Boolean));
  const has = (d) => d in deps;
  const sources = [];
  const addSource = (p) => sources.push({ path: p, sha256: createHash("sha256").update(read(join(repo, p))).digest("hex").slice(0, 16) });

  // --- stack
  const cssFiles = files.filter((f) => /\.(css|scss)$/.test(f));
  const twConfig = files.find((f) => /(^|\/)tailwind\.config\.(js|ts|mjs|cjs)$/.test(f));
  const v4 = cssFiles.some((f) => /@import\s+["']tailwindcss["']|@theme/.test(read(join(repo, f))));
  const twMajor = (deps.tailwindcss ?? "").match(/(\d+)/)?.[1];
  const stack = {
    framework: ["next", "astro", "nuxt", "@sveltejs/kit", "@remix-run/react", "gatsby", "vite", "react-scripts"].find(has) ?? (has("react") ? "react" : "unknown"),
    tailwind: v4 || twMajor === "4" ? "4" : twConfig || twMajor ? "3" : "none",
    kit: files.some((f) => /(^|\/)components\.json$/.test(f)) ? "shadcn" : ["@mui/material", "@chakra-ui/react", "@mantine/core", "antd", "@primer/react", "@shopify/polaris"].find(has) ?? "none",
    headless: Object.keys(deps).filter((d) => /^@radix-ui\/|^radix-ui$|^@base-ui-components\/|^react-aria-components$|^@headlessui\/|^@ark-ui\//.test(d)),
    icons: Object.keys(deps).filter((d) => /^lucide-react$|^@heroicons\/|^react-icons$|^@phosphor-icons\/|^@tabler\/icons|^@radix-ui\/react-icons$/.test(d)),
    motion: Object.keys(deps).filter((d) => /^motion$|^framer-motion$|^@react-spring\/|^react-spring$|^gsap$|^tw-animate-css$|^tailwindcss-animate$/.test(d)),
  };
  // components.json at the root, else (monorepo) the nested one whose ui folder holds the most files.
  const uiPathFor = (cjPath) => {
    const cj = cjPath ? readJson(join(repo, cjPath)) : null;
    const pre = cjPath && dirname(cjPath) !== "." ? `${dirname(cjPath)}/` : "";
    const uiAlias = cj?.aliases?.ui ?? (cj?.aliases?.components ? `${cj.aliases.components}/ui` : null);
    const cands = [uiAlias?.replace(/^[@~]\//, ""), uiAlias?.replace(/^[@~]\//, "src/"), "components/ui", "src/components/ui", "src/ui", "packages/ui/src", "app/components/ui"].filter(Boolean).map((p) => pre + p);
    const path = cands.find((p) => files.some((f) => f.startsWith(p + "/")));
    return { cjPath, path, n: path ? files.filter((f) => f.startsWith(path + "/")).length : 0 };
  };
  const cjFiles = files.filter((f) => /(^|\/)components\.json$/.test(f));
  const ui = cjFiles.includes("components.json") || !cjFiles.length ? uiPathFor(cjFiles.includes("components.json") ? "components.json" : null) : cjFiles.map(uiPathFor).sort((a, b) => b.n - a.n)[0];
  const uiPath = ui.path;
  if (uiPath) stack.uiPath = uiPath;
  if (ui.cjPath) addSource(ui.cjPath);
  for (const f of files.filter((f) => /(^|\/)package\.json$/.test(f) && !f.includes("/node_modules/")).slice(0, 5)) addSource(f);

  // --- tokens
  const light = {}, dark = {}, theme = {}, inline = {}, where = {};
  const tokenBlocksByFile = {};
  for (const f of cssFiles) {
    const css = read(join(repo, f));
    const t = parseCssTokens(css, f);
    if (!t.blocks.length) continue;
    tokenBlocksByFile[f] = t.blocks;
    addSource(f);
    Object.assign(light, t.vars.light); Object.assign(dark, t.vars.dark);
    Object.assign(theme, t.vars.theme); Object.assign(inline, t.vars.inline); Object.assign(where, t.where);
  }
  const allLight = { ...theme, ...light };
  const tokens = [];
  const seen = new Set();
  const aliasOnly = (v) => { const m = String(v).replace(/\s/g, "").match(/^var\((--[\w-]+)\)$/); return m && (m[1] in light || m[1] in dark); };
  for (const [bucket, map] of [["theme", theme], ["inline", inline], ["light", light], ["dark", dark]]) {
    for (const [name, value] of Object.entries(map)) {
      if (seen.has(name) || (bucket === "inline" && aliasOnly(value))) continue;
      seen.add(name);
      const lv = bucket === "dark" ? undefined : value;
      const dv = dark[name];
      const resolved = resolveVar(lv ?? dv, { ...allLight, ...inline });
      const type = tokenType(name, String(lv ?? dv), resolved);
      const t = {
        name: dotted(name, type), tier: tierOf(name), type,
        value: dv != null && lv != null && dv !== lv ? { light: lv, dark: dv } : lv ?? { light: dv, dark: dv },
        css: name, source: where[`${bucket}:${name}`],
      };
      const tw = twClasses(name, type, inline);
      if (tw.length) t.tailwind = tw;
      tokens.push(t);
    }
  }
  if (twConfig) { addSource(twConfig); tokens.push(...parseTailwindConfig(read(join(repo, twConfig)), twConfig)); }

  // contrast for gated pairs
  const pairs = tokenPairs({ light: { ...allLight }, dark: Object.keys(dark).length ? dark : null });
  for (const p of pairs) {
    const t = tokens.find((x) => x.css === p.fg);
    if (!t) continue;
    const bgName = tokens.find((x) => x.css === p.bg)?.name ?? p.bg;
    t.pairs = [...new Set([...(t.pairs ?? []), bgName])];
    t.contrast ??= {};
    t.contrast[bgName] = { ...(t.contrast[bgName] ?? {}), [p.mode]: p.ratio };
  }

  // --- census over product/marketing source
  const src = files.filter((f) => UI_EXT.test(f) && surfaceOf(f) !== "other" && !/\.config\.|\.d\.ts$|lockfile/.test(f));
  const census = { files: src.length, kinds: {}, topValues: {}, byFile: {} };
  const colourUsages = new Map();
  const bump = (kind, value, file) => {
    census.kinds[kind] = (census.kinds[kind] ?? 0) + 1;
    const tv = (census.topValues[kind] ??= {});
    tv[value] = (tv[value] ?? 0) + 1;
    census.byFile[file] ??= {};
    census.byFile[file][kind] = (census.byFile[file][kind] ?? 0) + 1;
  };
  const tokenColourNames = tokens.filter((t) => t.type === "color").flatMap((t) => (t.tailwind ?? []).map((c) => c.replace(/^(bg|text|border|ring|fill|stroke)-/, ""))).filter(Boolean);
  const tokenClassRe = tokenColourNames.length
    ? new RegExp(`(?<![\\w-])(?:[a-z-]+:)*(?:bg|text|border|ring|fill|stroke|outline|from|to|via)-(?:${[...new Set(tokenColourNames)].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).sort((a, b) => b.length - a.length).join("|")})(?:\\/\\d+)?(?![\\w-])`, "g")
    : null;
  let tokenColourUses = 0;
  const rawElems = { button: 0, input: 0, select: 0, textarea: 0 };
  const rawElemSites = [];
  for (const f of src) {
    let text = read(join(repo, f));
    if (tokenBlocksByFile[f]) text = stripBlocks(text, tokenBlocksByFile[f]);
    const inUi = uiPath && f.startsWith(uiPath + "/");
    text.split("\n").forEach((ln, i) => {
      for (const fact of lineFacts(ln)) {
        bump(fact.kind, fact.value, f);
        if (fact.kind === "raw-colour") {
          const v = fact.value.replace(/^[a-z-]+-\[|\]$/g, "");
          colourUsages.set(v.toLowerCase(), (colourUsages.get(v.toLowerCase()) ?? 0) + 1);
        }
      }
      if (tokenClassRe) tokenColourUses += (ln.match(tokenClassRe) ?? []).length;
      if (!inUi && MARKUP_EXT.test(f)) {
        for (const m of ln.matchAll(/<(button|input|select|textarea)\b/g)) {
          rawElems[m[1]]++;
          rawElemSites.push({ el: m[1], file: f, line: i + 1, classes: classTokens(ln) });
        }
      }
    });
  }
  // keep top values short
  for (const k of Object.keys(census.topValues)) {
    census.topValues[k] = Object.fromEntries(Object.entries(census.topValues[k]).sort((a, b) => b[1] - a[1]).slice(0, 15));
  }
  census.byFile = Object.fromEntries(Object.entries(census.byFile).sort((a, b) => sum(b[1]) - sum(a[1])).slice(0, 15));
  census.tokenColourClassUses = tokenColourUses;
  census.rawElements = rawElems;

  // --- components
  const compFiles = files.filter((f) => /\.(tsx|jsx|vue|svelte)$/.test(f) && surfaceOf(f) !== "other" && !/(^|\/)(page|layout|loading|error|not-found|template|route)\.(tsx|jsx)$/.test(f));
  const components = [];
  const meta = [];
  for (const f of compFiles) {
    const code = read(join(repo, f));
    const isUi = uiPath && f.startsWith(uiPath + "/");
    if (!isUi && !/\bexport\b/.test(code)) continue;
    if (!isUi && !/<[A-Za-z]/.test(code)) continue;
    const exportsList = [...code.matchAll(/export\s+(?:default\s+)?(?:function|const|class)\s+([A-Z]\w*)/g)].map((m) => m[1]);
    for (const m of code.matchAll(/export\s*\{([^}]+)\}/g)) exportsList.push(...m[1].split(",").map((s) => s.trim().split(/\s+as\s+/).pop()).filter((n) => /^[A-Z]/.test(n)));
    // SCREAMING_CASE exports are constants (NOTIFICATION_BADGE_MAX), never a component's name.
    exportsList.splice(0, exportsList.length, ...[...new Set(exportsList)].filter((n) => !/^[A-Z][A-Z0-9]*_[A-Z0-9_]*$|^[A-Z][A-Z0-9]+$/.test(n)));
    const fileBase = basename(f).replace(/\.\w+$/, "");
    const name = exportsList[0] ?? fileBase.replace(/(^|-)(\w)/g, (_, __, c) => c.toUpperCase());
    const root = rootElement(code);
    const role = roleOf(fileBase) ?? roleOf(name) ?? ({ button: "button", input: "input", select: "select", textarea: "textarea", dialog: "dialog", table: "table" }[root] ?? null);
    const variantsList = parseVariants(code);
    const variants = Object.assign({}, ...variantsList.map((v) => v.variants));
    const propUnion = code.match(/variant\??\s*:\s*((?:['"][\w-]+['"]\s*\|?\s*)+)/);
    if (!Object.keys(variants).length && propUnion) variants.variant = [...propUnion[1].matchAll(/['"]([\w-]+)['"]/g)].map((m) => m[1]);
    const states = statesIn(code).filter((s) => ["hover", "focus-visible", "active", "disabled", "loading", "invalid", "read-only", "selected", "open"].includes(s));
    const required = REQUIRED_STATES[role] ?? [];
    const c = {
      name, path: f, ...(role ? { role } : {}), layer: isUi ? "primitive" : /\/(shared|common)\//.test(f) ? "composition" : "feature",
    };
    const base = code.match(/from\s+["'](@radix-ui\/react-[\w-]+|radix-ui|@base-ui-components\/react[\w/-]*|react-aria-components|@headlessui\/react)["']/)?.[1];
    if (base) c.base = base;
    if (/\basChild\b/.test(code) || /from\s+["']@radix-ui\/react-slot["']/.test(code)) c.asChild = true;
    if (Object.keys(variants).length) c.variants = variants;
    if (isUi && exportsList.length > 1) c.exports = exportsList.slice(1); // sub-components (CardHeader, …): real names for lint contracts
    if (states.length) c.states = states;
    const missing = required.filter((s) => !states.includes(s));
    if (missing.length && (isUi || role)) c.missingStates = missing;
    components.push(c);
    meta.push({ c, code, exportsList, root, classes: classTokens(code), props: (code.match(/\(\s*\{([^}]*)\}/)?.[1] ?? "").split(",").map((s) => s.trim().split(/[\s=:]/)[0]).filter(Boolean), isUi });
  }
  // usages: import sites + JSX sites
  const markup = src.filter((f) => MARKUP_EXT.test(f)).map((f) => [f, read(join(repo, f))]);
  for (const m of meta) {
    const stem = m.c.path.replace(/\.\w+$/, "");
    let n = 0;
    for (const [f, text] of markup) {
      if (f === m.c.path) continue;
      const imports = text.includes(stem.split("/").slice(-2).join("/")) || text.includes(`/${basename(stem)}"`) || text.includes(`/${basename(stem)}'`);
      if (!imports) continue;
      for (const e of m.exportsList.length ? m.exportsList : [m.c.name]) n += (text.match(new RegExp(`<${e}\\b`, "g")) ?? []).length;
    }
    m.c.usages = n;
  }
  // duplicate candidates (rulebook B-7): same role, or similar class sets
  const duplicateCandidates = [];
  const byRole = {};
  for (const m of meta) if (m.c.role) (byRole[m.c.role] ??= []).push(m);
  // A component that imports or renders a same-role component composes it (ProjectCard wraps <Card>): reuse, not a duplicate.
  const importsOf = (m, o) => {
    const stem = o.c.path.replace(/\.\w+$/, "");
    return m.code.includes(stem.split("/").slice(-2).join("/")) || m.code.includes(`/${basename(stem)}"`) || m.code.includes(`/${basename(stem)}'`);
  };
  const rendersOf = (m, o) => m.c.name !== o.c.name && new RegExp(`<${o.c.name}\\b`).test(m.code);
  for (const [role, group] of Object.entries(byRole)) {
    if (group.length < 2) continue;
    for (const g of group) {
      const composed = group.filter((o) => o !== g && (importsOf(g, o) || rendersOf(g, o)));
      if (composed.length) { g.composes = new Set(composed); g.c.composes = composed.map((o) => o.c.path); }
    }
    const related = (g) => group.filter((o) => o !== g && !g.composes?.has(o) && !o.composes?.has(g));
    const members = group.filter((g) => related(g).length);
    if (members.length < 2) continue;
    const pairsJ = [];
    for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) pairsJ.push(`${basename(members[i].c.path)}~${basename(members[j].c.path)}=${jaccard(members[i].classes, members[j].classes)}`);
    duplicateCandidates.push({ role, files: members.map((g) => g.c.path), roots: members.map((g) => g.root), props: members.map((g) => g.props.slice(0, 8)), classJaccard: pairsJ, hasUiPrimitive: members.some((g) => g.isUi) });
    for (const g of members) g.c.duplicates = related(g).map((o) => o.c.path);
  }
  for (let i = 0; i < meta.length; i++) for (let j = i + 1; j < meta.length; j++) {
    const a = meta[i], b = meta[j];
    if (a.c.role && a.c.role === b.c.role) continue;
    const s = jaccard(a.classes, b.classes);
    if (s > 0.6 && a.classes.size >= 4) duplicateCandidates.push({ role: a.c.role ?? b.c.role ?? "unknown", files: [a.c.path, b.c.path], reason: `class Jaccard ${s}` });
  }
  // repeated raw element styling (inline duplicates of a role)
  const rawClusters = [];
  for (const site of rawElemSites.filter((s) => s.classes.size >= 3)) {
    const c = rawClusters.find((k) => k.el === site.el && jaccard(k.classes, site.classes) > 0.6);
    if (c) c.sites.push(`${site.file}:${site.line}`);
    else rawClusters.push({ el: site.el, classes: site.classes, sites: [`${site.file}:${site.line}`] });
  }
  const repeatedRawElements = rawClusters.filter((c) => c.sites.length >= 2).map((c) => ({ el: c.el, classes: [...c.classes].slice(0, 20).join(" "), sites: c.sites }));

  // --- adoption + maturity (rulebook D-1, D-2)
  const uiComps = meta.filter((m) => m.isUi);
  const uiSites = uiComps.reduce((n, m) => n + (["button", "input", "select", "textarea", "icon-button", "checkbox", "switch"].includes(m.c.role) ? m.c.usages : 0), 0);
  const rawSites = Object.values(rawElems).reduce((a, b) => a + b, 0);
  const rawColour = (census.kinds["raw-colour"] ?? 0) + (census.kinds["palette-class"] ?? 0);
  const adoption = {};
  if (uiSites + rawSites) adoption.components = round(uiSites / (uiSites + rawSites));
  if (tokenColourUses + rawColour) adoption.colorTokens = round(tokenColourUses / (tokenColourUses + rawColour));
  const tokenTypes = (t) => tokens.filter((x) => x.type === t);
  const semColour = tokens.filter((t) => t.type === "color" && t.tier === "semantic");
  const cat = (declared, share) => (declared ? (share == null || share >= 0.6 ? "system" : "implicit") : "none");
  const categories = {
    color: cat(semColour.length >= 3, adoption.colorTokens),
    typography: cat(tokenTypes("fontSize").length + tokenTypes("fontFamily").length > 0),
    spacing: cat(tokens.some((t) => t.css === "--spacing") || stack.tailwind !== "none"),
    radius: cat(tokens.some((t) => /^--radius/.test(t.css ?? "") || /^borderRadius/.test(t.name))),
    elevation: cat(tokenTypes("shadow").length > 0),
    zIndex: cat(tokenTypes("zIndex").length > 0),
    motion: cat(tokenTypes("duration").length + tokenTypes("cubicBezier").length > 0),
    icons: stack.icons.length === 1 ? "system" : stack.icons.length ? "implicit" : "none",
    components: cat(uiComps.length >= 3, adoption.components),
  };
  const designMd = ["DESIGN.md", "docs/DESIGN.md", ".seam/DESIGN.md", "design.md"].find((p) => exists(join(repo, p)));
  const storybook = files.some((f) => f.startsWith(".storybook/") || /\.stories\.\w+$/.test(f));
  const lint = detectLint(repo, files); // rulebook 80-lint: linters, Tailwind, @shadcn/lint, the repo's own design rules
  const lintEnforced = lint.enforcement.status === "present";
  const enforcement = lintEnforced || files.some((f) => /eslint/.test(f) && /no-restricted-(imports|syntax)/.test(read(join(repo, f))));
  const coreDupes = duplicateCandidates.filter((d) => ["button", "input", "dialog", "card", "select"].includes(d.role));
  let level = "none";
  if (semColour.length >= 3 || uiComps.length >= 3 || stack.kit !== "none") level = "partial";
  if (level === "partial" && semColour.length >= 3 && Object.keys(dark).length && categories.typography !== "none" && categories.radius !== "none"
    && uiComps.length >= 3 && (adoption.components ?? 1) >= 0.9 && (designMd || storybook) && enforcement && !coreDupes.length) level = "mature";
  const signals = [
    `${semColour.length} semantic colour tokens${Object.keys(dark).length ? " with .dark values" : ", no dark mode"}`,
    `${uiComps.length} ui primitives${uiPath ? ` in ${uiPath}` : ""}${stack.kit !== "none" ? ` (kit: ${stack.kit})` : ""}`,
    `adoption: components ${pct(adoption.components)}, colour tokens ${pct(adoption.colorTokens)} (${rawColour} raw colour/palette usages)`,
    `${coreDupes.length} core-role duplicate groups; ${repeatedRawElements.length} repeated raw-element styles`,
    `docs: ${designMd ?? (storybook ? "Storybook" : "none")}; enforcement: ${lintEnforced ? `lint (${lint.enforcement.via.join(", ")})` : enforcement ? "lint rule" : "none"}`,
  ];
  const debt = [];
  for (const d of coreDupes) debt.push(`duplicate ${d.role} implementations: ${d.files.join(", ")}`);
  for (const p of pairs.filter((p) => p.pass === false)) debt.push(`contrast ${p.fg} on ${p.bg} (${p.mode}) = ${p.ratio}:1 < ${p.min}:1`);
  if (rawColour) debt.push(`${rawColour} raw colour / palette-class usages in product source`);
  const zcount = census.kinds["z-index"]; if (zcount) debt.push(`${zcount} arbitrary z-index values`);
  const slow = Object.keys(census.topValues.duration ?? {}).filter((v) => v.includes(">300ms")); if (slow.length) debt.push(`durations over 300ms: ${slow.join(", ")}`);

  const index = {
    version: 1, generated: new Date().toISOString(), sources,
    maturity: { level, signals, adoption, categories },
    stack,
    lint,
    surfaces: guessSurfaces(src),
    tokens, components,
    debt,
  };

  // --- facts for the model
  const brand = findBrand([...colourUsages].map(([value, count]) => ({ value, count }))
    .concat(tokens.filter((t) => t.type === "color").map((t) => ({ value: resolveVar(typeof t.value === "object" ? t.value.light : t.value, allLight), count: /^color\.(primary|brand|accent)$/.test(t.name) ? 5 : 1, name: t.name }))));
  const needsPalette = semColour.length < 3;
  const facts = {
    repo: basename(repo), maturityLevel: level, census, colourUsages: Object.fromEntries([...colourUsages].sort((a, b) => b[1] - a[1]).slice(0, 25)),
    duplicateCandidates, repeatedRawElements, contrastPairs: pairs,
    designMd: designMd ?? null, storybook, enforcement,
    brand: brand ? { value: brand.value, oklch: [+brand.l.toFixed(3), +brand.c.toFixed(3), +brand.h.toFixed(1)], usages: brand.count } : null,
  };
  if (needsPalette) {
    const p = generatePalette(brand?.value ?? null);
    facts.palette = p.ink ? p : { seed: p.seed, allPass: p.allPass, light: p.modes.light.semantic, dark: p.modes.dark.semantic, gate: { light: p.modes.light.gate, dark: p.modes.dark.gate } };
    facts.paletteCss = paletteCss(p);
  }
  return { index, facts };
}

function guessSurfaces(files) {
  const marketing = new Set(), other = new Set();
  for (const f of files) {
    const s = surfaceOf(f);
    const dir = dirname(f);
    if (s === "marketing") marketing.add(`${dir}/**`);
  }
  other.add("**/*.test.*"); other.add("**/*.stories.*"); other.add("emails/**");
  return { product: ["**"], marketing: [...marketing], other: [...other] };
}

const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
const round = (n) => Math.round(n * 100) / 100;
const pct = (n) => (n == null ? "n/a" : `${Math.round(n * 100)}%`);

export function writeIndex(repoDir, outDir) {
  const { index, facts } = buildIndex(repoDir);
  const out = outDir ?? join(repoDir, ".seam");
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "design-index.json"), JSON.stringify(index, null, 2) + "\n");
  writeFileSync(join(out, "design-facts.json"), JSON.stringify(facts, null, 2) + "\n");
  return { index, facts, out };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const repo = args.find((a) => !a.startsWith("--")) ?? ".";
  const outIdx = args.indexOf("--out");
  if (args.includes("--stdout")) console.log(JSON.stringify(buildIndex(repo), null, 2));
  else {
    const { index, out } = writeIndex(repo, outIdx >= 0 ? args[outIdx + 1] : undefined);
    console.log(`maturity ${index.maturity.level} · ${index.tokens.length} tokens · ${index.components.length} components → ${out}/design-index.json`);
  }
}
