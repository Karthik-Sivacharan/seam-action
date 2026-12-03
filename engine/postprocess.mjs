// Post-processing of the model's review, before caps and rendering (runner-only; not part of the skill):
//   1. one finding per problem: findings that share a root cause are merged into one with a row per location;
//   2. debt the PR copied from base becomes ONE grouped `warn` (`suggest` when it is all the PR has; never block), detected from diff facts + the model's tag;
//   3. Questions keep only genuine uncertainty: confirmed problems move to "Also noticed", the "Q ·" prefix is stripped;
//   4. every hand-rolled complex widget in the facts gets a reusable-component proposal (name, variants, states);
//   5. verdict tiers (P-13): on a PR with no block and no warn that is a real defect, nit-class warns become `suggest`
//      so the verdict is "Ready · nits" instead of "Fix before merge"; the model's `credit` list passes through (P-12);
//   0. (first) lint (80-lint › LNT-6): design-rule violations the repo's own linter reported on introduced lines become
//      ONE grouped finding with a row per location, severity from how the repo enforces the rule; model findings that
//      re-derive one of them (same file, line ±1, same rule family) are folded into it.

import { lineFacts } from "./lib.mjs";
import { WIDGETS } from "./diff-facts.mjs";
import { groupSeverity, sampleDesign, summariseDesign } from "./lint-facts.mjs";

const RANK = { block: 0, warn: 1, suggest: 2 };
export const COPIED_RULE = "P-11";
const family = (id) => (String(id).match(/^([A-Z0-9]+-\d+)/) ?? [])[1] ?? String(id).trim();
const prefixOf = (id) => (String(id).match(/^([A-Z0-9]+?)-\d/) ?? [])[1] ?? "";
const slug = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const debtValues = (s) => lineFacts(String(s ?? "")).map((f) => f.value.toLowerCase());
const colourKey = (v) => v.replace(/^(?:[a-z-]+:)*[a-z-]+-\[|\]$/g, "").toLowerCase();
const loc = (f) => `${f.file}:${f.line}`;
const rowOf = (f) => ({ file: f.file, line: f.line, before: f.before, after: f.after, why: f.why, ruleId: f.ruleId, title: f.title });

// ---------- 0. lint ----------

export const LINT_RULE = "LNT-6";
const LINT_ROWS = 8;

