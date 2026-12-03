// EVOLVE that acts (rulebook 40-evolve, EV-2…EV-4): turn a proposal from a review (or a named component) into a
// concrete change set against the base branch, kept apart from the reviewed PR:
//
//   .seam/evolve/<name>/
//     files/<path>        the new component file (or the existing one with the variant added), DESIGN.md
//     index-entry.json    the component's entry in design-index.json, regenerated from code with the change applied
//     changes.patch       `git apply`-able on the base ref
//     PR.md               "Design system: add <Name>" title + body (EV-3), with the deterministic state check
//     evolve.json         model output, state check, meta
//
//   node run.mjs evolve --repo <r> [--from-review <json>] [--component <name>] [--base <ref>] [--head <ref>] [--apply] [--force]
//   --apply also commits the change set (component + DESIGN.md) to branch seam/evolve/<name>, off the base. When
//   .seam/evolve/<name>/ already holds a change set, the run reuses it (no model call, no name drift); --force regenerates.
//   A base without DESIGN.md gets a minimal one (table header + this entry + Changelog line), never the full proposal.
//
// The model writes the component and the DESIGN.md entry; this module picks the candidate, inserts the entry,
// regenerates the index, checks the states and writes the files. Pure helpers are exported for tests.

import { mkdirSync, writeFileSync, readFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname, resolve, normalize, isAbsolute } from "node:path";
import { tmpdir } from "node:os";
import { buildIndex } from "./index.mjs";
import { roleOf, statesIn, REQUIRED_STATES } from "./lib.mjs";
import { checkSource, poolFor } from "./find.mjs";

export const slugify = (name) => String(name).replace(/[<>`"']/g, "").replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "component";

const ACTIONABLE = new Set(["variant", "composition", "new component"]);

/**
 * Candidates from a review JSON (run.mjs review output: v1 shape with `evolve[]` at the top, or the raw model shape).
 * `component` narrows to one by name (case-insensitive, ignoring <>), or makes an ad-hoc candidate when the review
 * has none by that name. Returns [{ name, decision, path?, variants?, states?, replaces?, rationale, designMdEntry?, findings[] }].
 */
export function evolveCandidates(review, { component } = {}) {
  const key = (s) => String(s ?? "").replace(/[<>`\s]/g, "").toLowerCase();
  const items = (review?.evolve ?? []).filter((e) => e?.name && ACTIONABLE.has(e.decision));
  // Widget proposals (postprocess › addWidgetProposals) also match by kind: --component data-table.
  let picked = component ? items.filter((e) => key(e.name) === key(component) || key(e.widget) === key(component) || key(e.path).includes(key(component))) : items;
  if (component && !picked.length) picked = [{ name: String(component).replace(/[<>]/g, ""), decision: null, rationale: "Requested explicitly; no matching proposal in the review." }];
  return picked.map((e) => ({ ...e, findings: relatedFindings(review, e) }));
}

/** Review findings that point at the same pattern: they name the component, or are reuse/evolve findings. */
export function relatedFindings(review, cand) {
  const name = String(cand.name).replace(/[<>]/g, "").toLowerCase();
  const role = roleOf(name);
  const out = [];
  for (const f of review?.findings ?? []) {
    const text = String(f.message ?? `${f.title ?? ""} ${f.body ?? ""} ${f.before ?? ""} ${f.after ?? ""}`).toLowerCase();
    const id = String(f.ruleId ?? "");
    const named = text.includes(name) || (cand.replaces ?? []).some((r) => text.includes(String(r).toLowerCase()));
    const reuse = /^(CMP|EV|ST)-/.test(id) && (!role || text.includes(role));
    const related = (f.related ?? []).map((l) => l.path).filter(Boolean);
    const sameFile = (cand.replaces ?? []).some((r) => String(r).startsWith(String(f.location?.path ?? f.file ?? "\u0000") + ":"));
    if (named || reuse || (sameFile && /^(CMP|EV|ST|A11Y)-/.test(id))) out.push({ ruleId: id, file: f.location?.path ?? f.file, line: f.location?.line ?? f.line, ...(related.length ? { related } : {}), message: String(f.message ?? f.title).slice(0, 600) });
  }
  return out.slice(0, 8);
}

