#!/usr/bin/env node
// Lint facts (rulebook 80-lint). Runs the repo's OWN installed linter (eslint / oxlint / biome, the binary in
// node_modules/.bin: never npx downloads, never a global) in check mode with JSON output, on the changed files only,
// keeps the violations on lines the PR introduced (P-1, the same rule as diff-facts: lib.mjs › isIntroduced), maps
// design rules (@shadcn/lint, the repo's own design rules from index › lint, a11y rules) to Seam rule families, and
// prints compact facts. Also: disable comments and new tokens on introduced lines (lint lets both through).
//
// Running a linter executes the repo's lint config and plugins: repo code. So: never --fix / --write / --cache, a
// scrubbed environment (no tokens or keys), a timeout, nothing written into the repo (output goes to stdout, or to
// --out under <repo>/.seam/ or outside the repo). The headless runner only calls this with `run.mjs review --lint`.
//
//   node lint-facts.mjs --repo <r> --base <ref> --head <ref> [--cwd <checkout of head>] [--index <json>] [--out <file>]
//                       [--timeout <ms>] [--linters oxlint,eslint] [--no-config-change] [--text] [--all]
//                                                        → review facts (JSON; --text = the prompt block)
//   node lint-facts.mjs check <repo> <file…> [--json] [--all]   → build self-check: design-rule violations in those files
//   Each config the repo runs is its own pass: the default one, then `-c <file>` per additional config (a design
//   config such as oxlint.design.json). Many violations print as counts plus representative locations; --all prints
//   every location in the JSON.
//   node lint-facts.mjs detect <repo>                    → the index › lint block (static, runs nothing)
//   node lint-facts.mjs propose <repo> [--json]          → onboarding: proposed @shadcn/lint config from the index
//
// Degrades, never throws: no linter, binary missing, crash, non-JSON output, timeout → `status: "not-run"` or a
// per-linter `error`, and the review goes on exactly as without lint.

