// System-change detection: does this PR change the design system itself? Token files (CSS custom properties in
// :root / .dark / @theme blocks), the Tailwind v3 theme, components.json, shared components in the indexed
// component dirs (ui path + dirs of primitive / composition components) and DESIGN.md.
// Output `systemChange`: what changed, classification (breaking > changed > additive > docs), blast radius = usages
// on the base side of the changed / removed items, and the checks the reviewer runs (DESIGN.md updated, states and
// variants kept, breaking change covered by a Migration entry). Facts, not findings.

import { execFileSync } from "node:child_process";
import { dirname, basename } from "node:path";
import { parseCssTokens, parseTailwindConfig } from "./index.mjs";
import { parseVariants, statesIn, MARKUP_EXT, surfaceOf } from "./lib.mjs";
import { openingTag } from "./lookups.mjs";

export const LABEL = "design-system-change";
const CODE_GLOBS = ["tsx", "jsx", "ts", "js", "mjs", "css", "scss", "html", "vue", "svelte", "astro", "mdx"].map((e) => `*.${e}`);
const TW_PREFIX = "bg|text|border|ring|fill|stroke|outline|from|to|via|divide|placeholder|decoration|shadow|accent|caret|rounded|font|duration|ease|z|gap|p|m|w|h|size|inset|space-x|space-y";
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const RANK = { docs: 0, additive: 1, changed: 2, breaking: 3 };
const worst = (...xs) => xs.filter(Boolean).reduce((a, b) => (RANK[b] > RANK[a] ? b : a), "docs");

export const isDesignMd = (p) => /(^|\/)(DESIGN|design)\.md$/.test(p) && !p.startsWith(".seam/");

/** Which kind of design-system file a path is, or null. */
export function systemFileKind(path, { baseSrc, headSrc, componentDirs = [], uiPath } = {}) {
  if (isDesignMd(path)) return "design-md";
  if (/(^|\/)components\.json$/.test(path)) return "components-json";
  if (/(^|\/)tailwind\.config\.(js|ts|mjs|cjs)$/.test(path)) return "tailwind-config";
  if (/\.(css|scss)$/.test(path)) {
    const has = (s) => s && parseCssTokens(s, path).blocks.length > 0;
    if (has(baseSrc) || has(headSrc)) return "tokens";
    return null;
  }
  if (surfaceOf(path) === "other" || !MARKUP_EXT.test(path)) return null;
  if (uiPath && path.startsWith(uiPath + "/")) return "component";
  if (componentDirs.includes(dirname(path))) return "component";
  return null;
}

// ---------- tokens ----------

/** Flatten CSS tokens into { "mode:--name": value } (mode = light | dark | theme | inline). */
export function cssTokenMap(src, path) {
  const out = {};
  if (!src) return out;
  const { vars } = parseCssTokens(src, path);
  for (const [mode, m] of Object.entries(vars)) for (const [k, v] of Object.entries(m)) out[`${mode}:${k}`] = v;
  return out;
}