/** The repo-relative files a candidate's code lives in (head side), for the prompt. */
export function sourceFilesOf(cand) {
  // replaces: "components/app/x.tsx:42 (hand-rolled data table)" or plain names; findings also carry `related` locations.
  const fromReplaces = (cand.replaces ?? []).map((r) => String(r).match(/^([\w@./-]+\.\w+)(?::\d+)?/)?.[1]);
  return [...new Set([...fromReplaces, cand.path, ...cand.findings.flatMap((f) => [f.file, ...(f.related ?? [])])].filter((p) => p && /\.(tsx|jsx|vue|svelte|astro|css)$/.test(p)))].slice(0, 5);
}

const sectionRange = (md, re) => {
  const m = md.match(re);
  if (!m) return null;
  const start = m.index, bodyStart = start + m[0].length;
  const next = md.slice(bodyStart).search(/^## /m);
  return { start, bodyStart, end: next < 0 ? md.length : bodyStart + next };
};
const stripName = (s) => String(s).replace(/[<>`*]/g, "").trim().toLowerCase();

/**
 * Insert (or replace) a component in DESIGN.md › Components and add a Changelog line. Uses the table row when the
 * section is a table, else the `### Name` block. Returns the new text.
 */
export function insertDesignMdEntry(md, { name, row, block, changelog }) {
  let out = md ?? "";
  const comp = sectionRange(out, /^##\s+(?:\d+\.\s*)?Components\b[^\n]*\n/m);
  if (!comp) out = out.replace(/\s*$/, "") + `\n\n## Components\n\n${block ?? row ?? ""}\n`;
  else {
    const body = out.slice(comp.bodyStart, comp.end);
    const lines = body.split("\n");
    const tableIdx = lines.findIndex((l, i) => /^\|/.test(l) && /^\|\s*:?-{3,}/.test(lines[i + 1] ?? ""));
    let next;
    if (tableIdx >= 0 && row) {
      let last = tableIdx + 1;
      while (last + 1 < lines.length && /^\|/.test(lines[last + 1])) last++;
      const existing = lines.slice(tableIdx + 2, last + 1).findIndex((l) => stripName(l.split("|")[1] ?? "") === stripName(name));
      if (existing >= 0) lines[tableIdx + 2 + existing] = row.trim();
      else lines.splice(last + 1, 0, row.trim());
      next = lines.join("\n");
    } else {
      const text = (block ?? row ?? "").trim();
      const h = new RegExp(`^###\\s+[<\`]*${name.replace(/[<>]/g, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b[^\\n]*$`, "m");
      const hm = body.match(h);
      if (hm) {
        const after = body.slice(hm.index + hm[0].length);
        const stop = after.search(/^###? /m);
        next = body.slice(0, hm.index) + text + "\n" + (stop < 0 ? "\n" : "\n" + after.slice(stop));
      } else next = (body.trim() ? body.replace(/\s*$/, "") + "\n\n" : "\n") + text + "\n\n";
    }
    out = out.slice(0, comp.bodyStart) + next + out.slice(comp.end);
  }
  if (changelog) {
    const line = changelog.trim().startsWith("- ") ? changelog.trim() : `- ${changelog.trim()}`;
    const cl = sectionRange(out, /^##\s+(?:\d+\.\s*)?Changelog\b[^\n]*\n/m);
    if (!cl) out = out.replace(/\s*$/, "") + `\n\n## Changelog\n\n${line}\n`;
    else {
      const body = out.slice(cl.bodyStart, cl.end);
      const first = body.search(/^- /m);
      const nb = first >= 0 ? body.slice(0, first) + line + "\n" + body.slice(first) : (body.trim() ? body.replace(/\s*$/, "") + "\n\n" : "\n") + line + "\n" + (cl.end < out.length ? "\n" : "");
      out = out.slice(0, cl.bodyStart) + nb + out.slice(cl.end);
    }
  }
  return out;
}

/**
 * DESIGN.md stub for a base that has none: the proposal's Components table header (so the row lands in a table), an
 * empty Changelog, and a note. Each evolve branch then carries only its own entry, so two of them, or one of them and
 * the onboarding PR's full DESIGN.md, differ by a few lines instead of a whole file.
 */
export function minimalDesignMd(proposalMd = "") {
  const comp = sectionRange(proposalMd, /^##\s+(?:\d+\.\s*)?Components\b[^\n]*\n/m);
  const body = comp ? proposalMd.slice(comp.bodyStart, comp.end).split("\n") : [];
  const i = body.findIndex((l, k) => /^\|/.test(l) && /^\|\s*:?-{3,}/.test(body[k + 1] ?? ""));
  const header = i >= 0 ? body[i] + "\n" + body[i + 1] + "\n" : "";
  return `# Design system\n\n> Minimal DESIGN.md: the base branch has none yet. The onboarding PR (seam/onboard) proposes the full one; merge it first, then rebase this change so the entry below lands in the real file.\n\n## Components\n\n${header}\n## Changelog\n`;
}

/** The states the task asks every system component to show, narrowed to what applies to the role. */
export const PACKAGE_STATES = ["hover", "focus-visible", "active", "disabled", "loading", "empty", "error"];
const STATE_RE = {
  empty: /\bempty\b|length\s*===?\s*0|no-results|EmptyState/i,
  error: /\berror\b|aria-invalid|isError|tone[=:]\s*["']?danger/i,
};
/** Which package states a component source shows; `applies` drops ones that make no sense for the role. */
export function stateCheck(src, roleIn, declared = []) {
  // A pressable that holds an on/off state (aria-pressed) is a toggle: no loading state required.
  const role = /aria-pressed/.test(src) && ["button", "badge", null, undefined].includes(roleIn) ? "toggle" : roleIn;
  const have = new Set(statesIn(src));
  for (const [s, re] of Object.entries(STATE_RE)) if (re.test(src)) have.add(s);
  if (have.has("invalid")) have.add("error");
  const interactive = ["button", "icon-button", "toggle", "input", "select", "textarea", "checkbox", "switch", "tabs"].includes(role);
  const reachable = /onClick|onKeyDown|<button|<a\s|<input|<select|<textarea|href=|tabIndex|asChild/.test(src);
  const data = ["table", "list", "empty-state", "card", "form", "select", "combobox"].includes(role) || /data|collection|grid/.test(role ?? "");
  const applies = PACKAGE_STATES.filter((s) => {
    if (["hover", "active"].includes(s)) return interactive || declared.includes(s);
    if (["empty"].includes(s)) return data || declared.includes(s);
    if (s === "loading") return ((interactive && role !== "toggle") || data || declared.includes(s));
    if (s === "error") return data || ["input", "select", "textarea", "checkbox", "switch"].includes(role) || declared.includes(s);
    return interactive || reachable || declared.includes(s); // focus-visible, disabled: anything a user can reach
  });
  const required = [...new Set([...(REQUIRED_STATES[role] ?? []), ...applies])].filter((s) => s !== "open" || role === "dialog");
  return { role, present: required.filter((s) => have.has(s)), missing: required.filter((s) => !have.has(s)) };
}

export function renderPr(d, check, { base, designMdPath, indexEntry, designMdMinimal = false }) {
  const lines = [`# ${d.prTitle}`, "", d.prBody.trim(), "", "---", "", "**Change set** (generated by Seam evolve, base `" + base + "`):", ""];
  for (const f of d.files) lines.push(`- \`${f.path}\`${f.existed ? " (variant added to the existing file)" : " (new)"}`);
  lines.push(designMdMinimal
    ? `- \`${designMdPath}\` (new, minimal DESIGN.md: the base has none, so this adds only the Components entry + Changelog line; merge the onboarding PR's full DESIGN.md first, then rebase)`
    : `- \`${designMdPath}\` › Components entry + Changelog line`, `- \`.seam/design-index.json\`: entry regenerated from code${indexEntry ? ` (\`${indexEntry.name}\`, ${indexEntry.path})` : " (component not detected by the indexer; check the file path)"}`, "");
  lines.push(`**States** (${check.role ?? "unknown role"}): ${check.present.length ? "present " + check.present.join(", ") : "none detected"}${check.missing.length ? ` · **missing ${check.missing.join(", ")}**` : " · complete"}.`);
  if (check.raw?.length) lines.push(`**Raw values** in the component: ${check.raw.map((r) => `\`${r.raw}\` → \`${r.use}\``).join(", ")}.`);
  if (d.approvalNeeded?.length) lines.push("", `**Design-system change, needs the owner's approval (EV-5):** ${d.approvalNeeded.join("; ")}.`);
  lines.push("", "This proposal is separate from the PR that surfaced it; that PR is not blocked on it (EV-3).", "");
  return lines.join("\n");
}

export const EVOLVE_SCHEMA = {
  type: "object",
  required: ["name", "decision", "rationale", "files", "designMdRow", "designMdBlock", "changelogLine", "prTitle", "prBody"],
  properties: {
    name: { type: "string", description: "Component name, PascalCase, e.g. StatCard" },
    decision: { enum: ["variant", "composition", "new component", "none"], description: "EV-1 outcome. none = reuse covers it; files may be empty, say why in rationale." },
    rationale: { type: "string", description: "Which EV-1 step decided it, and why the earlier steps don't fit." },
    role: { type: "string", description: "button, card, empty-state, stat, table, …" },
    files: {
      type: "array",
      description: "Full file contents, repo-relative paths on the base branch. The component file (new, or the WHOLE existing file with the variant added), optionally an examples / stories file. Never DESIGN.md or design-index.json (the runner writes those).",
      items: { type: "object", required: ["path", "content"], properties: { path: { type: "string" }, content: { type: "string" } } },
    },
    variants: { type: "object", additionalProperties: { type: "array", items: { type: "string" } } },
    states: { type: "array", items: { type: "string" }, description: "States the component implements" },
    designMdRow: { type: "string", description: "One markdown table row for DESIGN.md › Components in its column order: | Name | `path` | variants | states | use instead of | experimental |" },
    designMdBlock: { type: "string", description: "The same entry as a `### Name` block (path, use when / don't use when, variants, states, use instead of, status experimental), for DESIGN.md files without a table." },
    changelogLine: { type: "string", description: "YYYY-MM-DD · added <Name> (variant …) · Design system PR" },
    usage: { type: "string", description: "One line: when to use it (goes into the index entry)." },
    replaces: { type: "array", items: { type: "string" }, description: "Call sites (file:line or component names) it replaces, migrated in a later PR." },
    approvalNeeded: { type: "array", items: { type: "string" }, description: "EV-5 items: new tokens, new variant axes, changed token values." },
    prTitle: { type: "string", description: "Design system: add <Name>  (or: add <variant> variant to <Name>)" },
    prBody: { type: "string", description: "Short markdown: what and why (the EV-1 step), variants and states, the call sites it replaces and the follow-up migration, open questions. 10–25 lines." },
  },
};

const safe = (p) => { const n = normalize(String(p)).replace(/^\/+/, ""); if (isAbsolute(String(p)) || n.startsWith("..") || n.startsWith(".git/")) throw new Error(`unsafe path ${p}`); return n; };
const DESIGN_MD = ["DESIGN.md", "docs/DESIGN.md", ".seam/DESIGN.md", "design.md"];

/** The States section of rulebook 30-review (the EV-2 checklist), without the rest of the review rules. */
const statesSection = (review) => { const a = review.indexOf("## States"); const b = review.indexOf("\n## ", a + 3); return a < 0 ? "" : review.slice(a, b < 0 ? undefined : b); };

/** The model output stored in <outDir>/evolve.json with its files read back from <outDir>/files/, or null. */
export function reusableChangeSet(outDir, force = false) {
  const p = join(outDir, "evolve.json");
  if (force || !existsSync(p)) return null;
  let stored;
  try { stored = JSON.parse(readFileSync(p, "utf8")); } catch { return null; }
  const { candidate, stateCheck, indexEntry, base, head, applied, meta, designMdPath, designMdMinimal, files, ...data } = stored;
  if (!files?.length || !files.every((f) => existsSync(join(outDir, "files", f.path)))) return null;
  return { data: { ...data, files: files.map((f) => ({ path: f.path, content: readFileSync(join(outDir, "files", f.path), "utf8") })) }, meta: { ...(meta ?? {}), reused: true } };
}

export function evolveCmd({ opt, flag, callClaude, HEADER, block, skillFile, git, startRun }) {
  const repo = resolve(opt("repo", "."));
  const seamDir = join(repo, ".seam");
  const reviewPath = opt("from-review");
  const review = reviewPath ? JSON.parse(readFileSync(resolve(reviewPath), "utf8")) : null;
  const component = opt("component");
  const base = opt("base", review?.meta?.base ?? "HEAD");
  const head = opt("head", review?.meta?.head ?? base);

  if (!review && !component) {
    const facts = existsSync(join(seamDir, "design-facts.json")) ? JSON.parse(readFileSync(join(seamDir, "design-facts.json"), "utf8")) : buildIndex(repo).facts;
    const dups = (facts.duplicateCandidates ?? []).map((d) => `  ${d.role}: ${d.files.join(", ")}${d.hasUiPrimitive ? "" : " (no system component yet)"}`);
    const raw = (facts.repeatedRawElements ?? []).map((r) => `  ${r.element ?? r.tag ?? "element"} ×${r.count ?? r.files?.length ?? "?"}`);
    console.log(["Nothing to evolve: pass --from-review <review.json> or --component <Name>.", ...(dups.length || raw.length ? ["Candidates from the index (hand-rolled or repeated patterns):", ...dups, ...raw] : [])].join("\n"));
    return;
  }
  const cands = review ? evolveCandidates(review, { component }) : evolveCandidates({ evolve: [], findings: [] }, { component });
  if (!cands.length) { console.log("The review proposes nothing for the system (no variant / composition / new component). Pass --component <Name> to force one."); return; }
  const max = Number(opt("max", "3"));
  if (cands.length > max) console.error(`${cands.length} proposals; doing the first ${max} (--max to change)`);

  for (const cand of cands.slice(0, max)) {
    const slug = slugify(cand.name);
    const run = startRun ? startRun(seamDir, `evolve-${slug}`) : null; // run.mjs: one log + prompt per run
    const outDir = join(seamDir, "evolve", slug);
    const wt = mkdtempSync(join(tmpdir(), "seam-evolve-"));
    rmSync(wt, { recursive: true });
    git(repo, "worktree", "add", "--detach", wt, base);
    try {
      const baseIndex = buildIndex(wt).index;
      const dmRel = DESIGN_MD.find((p) => existsSync(join(wt, p)));
      const proposalDm = join(seamDir, "proposal", "DESIGN.md");
      const designMd = dmRel ? readFileSync(join(wt, dmRel), "utf8") : existsSync(proposalDm) ? readFileSync(proposalDm, "utf8") : "";
      if (!designMd) throw new Error(`no DESIGN.md on ${base} and no .seam/proposal/DESIGN.md: run onboard first (node run.mjs onboard --repo ${repo})`);
      const designMdPath = dmRel ?? "DESIGN.md";
      const headFiles = sourceFilesOf(cand).map((p) => {
        let src = ""; try { src = git(repo, "show", `${head}:${p}`); } catch { /* not on head */ }
        const ls = src.split("\n");
        return src ? block(`head-file path="${p}" ref="${head}"`, ls.slice(0, 300).join("\n") + (ls.length > 300 ? `\n… ${ls.length - 300} more lines` : "")) : "";
      }).join("");
      const compactIndex = { ...baseIndex, sources: undefined, tokens: baseIndex.tokens.map(({ source, ...t }) => t) };
      const today = new Date().toISOString().slice(0, 10);
      const prompt = [
        HEADER,
        block("skill", skillFile("SKILL.md")),
        block("rulebook-40-evolve", skillFile("rulebook/40-evolve.md")),
        block("rulebook-30-review-states", statesSection(skillFile("rulebook/30-review.md"))),
        block(`DESIGN.md source="${dmRel ? "<base>/" + dmRel : designMd ? "<repo>/.seam/proposal/DESIGN.md" : "none"}"`, designMd || "No DESIGN.md yet."),
        block("design-index.json", JSON.stringify(compactIndex), "json"),
        block("proposal", JSON.stringify(cand, null, 2), "json"),
        headFiles,
        block("task", `Run step 4 (Evolve) of the skill and ACT on this proposal: write the change set for a separate
"Design system: …" PR against the base ref (${base}); your working directory is a checkout of it. The hand-rolled code
that surfaced it is in the head-file blocks (ref ${head}); do not edit those call sites, list them in replaces.
1. Decide EV-1 again with the real code: variant (extend the existing component's variant map), composition
   (components/<feature>/), or new component (in ${baseIndex.stack?.uiPath ?? "components/ui"}/). If reuse already covers it,
   return decision "none" with no files.
2. files: the full component file. For a variant, Read the existing file and return the WHOLE file with the new
   variant value added and nothing else changed. Follow the repo's conventions (cva or its variant API, cn(),
   forwardRef or ref prop, className passthrough, type="button"). Every state that applies to its type, from
   hover, focus-visible, active, disabled, loading, empty, error (and the States table): implement them, with
   props like loading / disabled / error / empty content where they apply. Tokens only: classes that resolve to
   the index's tokens, no raw colours, no arbitrary values. Add an examples file only if the repo has stories or
   an examples route.
3. designMdRow and designMdBlock: the DESIGN.md › Components entry (status experimental). changelogLine dated ${today}.
4. prTitle, prBody (10–25 lines): the EV-1 step and why, variants, states, call sites it replaces and the
   migration follow-up, approvals needed (EV-5) if you add a token or a variant axis.`),
      ].join("");
      // A change set already written for this name is reused (same component, same name, no model cost) unless --force.
      const prior = reusableChangeSet(outDir, flag("force"));
      const { data, meta, dry } = prior ?? callClaude({ prompt, cwd: wt, schema: EVOLVE_SCHEMA, label: `evolve-${slug}`, logDir: seamDir });
      if (prior) console.log(`reusing the change set in ${outDir} (--force to call the model again)`);
      if (dry) { console.log(`dry run: prompt at ${run ? `${run.base}.prompt.md` : seamDir}`); continue; }

      mkdirSync(outDir, { recursive: true });
      if (data.decision === "none" || !data.files?.length) {
        writeFileSync(join(outDir, "evolve.json"), JSON.stringify({ candidate: cand, ...data, meta }, null, 2) + "\n");
        console.log(`${cand.name}: no change (${data.decision}): ${data.rationale}`);
        continue;
      }
      // Apply the change set to the base checkout, then let the indexer and git describe it.
      const files = data.files.filter((f) => !/(^|\/)(DESIGN\.md|design-index\.json)$/.test(f.path)).map((f) => ({ ...f, path: safe(f.path), existed: existsSync(join(wt, safe(f.path))) }));
      for (const f of files) { mkdirSync(dirname(join(wt, f.path)), { recursive: true }); writeFileSync(join(wt, f.path), f.content); }
      const designMdMinimal = !dmRel; // only the proposal has one: ship a stub with this entry, not the whole proposal
      const newMd = insertDesignMdEntry(designMdMinimal ? minimalDesignMd(designMd) : designMd, { name: data.name, row: data.designMdRow, block: data.designMdBlock, changelog: data.changelogLine });
      mkdirSync(dirname(join(wt, designMdPath)), { recursive: true });
      writeFileSync(join(wt, designMdPath), newMd);
      const { index: newIndex, facts: newFacts } = buildIndex(wt);
      const main = files.find((f) => /\.(tsx|jsx|vue|svelte|astro)$/.test(f.path) && !/\.(stories|test|spec|examples?)\./.test(f.path)) ?? files[0];
      const entry = newIndex.components.find((c) => c.path === main.path) ?? null;
      const indexEntry = entry ? { ...entry, status: entry.status ?? "experimental", ...(data.usage ? { usage: data.usage } : {}), ...(data.replaces?.length ? { replaces: data.replaces } : {}) } : null;
      const role = data.role ?? entry?.role ?? roleOf(data.name);
      const declared = [...(data.states ?? []), ...(cand.states ?? [])].map((x) => String(x).toLowerCase().match(/^[a-z-]+/)?.[0]).filter(Boolean);
      const sc = stateCheck(main.content, role, declared);
      const raw = checkSource(newIndex, poolFor(newIndex, newFacts), main.path, main.content).rawValues;
      const check = { ...sc, raw };

      git(wt, "add", "-A", "-f", "--", ...files.map((f) => f.path), designMdPath);
      const patch = git(wt, "diff", "--cached", "--binary");
      let applied = null;
      if (flag("apply")) {
        // An agent-made branch off the base, never the reviewed PR's branch (EV-3).
        const branch = `seam/evolve/${slug}`;
        git(wt, "switch", "-C", branch);
        git(wt, "-c", "user.name=Seam", "-c", "user.email=seam@localhost", "commit", "-m", data.prTitle || `Design system: add ${data.name}`, "-m", data.prBody || "");
        applied = { branch, commit: git(wt, "rev-parse", "--short", "HEAD").trim() };
      }
      rmSync(outDir, { recursive: true, force: true });
      const write = (rel, content) => { const p = join(outDir, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, content); };
      for (const f of files) write(join("files", f.path), f.content);
      write(join("files", designMdPath), newMd);
      write(join("files", ".seam", "design-index.json"), JSON.stringify(newIndex, null, 2) + "\n");
      write("index-entry.json", JSON.stringify(indexEntry, null, 2) + "\n");
      write("changes.patch", patch);
      write("PR.md", renderPr({ ...data, files }, check, { base, designMdPath, indexEntry, designMdMinimal }));
      write("evolve.json", JSON.stringify({ candidate: cand, ...data, files: files.map((f) => ({ path: f.path, existed: f.existed })), designMdPath, designMdMinimal, stateCheck: check, indexEntry, base, head, applied, meta }, null, 2) + "\n");
      console.log(`${data.name} (${data.decision}): ${files.map((f) => f.path).join(", ")} · states ${check.missing.length ? "missing " + check.missing.join(", ") : "complete"} → ${outDir}${applied ? ` · committed on ${applied.branch} (${applied.commit})` : ""}`);
      console.log(`cost $${meta.cost_usd} · ${Math.round(meta.duration_ms / 1000)}s · ${meta.num_turns} turns`);
    } finally {
      try { git(repo, "worktree", "remove", "--force", wt); } catch { /* already gone */ }
    }
  }
}
