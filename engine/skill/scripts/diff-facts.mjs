#!/usr/bin/env node
// Facts about a PR diff, for the reviewing model (not findings). For each added line in a UI file: raw colours,
// palette classes, off-scale values, z-index, motion literals, raw elements that have a ui equivalent, clicks on
// non-interactive elements. Each fact says whether the same line already existed on base (P-1) or was moved.
// Plus per-file hints (data view without loading/empty/error, destructive handler without confirm, submit without
// pending) and new components that may re-implement an indexed one.
// Precomputed lookups (lookups.mjs): the nearest token for each raw value on an introduced line, and which indexed
// component a new component / raw element re-implements. `renderFacts` turns them into the prompt's Facts section.
//
//   node diff-facts.mjs --repo <dir> --base <ref> --head <ref> [--index <design-index.json>]

import { execFileSync } from "node:child_process";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { readJson, surfaceOf, UI_EXT, MARKUP_EXT, lineFacts, roleOf, classTokens, isIntroduced, gitPath, parseNameStatus } from "./lib.mjs";
import {
  LOOKUP_CONFIG, buildPool, provisionalTokens, tokenLookups, componentProfile, matchComponent, roleFromMarkup,
  replacesOf, declarationSlice, openingTag, propsOf,
} from "./lookups.mjs";
import { parseMigration, migrationFacts } from "./migration.mjs";
import { systemChangeFacts, LABEL as SYSTEM_LABEL } from "./system-change.mjs";

export const DESIGN_MD_PATHS = ["DESIGN.md", "docs/DESIGN.md", ".seam/DESIGN.md", "design.md"];

const git = (repo, ...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] });
const show = (repo, ref, path) => { try { return git(repo, "show", `${ref}:${path}`); } catch { return null; } };