/** Lint violations on introduced lines → one grouped finding (LNT-6); the model's re-derivations of them fold into it. */
export function groupLint(findings, lint) {
  const design = lint?.design ?? [];
  if (!design.length || !["ran", "partial"].includes(lint.status)) return { findings, grouped: 0, absorbed: 0 };
  const isLint = (f) => family(f.ruleId) === LINT_RULE || f.lint;
  const absorbed = findings.filter((f) => !isLint(f) && design.some((d) => d.file === f.file && Math.abs(d.line - f.line) <= 1 && d.family === prefixOf(f.ruleId)));
  const rest = findings.filter((f) => !isLint(f) && !absorbed.includes(f));
  // A large result stays one readable finding: counts by rule and file, a few representative rows, the command for
  // the rest (80-lint › LNT-6). The full list is in the lint facts; every location still absorbs model re-derivations.
  const n = lint.designCount ?? design.length;
  const shown = sampleDesign(design, LINT_ROWS);
  const where = (d) => `the repo's ${d.linter}${d.config ? ` -c ${d.config}` : ""} config`;
  const rows = shown.map((d) => ({ file: d.file, line: d.line, ruleId: d.rule, before: d.text, after: `fix per ${d.rule}: ${d.message}`, why: `${d.rule} is ${d.lintSeverity === "error" ? "an error" : "a warning"} in ${where(d)}${d.seam.length ? ` (${d.seam.join(", ")})` : ""}` }));
  const s = lint.designSummary ?? summariseDesign(design);
  const byRule = s.byRule.map((r) => `${r.rule}${r.count > 1 ? ` ×${r.count}` : ""}${r.seam.length ? ` · ${r.seam.join("/")}` : ` · ${r.family}`}`);
  const linters = [...new Set(design.map((d) => `${d.linter}${d.config ? ` (${d.config})` : ""}`))].join(", ");
  const many = n > shown.length;
  const cmds = [...new Set((lint.linters ?? []).filter((l) => l.ok && l.command && design.some((d) => d.linter === l.name && (d.config ?? null) === (l.config ?? null))).map((l) => l.command))];
  const g = {
    file: shown[0].file, line: shown[0].line, ruleId: LINT_RULE, severity: groupSeverity(design), origin: "new", lint: true,
    title: `${n} design-lint ${n === 1 ? "violation" : "violations"} on new lines (${byRule.join(", ")})`,
    body: `The repo's own ${linters} reports ${n === 1 ? "this" : "these"} on lines this PR adds; the repo ${design.some((d) => d.severity === "block") ? "fails its lint check on them" : "tracks them as warnings"}.${many ? ` They sit on ${s.uniqueLines} lines in ${s.byFile.length} files, most in ${s.byFile.slice(0, 5).map((f) => `${f.file} (${f.count})`).join(", ")}${s.byFile.length > 5 ? `, +${s.byFile.length - 5} more files` : ""}. The rows below are ${shown.length} representative locations; ${cmds.length ? `\`${cmds.join("` or `")}\` on those files lists them all` : "the lint facts list them all"}.` : ""} Run the repo's lint on the changed files and fix each one; don't silence a design rule with a disable comment.`,
    before: rows[0].before, after: rows[0].after, why: rows[0].why, rows: rows.length > 1 ? rows : undefined,
    also: many ? [] : [...new Set(rows.map(loc))].filter((l) => l !== loc(rows[0])),
    ruleIds: [LINT_RULE, ...new Set(design.map((d) => d.rule))],
  };
  if (!g.rows) delete g.rows;
  if (!g.also.length) delete g.also;
  return { findings: [g, ...rest], grouped: design.length, absorbed: absorbed.length };
}

// ---------- 1. root-cause merge ----------

/** Two findings share a root cause: the model said so, same rule in one file, the same fix, or the same failing colour. */
export function sameRootCause(a, b) {
  if (a.rootCause && b.rootCause && slug(a.rootCause) === slug(b.rootCause)) return true;
  const fa = family(a.ruleId), fb = family(b.ruleId);
  if (fa !== fb) return false;
  if (a.file === b.file) return true; // P-5: one finding per rule per file
  if (norm(a.after).length >= 8 && norm(a.after) === norm(b.after)) return true;
  if (["A11Y-1", "TOK-1", "TOK-2"].includes(fa)) {
    const ca = new Set(lineFacts(String(a.before ?? "")).filter((x) => x.kind === "raw-colour" || x.kind === "palette-class").map((x) => colourKey(x.value)));
    for (const x of lineFacts(String(b.before ?? ""))) if ((x.kind === "raw-colour" || x.kind === "palette-class") && ca.has(colourKey(x.value))) return true;
  }
  return false;
}

/** Merge each root-cause group into its most severe member, with one row per location. */
export function mergeFindings(findings) {
  const parent = findings.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < findings.length; i++) for (let j = i + 1; j < findings.length; j++) if (sameRootCause(findings[i], findings[j])) parent[find(j)] = find(i);
  const groups = new Map();
  findings.forEach((f, i) => { const r = find(i); (groups.get(r) ?? groups.set(r, []).get(r)).push(f); });
  const out = [];
  for (const g of groups.values()) {
    if (g.length === 1) { out.push(g[0]); continue; }
    const lead = [...g].sort((a, b) => RANK[a.severity] - RANK[b.severity])[0];
    const rows = [];
    for (const f of [lead, ...g.filter((x) => x !== lead)]) {
      for (const r of f.rows ?? [rowOf(f)]) if (!rows.some((x) => norm(x.before) === norm(r.before) && norm(x.after) === norm(r.after))) rows.push(r);
    }
    const others = g.filter((x) => x !== lead).map(loc).filter((l) => l !== loc(lead));
    const ruleIds = [...new Set(g.map((f) => f.ruleId))];
    out.push({
      ...lead, rows, mergedFrom: g.length,
      ...(ruleIds.length > 1 ? { ruleIds } : {}),
      also: [...new Set([...(lead.also ?? []), ...others])],
    });
  }
  return out;
}