/** Base vs head token maps → { added, removed, changed, renamed }. */
export function diffTokenMaps(base, head) {
  const added = [], removed = [], changed = [];
  for (const [k, v] of Object.entries(head)) {
    const [mode, name] = splitKey(k);
    if (!(k in base)) added.push({ name, mode, value: v });
    else if (norm(base[k]) !== norm(v)) changed.push({ name, mode, from: base[k], to: v });
  }
  for (const [k, v] of Object.entries(base)) if (!(k in head)) { const [mode, name] = splitKey(k); removed.push({ name, mode, value: v }); }
  // a name that disappears in one mode but exists in another is still defined: only removed if gone from all modes
  const headNames = new Set(Object.keys(head).map((k) => splitKey(k)[1]));
  const baseNames = new Set(Object.keys(base).map((k) => splitKey(k)[1]));
  const gone = removed.filter((r) => !headNames.has(r.name));
  const modeDrops = removed.filter((r) => headNames.has(r.name));
  const fresh = added.filter((a) => !baseNames.has(a.name));
  const modeAdds = added.filter((a) => baseNames.has(a.name));
  const renamed = [];
  for (const r of gone) {
    const a = fresh.find((x) => x.mode === r.mode && norm(x.value) === norm(r.value) && !renamed.some((y) => y.to === x.name));
    if (a) renamed.push({ from: r.name, to: a.name, mode: r.mode, value: r.value });
  }
  // One entry per token; a token declared in several modes (:root and .dark) keeps every value in `values`, so the
  // light value is never hidden behind the dark one.
  const uniq = (xs) => {
    const m = new Map();
    for (const x of xs) {
      const e = m.get(x.name);
      if (!e) m.set(x.name, { ...x });
      else { e.values ??= { [e.mode]: e.value }; e.values[x.mode] = x.value; }
    }
    return [...m.values()];
  };
  return {
    added: uniq(fresh.filter((a) => !renamed.some((r) => r.to === a.name))),
    removed: uniq(gone.filter((r) => !renamed.some((x) => x.from === r.name))),
    renamed: [...new Map(renamed.map((r) => [r.from, r])).values()],
    changed: [...changed, ...modeAdds.map((a) => ({ name: a.name, mode: a.mode, from: null, to: a.value })), ...modeDrops.map((r) => ({ name: r.name, mode: r.mode, from: r.value, to: null }))],
  };
}
const splitKey = (k) => { const i = k.indexOf(":"); return [k.slice(0, i), k.slice(i + 1)]; };
const norm = (v) => String(v ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/** Tailwind v3 theme tokens base vs head (by dotted name). */
export function diffTailwind(baseSrc, headSrc, path) {
  const toMap = (s) => Object.fromEntries((s ? parseTailwindConfig(s, path) : []).map((t) => [`theme:${t.name}`, t.value]));
  return diffTokenMaps(toMap(baseSrc), toMap(headSrc));
}

/** Regex for uses of a CSS var / Tailwind theme token (not its definition), including one alias hop. */
export function tokenUseRegex(name, aliases = []) {
  const names = new Set();
  for (const n of [name, ...aliases]) {
    if (n.startsWith("--")) { const s = n.slice(2); names.add(s); names.add(s.replace(/^(color|radius|shadow|font|text|spacing|duration|ease|z|breakpoint|container)-/, "")); }
    else { const s = n.replace(/^[a-zA-Z]+\./, "").replace(/\./g, "-"); names.add(s); } // tailwind v3: color.brand-500 → brand-500
  }
  const vars = [name, ...aliases].filter((n) => n.startsWith("--")).map(esc);
  const cls = [...names].filter(Boolean).map(esc).join("|");
  const parts = [];
  if (vars.length) parts.push(`var\\(\\s*(?:${vars.join("|")})\\s*[,)]`, `\\((?:${vars.join("|")})\\)`);
  if (cls) parts.push(`(?<![\\w-])(?:[a-z-]+:)*(?:${TW_PREFIX})-(?:${cls})(?:\\/\\d+)?(?![\\w-])`);
  return new RegExp(parts.join("|"), "g");
}

// ---------- components ----------

const exportsOf = (src) => {
  const out = new Set([...src.matchAll(/export\s+(?:default\s+)?(?:function|const|class)\s+([A-Z]\w*)/g)].map((m) => m[1]));
  for (const m of src.matchAll(/export\s*\{([^}]+)\}/g)) for (const n of m[1].split(",").map((s) => s.trim().split(/\s+as\s+/).pop())) if (/^[A-Z]/.test(n)) out.add(n);
  return [...out];
};
const propsOf = (src) => {
  const out = new Set();
  for (const m of src.matchAll(/(?:function\s+[A-Z]\w*|=\s*(?:React\.)?(?:forwardRef\s*\()?)\s*\(\s*\{([^}]*)\}/g)) {
    for (const s of m[1].split(",")) { const p = s.trim().replace(/^\.\.\..*/, "").split(/[\s=:]/)[0]; if (p) out.add(p); }
  }
  return [...out];
};
const variantsOf = (src) => Object.assign({}, ...parseVariants(src).map((v) => v.variants));
const defaultsOf = (src) => {
  const m = src.match(/defaultVariants\s*:\s*\{([^}]*)\}/);
  return m ? Object.fromEntries([...m[1].matchAll(/["']?([\w-]+)["']?\s*:\s*["']([\w-]+)["']/g)].map((x) => [x[1], x[2]])) : {};
};

/** Base vs head of one shared component file. */
export function diffComponent(path, baseSrc, headSrc) {
  const status = baseSrc == null ? "added" : headSrc == null ? "removed" : "modified";
  const b = baseSrc ?? "", h = headSrc ?? "";
  const be = exportsOf(b), he = exportsOf(h);
  const bv = variantsOf(b), hv = variantsOf(h);
  const bs = statesIn(b), hs = statesIn(h);
  const bp = propsOf(b), hp = propsOf(h);
  const bd = defaultsOf(b), hd = defaultsOf(h);
  const r = {
    path, name: (he[0] ?? be[0] ?? basename(path).replace(/\.\w+$/, "")), status,
    exportsAdded: he.filter((x) => !be.includes(x)), exportsRemoved: status === "removed" ? be : be.filter((x) => !he.includes(x)),
    variantsAdded: {}, variantsRemoved: {}, axesAdded: [], axesRemoved: [],
    statesAdded: hs.filter((x) => !bs.includes(x)), statesRemoved: status === "removed" ? [] : bs.filter((x) => !hs.includes(x)),
    propsAdded: status === "added" ? [] : hp.filter((x) => !bp.includes(x)), propsRemoved: status === "removed" ? [] : bp.filter((x) => !hp.includes(x)),
    defaultsChanged: Object.keys({ ...bd, ...hd }).filter((k) => bd[k] !== hd[k] && status === "modified").map((k) => ({ axis: k, from: bd[k] ?? null, to: hd[k] ?? null })),
  };
  if (status !== "removed") {
    for (const [axis, vals] of Object.entries(hv)) {
      if (!(axis in bv)) { if (status === "modified") r.axesAdded.push(axis); continue; }
      const add = vals.filter((v) => !bv[axis].includes(v));
      if (add.length) r.variantsAdded[axis] = add;
    }
    for (const [axis, vals] of Object.entries(bv)) {
      if (!(axis in hv)) { r.axesRemoved.push(axis); continue; }
      const rem = vals.filter((v) => !hv[axis].includes(v));
      if (rem.length) r.variantsRemoved[axis] = rem;
    }
  }
  const breaking = status === "removed" || r.exportsRemoved.length || r.axesRemoved.length || Object.keys(r.variantsRemoved).length || r.propsRemoved.length;
  const changed = r.statesRemoved.length || r.defaultsChanged.length || (status === "modified" && !onlyAdditions(b, h));
  r.classification = breaking ? "breaking" : changed ? "changed" : "additive";
  for (const k of Object.keys(r)) if ((Array.isArray(r[k]) && !r[k].length) || (r[k] && typeof r[k] === "object" && !Array.isArray(r[k]) && !Object.keys(r[k]).length)) delete r[k];
  return r;
}

/** True when every base fragment (split on lines, commas and braces) still exists at head: the change only adds. */
function onlyAdditions(b, h) {
  const frags = (src) => src.split(/[\n,{}()]/).map((l) => l.trim()).filter((l) => l.length > 1);
  const hl = new Set(frags(h));
  return frags(b).every((l) => hl.has(l));
}

// ---------- DESIGN.md ----------

const sections = (md) => {
  const out = {};
  if (!md) return out;
  let cur = "(front matter / intro)";
  for (const ln of md.split("\n")) { const m = ln.match(/^##\s+(.+?)\s*$/); if (m) cur = m[1]; else out[cur] = (out[cur] ?? "") + ln + "\n"; }
  return out;
};
export function diffDesignMd(baseMd, headMd) {
  const b = sections(baseMd), h = sections(headMd);
  return Object.keys({ ...b, ...h }).filter((k) => (b[k] ?? null) !== (h[k] ?? null));
}

// ---------- usage counting (blast radius) ----------

/** Count lines on `ref` matching `re` (prefiltered by fixed strings), excluding definitions and `skip` paths. */
export function countUses(grepLines, re, { skip = new Set() } = {}) {
  let usages = 0;
  const files = new Set();
  for (const { file, text } of grepLines) {
    if (skip.has(file) || surfaceOf(file) === "other") continue;
    if (/^\s*--[\w-]+\s*:/.test(text) && !/var\(/.test(text.replace(/^\s*--[\w-]+\s*:/, ""))) continue; // a definition
    const n = (text.replace(/^\s*--[\w-]+\s*:/, "").match(re) ?? []).length;
    if (n) { usages += n; files.add(file); }
  }
  return { usages, files: [...files].sort() };
}

function grep(repo, ref, needles) {
  const uniq = [...new Set(needles.filter((n) => n && n.length >= 2))];
  if (!uniq.length) return [];
  let out = "";
  try {
    out = execFileSync("git", ["-C", repo, "grep", "-I", "-n", "-F", ...uniq.flatMap((n) => ["-e", n]), ref, "--", ...CODE_GLOBS], { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] });
  } catch { return []; }
  return out.split("\n").filter(Boolean).map((row) => {
    const m = row.match(/^[^:]+:([^:]+):(\d+):(.*)$/);
    return m ? { file: m[1], line: +m[2], text: m[3] } : null;
  }).filter(Boolean);
}

// ---------- main ----------

/**
 * @param {object} o
 * @param o.repo, o.mergeBase, o.head   git refs
 * @param o.files     diff-facts files[] ({ path, status, previousPath? })
 * @param o.index     design-index.json (stack.uiPath, components)
 * @param o.show      (ref, path) => string | null
 * @param o.migration    Migration entries on base, for "breaking without a Migration entry"
 * @param o.declaredInPr Migration entries this PR adds (they count, flagged `migrationDeclaredInPr`)
 */
export function systemChangeFacts({ repo, mergeBase, head, files, index, show, migration = [], declaredInPr = [] }) {
  const uiPath = index?.stack?.uiPath;
  const componentDirs = [...new Set((index?.components ?? []).filter((c) => c.layer === "primitive" || c.layer === "composition").map((c) => dirname(c.path)))];
  const sysFiles = [];
  const tokenDiffs = { added: [], removed: [], renamed: [], changed: [] };
  const components = [];
  let designMd = null;
  for (const f of files) {
    const basePath = f.previousPath ?? f.path;
    const baseSrc = f.status === "added" ? null : show(mergeBase, basePath);
    const headSrc = f.status === "removed" ? null : show(head, f.path);
    const kind = systemFileKind(f.path, { baseSrc, headSrc, componentDirs, uiPath });
    if (!kind) continue;
    sysFiles.push({ path: f.path, kind, status: f.status });
    if (kind === "tokens" || kind === "tailwind-config") {
      const d = kind === "tokens" ? diffTokenMaps(cssTokenMap(baseSrc, basePath), cssTokenMap(headSrc, f.path)) : diffTailwind(baseSrc, headSrc, f.path);
      for (const k of Object.keys(tokenDiffs)) tokenDiffs[k].push(...d[k].map((x) => ({ ...x, file: f.path })));
    } else if (kind === "component") {
      components.push(diffComponent(f.path, baseSrc, headSrc));
    } else if (kind === "design-md") {
      designMd = { path: f.path, sectionsChanged: diffDesignMd(baseSrc, headSrc) };
    }
  }
  // A token moved between files is neither added nor removed.
  for (const r of [...tokenDiffs.removed]) {
    const a = tokenDiffs.added.find((x) => x.name === r.name);
    if (a) { tokenDiffs.removed.splice(tokenDiffs.removed.indexOf(r), 1); tokenDiffs.added.splice(tokenDiffs.added.indexOf(a), 1); if (norm(a.value) !== norm(r.value)) tokenDiffs.changed.push({ name: r.name, mode: r.mode, from: r.value, to: a.value, file: a.file }); }
  }
  if (!sysFiles.length) return null;

  // ---- blast radius: base-side usages of every changed / removed / renamed token and breaking component change
  const baseTokens = {};
  for (const f of sysFiles.filter((x) => x.kind === "tokens")) Object.assign(baseTokens, cssTokenMap(show(mergeBase, f.path), f.path));
  const aliasesOf = (name) => Object.entries(baseTokens).filter(([, v]) => new RegExp(`var\\(\\s*${esc(name)}\\s*[,)]`).test(v)).map(([k]) => splitKey(k)[1]);
  const sysPaths = new Set(sysFiles.map((x) => x.path));
  // Fold Tailwind v4 aliases (`--color-x: var(--x)` in @theme) into the token they point to.
  for (const k of ["added", "removed", "renamed"]) {
    const list = tokenDiffs[k];
    const nameOf = (t) => t.from ?? t.name;
    for (const t of [...list]) {
      const target = String(t.value ?? "").replace(/\s/g, "").match(/^var\((--[\w-]+)\)$/)?.[1];
      const owner = target && list.find((x) => nameOf(x) === target);
      if (!owner) continue;
      (owner.aliases ??= []).push(nameOf(t));
      list.splice(list.indexOf(t), 1);
    }
  }
  const tokenItems = [
    ...tokenDiffs.removed.map((t) => [t, "removed", t.name]),
    ...tokenDiffs.renamed.map((t) => [t, "renamed", t.from]),
    ...tokenDiffs.changed.map((t) => [t, "changed", t.name]),
  ];
  const seenTok = new Map();
  for (const [t, change, name] of tokenItems) {
    if (!seenTok.has(name)) {
      const aliases = [...new Set([...(t.aliases ?? []), ...(name.startsWith("--") ? aliasesOf(name) : [])])];
      const re = tokenUseRegex(name, aliases);
      const needles = [name, ...aliases].map((n) => (n.startsWith("--") ? n.slice(2).replace(/^(color|radius|shadow|font|text|spacing|duration|ease|z)-/, "") : n.replace(/^[a-zA-Z]+\./, "").replace(/\./g, "-")));
      const base = countUses(grep(repo, mergeBase, needles), re, { skip: sysPaths });
      const atHead = change === "changed" ? null : countUses(grep(repo, head, needles), re, { skip: sysPaths });
      seenTok.set(name, { aliases, ...base, ...(atHead ? { remainingAtHead: atHead.usages } : {}) });
    }
    Object.assign(t, seenTok.get(name));
  }
  for (const c of components) {
    if (c.status === "added") continue;
    const names = c.exportsRemoved?.length ? c.exportsRemoved : [c.name];
    const lines = grep(repo, mergeBase, names.map((n) => `<${n}`));
    const all = countUses(lines, new RegExp(`<(?:${names.map(esc).join("|")})(?![\\w.])`, "g"), { skip: new Set([c.path]) });
    c.usages = all.usages; c.files = all.files;
    const removedValues = Object.entries(c.variantsRemoved ?? {}).flatMap(([axis, vs]) => vs.map((v) => ({ axis, v })));
    if (c.classification === "breaking" && !c.exportsRemoved?.length && c.status !== "removed") {
      // only call sites that use a removed variant / axis / prop are affected
      const re = new RegExp([
        ...removedValues.map(({ axis, v }) => `\\b${esc(axis)}=["'{]+${esc(v)}["'}]`),
        ...(c.axesRemoved ?? []).map((a) => `\\b${esc(a)}=`), ...(c.propsRemoved ?? []).map((p) => `\\b${esc(p)}=`),
      ].join("|") || "(?!)", "g");
      // whole opening tags from the base files, so attributes on later lines count (as migration's tagSrc does)
      const srcs = new Map();
      const tagLines = lines.filter((l) => l.file !== c.path).map((l) => {
        if (!srcs.has(l.file)) srcs.set(l.file, show(mergeBase, l.file) ?? "");
        const tag = names.map((n) => (l.text.includes(`<${n}`) ? openingTag(srcs.get(l.file), l.line, n) : "")).join(" ");
        return { ...l, text: tag.replace(/\s*\n\s*/g, " ") || l.text };
      });
      const hit = countUses(tagLines, re);
      c.affectedUsages = hit.usages; c.affectedFiles = hit.files;
    } else c.affectedUsages = c.classification === "additive" ? 0 : c.usages;
    if (c.classification === "breaking") {
      const at = countUses(grep(repo, head, names.map((n) => `<${n}`)), new RegExp(`<(?:${names.map(esc).join("|")})(?![\\w.])`, "g"), { skip: new Set([c.path]) });
      if (c.status === "removed" || c.exportsRemoved?.length) c.remainingAtHead = at.usages;
    }
  }

  // ---- classification + checks
  const tokenClass = tokenDiffs.removed.length || tokenDiffs.renamed.length ? "breaking" : tokenDiffs.changed.length ? "changed" : tokenDiffs.added.length ? "additive" : null;
  const classification = worst(tokenClass, ...components.map((c) => c.classification), sysFiles.some((f) => f.kind === "components-json" || f.kind === "tailwind-config") && !tokenClass ? "changed" : null);
  const breaking = [
    ...tokenDiffs.removed.map((t) => ({ item: t.name, reason: "token removed", usages: t.usages, remainingAtHead: t.remainingAtHead })),
    ...tokenDiffs.renamed.map((t) => ({ item: t.from, reason: `token renamed to ${t.to}`, usages: t.usages, remainingAtHead: t.remainingAtHead })),
    ...components.filter((c) => c.classification === "breaking").flatMap((c) => [
      ...(c.status === "removed" ? [{ item: `<${c.name}>`, name: c.name, reason: "component removed", usages: c.usages, remainingAtHead: c.remainingAtHead }] : []),
      ...(c.status !== "removed" ? (c.exportsRemoved ?? []).map((x) => ({ item: `<${x}>`, name: x, reason: "export removed", usages: c.usages, remainingAtHead: c.remainingAtHead })) : []),
      ...Object.entries(c.variantsRemoved ?? {}).flatMap(([axis, vs]) => vs.map((v) => ({ item: `<${c.name} ${axis}="${v}">`, name: c.name, reason: `variant ${axis}="${v}" removed`, usages: c.affectedUsages }))),
      ...(c.axesRemoved ?? []).map((a) => ({ item: `<${c.name} ${a}>`, name: c.name, reason: `variant axis ${a} removed`, usages: c.affectedUsages })),
      ...(c.propsRemoved ?? []).map((p) => ({ item: `<${c.name} ${p}>`, name: c.name, reason: `prop ${p} removed`, usages: c.affectedUsages })),
    ]),
  ].filter((b, i, all) => all.findIndex((x) => x.item === b.item && x.reason === b.reason) === i) // one row per item (a token removed from two files)
    .map((b) => {
      const onBase = migration.some((e) => e.old === b.item), inPr = !onBase && declaredInPr.some((e) => e.old === b.item);
      return { ...b, hasMigrationEntry: onBase || inPr, ...(inPr ? { migrationDeclaredInPr: true } : {}) };
    });
  const affected = [...tokenItems.map(([t]) => ({ usages: t.usages ?? 0, files: t.files ?? [] })), ...components.map((c) => ({ usages: c.affectedUsages ?? 0, files: c.affectedFiles ?? (c.affectedUsages ? c.files ?? [] : []) }))];
  const blastFiles = new Set(affected.flatMap((a) => a.files));
  const onlyDocs = sysFiles.every((f) => f.kind === "design-md");
  const checks = {
    designMdUpdated: !!designMd,
    statesPreserved: components.every((c) => !c.statesRemoved?.length),
    variantsPreserved: components.every((c) => !c.variantsRemoved && !c.axesRemoved?.length),
    breakingHasMigration: breaking.every((b) => b.hasMigrationEntry),
  };
  return {
    label: LABEL,
    classification,
    summary: summaryLine({ classification, tokenDiffs, components, designMd, blast: blastFiles.size }),
    files: sysFiles,
    tokens: Object.fromEntries(Object.entries(tokenDiffs).filter(([, v]) => v.length).map(([k, v]) => [k, v.map(({ aliases, ...t }) => ({ ...t, ...(aliases?.length ? { aliases } : {}), ...(t.files ? { files: t.files.slice(0, 10), fileCount: t.files.length } : {}) }))])),
    components: components.map((c) => ({ ...c, ...(c.files ? { files: c.files.slice(0, 10), fileCount: c.files.length } : {}), ...(c.affectedFiles ? { affectedFiles: c.affectedFiles.slice(0, 10) } : {}) })),
    ...(designMd ? { designMd } : {}),
    blastRadius: { usages: affected.reduce((n, a) => n + a.usages, 0), files: blastFiles.size },
    breaking,
    missingMigration: [...new Set(breaking.filter((b) => !b.hasMigrationEntry).map((b) => b.item))],
    migrationDeclaredInPr: [...new Set(breaking.filter((b) => b.migrationDeclaredInPr).map((b) => b.item))],
    checks: onlyDocs ? { designMdUpdated: true } : checks,
  };
}

function summaryLine({ classification, tokenDiffs: t, components, designMd }) {
  const parts = [];
  for (const [k, w] of [["added", "added"], ["changed", "changed"], ["removed", "removed"], ["renamed", "renamed"]]) if (t[k].length) parts.push(`${t[k].length} token${t[k].length === 1 ? "" : "s"} ${w}`);
  for (const c of components) parts.push(`${c.name} ${c.status}${c.classification !== "additive" && c.status === "modified" ? ` (${c.classification})` : ""}`);
  if (designMd) parts.push(`DESIGN.md (${designMd.sectionsChanged.join(", ") || "edited"})`);
  return `${classification}: ${parts.join("; ")}`;
}

/** Prompt block text: the system change and what the reviewer must check. */
export function renderSystemChange(sc) {
  if (!sc) return "";
  const out = [`Design-system change (label "${sc.label}"), classified ${sc.classification}. ${sc.summary}.`];
  out.push(`Blast radius: ${sc.blastRadius.usages} usages in ${sc.blastRadius.files} files on base are affected.`);
  const t = sc.tokens;
  for (const x of t.changed ?? []) out.push(`  token ${x.name} [${x.mode}] ${x.from ?? "(unset)"} → ${x.to ?? "(unset)"} · ${x.usages ?? 0} uses in ${x.fileCount ?? 0} files`);
  for (const x of t.removed ?? []) out.push(`  token ${x.name} removed · ${x.usages ?? 0} uses on base, ${x.remainingAtHead ?? 0} left at head`);
  for (const x of t.renamed ?? []) out.push(`  token ${x.from} → ${x.to} renamed · ${x.usages ?? 0} uses on base, ${x.remainingAtHead ?? 0} left at head`);
  for (const x of t.added ?? []) out.push(`  token ${x.name} added ${x.values ? Object.entries(x.values).map(([m, v]) => `[${m}] ${v}`).join(" · ") : `[${x.mode}] = ${x.value}`}`);
  for (const c of sc.components) {
    const bits = [
      c.variantsAdded && `variants added ${JSON.stringify(c.variantsAdded)}`, c.variantsRemoved && `variants removed ${JSON.stringify(c.variantsRemoved)}`,
      c.axesAdded && `axes added ${c.axesAdded.join(", ")}`, c.axesRemoved && `axes removed ${c.axesRemoved.join(", ")}`,
      c.statesRemoved && `states lost ${c.statesRemoved.join(", ")}`, c.statesAdded && `states added ${c.statesAdded.join(", ")}`,
      c.propsRemoved && `props removed ${c.propsRemoved.join(", ")}`, c.exportsRemoved && `exports removed ${c.exportsRemoved.join(", ")}`,
      c.defaultsChanged && `defaults ${c.defaultsChanged.map((d) => `${d.axis} ${d.from}→${d.to}`).join(", ")}`,
    ].filter(Boolean);
    out.push(`  component ${c.name} (${c.path}) ${c.status}, ${c.classification}${bits.length ? ": " + bits.join("; ") : ""} · ${c.usages ?? 0} uses${c.affectedUsages != null && c.affectedUsages !== c.usages ? `, ${c.affectedUsages} affected` : ""}${c.remainingAtHead != null ? `, ${c.remainingAtHead} left at head` : ""}`);
  }
  out.push(`Checks: DESIGN.md updated ${sc.checks.designMdUpdated ? "yes" : "NO"}${sc.checks.statesPreserved === false ? "; states NOT preserved" : ""}${sc.checks.variantsPreserved === false ? "; variants NOT preserved" : ""}${sc.missingMigration.length ? `; breaking without a Migration entry: ${sc.missingMigration.join(", ")}` : ""}${sc.migrationDeclaredInPr?.length ? `; Migration row declared in this PR (not on base; a human should check it): ${sc.migrationDeclaredInPr.join(", ")}` : ""}.`);
  return out.join("\n");
}

/** One markdown line for the top of the review comment. */
export function systemChangeHeader(sc) {
  if (!sc) return "";
  const gaps = [!sc.checks.designMdUpdated && "DESIGN.md not updated", sc.checks.statesPreserved === false && "states removed", sc.checks.variantsPreserved === false && "variants removed", sc.missingMigration.length && `no Migration entry for ${sc.missingMigration.map((x) => "`" + x + "`").join(", ")}`, sc.migrationDeclaredInPr?.length && `Migration row declared in this PR for ${sc.migrationDeclaredInPr.map((x) => "`" + x + "`").join(", ")} (please check it)`].filter(Boolean);
  return `**Design-system change** (${sc.classification}) · label \`${sc.label}\` · blast radius ${sc.blastRadius.usages} usages in ${sc.blastRadius.files} files${gaps.length ? ` · ${gaps.join(" · ")}` : ""}`;
}