/** Parse `git diff -U0` output into { path -> { added: [{line,text}], removed: [text] } }. */
export function parseUnifiedDiff(diff) {
  const files = {};
  let cur = null, newLine = 0, oldPath = null;
  for (const ln of diff.split("\n")) {
    if (ln.startsWith("diff --git")) { cur = null; continue; }
    if (ln.startsWith("+++ ")) {
      const p = gitPath(ln.slice(4)).replace(/^b\//, ""); // quoted names, and the tab git adds after a name with a space
      const key = p === "/dev/null" ? `deleted:${oldPath}` : p; // deleted files keep their removed lines (moved code)
      cur = files[key] ??= { added: [], removed: [] };
      continue;
    }
    if (ln.startsWith("--- ")) { oldPath = gitPath(ln.slice(4)).replace(/^a\//, ""); continue; }
    const h = ln.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (h) { newLine = +h[1]; continue; }
    if (!cur) continue;
    if (ln.startsWith("+")) cur.added.push({ line: newLine++, text: ln.slice(1) });
    else if (ln.startsWith("-")) cur.removed.push(ln.slice(1));
    else if (ln.startsWith(" ")) newLine++;
  }
  return files;
}

const ELEMENT_ROLE = { button: "button", input: "input", select: "select", textarea: "textarea", dialog: "dialog", table: "table" };

/** Facts on one added line that need the index (raw element where a ui component exists, etc.). */
export function elementFacts(text, uiByRole) {
  const out = [];
  for (const m of text.matchAll(/<(button|input|select|textarea|dialog|table)\b/g)) {
    const comp = uiByRole[ELEMENT_ROLE[m[1]]];
    out.push({ kind: comp ? "raw-element-with-ui-equivalent" : "raw-element", value: `<${m[1]}>`, ...(comp ? { use: `${comp.name} (${comp.path})` } : {}) });
  }
  if (/<(div|span|li|img|tr|td|p|section|article)\b[^>]*\bonClick=/.test(text) && !/\brole=/.test(text)) out.push({ kind: "click-on-non-interactive", value: text.trim().slice(0, 80) });
  if (/<(img|Image)\b/.test(text) && /\/?>/.test(text) && !/\balt=/.test(text)) out.push({ kind: "img-without-alt-on-line", value: "img" });
  if (/\bfixed\b[^"'`]*\binset-0\b|position:\s*fixed/.test(text)) out.push({ kind: "fixed-overlay", value: "fixed inset-0" });
  if (/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(?![.\d])/.test(text)) out.push({ kind: "zoom-blocked", value: text.trim().slice(0, 80) });
  if (/\b(?:hover|aria-selected|data-\[state=active\]):(?:font-(?:bold|semibold|medium)|p[xytrbl]?-\d|border-\d)/.test(text)) out.push({ kind: "state-changes-layout", value: text.match(/\b(?:hover|aria-selected|data-\[state=active\]):\S+/)[0] });
  if (/\btruncate\b/.test(text) && !/\btitle=/.test(text)) out.push({ kind: "truncate-without-title-on-line", value: "truncate" });
  if (/`\$\{[^}]+\}\s+\w+s`/.test(text)) out.push({ kind: "hand-built-plural", value: text.match(/`\$\{[^}]+\}\s+\w+s`/)[0] });
  return out;
}

/** Whole-file hints for the model (rulebook 30-review › States). Strings, not findings. */
export function fileHints(head, addedText) {
  const hints = [];
  const dataView = /\b(fetch\(|useQuery|useSWR|useSuspenseQuery|axios\.|await\s+\w+\.(?:get|list|find)|getServerSideProps|async function \w+\()/.test(head) && /\.map\(/.test(head);
  if (dataView) {
    const missing = [];
    if (!/isLoading|isPending|loading|Skeleton|Suspense|fallback=/.test(head)) missing.push("loading");
    if (!/\berror\b|isError|catch\s*\(|ErrorBoundary/.test(head)) missing.push("error");
    if (!/\.length\s*===?\s*0|length\s*<\s*1|!\w+\.length|EmptyState|isEmpty|No \w+ (yet|found)/.test(head)) missing.push("empty");
    if (missing.length) hints.push(`data view (request + .map) with no visible branch for: ${missing.join(", ")} (ST-1)`);
  }
  if (/(?<!\.)\b(delete|remove|revoke|destroy|cancelSubscription|archive)\w*\s*\(|on(?:Delete|Remove|Revoke)\b/i.test(addedText) && !/confirm\(|AlertDialog|Dialog|undo|Undo/.test(head)) hints.push("destructive handler with no confirm dialog or undo in the file (ST-5)");
  if (/onSubmit|type=["']submit["']|useMutation|action=\{/.test(addedText) && !/pending|isSubmitting|isPending|loading|useFormStatus|disabled=\{/.test(head)) hints.push("submit / mutation with no pending or disabled state in the file (ST-3)");
  if (/\btransform|translate-|scale-|animate-|motion\.|@keyframes/.test(addedText) && !/motion-safe:|motion-reduce:|prefers-reduced-motion|useReducedMotion|MotionConfig/.test(head)) hints.push("new movement with no reduced-motion handling in the file (MO-6)");
  if (/outline-none|outline:\s*none/.test(addedText) && !/focus-visible:/.test(head)) hints.push("outline removed with no focus-visible style anywhere in the file (A11Y-2)");
  return hints;
}

// ---------- complex widgets the PR hand-rolls (rulebook 40-evolve › first-use widgets) ----------

/** Catalog of composite widgets with their own keyboard / ARIA model. `role` / `names` find an existing system
 * component in the index; variants and states are the default package a proposal starts from (EV-2). */
export const WIDGETS = {
  "data-table": {
    label: "data table", name: "DataTable", file: "data-table.tsx", role: "table", names: /data-?table|^table$/i, headless: "TanStack Table on the repo's Table primitives",
    variants: { density: ["compact", "default"], selection: ["none", "multiple"] },
    states: ["loading (skeleton rows)", "empty (first use, with action)", "no results (clear filters)", "error (retry)", "sorted asc / desc (aria-sort)", "row selected / all selected / indeterminate", "page n of m"],
    parts: ["Table, TableHeader, TableRow, TableHead (sortable), TableCell (numeric: tabular-nums)", "toolbar (search, filters)", "pagination", "row-selection Checkbox"],
  },
  stepper: {
    label: "stepper", name: "Stepper", file: "stepper.tsx", names: /stepper|steps?$|wizard/i, headless: null,
    variants: { orientation: ["horizontal", "vertical"], size: ["sm", "default"] },
    states: ["upcoming", "current (aria-current=\"step\")", "complete", "error", "disabled"],
    parts: ["Stepper (ol)", "StepperItem (li, label + description)", "StepperIndicator"],
  },
  "date-picker": {
    label: "date picker", name: "DatePicker", file: "date-picker.tsx", names: /date-?picker|calendar/i, headless: "react-day-picker in a Popover",
    variants: { mode: ["single", "range"], size: ["sm", "default"] },
    states: ["closed / open", "focus-visible on the day grid", "today", "selected", "disabled dates", "invalid", "empty (placeholder)"],
    parts: ["Calendar (role=grid, arrow-key navigation)", "trigger Button", "Popover"],
  },
  combobox: {
    label: "combobox", name: "Combobox", file: "combobox.tsx", role: "select", names: /combo-?box|autocomplete|typeahead|command/i, headless: "Radix Popover + cmdk, or Headless UI Combobox",
    variants: { size: ["sm", "default"], selection: ["single", "multiple"] },
    states: ["closed / open", "focus-visible", "active option (aria-activedescendant)", "selected", "loading options", "no matches", "disabled", "invalid"],
    parts: ["input (role=combobox, aria-expanded, aria-controls)", "listbox / option", "empty and loading rows"],
  },
  tabs: {
    label: "tab set", name: "Tabs", file: "tabs.tsx", role: "tabs", names: /tabs?$/i, headless: "Radix Tabs",
    variants: { variant: ["underline", "pills"], size: ["sm", "default"] },
    states: ["selected (aria-selected)", "focus-visible", "hover", "disabled", "arrow-key roving focus"],
    parts: ["TabsList (role=tablist)", "TabsTrigger (role=tab)", "TabsContent (role=tabpanel)"],
  },
  "dropdown-menu": {
    label: "dropdown menu", name: "DropdownMenu", file: "dropdown-menu.tsx", role: "popover", names: /menu|dropdown|popover/i, headless: "Radix DropdownMenu",
    variants: { align: ["start", "end"], item: ["default", "destructive"] },
    states: ["closed / open", "focus-visible", "highlighted item", "disabled item", "Esc and outside click close, focus returns to trigger"],
    parts: ["trigger", "content (role=menu)", "item (role=menuitem)", "separator"],
  },
  "option-picker": {
    label: "option picker", name: "RadioGroup (cards / segmented)", file: "radio-group.tsx", role: "radio", names: /radio|segmented|toggle-?group|option-?picker/i, headless: "Radix RadioGroup or ToggleGroup",
    variants: { variant: ["cards", "segmented"], size: ["sm", "default"] },
    states: ["selected (aria-checked)", "focus-visible", "hover", "disabled / unavailable (reason shown)", "arrow-key roving focus"],
    parts: ["RadioGroup (role=radiogroup)", "RadioGroupItem (role=radio)"],
  },
  accordion: {
    label: "accordion", name: "Accordion", file: "accordion.tsx", role: "accordion", names: /accordion|collapsible|disclosure/i, headless: "Radix Accordion",
    variants: { type: ["single", "multiple"] },
    states: ["open / closed (aria-expanded)", "focus-visible", "disabled"],
    parts: ["AccordionItem", "AccordionTrigger (button)", "AccordionContent (region)"],
  },
};


/** Which catalog widgets a file's introduced code hand-rolls. Evidence comes from added lines only. */
export function detectWidgets(addedText) {
  const t = addedText, out = [];
  const add = (kind, evidence) => out.push({ kind, evidence: evidence.filter(Boolean) });
  if (/<table\b|<thead\b|role=["']grid["']/.test(t)) {
    const ev = [
      /aria-sort|sortBy|sortKey|sortDir|setSort\w*\(|\.sort\(/.test(t) && "sort",
      /set(?:Query|Search|Filter)\w*\(|\.filter\(/.test(t) && "search / filter",
      /select(?:ed|All)|type=["']checkbox["']/.test(t) && "row selection",
      /setPage\w*\(|pageSize|pageCount|pagination|\bPrev(?:ious)?\b/.test(t) && "pagination",
    ];
    if (ev.filter(Boolean).length >= 2) add("data-table", ev);
  }
  if (/\bset(?:Current|Active)?Step\(|\b(?:current|active)Step\b|\[\s*step\s*,\s*setStep\s*\]/.test(t) && (/\bsteps?\s*(?:=|\.map|\.length)/.test(t) || /Step \{|step === \d|step < \d|of \{?\w*\.length/.test(t))) add("stepper", ["step state", /\.map\(/.test(t) && "steps rendered from a list"]);
  if (/daysInMonth|getDay\(\)|startOfMonth|new Date\([^)]*,\s*[^)]*\+\s*1,\s*0\)|role=["']grid["'][^>]*calendar|<Calendar\b/i.test(t) && !/from ["'](?:react-day-picker|@\/components\/ui\/calendar)/.test(t)) add("date-picker", ["hand-built calendar grid"]);
  if (/role=["'](?:combobox|listbox)["']|aria-activedescendant/.test(t) || (/<input\b/.test(t) && /["']ArrowDown["']/.test(t) && /\.filter\(/.test(t))) add("combobox", ["text input + filtered option list"]);
  if (/role=["']tablist["']/.test(t) || (/\bset(?:Active|Selected|Current)?Tab\(/.test(t) && /\.map\(/.test(t))) add("tabs", ["tab state + buttons"]);
  if (/\bset(?:Is)?(?:Menu)?Open\(/.test(t) && /\babsolute\b/.test(t) && /mousedown|contains\(|onBlur|click-?outside/i.test(t) && /\.map\(/.test(t)) add("dropdown-menu", ["open state + absolutely positioned list + outside-click handling"]);
  if (/\.map\(\s*\(?[\w\s,{}]*\)?\s*=>[\s\S]{0,1200}?type=["']radio["']/.test(t) && /\bchecked=\{|===\s*\w+\s*\?/.test(t)) add("option-picker", ["grid of restyled radio options"]);
  else if (/\.map\(\s*\(?[\w\s,{}]*\)?\s*=>[\s\S]{0,600}?onClick=\{\(\)\s*=>\s*set(?:Selected|Spot|Seat|Option|Choice|Plan|Size|Amount|Design|Value)\w*\(/.test(t) && /aria-pressed|aria-checked|===\s*\w+\s*\?/.test(t)) add("option-picker", ["single-choice grid of clickable options"]);
  if (/\bset(?:Open|Expanded)\w*\(\s*(?:\w+\s*===|\(\w+\)\s*=>\s*\w+\s*===)/.test(t) && /aria-expanded|\bopen\s*===|expanded\s*===/.test(t) && /\.map\(/.test(t)) add("accordion", ["expand / collapse per item"]);
  return out;
}

/** Index component that already covers a widget kind, if any. */
export function systemComponentFor(kind, index) {
  const w = WIDGETS[kind];
  return (index?.components ?? []).find((c) => c.layer === "primitive" && ((w.role && c.role === w.role) || w.names.test(c.name) || w.names.test(basename(c.path).replace(/\.\w+$/, "")))) ?? null;
}

// ---------- copied debt: introduced code that repeats something already on base in another file ----------

const DEBT_KINDS = new Set(["raw-colour", "palette-class", "arbitrary-value", "z-index", "duration", "easing-literal", "transition-all", "ease-in", "scale-0", "outline-none-without-focus-visible-on-line", "100vh", "click-on-non-interactive", "truncate-without-title-on-line"]);

/** One `git grep -F` over the base for many patterns. Returns pattern → { uses, at } (first hit outside `skipPath`). */
export function baseHits(repo, ref, patterns) {
  const pats = [...new Set(patterns.filter((p) => p && p.length >= 3))];
  const out = new Map();
  if (!pats.length) return out;
  let rows = "";
  try {
    rows = execFileSync("git", ["-C", repo, "grep", "-I", "-n", "-F", "-i", "-f", "-", ref, "--", ...["tsx", "jsx", "ts", "js", "css", "scss", "html", "vue", "svelte", "astro", "mdx"].map((e) => `*.${e}`)],
      { encoding: "utf8", input: pats.join("\n") + "\n", maxBuffer: 256 << 20, stdio: ["pipe", "pipe", "ignore"] });
  } catch { return out; } // exit 1: no match
  const hits = rows.split("\n").map((r) => r.match(/^[^:]+:([^:]+):(\d+):(.*)$/)).filter(Boolean).filter((m) => surfaceOf(m[1]) !== "other");
  for (const p of pats) {
    const re = new RegExp(`(?<![\\w-])${p.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`);
    const at = hits.filter((m) => re.test(m[3].toLowerCase()));
    if (at.length) out.set(p, { uses: at.length, files: new Set(at.map((m) => m[1])).size, at: at.slice(0, 50).map((m) => ({ path: m[1], line: +m[2], text: m[3].trim() })) });
  }
  return out;
}

export function diffFacts({ repo, base, head, index, today, designMd }) {
  const mergeBase = git(repo, "merge-base", base, head).trim();
  const nameStatus = parseNameStatus(git(repo, "diff", "--name-status", "-M", `${mergeBase}`, head));
  const parsed = parseUnifiedDiff(git(repo, "diff", "-U0", "-M", mergeBase, head));
  const allRemoved = new Set(Object.values(parsed).flatMap((f) => f.removed.map((t) => t.trim())).filter((t) => t.length > 8));
  const ui = (index?.components ?? []).filter((c) => c.layer === "primitive");
  const uiByRole = Object.fromEntries(ui.filter((c) => c.role).map((c) => [c.role, c]));
  const indexedByRole = {};
  for (const c of index?.components ?? []) if (c.role) (indexedByRole[c.role] ??= []).push(c);
  const uiPath = index?.stack?.uiPath;
  const designSource = (p) => /(^|\/)(globals|theme|tokens)\.(css|scss)$|tailwind\.config|components\.json|DESIGN\.md$/.test(p) || (uiPath && p.startsWith(uiPath + "/"));

  const hasColourTokens = (index?.tokens ?? []).some((t) => t.type === "color");
  const pool = buildPool(index, { provisional: hasColourTokens ? [] : provisionalTokens(baseColourUsages(repo, mergeBase)) });
  const changed = new Set(nameStatus.map((r) => r.paths[r.paths.length - 1]));
  const profiles = (index?.components ?? []).filter((c) => !changed.has(c.path) || show(repo, mergeBase, c.path) != null).map((c) => {
    const src = show(repo, mergeBase, c.path) ?? show(repo, head, c.path);
    return src ? componentProfile(c, src, pool) : null;
  }).filter(Boolean);
  const profileRoles = new Set(profiles.map((p) => p.c.role).filter(Boolean));
  const tokenFacts = [];
  const componentFacts = [];
  const paletteTokens = [];

  const files = [];
  const newComponents = [];
  const widgets = [];
  const migFiles = [];
  for (const { status, paths } of nameStatus) {
    const path = paths[paths.length - 1];
    const entry = { path, status: status[0] === "A" ? "added" : status[0] === "D" ? "removed" : status[0] === "R" ? "renamed" : "modified", surface: surfaceOf(path) };
    if (status[0] === "R") entry.previousPath = paths[0];
    files.push(entry);
    if (entry.status === "removed" || !UI_EXT.test(path)) continue;
    const d = parsed[path] ?? { added: [], removed: [] };
    const headSrc = show(repo, head, path) ?? "";
    const baseSrc = show(repo, mergeBase, entry.previousPath ?? path) ?? "";
    const baseLines = new Set(baseSrc.split("\n").map((l) => l.trim()).filter(Boolean));
    entry.addedLines = d.added.length;
    entry.designSource = !!designSource(path);
    entry.facts = [];
    if (entry.surface !== "other") migFiles.push({ path, removed: d.removed, added: d.added.map((a) => ({ ...a, onBase: baseLines.has(a.text.trim()), moved: !baseLines.has(a.text.trim()) && allRemoved.has(a.text.trim()), tagSrc: (tag) => openingTag(headSrc, a.line, tag) })) });
    for (const { line, text } of d.added) {
      const t = text.trim();
      if (!t) continue;
      const onBase = baseLines.has(t), moved = !onBase && allRemoved.has(t);
      if (!onBase && !moved && entry.surface !== "other" && !/^--[\w-]+\s*:/.test(t)) {
        for (const x of tokenLookups(text, pool, { css: /\.(css|scss)$/.test(path) })) tokenFacts.push({ file: path, line, ...x });
      }
      const facts = [...lineFacts(text), ...(MARKUP_EXT.test(path) ? elementFacts(text, uiByRole) : [])];
      if (!onBase && !moved && /\.(css|scss)$/.test(path)) {
        for (const t of paletteStepTokens(text, index)) {
          facts.push({ kind: "palette-step-token", value: `${t.token}: ${t.value}` });
          paletteTokens.push({ file: path, line, ...t });
        }
      }
      if (!facts.length) continue;
      for (const f of facts) entry.facts.push({ line, ...f, ...(onBase ? { alsoOnBase: true } : {}), ...(moved ? { moved: true } : {}) });
    }
    const covered = [];
    if (MARKUP_EXT.test(path)) {
      entry.hints = fileHints(headSrc, d.added.map((a) => a.text).join("\n"));
      if (entry.surface !== "other") {
        const introduced = d.added.filter((a) => isIntroduced(a.text, baseLines, allRemoved));
        for (const w of detectWidgets(introduced.map((a) => a.text).join("\n"))) {
          const sys = systemComponentFor(w.kind, index);
          const anchor = introduced.find((a) => WIDGET_ANCHOR[w.kind]?.test(a.text)) ?? introduced[0];
          widgets.push({ kind: w.kind, file: path, line: anchor?.line ?? 1, evidence: w.evidence, proposal: WIDGETS[w.kind].name, ...(sys ? { systemHas: `${sys.name} (${sys.path})` } : {}) });
        }
      }
      // new component declarations on added lines
      for (const { line, text } of d.added) {
        const m = text.match(/(?:export\s+(?:default\s+)?)?(?:function|const)\s+([A-Z]\w*)\s*(?:=|\()/);
        if (!m) continue;
        const name = m[1];
        const role = roleOf(name) ?? (entry.status === "added" ? roleOf(basename(path).replace(/\.\w+$/, "")) : null);
        if (/Page$|Layout$|Loading$|^Error$|^[A-Z0-9_]+$/.test(name)) continue;
        const existing = (indexedByRole[role] ?? []).filter((c) => c.path !== path);
        newComponents.push({ name, path, line, role, ...(existing.length ? { sameRoleAs: existing.map((c) => `${c.name} (${c.path}, ${c.layer})`) } : {}) });
        if (entry.surface === "other") continue;
        const slice = declarationSlice(headSrc, line);
        const cand = {
          path, pool, role: role ?? roleFromMarkup(slice), classes: classTokens(slice), replaces: replacesOf(slice), props: propsOf(slice),
          composes: [...slice.matchAll(/<([A-Z]\w*)/g)].map((x) => x[1]),
        };
        const hit = matchComponent(cand, profiles);
        const inUi = uiPath && path.startsWith(uiPath + "/");
        if (hit) componentFacts.push({ file: path, line, element: name, ...hit, ...(entry.status === "added" && !inUi && /, primitive\)$/.test(hit.matchesComponent) ? { reason: `${hit.reason}; new file outside ${uiPath} re-implements a ui component` } : {}) });
        if (hit) covered.push([path, line, line + slice.split("\n").length - 1]);
      }
      // raw native elements on introduced lines, outside the new components above
      for (const { line, text } of d.added) {
        if (covered.some(([p, a, b]) => p === path && line >= a && line <= b) || entry.surface === "other") continue;
        if (!isIntroduced(text, baseLines, allRemoved)) continue;
        for (const m of text.matchAll(/<(button|input|select|textarea|table|div)\b/g)) {
          const tagSrc = openingTag(headSrc, line, m[1]);
          const role = m[1] === "div" ? roleFromMarkup(tagSrc) : { button: "button", input: "input", select: "select", textarea: "textarea", table: "table" }[m[1]];
          if (!role || !profileRoles.has(role)) continue;
          const hit = matchComponent({ path, pool, role, classes: classTokens(tagSrc), replaces: m[1] === "div" ? [] : [m[1]], props: [] }, profiles);
          if (hit) componentFacts.push({ file: path, line, element: `<${m[1]}>`, ...hit });
        }
      }
    }
  }
  const inherited = markCopiedDebt(repo, mergeBase, files, head);
  const inheritedPairs = inherited.pairs ?? []; // fg + bg pairs that co-occur on base (contrast findings on them are copied debt)
  delete inherited.pairs;
  const counts = {};
  for (const f of files) for (const x of f.facts ?? []) if (!x.alsoOnBase && !x.moved) counts[x.kind] = (counts[x.kind] ?? 0) + 1;
  const lookups = { config: { colour: LOOKUP_CONFIG.colour, component: LOOKUP_CONFIG.component }, provisionalTokens: pool.provisional ? pool.colors.map((c) => `${c.name} ${c.value} (${c.uses} uses on base)`) : undefined, tokens: tokenFacts, components: componentFacts };
  // Migration (DESIGN.md › Migration at head, else the caller's) and system-change facts (migration.mjs, system-change.mjs).
  // Enforcement reads the Migration table from BASE; rows only at head are "declared in this PR" (they cover a
  // breaking change, but the comment says so for a human to check). No DESIGN.md on base → the caller's (proposal).
  const mdAt = (ref) => DESIGN_MD_PATHS.map((p) => show(repo, ref, p)).find((x) => x != null) ?? null;
  const baseMig = parseMigration(mdAt(mergeBase) ?? designMd ?? null);
  const headMig = parseMigration(mdAt(head));
  const declaredInPr = headMig.entries.filter((e) => !baseMig.entries.some((b) => b.old === e.old));
  const migration = migrationFacts({ ...baseMig, files: migFiles, ...(today ? { today } : {}) });
  migration.declaredInPr = declaredInPr.map(({ match, ...e }) => e);
  const systemChange = systemChangeFacts({ repo, mergeBase, head, files, index, show: (ref, p) => show(repo, ref, p), migration: baseMig.entries, declaredInPr });
  const labels = systemChange ? [SYSTEM_LABEL] : [];
  return { base, head, mergeBase, designSourceChanged: files.some((f) => f.designSource), counts, files, newComponents, widgets, paletteTokens, inherited, inheritedPairs, lookups, labels, systemChange, migration };
}

const PALETTE_STEP = /^--(?:color-)?([a-z]+(?:-[a-z]+)*)-(50|[1-9]00|950)$/;

/**
 * New custom properties on a line whose value points at a FIXED palette step (`--change-hue: var(--color-azure-500, …)`)
 * while the repo has semantic colour tokens: a colour that ignores the repo's themes and dark mode (TOK-1, TOK-6).
 * Class-name lint cannot see it (the value lives in CSS). A step is a `--color-<hue>-<50…950>` name or a token the
 * index tiers as primitive.
 */
export function paletteStepTokens(text, index) {
  const tokens = index?.tokens ?? [];
  if (!tokens.some((t) => t.type === "color" && t.tier === "semantic")) return [];
  const primitive = new Set(tokens.filter((t) => t.tier === "primitive" && t.type === "color").map((t) => t.css));
  const out = [];
  for (const m of String(text).matchAll(/(?:^|[{;])\s*(--[\w-]+)\s*:\s*([^;}]+)/g)) {
    const [, token, value] = m;
    const ref = [...value.matchAll(/var\(\s*(--[\w-]+)/g)].map((x) => x[1]).find((r) => PALETTE_STEP.test(r) || primitive.has(r));
    if (ref && !PALETTE_STEP.test(token) && !primitive.has(token)) out.push({ token, value: value.trim(), paletteStep: ref });
  }
  return out;
}

const WIDGET_ANCHOR = {
  "data-table": /<table\b|role=["']grid/, stepper: /Step\b|step/, "date-picker": /daysInMonth|getDay|Calendar|calendar/, combobox: /combobox|listbox|<input\b/,
  tabs: /tablist|Tab\(/, "dropdown-menu": /Open\(|absolute/, "option-picker": /\.map\(/, accordion: /aria-expanded|\.map\(/,
};

const PAIR_FG = /^(?:[a-z-]+:)*(?:text|border|ring|outline|fill|stroke|decoration|placeholder)-/, PAIR_BG = /^(?:[a-z-]+:)*(?:bg|from|via|to)-/;

/** Colour pairs (fg class + bg class on the same or the next introduced line) that also co-occur within 2 lines on base.
 *  Marks both facts `pairOnBase: "path:line"`; a pair whose classes exist on base only apart is a new pair (new drift, P-11). */
export function pairsOnBase(file, facts, hits) {
  const colours = facts.filter((x) => (x.kind === "raw-colour" || x.kind === "palette-class") && !x.alsoOnBase && !x.moved);
  const out = [];
  for (const fg of colours.filter((x) => PAIR_FG.test(String(x.value)))) {
    for (const bg of colours.filter((x) => PAIR_BG.test(String(x.value)) && Math.abs(x.line - fg.line) <= 1)) {
      const a = hits.get(String(fg.value).replace(/ \(>300ms\)$/, ""))?.at ?? [], b = hits.get(String(bg.value))?.at ?? [];
      const hit = a.find((x) => b.some((y) => y.path === x.path && Math.abs(y.line - x.line) <= 2));
      if (!hit) continue;
      const from = `${hit.path}:${hit.line}`;
      fg.pairOnBase ??= from; bg.pairOnBase ??= from;
      out.push({ file, line: fg.line, fg: fg.value, bg: bg.value, from });
    }
  }
  return out;
}

/** Marks introduced debt facts whose value (or whole line) already exists on base, and returns the summary list. */
export function markCopiedDebt(repo, ref, files, head = "HEAD") {
  const cands = [];
  for (const f of files) for (const x of f.facts ?? []) {
    if (x.alsoOnBase || x.moved || !DEBT_KINDS.has(x.kind)) continue;
    cands.push({ f, x, value: String(x.value).replace(/ \(>300ms\)$/, "") });
  }
  if (!cands.length) return [];
  const lineText = new Map();
  for (const f of files) {
    if (!cands.some((c) => c.f === f)) continue;
    const src = show(repo, head, f.path) ?? "";
    lineText.set(f.path, src.split("\n"));
  }
  const lineOf = (c) => (lineText.get(c.f.path)?.[c.x.line - 1] ?? "").trim();
  const hits = baseHits(repo, ref, [...cands.map((c) => c.value), ...cands.map(lineOf).filter((t) => t.length >= 16)]);
  const out = [];
  for (const c of cands) {
    const h = hits.get(c.value);
    if (!h) continue;
    const own = [c.f.path, c.f.previousPath].filter(Boolean);
    if (h.uses < 2 && !h.at.some((a) => own.includes(a.path))) continue; // one use elsewhere on base: new drift, not debt
    const t = lineOf(c);
    const same = t.length >= 16 ? hits.get(t)?.at.find((a) => a.text === t) : null;
    const ex = same ?? h.at[0];
    c.x.onBase = { uses: h.uses, files: h.files, example: `${ex.path}:${ex.line}` };
    if (same) c.x.copiedLine = `${same.path}:${same.line}`;
    out.push({ file: c.f.path, line: c.x.line, kind: c.x.kind, value: c.value, from: `${ex.path}:${ex.line}`, uses: h.uses, ...(same ? { wholeLine: true } : {}) });
  }
  out.pairs = files.flatMap((f) => (cands.some((c) => c.f === f) ? pairsOnBase(f.path, f.facts, hits) : []));
  return out;
}

/** Raw colour usages on the base side (git grep), for provisional tokens when the repo has none. */
export function baseColourUsages(repo, ref) {
  let out = "";
  try { out = git(repo, "grep", "-I", "-E", "-e", "#[0-9a-fA-F]{3,8}", "-e", "(rgba?|hsla?|oklch|oklab)\\(", ref, "--", ...["tsx", "jsx", "ts", "js", "css", "scss", "html", "vue", "svelte", "astro", "mdx"].map((e) => `*.${e}`)); } catch { return []; }
  const counts = new Map();
  for (const row of out.split("\n")) {
    const m = row.match(/^[^:]+:([^:]+):(.*)$/);
    if (!m || surfaceOf(m[1]) === "other" || /\.config\.|\.d\.ts$/.test(m[1]) || /^\s*--[\w-]+\s*:/.test(m[2])) continue;
    for (const f of lineFacts(m[2])) {
      if (f.kind !== "raw-colour") continue;
      const v = f.value.replace(/^[a-z-]+-\[|\]$/g, "").replace(/_/g, " ").toLowerCase();
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
  }
  return [...counts].map(([value, count]) => ({ value, count }));
}

/** Compact Facts section for the review prompt: one row per (file, raw value), lines grouped; capped. */
export function renderFacts(lookups, cfg = LOOKUP_CONFIG, { widgets, inherited, inheritedPairs, paletteTokens } = {}) {
  if (!lookups) return "";
  const c = cfg.colour, out = [];
  const groups = new Map();
  for (const f of lookups.tokens) {
    const k = `${f.file}\u0000${f.raw}`;
    const g = groups.get(k) ?? { ...f, lines: [] };
    if (!g.lines.includes(f.line)) g.lines.push(f.line);
    groups.set(k, g);
  }
  const order = { "near-duplicate": 0, "off-palette": 1, "off-scale": 2, exact: 3 };
  const rows = [...groups.values()].sort((a, b) => a.file.localeCompare(b.file) || (order[a.verdict] ?? 4) - (order[b.verdict] ?? 4) || a.lines[0] - b.lines[0]);
  out.push(`Nearest tokens. Colours: ${c.scale}; exact < ${c.exact}, near-duplicate < ${c.nearDuplicate}, else off-palette. Numbers: distance to the nearest step (px / ms / bezier); exact = on the scale.`);
  if (lookups.provisionalTokens) out.push(`No colour tokens in the repo: provisional tokens = base-side brand + recurring raw colours: ${lookups.provisionalTokens.join("; ")}.`);
  let file = null;
  for (const r of rows.slice(0, cfg.prompt.maxTokenRows)) {
    if (r.file !== file) { out.push(r.file); file = r.file; }
    const ls = r.lines.slice(0, cfg.prompt.maxLinesPerRow).join(",") + (r.lines.length > cfg.prompt.maxLinesPerRow ? ` +${r.lines.length - cfg.prompt.maxLinesPerRow}` : "");
    const extra = [r.alternative ? `or ${r.alternative}` : null, r.aliases ? `same value: ${r.aliases.join(", ")}` : null, r.stock ? "Tailwind default" : null].filter(Boolean).join("; ");
    out.push(`  L${ls} ${r.raw} [${r.kind}] → ${r.verdict}: ${r.nearestToken} = ${r.tokenValue}, ${r.unit} ${r.distance}; use ${r.use}${extra ? ` (${extra})` : ""}`);
  }
  if (rows.length > cfg.prompt.maxTokenRows) out.push(`  … ${rows.length - cfg.prompt.maxTokenRows} more rows in diff-facts.json › lookups.tokens`);
  if (!rows.length) out.push("  (no raw values on introduced lines)");
  const w = cfg.component.weights;
  out.push("", `Component matches (score = ${w.role}·same role + ${w.element}·same native element + ${w.classes}·class Jaccard vs the best variant + ${w.props}·prop overlap; no role match = Jaccard alone; shown ≥ ${cfg.component.threshold}).`);
  const comps = lookups.components.slice(0, cfg.prompt.maxComponentRows);
  for (const m of comps) out.push(`  ${m.file}:${m.line} ${m.element} → ${m.matchesComponent}${m.variantGuess ? ` ${m.variantGuess}` : ""} · ${m.score} · ${m.reason}`);
  if (lookups.components.length > comps.length) out.push(`  … ${lookups.components.length - comps.length} more in diff-facts.json › lookups.components`);
  if (!comps.length) out.push("  (no new component or raw element matches an indexed component)");
  if (paletteTokens?.length) {
    out.push("", "New tokens built on a fixed palette step (the repo has semantic colour tokens; this colour ignores its themes and dark mode unless each mode maps it, TOK-1 / TOK-6; lint cannot see CSS values):");
    for (const t of paletteTokens.slice(0, 12)) out.push(`  ${t.file}:${t.line} ${t.token}: ${t.value} → ${t.paletteStep}`);
    if (paletteTokens.length > 12) out.push(`  … ${paletteTokens.length - 12} more in diff-facts.json › paletteTokens`);
  }
  if (widgets) {
    out.push("", "Hand-rolled complex widgets (introduced lines; own keyboard / ARIA model → one EV proposal each, rulebook 40-evolve):");
    for (const w of widgets) out.push(`  ${w.file}:${w.line} ${w.kind} (${w.evidence.join(", ")}) → ${w.systemHas ? `system has ${w.systemHas}: reuse` : `no system component: propose <${w.proposal}>`}`);
    if (!widgets.length) out.push("  (none)");
  }
  if (inherited) {
    const max = cfg.prompt.maxTokenRows;
    out.push("", "Copied from base (value already in this file on base, or used 2+ times on base; wholeLine = the exact line exists on base). Debt the PR repeats, not new drift: at most ONE grouped `warn` with origin copied-from-base, never block:");
    const byVal = new Map();
    for (const r of inherited) { const k = `${r.kind}\u0000${r.value}`; const g = byVal.get(k) ?? { ...r, where: [] }; g.where.push(`${r.file}:${r.line}${r.wholeLine ? "*" : ""}`); byVal.set(k, g); }
    for (const g of [...byVal.values()].slice(0, max)) out.push(`  ${g.value} [${g.kind}] at ${g.where.slice(0, 6).join(", ")}${g.where.length > 6 ? ` +${g.where.length - 6}` : ""} · on base ${g.uses}× e.g. ${g.from}`);
    if (byVal.size > max) out.push(`  … ${byVal.size - max} more in diff-facts.json › inherited`);
    if (!inherited.length) out.push("  (none)");
    if (inheritedPairs?.length) {
      out.push("  Pairs on base (fg + bg together within 2 lines on base; a contrast finding on such a pair is copied debt, on any other pair it is new drift):");
      for (const p of inheritedPairs.slice(0, max)) out.push(`    ${p.fg} + ${p.bg} at ${p.file}:${p.line} · on base at ${p.from}`);
    }
  }
  return out.join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const get = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
  const repo = get("--repo", ".");
  const index = readJson(get("--index", join(repo, ".seam/design-index.json")));
  console.log(JSON.stringify(diffFacts({ repo, base: get("--base", "main"), head: get("--head", "HEAD"), index }), null, 2));
}