// ---------- 2. copied debt ----------

const VALUE_RULES = /^(TOK|MO)-|^A11Y-[126]$/;
const CONTRAST_RULES = /^A11Y-[16]$/;
const FG = /^(?:[a-z-]+:)*(?:text|border|ring|outline|fill|stroke|decoration|placeholder)-/, BG = /^(?:[a-z-]+:)*(?:bg|from|via|to)-/;

/** Introduced diff facts on a finding's lines (from diff-facts.json › files[].facts). */
function factsAt(facts, f) {
  const file = facts?.files?.find((x) => x.path === f.file);
  if (!file?.facts) return [];
  const a = f.line, b = Math.max(f.endLine ?? f.line, f.line);
  return file.facts.filter((x) => x.line >= a && x.line <= b && !x.alsoOnBase && !x.moved);
}

/** In a design-system change, a design-source file (token CSS, tailwind config, ui/ component, DESIGN.md) is the system itself:
 *  a Button losing its focus ring is a regression there even when the same classes exist elsewhere on base. */
export function isSystemFile(file, facts) {
  if (!facts?.systemChange) return false;
  return !!(facts.systemChange.files?.some((x) => x.path === file) || facts.files?.find((x) => x.path === file)?.designSource);
}

/** Copied from base: the model tagged it, or (value rules only) every debt value it cites already exists on base.
 *  Never for a design-source file inside a system change. Contrast rules match the fg + bg pair when the facts give both. */
export function isCopied(f, facts) {
  if (isSystemFile(f.file, facts)) return false;
  if (f.origin === "copied-from-base" || f.origin === "known-debt") return true;
  if (!VALUE_RULES.test(family(f.ruleId))) return false;
  const at = factsAt(facts, f).filter((x) => x.kind !== "duration" || /\(>300ms\)/.test(x.value));
  if (!at.length) return false;
  const cited = new Set(debtValues(f.before));
  const relevant = cited.size ? at.filter((x) => cited.has(String(x.value).toLowerCase())) : at;
  if (!relevant.length || !relevant.every((x) => x.onBase)) return false;
  if (CONTRAST_RULES.test(family(f.ruleId))) {
    const colours = relevant.filter((x) => x.kind === "raw-colour" || x.kind === "palette-class");
    const fg = colours.filter((x) => FG.test(x.value)), bg = colours.filter((x) => BG.test(x.value));
    if (fg.length && bg.length) return fg.some((x) => x.pairOnBase) && bg.some((x) => x.pairOnBase); // the pair, not the classes
  }
  return true;
}

/** All copied-debt findings → one grouped `warn` (rulebook P-11). */
export function groupCopiedDebt(findings, facts) {
  const copied = findings.filter((f) => isCopied(f, facts));
  if (!copied.length) return { findings, grouped: 0 };
  const rest = findings.filter((f) => !copied.includes(f));
  const rows = copied.flatMap((f) => f.rows ?? [rowOf(f)]);
  const from = [...new Set(copied.flatMap((f) => factsAt(facts, f).map((x) => x.onBase?.example)).filter(Boolean))].slice(0, 3);
  const n = rows.length;
  const onlyDebt = !rest.some((f) => f.severity === "block" || f.severity === "warn"); // nothing else to fix: verdict Ready
  const g = {
    file: copied[0].file, line: copied[0].line, ruleId: COPIED_RULE, severity: onlyDebt ? "suggest" : "warn", origin: "copied-from-base",
    title: `Repeats ${n === 1 ? "an existing pattern" : `${n} existing patterns`} from base that the system should fix once`,
    body: `${from.length ? `Already on base (${from.map((x) => "`" + x + "`").join(", ")}) and` : "This already exists on base and"} copied into new code, so it isn't new drift and doesn't block. Fix it here if it's cheap; otherwise the system fix covers it. ${copied.map((f) => f.title.replace(/\.$/, "")).join("; ")}.`,
    before: copied[0].before, after: copied[0].after, why: copied[0].why, rows,
    also: [...new Set(rows.map(loc))].filter((l) => l !== loc(copied[0])),
    ruleIds: [...new Set(copied.map((f) => f.ruleId))],
  };
  return { findings: [g, ...rest], grouped: copied.length }; // first, so a `suggest` group survives the caps
}