import { spawnSync, execFileSync } from "node:child_process";
import { existsSync, writeFileSync, mkdirSync, symlinkSync, realpathSync } from "node:fs";
import { join, resolve, relative, isAbsolute, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { read, readJson, walk, isIntroduced, parseNameStatus } from "./lib.mjs";
import { parseUnifiedDiff } from "./diff-facts.mjs";
import { detectLint, classifyRule, seamSeverity, SHADCN_RULES, SHADCN_MIN, packageManager, lintCommand, lintPasses, SEAM_DESIGN_CONFIGS } from "./lint-detect.mjs";
import { buildIndex, parseCssTokens } from "./index.mjs";

export const LINTABLE = /\.(m?[jt]sx?|c[jt]s|vue|svelte|astro)$/;
const CHUNK = 150;
export const DEFAULT_TIMEOUT_MS = 180_000;

// ---------- parse each linter's JSON ----------

/** JSON from stdout that may carry a banner before it. Throws when there is none. */
export function parseJsonLoose(stdout) {
  const s = String(stdout ?? "").trim();
  if (!s) throw new Error("empty output");
  try { return JSON.parse(s); } catch { /* try from the first bracket */ }
  for (const ch of ["{", "["]) {
    const i = s.indexOf(ch);
    if (i >= 0) try { return JSON.parse(s.slice(i)); } catch { /* next */ }
  }
  throw new Error(`non-JSON output: ${s.slice(0, 120).replace(/\s+/g, " ")}`);
}

/** Rule ids in one shape: `ns/rule` (oxlint `acme(no-x)` → `acme/no-x`; biome `lint/a11y/useAltText` → `biome/a11y/useAltText`). */
export function normaliseRuleId(raw, linter) {
  const r = String(raw ?? "").trim();
  if (!r) return null;
  if (linter === "oxlint") { const m = r.match(/^([\w@./-]+)\((.+)\)$/); return m ? `${m[1]}/${m[2]}` : r; }
  if (linter === "biome") return r.replace(/^lint\//, "biome/");
  return r;
}

export function parseEslint(stdout) {
  const results = parseJsonLoose(stdout);
  if (!Array.isArray(results)) throw new Error("ESLint JSON is not an array");
  const items = [], errors = [];
  for (const r of results) for (const m of r.messages ?? []) {
    if (!m.ruleId) { if (m.fatal) errors.push(`${r.filePath}:${m.line ?? 0} ${m.message}`); continue; } // parse errors; "File ignored" warnings
    items.push({ file: r.filePath, line: m.line ?? 0, column: m.column ?? 0, rule: m.ruleId, severity: m.severity === 2 ? "error" : "warn", message: m.message });
  }
  return { items, errors };
}

export function parseOxlint(stdout) {
  const j = parseJsonLoose(stdout);
  if (!Array.isArray(j?.diagnostics)) throw new Error("Oxlint JSON has no diagnostics array");
  const items = j.diagnostics.map((d) => {
    const span = d.labels?.[0]?.span ?? {};
    return { file: d.filename ?? "", line: span.line ?? 0, column: span.column ?? 0, rule: normaliseRuleId(d.code, "oxlint") ?? "(parse)", severity: /^(error|deny)$/.test(d.severity) ? "error" : "warn", message: String(d.message ?? "").split("\n")[0] };
  });
  return { items: items.filter((i) => i.rule !== "(parse)"), errors: items.filter((i) => i.rule === "(parse)").map((i) => `${i.file}:${i.line} ${i.message}`) };
}

export function parseBiome(stdout, readFile = () => "") {
  const j = parseJsonLoose(stdout);
  if (!Array.isArray(j?.diagnostics)) throw new Error("Biome JSON has no diagnostics array");
  const items = [], errors = [];
  for (const d of j.diagnostics) {
    const loc = d.location ?? {};
    const file = typeof loc.path === "string" ? loc.path : loc.path?.file ?? "";
    let line = loc.start?.line ?? 0, column = loc.start?.column ?? 0;
    if (!line && Array.isArray(loc.span)) { const before = readFile(file).slice(0, loc.span[0]); line = before.split("\n").length; column = before.length - before.lastIndexOf("\n"); }
    if (!/^lint\//.test(d.category ?? "")) { if (d.severity === "error" || d.severity === "fatal") errors.push(`${file}:${line} ${d.category ?? ""} ${String(d.message ?? d.description ?? "").slice(0, 120)}`); continue; }
    items.push({ file, line, column, rule: normaliseRuleId(d.category, "biome"), severity: /^(error|fatal)$/.test(d.severity) ? "error" : "warn", message: String(d.message ?? d.description ?? "").split("\n")[0] });
  }
  return { items, errors };
}

const PARSERS = { eslint: parseEslint, oxlint: parseOxlint, biome: parseBiome };

// ---------- run ----------

const FORBIDDEN_ARG = /^--(fix|fix-dry-run|fix-type|write|apply|apply-unsafe|unsafe|cache|cache-location|suppress-all|suppress-rule|prune-suppressions)\b/;

/** Check-mode arguments with JSON output. Never --fix / --write / --cache (asserted). */
export function linterArgs(linter, files, version = null, config = null) {
  const args = {
    eslint: ["--format", "json", "--no-error-on-unmatched-pattern", ...(/^(9|[1-9]\d)\./.test(String(version ?? "")) ? ["--no-warn-ignored"] : [])],
    oxlint: ["--format", "json", "--no-error-on-unmatched-pattern"],
    biome: ["lint", "--reporter=json", "--no-errors-on-unmatched"],
  }[linter];
  if (!args) throw new Error(`unknown linter ${linter}`);
  // An additional config (80-lint › LNT-1): a repo-relative file the detection found, passed as its own argv entry.
  if (config != null) {
    const c = String(config);
    if (linter === "biome") throw new Error("lint-facts passes no config to biome");
    if (!c || isAbsolute(c) || c.split(/[\\/]/).includes("..") || /[\0\n]/.test(c)) throw new Error(`refusing config path ${c}: repo-relative files only`);
    args.push(linter === "eslint" ? "--config" : "-c", c.startsWith("-") ? `./${c}` : c);
  }
  // A changed file named like a flag (`--config=x.js`, `-c.tsx`) must stay a path: prefix it with ./ (no shell is involved).
  const out = [...args, ...files.map((f) => (String(f).startsWith("-") ? `./${f}` : f))];
  const bad = out.find((a) => FORBIDDEN_ARG.test(a));
  if (bad) throw new Error(`refusing to pass ${bad}: lint-facts runs linters in check mode only`);
  return out;
}

/** Environment for repo code: PATH and locale, no tokens, keys or NODE_OPTIONS. */
export function scrubbedEnv(env = process.env) {
  const keep = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TMP", "TEMP", "SystemRoot", "SYSTEMROOT", "COMSPEC", "PATHEXT", "APPDATA", "LOCALAPPDATA", "XDG_CACHE_HOME"];
  const out = { CI: "1", NO_COLOR: "1", FORCE_COLOR: "0" };
  for (const k of keep) if (env[k] != null) out[k] = env[k];
  return out;
}

/** Default runner: spawn without a shell. Returns { stdout, stderr, status, error?: "not-found" | "timeout" | message }. */
export function runCommand(cmd, args, { cwd, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", timeout: timeoutMs, maxBuffer: 256 << 20, env: scrubbedEnv(), shell: false, stdio: ["ignore", "pipe", "pipe"] });
  const error = r.error ? (r.error.code === "ENOENT" ? "not-found" : r.error.code === "ETIMEDOUT" ? "timeout" : r.error.message) : r.signal ? (r.signal === "SIGTERM" ? "timeout" : `killed by ${r.signal}`) : null;
  return { stdout: r.stdout ?? "", stderr: r.stderr ?? "", status: r.status, ...(error ? { error } : {}) };
}

/** The repo's installed binary: <dir>/node_modules/.bin/<bin> at the checkout root, then where the linter is declared. */
export function findBin(cwd, linter) {
  for (const d of [cwd, linter.declaredIn && linter.declaredIn !== "." ? join(cwd, linter.declaredIn) : null].filter(Boolean)) {
    const p = join(d, "node_modules", ".bin", linter.bin);
    if (existsSync(p)) return p;
  }
  return null;
}

/** Runs one linter over files in chunks. Returns { name, ok, ms, files, items, errors, error? }. */
export function runLinter(linter, files, { cwd, run = runCommand, timeoutMs = DEFAULT_TIMEOUT_MS, bin = undefined, config = null } = {}) {
  const t0 = Date.now();
  const out = { name: linter.name, version: linter.version ?? null, ...(config ? { config } : {}), files: files.length, items: [], errors: [] };
  const exe = bin === undefined ? findBin(cwd, linter) : bin;
  if (!exe) return { ...out, ok: false, ms: 0, error: `${linter.bin} is not installed in node_modules/.bin (run the repo's install; Seam never installs or downloads a linter)` };
  const parse = PARSERS[linter.name];
  const readFile = (f) => read(isAbsolute(f) ? f : join(cwd, f));
  for (let i = 0; i < files.length; i += CHUNK) {
    const left = timeoutMs - (Date.now() - t0);
    if (left <= 0) return { ...out, ok: false, ms: Date.now() - t0, error: `timeout after ${timeoutMs}ms` };
    let r;
    try { r = run(exe, linterArgs(linter.name, files.slice(i, i + CHUNK), linter.version, config), { cwd, timeoutMs: left }); } catch (e) { return { ...out, ok: false, ms: Date.now() - t0, error: e.message }; }
    if (r.error) return { ...out, ok: false, ms: Date.now() - t0, error: r.error === "timeout" ? `timeout after ${timeoutMs}ms` : r.error === "not-found" ? `${exe} not found` : r.error };
    let parsed;
    try { parsed = parse(r.stdout, readFile); } catch (e) {
      const why = (r.stderr || "").trim().split("\n").find(Boolean) ?? "";
      return { ...out, ok: false, ms: Date.now() - t0, error: `${e.message} (exit ${r.status})${why ? `: ${why.slice(0, 200)}` : ""}` };
    }
    out.items.push(...parsed.items);
    out.errors.push(...parsed.errors);
  }
  return { ...out, ok: true, ms: Date.now() - t0 };
}

// ---------- what lint lets through ----------

const DISABLE = /(?:\/\/|\/\*|\{\s*\/\*|<!--)\s*(eslint|oxlint)-disable(-next-line|-line)?\b([^\n]*?)(?:\*\/|-->|$)/;
const BIOME_IGNORE = /(?:\/\/|\/\*|\{\s*\/\*)\s*biome-ignore(?:-all|-start)?\s+([\w/]+)(?::\s*([^*\n]*))?/;

/** A lint disable comment on one line: { linter, kind, rules[], reason } or null. */
export function disableComment(text) {
  const m = String(text).match(DISABLE);
  if (m) {
    const [rules, reason] = m[3].split(/\s--\s/);
    return { linter: m[1], kind: m[2] ? m[2].slice(1) : "block", rules: rules.split(",").map((s) => s.trim()).filter(Boolean), reason: reason?.trim() || null };
  }
  const b = String(text).match(BIOME_IGNORE);
  if (b) return { linter: "biome", kind: "biome-ignore", rules: [normaliseRuleId(b[1], "biome")], reason: b[2]?.trim() || null };
  return null;
}

const TOKEN_DECL = /(?:^|[{;])\s*(--[\w-]+)\s*:\s*([^;}]+)/g;

// ---------- facts ----------

const gitIn = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] });
const showAt = (repo, ref, p) => { try { return gitIn(repo, "show", `${ref}:${p}`); } catch { return null; } };
const rel = (cwd, f) => (isAbsolute(f) ? relative(cwd, f) : f).split("\\").join("/").replace(/^\.\//, "");

/** Introduced lines per changed file (P-1), plus the added text per line, from one `git diff -U0 -M`. */
export function introducedLines(repo, mergeBase, head) {
  const nameStatus = parseNameStatus(gitIn(repo, "diff", "--name-status", "-M", mergeBase, head));
  const parsed = parseUnifiedDiff(gitIn(repo, "diff", "-U0", "-M", mergeBase, head));
  const allRemoved = new Set(Object.values(parsed).flatMap((f) => f.removed.map((t) => t.trim())).filter((t) => t.length > 8));
  const files = {};
  for (const { status, paths } of nameStatus) {
    if (status[0] === "D") continue;
    const path = paths[paths.length - 1];
    const prev = status[0] === "R" ? paths[0] : path;
    const baseLines = new Set((showAt(repo, mergeBase, prev) ?? "").split("\n").map((l) => l.trim()).filter(Boolean));
    const added = parsed[path]?.added ?? [];
    files[path] = { status: status[0], lines: new Map(added.filter((a) => isIntroduced(a.text, baseLines, allRemoved)).map((a) => [a.line, a.text])) };
  }
  return files;
}

/** Which design rule a violation breaks, with the Seam family and severity (null when it is not a design rule). */
export function designOf(item, lint, pass = null) {
  const rules = lint?.designRules ?? [];
  const known = rules.find((r) => r.rule === item.rule && (r.config ?? null) === (pass?.config ?? null)) ?? rules.find((r) => r.rule === item.rule);
  const c = known ? { family: known.family, seam: known.seam ?? [] } : classifyRule(item.rule);
  if (!c) return null;
  // Severity follows how the repo runs the config that reported it (a design config's own script and cap).
  const enforcement = pass?.enforcement ?? (lint?.linters ?? []).find((l) => l.name === item.linter);
  return { family: c.family, seam: c.seam, severity: seamSeverity(item.severity, enforcement) };
}

const SAMPLE = 10;
const byCount = (m) => Object.entries(m).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

/** Counts that keep a large lint result readable: by rule (family, severity, config), by family, by file. */
export function summariseDesign(design) {
  const rules = new Map(), fam = {}, files = {};
  for (const d of design) {
    const k = `${d.rule}\0${d.config ?? ""}`;
    const r = rules.get(k) ?? { rule: d.rule, linter: d.linter, ...(d.config ? { config: d.config } : {}), family: d.family, seam: d.seam, lintSeverity: d.lintSeverity, severity: d.severity, count: 0, files: new Set() };
    r.count++; r.files.add(d.file); rules.set(k, r);
    fam[d.family] = (fam[d.family] ?? 0) + 1;
    files[d.file] = (files[d.file] ?? 0) + 1;
  }
  return {
    byRule: [...rules.values()].sort((a, b) => b.count - a.count).map((r) => ({ ...r, files: r.files.size })),
    byFamily: Object.fromEntries(byCount(fam)),
    byFile: byCount(files).map(([file, count]) => ({ file, count })),
    uniqueLines: new Set(design.map((d) => `${d.file}:${d.line}`)).size,
  };
}

/**
 * Representative locations: one per rule first (from its busiest file), then one per file in order of count, with a
 * message not shown yet preferred; sorted by file and line. All of them when they fit.
 */
export function sampleDesign(design, max = SAMPLE) {
  if (design.length <= max) return design;
  const files = byCount(design.reduce((a, d) => ({ ...a, [d.file]: (a[d.file] ?? 0) + 1 }), {})).map(([f]) => f);
  const rank = new Map(files.map((f, i) => [f, i]));
  const ordered = [...design].sort((a, b) => rank.get(a.file) - rank.get(b.file) || a.line - b.line);
  const picked = [], msgs = new Set();
  const take = (d) => { if (d && !picked.includes(d) && picked.length < max) { picked.push(d); msgs.add(d.message); } };
  for (const rule of new Set(ordered.map((d) => d.rule))) take(ordered.find((d) => d.rule === rule));
  for (let round = 0; picked.length < max && round < 3; round++) {
    for (const f of files) {
      const inFile = ordered.filter((d) => d.file === f && !picked.includes(d));
      take(inFile.find((d) => !msgs.has(d.message)) ?? (round > 0 ? inFile[0] : null));
      if (picked.length >= max) break;
    }
  }
  return picked.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

/**
 * Lint facts for a PR (mode "review", introduced lines only) or for a list of files (mode "check", every line).
 * `run` is injectable (tests stub it); `cwd` is a checkout of head (default: the repo, which must have head checked
 * out with no uncommitted changes to the changed files).
 */
export function lintFacts({ repo, base, head = "HEAD", index = null, cwd = null, run = runCommand, timeoutMs = DEFAULT_TIMEOUT_MS, linters: only = null, allowConfigChange = true, files: checkFiles = null } = {}) {
  const mode = checkFiles ? "check" : "review";
  // Lint facts are re-read from the checkout being linted (static, cheap): an index written before a design config was
  // added, or for another ref, must not hide a config the linter will actually run.
  let lint;
  try { lint = detectLint(resolve(cwd ?? repo)); } catch { lint = index?.lint ?? { linters: [] }; }
  const dir = resolve(cwd ?? repo);
  const out = { mode, status: "not-run", linters: [], files: 0, design: [], other: { count: 0, byRule: {} }, outsideIntroduced: { design: 0, other: 0 }, disableComments: [], newTokens: [], configChanged: [] };

  // Lines of a CSS file inside :root / .dark / @theme blocks (system tokens; other custom properties are local).
  const themeCache = new Map();
  const themeLines = (file) => {
    if (!themeCache.has(file)) themeCache.set(file, new Set(Object.values(parseCssTokens(read(join(dir, file)), file).where).map((w) => +w.split(":").pop())));
    return themeCache.get(file);
  };
  // Lines to keep, and what lint lets through on them.
  let scope;
  if (mode === "review") {
    const mergeBase = gitIn(repo, "merge-base", base, head).trim();
    out.base = base; out.head = head; out.mergeBase = mergeBase;
    scope = introducedLines(repo, mergeBase, head);
  } else {
    scope = Object.fromEntries(checkFiles.map((f) => [rel(dir, f), { status: "M", lines: new Map(read(join(dir, rel(dir, f))).split("\n").map((t, i) => [i + 1, t])) }]));
  }
  for (const [file, s] of Object.entries(scope)) {
    for (const [line, text] of s.lines) {
      const d = LINTABLE.test(file) || /\.(css|scss|html|mdx)$/.test(file) ? disableComment(text) : null;
      if (d) out.disableComments.push({ file, line, ...d, design: d.rules.length ? d.rules.filter((r) => designOf({ rule: r, severity: "error", linter: d.linter }, lint)) : ["(all rules)"] });
      if (/\.(css|scss)$/.test(file)) for (const t of text.matchAll(TOKEN_DECL)) out.newTokens.push({ file, line, token: t[1], value: t[2].trim(), scope: themeLines(file).has(line) ? "theme" : "local" });
    }
  }
  const configPaths = (lint.linters ?? []).flatMap((l) => [...(l.configs ?? []), ...(l.localPlugins ?? []).map((p) => p + "/"), ...(l.extraConfigs ?? []).flatMap((x) => [x.path, ...(x.localPlugins ?? []).map((p) => p + "/")])]);
  out.configChanged = Object.keys(scope).filter((f) => mode === "review" && configPaths.some((c) => (c.endsWith("/") ? f.startsWith(c) : f === c)));

  // Which passes: per linter, its default config when a design rule (explicit or a11y) or @shadcn/lint is on there,
  // and each additional config the repo runs with -c / --config that turns a design rule on (lint-detect › lintPasses).
  const passes = lintPasses(lint, only);
  const candidates = passes;
  if (!candidates.length) return { ...out, reason: lint.enforcement?.status === "present" ? "no selected linter has design rules" : `no lint enforcement (${lint.enforcement?.status ?? "unknown"}${lint.enforcement?.reasons?.length ? `: ${lint.enforcement.reasons.join("; ")}` : ""})` };
  if (out.configChanged.length && !allowConfigChange) return { ...out, reason: `the PR changes lint config or a local lint plugin (${out.configChanged.join(", ")}); not running PR-modified lint code here` };
  if (mode === "review") {
    try {
      const at = gitIn(dir, "rev-parse", "HEAD").trim(), want = gitIn(repo, "rev-parse", `${head}^{commit}`).trim();
      const lintable = Object.keys(scope).filter((f) => LINTABLE.test(f)).slice(0, 2000);
      // An empty pathspec would ask about the whole tree (an untracked .seam/ included): only the changed files count.
      const dirty = at === want && lintable.length ? gitIn(dir, "status", "--porcelain", "--", ...lintable).trim() : "";
      if (at !== want) return { ...out, reason: `${head} is not checked out in ${dir} (HEAD is ${at.slice(0, 9)}); pass --cwd <a checkout of ${head}>` };
      if (dirty) return { ...out, reason: `uncommitted changes to changed files in ${dir}; lint would not see ${head}` };
      // Lintable files changed in the working tree but not in base..head: this review does not cover them (say so,
      // so "none" is never read as "clean"). `lint-facts.mjs check <files>` covers them before a commit.
      out.uncommitted = gitIn(dir, "status", "--porcelain=v1", "-z", "--untracked-files=all").split("\0").filter(Boolean)
        .filter((e) => /^[ MADRCU?!]{2} /.test(e)).map((e) => e.slice(3))
        .filter((f) => LINTABLE.test(f) && !f.startsWith(".seam/") && !scope[f]);
    } catch (e) { return { ...out, reason: `cannot read the checkout at ${dir}: ${e.message.split("\n")[0]}` }; }
  }
  const files = Object.keys(scope).filter((f) => LINTABLE.test(f) && existsSync(join(dir, f)));
  out.files = files.length;
  const pm = packageManager(repo);
  const runPrefix = pm === "pnpm" || pm === "yarn" ? `${pm} exec` : "npx --no-install";
  const label = (p) => ({ name: p.linter.name, version: p.linter.version ?? null, ...(p.config ? { config: p.config } : {}), command: `${runPrefix} ${p.linter.bin}${p.linter.name === "biome" ? " lint" : ""}${p.config ? ` ${p.flag} ${p.config}` : ""} <files>` });
  if (!files.length) return { ...out, status: "ran", reason: "no lintable changed files", linters: candidates.map((p) => ({ ...label(p), ok: true, ms: 0, files: 0 })) };

  const lines = new Map();
  const textAt = (f, n) => { if (!lines.has(f)) lines.set(f, read(join(dir, f)).split("\n")); return (lines.get(f)[n - 1] ?? "").trim().slice(0, 160); };
  const seen = new Map(); // a rule on in two passes reports the same line twice: count it once (repeats within one pass are real)
  for (const [pi, p] of candidates.entries()) {
    const r = runLinter(p.linter, files, { cwd: dir, run, timeoutMs, config: p.config });
    out.linters.push({ ...label(p), ok: r.ok, ms: r.ms, files: r.files, ...(r.error ? { error: r.error } : {}), ...(r.errors.length ? { parseErrors: r.errors.slice(0, 5) } : {}) });
    for (const it of r.items) {
      const file = rel(dir, it.file);
      const key = `${file}:${it.line}:${it.column}:${it.rule}:${it.message}`;
      if (seen.has(key) && seen.get(key) !== pi) continue;
      seen.set(key, pi);
      const item = { ...it, file, linter: p.linter.name };
      const d = designOf(item, lint, p);
      const inScope = scope[file]?.lines.has(item.line);
      if (!inScope) { out.outsideIntroduced[d ? "design" : "other"]++; continue; }
      if (!d) { out.other.count++; out.other.byRule[item.rule] = (out.other.byRule[item.rule] ?? 0) + 1; continue; }
      out.design.push({ file, line: item.line, column: item.column, rule: item.rule, linter: p.linter.name, ...(p.config ? { config: p.config } : {}), lintSeverity: item.severity, severity: d.severity, family: d.family, seam: d.seam, message: item.message.slice(0, 500), text: textAt(file, item.line) });
    }
  }
  const ok = out.linters.filter((l) => l.ok).length;
  out.status = ok === out.linters.length ? "ran" : ok ? "partial" : "failed";
  if (!ok) out.reason = out.linters.map((l) => `${l.name}${l.config ? ` -c ${l.config}` : ""}: ${l.error}`).join("; ");
  out.design.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column);
  out.designCount = out.design.length;
  if (out.designCount) out.designSummary = summariseDesign(out.design);
  return out;
}

/**
 * The facts as printed (CLI JSON): every count, but only representative locations unless `all`. The runner keeps the
 * full list in memory and in its run file; stdout stays readable on a PR with hundreds of violations.
 */
export function compactFacts(lf, { all = false, max = 20 } = {}) {
  if (all || !lf?.design || lf.design.length <= max) return lf;
  const design = sampleDesign(lf.design, max);
  return { ...lf, design, designTruncated: lf.design.length - design.length };
}

const SEV_RANK = { block: 0, warn: 1, suggest: 2 };

/** The prompt's <lint> block: what ran, the design violations on introduced lines, and what lint lets through. */
export function renderLintFacts(lf) {
  if (!lf) return "";
  const o = [];
  const where = lf.mode === "check" ? "in these files" : "on introduced lines";
  const passName = (l) => `${l.name}${l.version ? ` ${l.version}` : ""}${l.config ? ` -c ${l.config}` : ""}`;
  const ran = lf.linters.filter((l) => l.ok).map(passName);
  if (lf.status === "not-run" || lf.status === "failed") {
    o.push(`Lint: not run (${lf.reason}). Review as usual; say "lint: not run" in About this review.`);
  } else {
    o.push(`Lint: ${ran.join(", ")} with the repo's own config${ran.length > 1 ? "s" : ""}, check mode (no --fix), on ${lf.files} ${lf.mode === "check" ? "" : "changed "}file(s)${lf.status === "partial" ? `; FAILED: ${lf.linters.filter((l) => !l.ok).map((l) => `${passName(l)} (${l.error})`).join(", ")}` : ""}. Measured, not judged: don't re-derive these, and report them as ONE grouped finding (LNT-6).`);
    const n = lf.designCount ?? lf.design.length;
    const tag = (d) => `[${d.lintSeverity} → ${d.severity} · ${d.family}${d.seam.length ? ` ${d.seam.join("/")}` : ""}]`;
    if (!n) o.push(`Design-rule violations ${where}: none.`);
    else if (n <= SAMPLE && lf.design.length === n) {
      o.push(`Design-rule violations ${where} (${n}; severity = how the repo enforces the rule):`);
      for (const d of lf.design) o.push(`  ${d.file}:${d.line} ${d.rule} ${tag(d)} ${d.message}`);
    } else {
      // Many: counts first, then where they cluster, then a few representative locations and how to see the rest.
      const s = lf.designSummary ?? summariseDesign(lf.design);
      o.push(`Design-rule violations ${where}: ${n} on ${s.uniqueLines} line(s) in ${s.byFile.length} file(s) (severity = how the repo enforces the rule).`);
      o.push(`  By rule: ${s.byRule.map((r) => `${r.rule}${r.config ? ` (${r.config})` : ""} ×${r.count} ${tag(r)}`).join("; ")}.`);
      o.push(`  By family: ${Object.entries(s.byFamily).map(([f, c]) => `${f} ×${c}`).join(", ")}.`);
      o.push(`  Top files: ${s.byFile.slice(0, 8).map((f) => `${f.file} (${f.count})`).join(", ")}${s.byFile.length > 8 ? `, +${s.byFile.length - 8} more file(s)` : ""}.`);
      const sample = sampleDesign(lf.design, SAMPLE);
      o.push(`  Representative locations (${sample.length} of ${n}):`);
      for (const d of sample) o.push(`    ${d.file}:${d.line} ${d.rule} ${d.message}`);
      const cmds = [...new Set(lf.linters.filter((l) => l.ok && l.command && lf.design.some((d) => d.linter === l.name && (d.config ?? null) === (l.config ?? null))).map((l) => l.command))];
      o.push(`  The rest: ${cmds.map((c) => `\`${c}\``).join(" or ")} (every line of those files), or \`lint-facts.mjs … --json --all\` (introduced lines only).`);
    }
    const other = Object.entries(lf.other.byRule).sort((a, b) => b[1] - a[1]);
    o.push(other.length ? `Other lint results ${where} (not design rules; never findings, P-1 "lint-level"): ${other.slice(0, 8).map(([r, c]) => `${r} ×${c}`).join(", ")}${other.length > 8 ? ` +${other.length - 8} rules` : ""}.` : `Other lint results ${where}: none.`);
    if (lf.uncommitted?.length) o.push(`Not covered: ${lf.uncommitted.length} uncommitted file(s) outside ${lf.head ?? "head"} (${lf.uncommitted.slice(0, 5).join(", ")}${lf.uncommitted.length > 5 ? ", …" : ""}). Commit them to review them, or self-check them with \`lint-facts.mjs check <repo> <files…>\`.`);
    if (lf.outsideIntroduced.design + lf.outsideIntroduced.other) o.push(`Not introduced by this PR (ignored, P-1): ${lf.outsideIntroduced.design} design, ${lf.outsideIntroduced.other} other.`);
  }
  if (lf.disableComments.length) {
    o.push(`Disable comments ${where} (lint lets these through; review each, LNT-7):`);
    for (const d of lf.disableComments.slice(0, 12)) o.push(`  ${d.file}:${d.line} ${d.linter} ${d.kind} ${d.rules.join(", ") || "(all rules)"}${d.design.length ? ` · design: ${d.design.join(", ")}` : ""} · reason: ${d.reason ?? "none"}`);
  }
  const theme = lf.newTokens.filter((t) => t.scope === "theme"), local = lf.newTokens.length - theme.length;
  if (theme.length) {
    o.push(`Token declarations in :root / .dark / @theme ${where} (lint accepts any new token; TOK-6 / EV-5 decide, LNT-7):`);
    for (const t of theme.slice(0, 12)) o.push(`  ${t.file}:${t.line} ${t.token}: ${t.value}`);
    if (theme.length > 12) o.push(`  … ${theme.length - 12} more`);
  }
  if (local) o.push(`Component-local custom properties ${where}: ${local} (values there are TOK rules as usual).`);
  if (lf.configChanged.length) o.push(`Lint config or plugin changed in this PR: ${lf.configChanged.join(", ")} (a system change: loosened rules or contracts need the owner, OV-6 / LNT-7).`);
  return o.join("\n");
}

/** Severity of the grouped lint finding: the most severe violation in it. */
export const groupSeverity = (design) => design.map((d) => d.severity).sort((a, b) => SEV_RANK[a] - SEV_RANK[b])[0] ?? "warn";

// ---------- onboarding proposal ----------

const CONTAINER = new Set(["card", "dialog", "popover", "alert", "toast", "table", "sheet", "drawer"]);
const COLOUR_RULE = /palette|colou?r|hex|raw-colors?/i;
/** The rules onboarding proposes first (adoption order); the rest are "Later". */
export const PROPOSED_RULES = ["shadcn/no-restyle", "shadcn/no-raw-colors", "shadcn/no-arbitrary-values"];
const PARTS = ["Header", "Content", "Footer"];

/**
 * Every ui folder the index knows: `stack.uiPath`, each `…/components/ui` folder holding indexed components (a monorepo
 * has one per app or site), and, with the repo, the folder each components.json's `aliases.ui` points at.
 */
export function uiFolders(index, repo = null) {
  const set = new Set();
  if (index?.stack?.uiPath) set.add(index.stack.uiPath);
  for (const c of index?.components ?? []) { const m = String(c.path ?? "").match(/^(.*?(?:^|\/)components\/ui)\//); if (m) set.add(m[1]); }
  if (repo) {
    for (const f of walk(repo).filter((x) => /(^|\/)components\.json$/.test(x) && !x.includes("node_modules/"))) {
      const ui = readJson(join(repo, f))?.aliases?.ui;
      if (typeof ui !== "string") continue;
      const d = dirname(f) === "." ? "" : dirname(f);
      const rest = ui.replace(/^[@~#]\w*\//, "").replace(/^@\//, "");
      const hit = [join(d, "src", rest), join(d, rest)].find((p) => !p.startsWith("..") && existsSync(join(repo, p)));
      if (hit) set.add(hit.split("\\").join("/"));
    }
  }
  return [...set].sort();
}

/** Component names a ui file exports (from the index, else read from the file); null when unknown. */
function exportsOf(c, repo) {
  if (Array.isArray(c.exports)) return [c.name, ...c.exports];
  if (!repo) return null;
  const code = read(join(repo, c.path));
  if (!code) return null;
  const names = [...code.matchAll(/export\s+(?:default\s+)?(?:function|const|class)\s+([A-Z]\w*)/g)].map((m) => m[1]);
  for (const m of code.matchAll(/export\s*\{([^}]+)\}/g)) names.push(...m[1].split(",").map((s) => s.trim().split(/\s+as\s+/).pop()));
  return names;
}

const exactVersion = (v) => /^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(String(v ?? "").trim());

/**
 * The @shadcn/lint enforcement onboarding proposes (rulebook 80-lint › LNT-3…LNT-5), derived from the index. The gate
 * is `shadcnLint.status` (available, installed, or present with rules still missing), never the overall enforcement
 * status: a repo whose own lint already enforces some design rules still gets the @shadcn/lint rules it lacks, and
 * nothing its own rules (or @shadcn/lint rules already on) cover. Rules at `warn` (a ratchet, never a failing build on
 * day one); contracts only for real container components; the plugin's own messages (they name the class, its
 * category and every variant) with the DESIGN.md pointer appended through `settings.shadcn.note`; every ui folder
 * exempt; the repo's ignore patterns carried into a separate config.
 */
export function lintProposal(index, { pm = null, repo = null, designMd = "DESIGN.md" } = {}) {
  const lint = index?.lint ?? {};
  const sh = lint.shadcnLint ?? {};
  if (!["available", "installed", "present"].includes(sh.status)) return { applicable: false, reason: (sh.reasons ?? ["@shadcn/lint preconditions not met"]).join("; ") };
  const host = sh.host ?? sh.registered?.[0];
  const linter = (lint.linters ?? []).find((l) => l.name === host) ?? {};
  const designRules = lint.designRules ?? [];
  // Seam's own design config already in the repo (the last proposal, merged): the proposal regenerates it.
  const existing = (linter.extraConfigs ?? []).find((x) => (SEAM_DESIGN_CONFIGS[host] ?? []).includes(x.path.split("/").pop())) ?? null;
  const onIn = (rule) => designRules.filter((r) => r.rule === rule && r.severity !== "off");
  const onElsewhere = (rule) => onIn(rule).some((r) => (r.config ?? null) !== (existing?.path ?? "\0"));
  const repoRules = designRules.filter((r) => !r.implicit && !r.rule.startsWith("shadcn/"));

  const duplicates = [], alreadyOn = [];
  const colourDup = repoRules.find((r) => r.family === "TOK" && COLOUR_RULE.test(`${r.rule} ${r.description ?? ""}`));
  const scaleDup = repoRules.find((r) => r.family === "TOK" && /arbitrary|scale|z-?index/i.test(`${r.rule} ${r.description ?? ""}`));
  const restyleDup = repoRules.find((r) => r.family === "CMP" && /restyle|class ?name on|classname override/i.test(`${r.rule} ${r.description ?? ""}`));
  const dupOf = { "shadcn/no-raw-colors": colourDup, "shadcn/no-arbitrary-values": scaleDup, "shadcn/no-restyle": restyleDup };
  const wanted = [];
  for (const rule of PROPOSED_RULES) {
    if (onElsewhere(rule)) { alreadyOn.push(rule); continue; }
    const dup = dupOf[rule];
    if (dup) {
      duplicates.push({ shadcn: rule, repo: dup.rule, decision: rule === "shadcn/no-raw-colors" ? `not proposed: ${dup.rule} already enforces theme colours (${dup.description ?? "repo rule"}). Add it later only for what the repo rule misses (hex literals, undeclared tokens, SVG fills), with the team.` : `not proposed: ${dup.rule} already covers it (${dup.description ?? "repo rule"})` });
      continue;
    }
    wanted.push(rule);
  }
  if (!wanted.length) return { applicable: false, reason: `@shadcn/lint rules already cover what Seam would propose${alreadyOn.length ? ` (on: ${alreadyOn.join(", ")})` : ""}${duplicates.length ? `; the repo's own rules cover ${duplicates.map((d) => d.shadcn).join(", ")}` : ""}. Tag DESIGN.md rules with them; propose nothing`, alreadyOn, duplicates };

  // Contracts: open spacing on real container components and their real Header / Content / Footer parts only.
  const contracts = [];
  for (const c of (index?.components ?? []).filter((x) => x.layer === "primitive" && CONTAINER.has(x.role))) {
    const name = /^[A-Z][a-z]/.test(c.name) ? c.name : c.path.split("/").pop().replace(/\.\w+$/, "").replace(/(^|[-_])(\w)/g, (_, __, x) => x.toUpperCase());
    contracts.push({ pattern: `^${name}$`, allow: ["layout", "spacing"] });
    const names = exportsOf({ ...c, name }, repo);
    const parts = PARTS.map((p) => `${name}${p}`).filter((n) => names?.includes(n));
    if (parts.length) contracts.push({ pattern: parts.length === 1 ? `^${parts[0]}$` : `^${name}(${parts.map((n) => n.slice(name.length)).join("|")})$`, allow: ["layout", "spacing"] });
  }
  const uiPath = index?.stack?.uiPath ?? "components/ui";
  const folders = uiFolders(index, repo);
  const rules = {};
  for (const rule of wanted) {
    rules[rule] = rule === "shadcn/no-restyle" ? ["warn", { allow: ["layout"], ...(contracts.length ? { contracts } : {}) }]
      : rule === "shadcn/no-arbitrary-values" ? ["warn", { allow: ["layout"] }]
      : "warn";
  }
  const settings = { shadcn: { note: `Design rules and approved exceptions: ${designMd} (Components, Do's and Don'ts).` } };
  if (index?.stack?.kit !== "shadcn" && !/^(src\/)?components\/ui$/.test(uiPath)) settings.shadcn.ui = `@/${uiPath.replace(/^src\//, "")}`;
  const exempt = Object.fromEntries(["shadcn/no-restyle", "shadcn/no-arbitrary-values"].filter((r) => rules[r]).map((r) => [r, "off"]));
  const overrides = Object.keys(exempt).length ? [{ files: (folders.length ? folders : [uiPath]).map((f) => `${f}/**`), rules: exempt }] : [];
  const later = [
    { rule: "shadcn/no-inline-styles", why: "dynamic positioning and measured sizes are often inline on purpose; measure first, then enable at warn" },
    { rule: "shadcn/require-static-classes", why: "noisy on code that builds class names; enable once no-restyle is clean (adoption order)" },
    { rule: "shadcn/no-unknown-classes", why: "loads the project's Tailwind in a worker (slower); add at warn after the first three are clean" },
  ];
  const run = pm === "pnpm" || pm === "yarn" ? `${pm} exec` : "npx --no-install";
  const bin = linter.bin ?? host;
  // A script that runs this linter with --max-warnings (0 here means warnings fail): new `warn` rules in the same
  // config would fail it on day one. Then the design rules get their own config and script, and the repo's config is
  // left exactly as it is. A design config Seam proposed before is regenerated in place.
  const separate = !!existing || linter.maxWarnings != null;
  const mode = existing ? "update" : separate ? "separate" : "merge";
  const configFile = existing?.path ?? (separate ? (host === "oxlint" ? "oxlint.design.json" : "eslint.design.config.mjs") : linter.configs?.[0] ?? (host === "oxlint" ? ".oxlintrc.json" : "eslint.config.mjs"));
  const cfgFlag = separate ? ` ${host === "eslint" ? "--config" : "-c"} ${configFile}` : "";
  // The install line: dev-only, at a pnpm workspace root (-w), pinned exactly when the repo pins its other linters.
  const linterPins = (lint.linters ?? []).map((l) => l.declared).filter(Boolean);
  const exact = linterPins.length > 0 && linterPins.every(exactVersion);
  const version = (String(sh.version ?? "").match(/\d+\.\d+\.\d+(?:-[\w.]+)?/) ?? [SHADCN_MIN.version])[0];
  const flags = { pnpm: ["add", "-D", ...(lint.workspace === "pnpm" ? ["-w"] : []), ...(exact ? ["-E"] : [])], yarn: ["add", "-D", ...(exact ? ["-E"] : [])], bun: ["add", "-d", ...(exact ? ["--exact"] : [])], npm: ["install", "-D", ...(exact ? ["-E"] : [])] }[pm ?? "npm"] ?? ["install", "-D"];
  const installed = sh.status !== "available";
  const p = {
    applicable: true, host, mode, configFile, repoConfig: linter.configs?.[0] ?? null,
    dependency: installed ? null : {
      name: "@shadcn/lint", range: exact ? version : `^${version}`, dev: true, exact,
      command: `${pm ?? "npm"} ${flags.join(" ")} @shadcn/lint${exact ? `@${version}` : ""}`,
      why: `The only new package, dev-only (nothing ships to users). It turns ${wanted.length} DESIGN.md rules (${wanted.map((r) => SHADCN_RULES[r].seam.join("/")).join(", ")}) from review comments into editor and CI warnings that name the class and the fix, so the review spends its attention on what lint cannot judge. Without it, Seam reviews these rules itself, as today.${exact ? ` Pinned exactly (${version}), as the repo pins its other linters.` : ""}`,
    },
    ...(installed ? { installedVersion: sh.version ?? null } : {}),
    rules, settings, overrides, uiFolders: folders, ignorePatterns: separate ? linter.ignorePatterns ?? [] : [], contracts: contracts.length, duplicates, alreadyOn, later,
    ratchet: {
      script: existing?.scripts?.[0] ?? "lint:design", command: `${bin}${cfgFlag} --max-warnings <N>`,
      how: `Run \`${run} ${bin}${cfgFlag} .\` once, set N to the warning count, and lower it as findings are fixed; switch a rule to "error" when its count is 0 (adoption order). Day one never fails the build${separate && linter.maxWarnings != null ? `, and the existing ${linter.scripts?.[0] ?? "lint"} script (--max-warnings ${linter.maxWarnings}) does not see these rules until the team merges them in` : ""}.${existing?.maxWarnings != null ? ` Today's cap is ${existing.maxWarnings}; regenerating the config changes the count, so measure again.` : ""}`,
    },
    // LNT-2: `[lint: …]` only for rules on in the repo's config today; a rule this proposal adds stays [judgement].
    designMdTags: [
      ...repoRules.map((r) => ({ rule: r.rule, seam: r.seam ?? [], on: true })),
      ...[...new Set([...alreadyOn, ...wanted.filter((r) => onIn(r).length)])].map((r) => ({ rule: r, seam: SHADCN_RULES[r].seam, on: true })),
      ...wanted.filter((r) => !onIn(r).length).map((r) => ({ rule: r, seam: SHADCN_RULES[r].seam, on: false })),
    ].filter((t, i, all) => all.findIndex((x) => x.rule === t.rule) === i),
  };
  p.snippet = proposalSnippet(p);
  return p;
}

/** JSON with short arrays on one line. */
export const compactJson = (v) => JSON.stringify(v, null, 2)
  .replace(/\[\s+((?:"[^"\n]*"|-?[\d.]+|true|false|null)(?:,\s+(?:"[^"\n]*"|-?[\d.]+|true|false|null))*)\s+\]/g, (_, inner) => `[${inner.replace(/,\s+/g, ", ")}]`)
  // a small flat object (a contract) on one line
  .replace(/\{\n\s+((?:"[^"\n]*": (?:"[^"\n]*"|\[[^[\]\n]*\]|-?[\d.]+|true|false|null),?\n\s+)+)\}/g, (m, inner) => { const one = `{ ${inner.trim().replace(/,\n\s+/g, ", ")} }`; return one.length <= 100 ? one : m; });

/** The config text: a fragment to merge into the repo's config, or a new design-only config. Never written over a repo file. */
export function proposalSnippet(p) {
  const block = { settings: p.settings, rules: p.rules, ...(p.overrides.length ? { overrides: p.overrides } : {}) };
  if (p.host === "oxlint") {
    if (p.mode !== "merge") return compactJson({ $schema: "./node_modules/oxlint/configuration_schema.json", categories: { correctness: "off" }, plugins: [], jsPlugins: ["@shadcn/lint"], ...(p.ignorePatterns.length ? { ignorePatterns: p.ignorePatterns } : {}), ...block });
    return `// Merge into ${p.configFile}: add "@shadcn/lint" to jsPlugins, then these keys.\n${compactJson({ jsPlugins: ["@shadcn/lint"], ...block })}`;
  }
  const head = p.mode !== "merge"
    ? `// ${p.configFile}: design rules only (copy the parser setup from ${p.repoConfig ?? "eslint.config.mjs"}).\nimport { plugin as shadcn } from "@shadcn/lint"\nimport tsParser from "@typescript-eslint/parser"\n\nexport default [`
    : `// Add these objects to the array in ${p.configFile}, after the existing ones.\nimport { plugin as shadcn } from "@shadcn/lint"\n\nexport const seamDesignLint = [`;
  const ind = (s) => s.replace(/\n/g, "\n    ");
  return `${head}\n${p.mode !== "merge" && p.ignorePatterns.length ? `  { ignores: ${compactJson(p.ignorePatterns)} },\n` : ""}  {\n    files: ["**/*.{js,jsx,ts,tsx}"],\n${p.mode !== "merge" ? "    languageOptions: { parser: tsParser, parserOptions: { ecmaFeatures: { jsx: true } } },\n" : ""}    plugins: { shadcn },\n    settings: ${ind(compactJson(p.settings))},\n    rules: ${ind(compactJson(p.rules))},\n  },\n${p.overrides.length ? `  ${compactJson({ files: p.overrides[0].files, rules: p.overrides[0].rules }).replace(/\n\s*/g, " ")},\n` : ""}]`;
}

export function renderProposal(p) {
  if (!p.applicable) return `# Design lint: not proposed\n\n${p.reason}\n\nSeam keeps reviewing these rules itself; nothing changes.\n`;
  const lang = p.host === "oxlint" ? (p.mode !== "merge" ? "json" : "js") : "js";
  const on = p.designMdTags.filter((t) => t.on), proposed = p.designMdTags.filter((t) => !t.on);
  const lines = [
    "# Design lint (proposal)", "",
    `Turns the checkable DESIGN.md rules into lint on the repo's ${p.host}. Proposed, not applied (B-1): a person merges it; Seam never edits the repo's lint config, package.json or lockfile for this.`, "",
    "## Dependency (B-4)", "",
    ...(p.dependency ? [`\`${p.dependency.name}@${p.dependency.range}\` as a devDependency: \`${p.dependency.command}\`.`, "", p.dependency.why, ""] : [`\`@shadcn/lint\`${p.installedVersion ? ` ${p.installedVersion}` : ""} is already a devDependency; nothing to install.`, ""]),
    p.mode === "update" ? `## Regenerated: \`${p.configFile}\`` : p.mode === "separate" ? `## New file: \`${p.configFile}\`` : `## Config to merge into \`${p.configFile}\``, "",
    ...(p.mode === "update" ? [`The repo already runs Seam's design config. This is the file Seam would write today; replace it after comparing with the team's own edits (contracts, allow entries), which win.`, ""] : p.mode === "separate" ? [`The repo's ${p.repoConfig ?? "lint config"} runs under a --max-warnings cap, so new rules at \`warn\` would fail it on day one. They live in their own config and script instead; merge them into ${p.repoConfig ?? "the main config"} once their count is 0.`, ""] : []),
    "```" + lang, p.snippet, "```", "",
    `Every rule starts at \`warn\`. Exempt from no-restyle and no-arbitrary-values (components own their look): ${p.overrides[0]?.files.map((f) => `\`${f}\``).join(", ") || "none"}.${p.ignorePatterns.length ? ` The repo's own ignore patterns (${p.ignorePatterns.length}) are carried over.` : ""} ${p.contracts} contract(s) open spacing on the repo's real container components and their real parts; nothing else is per-component.`, "",
    "Messages are the plugin's own: they name the class, its category and the component's variants. Seam replaces none of them; `settings.shadcn.note` appends the DESIGN.md pointer to every one.", "",
    "## Ratchet (day one never fails the build)", "", `Script \`${p.ratchet.script}\`: \`${p.ratchet.command}\`. ${p.ratchet.how}`, "",
  ];
  if (p.alreadyOn?.length) lines.push("## Already on (not proposed again)", "", ...p.alreadyOn.map((r) => `- \`${r}\``), "");
  if (p.duplicates.length) lines.push("## Already enforced by the repo (not duplicated, LNT-5)", "", ...p.duplicates.map((d) => `- \`${d.shadcn}\` vs \`${d.repo}\`: ${d.decision}`), "");
  lines.push("## Later", "", ...p.later.map((l) => `- \`${l.rule}\`: ${l.why}`), "");
  lines.push("## DESIGN.md tags (LNT-2)", "");
  if (on.length) lines.push("On in the repo's config today, so these tag rules `[lint: <rule>]`:", "", ...on.map((t) => `- \`[lint: ${t.rule}]\`${t.seam.length ? ` · ${t.seam.join(", ")}` : ""}`), "");
  if (proposed.length) lines.push("Proposed here, not on yet: the rules they would check stay `[judgement]` until this is merged, with a note:", "", ...proposed.map((t) => `- \`[judgement] (lint proposed: ${t.rule})\`${t.seam.length ? ` · ${t.seam.join(", ")}` : ""}`), "");
  return lines.join("\n");
}

// ---------- runner support ----------

/** Symlink the repo's node_modules into a temporary checkout of head so its linter and plugins resolve. Returns the links made. */
export function linkNodeModules(repo, checkout) {
  const made = [];
  const dirs = new Set([".", ...walk(checkout).filter((f) => /(^|\/)package\.json$/.test(f)).map((f) => dirname(f))]);
  for (const d of dirs) {
    const src = join(repo, d, "node_modules"), dst = join(checkout, d, "node_modules");
    if (!existsSync(src) || existsSync(dst)) continue;
    try { symlinkSync(realpathSync(src), dst, "dir"); made.push(d); } catch { /* best effort */ }
  }
  return made;
}

/** `--out` must stay out of the repo, or under its .seam/. */
export function safeOut(repo, out) {
  const p = resolve(out), r = resolve(repo);
  const inside = p === r || p.startsWith(r + "/");
  if (inside && !p.startsWith(join(r, ".seam") + "/")) throw new Error(`--out ${out} is inside the repo but not under .seam/; lint-facts never writes repo files`);
  return p;
}

// ---------- CLI ----------

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const get = (k, d) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : d; };
  const json = args.includes("--json");
  const sub = ["check", "detect", "propose"].includes(args[0]) ? args[0] : null;
  const loadIndex = (repo) => readJson(get("--index", join(repo, ".seam/design-index.json"))) ?? buildIndex(repo).index;
  const emit = (obj, text) => {
    const body = json || !text ? JSON.stringify(obj, null, 2) : text;
    const out = get("--out");
    if (out) { const p = safeOut(args[1] && sub ? args[1] : get("--repo", "."), out); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, body + "\n"); console.log(`wrote ${p}`); }
    else console.log(body);
  };
  try {
    if (sub === "detect") emit(detectLint(resolve(args[1] ?? ".")));
    else if (sub === "propose") { const repo = resolve(args[1] ?? "."); const p = lintProposal(loadIndex(repo), { pm: packageManager(repo), repo }); emit(p, renderProposal(p)); }
    else if (sub === "check") {
      const repo = resolve(args[1] ?? ".");
      const files = args.slice(2).filter((a, i, all) => !a.startsWith("--") && !["--timeout", "--index", "--out", "--linters"].includes(all[i - 1]));
      const index = loadIndex(repo);
      const f = lintFacts({ repo, index, files, timeoutMs: +get("--timeout", DEFAULT_TIMEOUT_MS), linters: get("--linters")?.split(",") ?? null });
      const cmd = lintCommand(index.lint, files, packageManager(repo));
      const cmds = cmd ? [cmd, ...(cmd.more ?? [])] : [];
      emit(compactFacts(f, { all: args.includes("--all") }), `${renderLintFacts(f)}${cmds.length ? `\nRepo command${cmds.length > 1 ? "s" : ""}: ${cmds.map((c) => `${c.command}${c.script ? ` (or the \`${c.script}\` script)` : ""}`).join("; ")}. Fix every error; never add a disable comment to pass (BLD-4, LNT-8).` : ""}`);
    } else {
      const repo = resolve(get("--repo", "."));
      const f = lintFacts({ repo, base: get("--base", "main"), head: get("--head", "HEAD"), index: loadIndex(repo), cwd: get("--cwd") ?? null, timeoutMs: +get("--timeout", DEFAULT_TIMEOUT_MS), linters: get("--linters")?.split(",") ?? null, allowConfigChange: !args.includes("--no-config-change") });
      emit(compactFacts(f, { all: args.includes("--all") }), args.includes("--text") ? renderLintFacts(f) : null);
    }
  } catch (e) {
    console.error(`lint-facts: ${e.message}`);
    process.exit(1);
  }
}