// ---------- 3. questions ----------

const Q_PREFIX = /^\s*(?:[-*]\s*)?(?:Q\s*[·:.\-–—]\s*)+/i;
const CONFIRMED = /\b(?:the )?cap\b|didn'?t fit|did not fit|\bI'?d (?:remove|fix|change|replace|drop|swap)|\bconfirmed\b|\bdefinitely\b|\bis a bug\b|\bthis breaks\b|\bmust be fixed\b|\bshould be (?:removed|fixed)\b|^should\b[^?]*\buse\s+`?</i;

export const stripQ = (q) => String(q ?? "").replace(Q_PREFIX, "").trim();

/** Keep genuine questions; confirmed problems (statements, "didn't fit the cap", "I'd remove it") move out. */
export function splitQuestions(questions = []) {
  const keep = [], moved = [];
  for (const raw of questions) {
    const q = stripQ(typeof raw === "string" ? raw : raw?.text ?? raw?.question);
    if (!q || keep.includes(q)) continue;
    if (!q.includes("?") || CONFIRMED.test(q)) moved.push({ note: q }); else keep.push(q);
  }
  return { questions: keep, moved };
}

// ---------- 4. widget proposals ----------

/** Make sure every detected widget has a proposal with variants and states (EV-1 / EV-2 at first use). */
export function addWidgetProposals(evolve = [], widgets = [], uiPath = "components/ui") {
  const out = evolve.map((e) => ({ ...e }));
  let added = 0;
  for (const w of widgets) {
    const cat = WIDGETS[w.kind];
    if (!cat) continue;
    const hit = out.find((e) => e.widget === w.kind || cat.names.test(e.name ?? "") || norm(e.name).includes(norm(cat.name.split(" ")[0])) || (w.kind === "data-table" && /\btable\b/i.test(e.name ?? "")));
    if (hit) {
      hit.widget = w.kind;
      if (!hit.variants || !Object.keys(hit.variants).length) hit.variants = cat.variants;
      if (!hit.states?.length) hit.states = cat.states;
      if (!hit.parts?.length) hit.parts = cat.parts;
      if (!(hit.replaces ?? []).some((r) => r.includes(w.file))) hit.replaces = [...(hit.replaces ?? []), `${w.file}:${w.line}`];
      continue;
    }
    added++;
    out.push(w.systemHas ? {
      name: cat.name, widget: w.kind, decision: "reuse", path: w.systemHas.match(/\(([^)]+)\)/)?.[1],
      replaces: [`${w.file}:${w.line} (hand-rolled ${cat.label})`], source: "facts",
      rationale: `EV-1 step 1: the system already has ${w.systemHas}; replace the hand-rolled ${cat.label} (${w.evidence.join(", ")}) with it.`,
    } : {
      name: cat.name, widget: w.kind, decision: "new component", path: `${uiPath ?? "components/ui"}/${cat.file}`,
      variants: cat.variants, states: cat.states, parts: cat.parts, replaces: [`${w.file}:${w.line} (hand-rolled ${cat.label})`], source: "facts",
      rationale: `EV-1 step 4: ${/^[aeiou]/.test(cat.label) ? "an" : "a"} ${cat.label} has its own keyboard and ARIA model (${w.evidence.join(", ")}) and the system has none, so propose it at first use${cat.headless ? `, built on ${cat.headless}` : ""}, in its own "Design system: add <${cat.name.split(" ")[0]}>" PR (EV-3).`,
    });
  }
  return { evolve: out, added };
}

// ---------- 5. nit-class findings (P-13) ----------

/** Rules whose findings are polish, never a defect that should hold a merge: `suggest` by default in 30-review, plus the grouped copied debt. */
export const NIT_RULES = new Set(["ST-6", "TOK-2", "TOK-3", "TOK-4", "CMP-5", "MO-8", "MO-9", "MO-10", "MO-11", "LAY-4", "LAY-5", "CPY-1", "CPY-2", "CPY-3", "CPY-4", "CRAFT-1", COPIED_RULE]);
/** Warn-default rules with one nit-class clause, recognised from the finding's text. */
const NIT_CASES = {
  "LAY-2": (t) => /truncat/.test(t) && !/min-w-0|shrink-0|break-words|overflow-wrap|\b3[2-9]0px|fixed (?:pixel )?width/.test(t), // truncate without a title / tooltip
  "LAY-1": (t) => /skeleton/.test(t) && !/font-weight|hover:|aria-selected|data-\[state/.test(t), // skeleton shaped unlike the result
  "A11Y-3": (t) => /tooltip/.test(t) && /aria-label|sr-only|aria-labelledby/.test(t) && !/no accessible name|without (?:an? )?`?(?:aria-label|accessible name)|missing (?:an? )?`?aria-label|no `?aria-label/.test(t), // named icon button, no tooltip
};

export function isNit(f) {
  const fam = family(f.ruleId);
  if (NIT_RULES.has(fam)) return true;
  const t = norm([f.title, f.body, f.before, f.why].join(" "));
  return !!NIT_CASES[fam]?.(t);
}

/** No block and every warn is nit-class → those warns become `suggest` (verdict "Ready · nits"). Anything else is untouched. */
export function demoteNits(findings) {
  const warns = findings.filter((f) => f.severity === "warn");
  if (!warns.length || findings.some((f) => f.severity === "block") || !warns.every(isNit)) return { findings, demoted: 0 };
  return { findings: findings.map((f) => (f.severity === "warn" ? { ...f, severity: "suggest", demotedFrom: "warn" } : f)), demoted: warns.length };
}

// ---------- pipeline ----------

/** P-5 caps that also return what they dropped, so confirmed problems are listed instead of vanishing. */
export function capWithOverflow(findings, max = 7, maxSuggest = 2) {
  const sorted = [...findings].sort((a, b) => RANK[a.severity] - RANK[b.severity]);
  const kept = [], dropped = [];
  let suggests = 0;
  for (const f of sorted) {
    if ((f.severity === "suggest" && suggests >= maxSuggest) || (f.severity !== "block" && kept.length >= max)) { dropped.push(f); continue; }
    if (f.severity === "suggest") suggests++;
    kept.push(f);
  }
  return { kept, dropped };
}

export function postprocess(data, facts = {}, { uiPath, lint = null } = {}) {
  const { questions, moved } = splitQuestions(data.questions);
  const linted = groupLint(data.findings ?? [], lint);
  const copied = groupCopiedDebt(linted.findings, facts);
  const merged = mergeFindings(copied.findings);
  const nits = demoteNits(merged);
  const { kept, dropped } = capWithOverflow(nits.findings);
  const { evolve, added } = addWidgetProposals(data.evolve, facts.widgets, uiPath);
  const alsoNoticed = [
    ...(data.alsoNoticed ?? []),
    ...dropped.map((f) => ({ file: f.file, line: f.line, ruleId: f.ruleId, severity: f.severity, note: f.title })),
    ...moved,
  ];
  const credit = Array.isArray(data.credit) ? data.credit.map((c) => String(c ?? "").trim()).filter(Boolean) : undefined;
  return {
    ...data, findings: kept, questions, alsoNoticed, evolve, ...(credit?.length ? { credit } : { credit: undefined }),
    post: { modelFindings: data.findings?.length ?? 0, lintGrouped: linted.grouped, lintAbsorbed: linted.absorbed, copiedGrouped: copied.grouped, mergedAway: copied.findings.length - merged.length, nitsDemoted: nits.demoted, droppedByCaps: dropped.length, questionsMoved: moved.length, widgetProposalsAdded: added },
  };
}
