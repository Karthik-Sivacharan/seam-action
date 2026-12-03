// DETECT lint facts (rulebook 10-detect, 80-lint). Static reads only: package.json files, lint config files, local
// plugin sources, node_modules/<linter>/package.json for installed versions, CI / hook files. Never runs the linter
// or any repo code (that is lint-facts.mjs, and only when asked).
//
// Answers: which linters the repo has (eslint / oxlint / biome) and their versions, the Tailwind version, whether
// @shadcn/lint is installed and which of its rules are on, which of the repo's own lint rules already enforce
// design-system rules, and whether lint enforcement is present, available (preconditions met) or unavailable, and why.
//
//   detectLint(repo, files?)            → the `lint` block of design-index.json
//   classifyRule(id, description?)      → { family, seam[], via } | null   (design-relevant rule → Seam rule family)
//   lintCommand(lint, files?)           → the command a coding agent runs on touched files, or null

import { join, dirname, basename } from "node:path";
import { readdirSync } from "node:fs";
import { walk, read, readJson, exists } from "./lib.mjs";

/** The linters Seam knows how to run in check mode with machine-readable output. */
export const LINTERS = {
  eslint: { pkg: "eslint", bin: "eslint", configs: /(^|\/)(eslint\.config\.(js|mjs|cjs|ts|mts|cts)|\.eslintrc(\.(js|cjs|json|ya?ml))?)$/ },
  oxlint: { pkg: "oxlint", bin: "oxlint", configs: /(^|\/)(\.?oxlintrc\.json|oxlint\.config\.(ts|mts|js|mjs|json|jsonc))$/ },
  biome: { pkg: "@biomejs/biome", bin: "biome", configs: /(^|\/)biome\.jsonc?$/ },
};

/** @shadcn/lint (v0.2.x): what each rule checks and which Seam rules it enforces. */
export const SHADCN_RULES = {
  "shadcn/no-restyle": { family: "CMP", seam: ["CMP-3"], what: "classes that restyle a design-system component" },
  "shadcn/no-raw-colors": { family: "TOK", seam: ["TOK-1", "TOK-2"], what: "palette colours, undeclared tokens, raw SVG colours" },
  "shadcn/no-arbitrary-values": { family: "TOK", seam: ["TOK-3", "TOK-5"], what: "arbitrary values such as p-[13px], z-[60]" },
  "shadcn/no-inline-styles": { family: "TOK", seam: ["TOK-1", "TOK-3"], what: "inline styles and <style> elements" },
  "shadcn/no-unknown-classes": { family: "TOK", seam: [], what: "classes Tailwind cannot generate (typos, undeclared scale names)" },
  "shadcn/require-static-classes": { family: "CMP", seam: ["CMP-3"], what: "class values on a component the linter cannot read" },
};
export const SHADCN_MIN = { eslint: "9.30.0", oxlint: "1.80.0", node: "20.19.0", version: "0.2.5" };

// Accessibility rules with a direct rulebook counterpart; any other a11y rule maps to the A11Y family without an ID.
const A11Y_MAP = [
  [/alt-text|useAltText|img-redundant-alt/i, ["A11Y-9"]],
  [/click-events-have-key-events|no-static-element-interactions|no-noninteractive-element-interactions|useKeyWithClickEvents|noStaticElementInteractions/i, ["A11Y-4"]],
  [/control-has-associated-label|label-has-associated-control|label-has-for|anchor-has-content|useButtonType|noLabelWithoutControl|useAnchorContent|aria-label/i, ["A11Y-3"]],
  [/no-autofocus|tabindex|tabIndex/i, ["A11Y-4"]],
];

// Name / description keywords for the repo's own rules. Facts, not verdicts: the model confirms each (P-4).
const KEYWORDS = [
  ["CMP", /raw[- ]?(?:html|button|input|select|textarea|element|interactive)|interactive[- ]element|\b(?:ui|shadcn|design[- ]system) (?:primitive|component)s?\b|shadcn|custom[- ]toast|toast|spinner|dialog|components\/ui/i, ["CMP-1", "CMP-2"]],
  ["TOK", /palette|colou?r|design[- ]token|theme|hex\b|arbitrary|z-?index|tailwind|classname|utility class|spacing|radius|font[- ]size/i, ["TOK-1", "TOK-2", "TOK-3"]],
  ["MO", /motion|animat|transition|duration|easing/i, ["MO-1", "MO-3"]],
  ["LAY", /physical-direction|logical (?:propert|utilit)|\brtl\b|layout/i, ["LAY-2"]],
  ["CPY", /microcopy|ellipsis|user-facing|copy\b|lingui|i18n|translat|plural/i, ["CPY-1", "CPY-3"]],
  ["ST", /skeleton|empty-state|loading-state|error-state/i, ["ST-1", "ST-6"]],
];
const NOT_DESIGN_NS = /^(eslint|typescript|@typescript-eslint|oxc|import|node|n|unicorn|unicorn-js|eslint-js|promise|vitest|jest|playwright|no-comments|react-hooks|react-refresh|security|regexp|jsdoc|eslint-comments|@eslint-community|turbo|perfectionist|simple-import-sort)$/;

/** Is this lint rule design-relevant, and which Seam family / rules does it enforce? Null when it is not. */
export function classifyRule(id, description = "") {
  const rule = String(id ?? "");
  if (SHADCN_RULES[rule]) return { family: SHADCN_RULES[rule].family, seam: SHADCN_RULES[rule].seam, via: "@shadcn/lint" };
  const ns = rule.includes("/") ? rule.split("/").slice(0, -1).join("/") : "";
  const name = rule.split("/").pop();
  if (/^(jsx-a11y|vuejs-accessibility|svelte-a11y|biome\/a11y)$/.test(ns) || /^lint\/a11y$/.test(ns)) {
    return { family: "A11Y", seam: A11Y_MAP.find(([re]) => re.test(name))?.[1] ?? [], via: "a11y rule" };
  }
  if (/^(tailwindcss|better-tailwindcss|readable-tailwind)$/.test(ns)) return { family: "TOK", seam: ["TOK-2", "TOK-3"], via: "Tailwind lint plugin" };
  if (!ns || NOT_DESIGN_NS.test(ns) || /^biome\//.test(ns)) return null;
  // The name decides first (it is what the team chose); the description only when the name says nothing.
  for (const text of [name.replace(/-/g, " "), String(description)]) {
    for (const [family, re, seam] of KEYWORDS) if (re.test(text)) return { family, seam, via: text === String(description) ? "description" : "name" };
  }
  return null;
}

// ---------- small helpers ----------

/** "^9.30.1" / ">=1.80" / "v24.2.0" → [9, 30, 1]; null when no number. */
export function parseVersion(v) {
  const m = String(v ?? "").match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  return m ? [+m[1], +(m[2] ?? 0), +(m[3] ?? 0)] : null;
}
export function versionAtLeast(v, min) {
  const a = parseVersion(v), b = parseVersion(min);
  if (!a || !b) return null;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}
const stripJsonComments = (s) => s.replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, str) => str ?? "").replace(/,(\s*[}\]])/g, "$1");
const SEV = { error: "error", deny: "error", 2: "error", warn: "warn", warning: "warn", 1: "warn", off: "off", allow: "off", 0: "off" };

/**
 * Rules a config file turns on, read as text (JSON, JSONC, JS or TS; never imported, never executed). Only namespaced
 * ids (`acme/no-palette-color`, `shadcn/no-restyle`, `jsx-a11y/alt-text`): core rules are not design rules.
 * The first setting of a rule wins; overrides are not resolved (the linter's own output is authoritative at review).
 * Computed keys (`[RULE]: SEVERITY`) are not read.
 */
export function parseConfigRules(text) {
  const rules = {};
  const re = /["']((?:@[\w.-]+\/)?[\w.-]+\/[\w.@/-]+)["']\s*:\s*(?:\[\s*)?(?:["'](error|warn|warning|off|deny|allow)["']|([012])\b)/g;
  for (const m of String(text ?? "").matchAll(re)) {
    const id = m[1];
    if (/^\.|\/\.|\.(m?[jt]s|json)$/.test(id) || id in rules) continue; // paths, not rule ids
    rules[id] = SEV[m[2] ?? m[3]];
  }
  return rules;
}

/** Local plugin paths a config names (`./lint-plugins/acme-rules/index.mjs`), as repo-relative directories. */
export function localPluginDirs(text, configPath) {
  const dirs = new Set();
  for (const m of String(text ?? "").matchAll(/["'](\.{1,2}\/[^"'\n]+?)["']/g)) {
    const p = join(dirname(configPath), m[1]).split("\\").join("/");
    if (/\.(m?[jt]s|cjs)$/.test(p)) dirs.add(dirname(p));
    else if (!/\.(json|css|md)$/.test(p)) dirs.add(p);
  }
  return [...dirs].filter((d) => !d.startsWith(".."));
}

/** Files a config tells the linter to skip, read as text: oxlint `ignorePatterns`, ESLint `globalIgnores([…])` / a
 * config object that holds only `ignores`. Strings only; computed entries are not read. */
export function ignorePatterns(text) {
  const t = String(text ?? "");
  const lists = [
    ...[...t.matchAll(/["']?ignorePatterns["']?\s*:\s*\[([^\]]*)\]/g)].map((m) => m[1]),
    ...[...t.matchAll(/globalIgnores\(\s*\[([^\]]*)\]/g)].map((m) => m[1]),
    ...[...t.matchAll(/\{\s*["']?ignores["']?\s*:\s*\[([^\]]*)\]\s*,?\s*\}/g)].map((m) => m[1]),
  ];
  return lists.flatMap((l) => [...l.matchAll(/["'`]([^"'`\n]+)["'`]/g)].map((m) => m[1]));
}

/** `description: '…'` of a rule from a local plugin directory (file named after the rule). */
function ruleDescription(repo, dirs, rule) {
  const name = rule.split("/").pop();
  for (const d of dirs) {
    for (const sub of ["", "rules", "src/rules", "lib/rules", "src"]) {
      let entries = [];
      try { entries = readdirSync(join(repo, d, sub)); } catch { continue; }
      const hit = entries.find((f) => f.replace(/\.(m?[jt]s|cjs)$/, "") === name);
      if (!hit) continue;
      const src = read(join(repo, d, sub, hit));
      const m = src.match(/description\s*:\s*(?:\n\s*)?(["'`])((?:(?!\1).)+)\1/s);
      return { description: m ? m[2].replace(/\s+/g, " ").trim() : "", source: [d, sub, hit].filter(Boolean).join("/") };
    }
  }
  return null;
}

const maxWarnings = (cmd) => { const m = String(cmd).match(/--max-warnings(?:=|\s+)(\d+)/); return m ? +m[1] : null; };

/** The config files Seam's own proposal writes (80-lint › LNT-4): found by name, run or not. */
export const SEAM_DESIGN_CONFIGS = { oxlint: ["oxlint.design.json"], eslint: ["eslint.design.config.mjs", "eslint.design.config.js"] };

/** One shell command line → the segments that run `bin` (split on && || ; |, outside quotes is close enough here). */
const segmentsRunning = (text, binRe) => String(text ?? "").split(/&&|\|\||;|\||\n/).filter((s) => binRe.test(s));

/** The config a linter command names with -c / --config (ESLint, Oxlint), or null. Variables and globs are not paths. */
export function configFlag(segment) {
  const m = String(segment).match(/(?:^|\s)(?:-c|--config)(?:=|\s+)(?:"([^"]+)"|'([^']+)'|([^\s"'`;&|]+))/);
  const p = m ? m[1] ?? m[2] ?? m[3] : null;
  return p && !/[$*{}<>`]/.test(p) && !p.startsWith("-") ? p : null;
}

/** Repo-relative, normalised; null when it leaves the repo or is absolute. */
const repoPath = (dir, p) => {
  if (!p || p.startsWith("/") || /^[A-Za-z]:/.test(p)) return null;
  const parts = [];
  for (const seg of join(dir || ".", p).split(/[\\/]/)) {
    if (!seg || seg === ".") continue;
    if (seg === "..") { if (!parts.length) return null; parts.pop(); } else parts.push(seg);
  }
  return parts.join("/") || null;
};

// ---------- detect ----------

export function detectLint(repoDir, files = null) {
  const repo = repoDir;
  const all = files ?? walk(repo);
  const pkgFiles = all.filter((f) => basename(f) === "package.json" && !f.includes("node_modules/"));
  const pkgs = pkgFiles.map((f) => ({ dir: dirname(f) === "." ? "" : dirname(f), json: readJson(join(repo, f)) ?? {} }));
  const depOf = (name) => {
    for (const p of pkgs) for (const k of ["devDependencies", "dependencies", "peerDependencies", "optionalDependencies"]) if (p.json[k]?.[name]) return { range: p.json[k][name], dir: p.dir };
    return null;
  };
  const installed = (name, dir = "") => readJson(join(repo, dir, "node_modules", name, "package.json"))?.version ?? (dir ? readJson(join(repo, "node_modules", name, "package.json"))?.version : null) ?? null;
  const scripts = pkgs.flatMap((p) => Object.entries(p.json.scripts ?? {}).map(([name, command]) => ({ pkg: p.dir || ".", name, command: String(command) })));
  const husky = (() => { try { return readdirSync(join(repo, ".husky")).map((f) => read(join(repo, ".husky", f))).join("\n"); } catch { return ""; } })();
  const ci = (() => { try { return readdirSync(join(repo, ".github", "workflows")).filter((f) => /\.ya?ml$/.test(f)).map((f) => read(join(repo, ".github", "workflows", f))).join("\n"); } catch { return ""; } })();

  // Every place a linter command runs: package.json scripts, lint-staged, husky hooks, CI steps. Each command line is
  // split into the segments that run the linter, so `-c <file>` is read from the linter's own command.
  const lintStagedCmds = [
    ...pkgs.flatMap((p) => { const out = []; const walkLs = (v) => (typeof v === "string" ? out.push(v) : Array.isArray(v) ? v.forEach(walkLs) : v && typeof v === "object" ? Object.values(v).forEach(walkLs) : null); walkLs(p.json["lint-staged"]); return out.map((text) => ({ via: "lint-staged", dir: p.dir, text })); }),
    ...all.filter((f) => /(^|\/)\.lintstagedrc/.test(f)).map((f) => ({ via: "lint-staged", dir: dirname(f) === "." ? "" : dirname(f), text: read(join(repo, f)) })),
  ];
  const sources = (binRe) => [
    ...scripts.flatMap((s) => segmentsRunning(s.command, binRe).map((text) => ({ via: `script ${s.pkg === "." ? "" : `${s.pkg}:`}${s.name}`, dir: s.pkg === "." ? "" : s.pkg, text, script: s }))),
    ...lintStagedCmds.flatMap((c) => segmentsRunning(c.text, binRe).map((text) => ({ ...c, text }))),
    ...segmentsRunning(husky, binRe).map((text) => ({ via: "husky hook", dir: "", text })),
    ...segmentsRunning(ci, binRe).map((text) => ({ via: "CI workflow", dir: "", text })),
  ];
  const esc = (n) => n.replace(/[:.*+?]/g, "\\$&");
  const pmRun = (n) => new RegExp(`\\b(?:pnpm|npm|yarn|bun|turbo)\\s+(?:run\\s+)?${esc(n)}(?![\\w:-])`);
  /** What runs a set of commands: the scripts, lint-staged, husky, CI (directly or through a script that calls one). */
  const enforcementOf = (cmds) => {
    const runBy = [...new Set(cmds.filter((c) => c.script).map((c) => c.script))];
    const indirect = scripts.filter((s) => !runBy.includes(s) && runBy.some((r) => pmRun(r.name).test(s.command)));
    const caps = cmds.map((c) => maxWarnings(c.text)).filter((n) => n != null);
    return {
      scripts: runBy.map((s) => `${s.pkg === "." ? "" : `${s.pkg}:`}${s.name}`),
      enforcedBy: [
        ...runBy.map((s) => `script ${s.pkg === "." ? "" : `${s.pkg}:`}${s.name}`),
        ...(cmds.some((c) => c.via === "lint-staged") ? ["lint-staged"] : []),
        ...(cmds.some((c) => c.via === "husky hook") ? ["husky hook"] : []),
        ...(cmds.some((c) => c.via === "CI workflow") || [...runBy, ...indirect].some((s) => pmRun(s.name).test(ci)) ? ["CI workflow"] : []),
      ],
      ...(caps.length ? { maxWarnings: Math.min(...caps) } : {}),
    };
  };

  const linters = [];
  for (const [name, L] of Object.entries(LINTERS)) {
    const dep = depOf(L.pkg);
    const configs = all.filter((f) => L.configs.test(f) && !f.includes("node_modules/"));
    const binRe = new RegExp(`(^|[\\s/"'&|;])${L.bin}(\\s|$|["'])`);
    // Additional configs the repo actually runs (`oxlint -c oxlint.design.json` in a script, lint-staged, a hook or
    // CI), plus the file Seam's own proposal names. Never guessed from other file names (LNT-1).
    const cmds = sources(binRe).map((c) => {
      if (name === "biome") return { ...c, config: null };
      const p = repoPath(c.dir, configFlag(c.text));
      return { ...c, config: p && !configs.includes(p) && !p.includes("node_modules/") && exists(join(repo, p)) ? p : null };
    });
    const extraPaths = [...new Set(cmds.map((c) => c.config).filter(Boolean))];
    for (const p of name === "biome" ? [] : all.filter((f) => (SEAM_DESIGN_CONFIGS[name] ?? []).includes(basename(f)) && !f.includes("node_modules/"))) if (!extraPaths.includes(p) && !configs.includes(p)) extraPaths.push(p);
    if (!dep && !configs.length && !extraPaths.length) continue;
    const version = installed(L.pkg, dep?.dir ?? "");
    const main = enforcementOf(cmds.filter((c) => !c.config));
    const text = configs.map((c) => read(join(repo, c))).join("\n");
    const rules = name === "biome" ? {} : parseConfigRules(text);
    const plugins = configs.flatMap((c) => localPluginDirs(read(join(repo, c)), c));
    const ignores = name === "biome" ? [] : configs.filter((c) => !c.includes("/")).flatMap((c) => ignorePatterns(read(join(repo, c)))); // root configs: their patterns are root-relative
    const extraConfigs = extraPaths.map((path) => {
      const t = read(join(repo, path));
      const e = enforcementOf(cmds.filter((c) => c.config === path));
      const lp = localPluginDirs(t, path);
      return { path, flag: name === "eslint" ? "--config" : "-c", ...e, rules: parseConfigRules(t), ...(lp.length ? { localPlugins: lp } : {}), ...(/@shadcn\/lint/.test(t) ? { shadcn: true } : {}), ...(!e.scripts.length && !e.enforcedBy.length ? { note: "nothing in the repo runs this config" } : {}) };
    });
    linters.push({
      name, package: L.pkg, bin: L.bin,
      version: version ?? dep?.range ?? null, versionSource: version ? "installed" : dep ? "package.json range (not installed)" : "unknown",
      installed: !!version, ...(dep ? { declaredIn: dep.dir || ".", declared: dep.range } : {}),
      configs, ...(name === "eslint" && configs.length && configs.every((c) => /eslintrc/.test(c)) ? { legacyConfig: true } : {}),
      scripts: main.scripts,
      enforcedBy: main.enforcedBy, ...(main.maxWarnings != null ? { maxWarnings: main.maxWarnings } : {}),
      rules, ...(plugins.length ? { localPlugins: plugins } : {}), ...(ignores.length ? { ignorePatterns: [...new Set(ignores)] } : {}),
      ...(extraConfigs.length ? { extraConfigs } : {}),
      ...(name === "biome" ? { a11y: !/"a11y"\s*:\s*(?:"off"|\{\s*"recommended"\s*:\s*false)/.test(stripJsonComments(text)) && !/"recommended"\s*:\s*false/.test(text) } : {}),
    });
  }

  // Design-relevant rules the repo already turns on (its own plugin, jsx-a11y, a Tailwind plugin, @shadcn/lint), per
  // config: a rule from an additional config carries `config` (the pass lint-facts runs it in).
  const designRules = [];
  for (const l of linters) {
    for (const cfg of [{ path: null, rules: l.rules, localPlugins: l.localPlugins }, ...(l.extraConfigs ?? [])]) {
      for (const [rule, severity] of Object.entries(cfg.rules)) {
        if (severity === "off") continue;
        const dirs = [...(cfg.localPlugins ?? []), ...(l.localPlugins ?? [])];
        const desc = dirs.length ? ruleDescription(repo, dirs, rule) : null;
        const c = classifyRule(rule, desc?.description);
        if (!c) continue;
        designRules.push({ rule, linter: l.name, ...(cfg.path ? { config: cfg.path } : {}), severity, family: c.family, seam: c.seam, via: c.via, ...(desc?.description ? { description: desc.description } : {}), ...(desc?.source ? { source: desc.source } : {}) });
      }
    }
    if (l.name === "biome" && l.a11y) designRules.push({ rule: "biome/a11y/*", linter: "biome", severity: "error", family: "A11Y", seam: [], via: "Biome recommended a11y rules", implicit: true });
  }

  // Tailwind, framework, node.
  const twDep = depOf("tailwindcss");
  const twVersion = installed("tailwindcss", twDep?.dir ?? "") ?? twDep?.range ?? null;
  const twV4Css = all.some((f) => /\.css$/.test(f) && !f.includes("node_modules/") && /@import\s+["']tailwindcss["']/.test(read(join(repo, f))));
  const twMajor = parseVersion(twVersion)?.[0] ?? (twV4Css ? 4 : all.some((f) => /(^|\/)tailwind\.config\.(js|ts|mjs|cjs)$/.test(f)) ? 3 : null);
  const tailwind = twMajor ? { major: twMajor, ...(twVersion ? { version: twVersion } : {}) } : null;
  const frameworks = [...new Set(all.filter((f) => !f.includes("node_modules/")).map((f) => (/\.(tsx|jsx)$/.test(f) ? "react" : /\.vue$/.test(f) ? "vue" : /\.svelte$/.test(f) ? "svelte" : null)).filter(Boolean))];
  const nodeRange = pkgs.find((p) => !p.dir)?.json.engines?.node ?? ((read(join(repo, ".node-version")) || read(join(repo, ".nvmrc"))).trim() || null);

  // @shadcn/lint: installed / registered / rules on, else are its preconditions met?
  const shDep = depOf("@shadcn/lint");
  const shVersion = installed("@shadcn/lint", shDep?.dir ?? "") ?? shDep?.range ?? null;
  const shConfigs = linters.filter((l) => l.name !== "biome").flatMap((l) => [...l.configs.filter((c) => /@shadcn\/lint/.test(read(join(repo, c)))), ...(l.extraConfigs ?? []).filter((x) => x.shadcn).map((x) => x.path)].map((path) => ({ linter: l.name, path })));
  const registered = [...new Set(shConfigs.map((c) => c.linter))];
  const shRules = Object.fromEntries(linters.flatMap((l) => [...Object.entries(l.rules), ...(l.extraConfigs ?? []).flatMap((x) => Object.entries(x.rules))].filter(([r]) => r.startsWith("shadcn/"))));
  const onRules = Object.entries(shRules).filter(([, s]) => s !== "off").map(([r]) => r);
  const reasons = [];
  if (!tailwind) reasons.push("no Tailwind: @shadcn/lint checks Tailwind v4 classes");
  else if (tailwind.major !== 4) reasons.push(`Tailwind v${tailwind.major}${tailwind.version ? ` (${tailwind.version})` : ""}: @shadcn/lint supports Tailwind v4 only`);
  const eslint = linters.find((l) => l.name === "eslint"), oxlint = linters.find((l) => l.name === "oxlint");
  const okEslint = eslint && versionAtLeast(eslint.version, SHADCN_MIN.eslint) && !eslint.legacyConfig;
  const okOxlint = oxlint && versionAtLeast(oxlint.version, SHADCN_MIN.oxlint);
  if (!okEslint && !okOxlint) {
    if (!eslint && !oxlint) reasons.push(linters.length ? `only ${linters.map((l) => l.name).join(", ")}: @shadcn/lint is an ESLint (>= ${SHADCN_MIN.eslint}) or Oxlint (>= ${SHADCN_MIN.oxlint}) plugin` : `no ESLint or Oxlint: @shadcn/lint needs ESLint >= ${SHADCN_MIN.eslint} or Oxlint >= ${SHADCN_MIN.oxlint}, and adding a linter is a bigger change than onboarding proposes (B-4)`);
    if (eslint && !okEslint) reasons.push(eslint.legacyConfig ? "ESLint with a legacy .eslintrc config: @shadcn/lint documents flat config (eslint.config.mjs) on ESLint >= 9.30" : `ESLint ${eslint.version ?? "(version unknown)"} < ${SHADCN_MIN.eslint}`);
    if (oxlint && !okOxlint) reasons.push(`Oxlint ${oxlint.version ?? "(version unknown)"} < ${SHADCN_MIN.oxlint}`);
  }
  if (!frameworks.length) reasons.push("no React, Vue or Svelte files");
  if (nodeRange && versionAtLeast(nodeRange, SHADCN_MIN.node) === false) reasons.push(`Node ${nodeRange} < ${SHADCN_MIN.node}`);
  const host = okOxlint ? "oxlint" : okEslint ? "eslint" : null;
  const shStatus = onRules.length && registered.length ? "present" : shVersion || registered.length ? "installed" : reasons.length ? "unavailable" : "available";
  const shadcnLint = {
    status: shStatus, ...(shVersion ? { version: shVersion } : {}), registered, ...(shConfigs.length ? { configs: shConfigs.map((c) => c.path) } : {}), rules: shRules,
    ...(host ? { host } : {}), ...(reasons.length ? { reasons } : {}),
    ...(shStatus === "installed" ? { note: onRules.length ? "rules are configured but the plugin is not registered in a config" : "installed, no shadcn/* rule turned on" } : {}),
  };

  // Overall enforcement: present (a design rule already runs), available (@shadcn/lint could), unavailable (say why).
  const explicit = designRules.filter((r) => !r.implicit);
  const enforcement = explicit.length
    ? { status: "present", via: [...new Set(explicit.map((r) => `${r.rule.startsWith("shadcn/") ? "@shadcn/lint" : `${r.rule.split("/").slice(0, -1).join("/")}/*`}${r.rule.startsWith("shadcn/") && !r.config ? "" : ` (${r.linter}${r.config ? ` -c ${r.config}` : ""})`}`))] }
    : shStatus === "available" || shStatus === "installed"
      ? { status: "available", via: [`@shadcn/lint on ${host}`], reasons: ["no design rule is on yet; preconditions for @shadcn/lint are met"] }
      : { status: "unavailable", reasons: reasons.length ? reasons : ["no supported linter"] };

  return {
    linters: linters.map(({ rules, extraConfigs, ...l }) => ({ ...l, rulesOn: Object.values(rules).filter((s) => s !== "off").length, ...(extraConfigs ? { extraConfigs: extraConfigs.map(({ rules: r, ...x }) => ({ ...x, rulesOn: Object.values(r).filter((s) => s !== "off").length })) } : {}) })),
    ...(tailwind ? { tailwind } : {}), frameworks, ...(nodeRange ? { node: nodeRange } : {}),
    ...(exists(join(repo, "pnpm-workspace.yaml")) ? { workspace: "pnpm" } : pkgs.find((p) => !p.dir)?.json.workspaces ? { workspace: "package.json" } : {}),
    shadcnLint, designRules, enforcement,
  };
}

/** Seam severity for a lint violation, from how the repo enforces the rule (80-lint › LNT-6, 50-overrides OV-5 / P-6). */
export function seamSeverity(lintSeverity, linter) {
  const enforced = !!linter?.enforcedBy?.length;
  const sev = lintSeverity === "warn" && linter?.maxWarnings === 0 ? "error" : lintSeverity; // --max-warnings 0: a warning fails too
  if (sev === "error") return enforced ? "block" : "warn";
  return linter?.maxWarnings != null ? "warn" : "suggest";
}

/** The command a coding agent runs on the files it touched (the repo's installed binary; never npx downloads, never --fix). */
export function lintCommand(lint, files = ["<files…>"], pm = null) {
  const passes = lintPasses(lint).filter((p) => p.linter.installed && p.rules.some((r) => !r.implicit));
  if (!passes.length) return null;
  const run = pm === "pnpm" || pm === "yarn" ? `${pm} exec` : "npx --no-install";
  // A real path with spaces or shell characters is single-quoted; a `<placeholder>` is printed as is.
  const arg = (a) => (/^<[^<>]*>$/.test(a) || /^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, "'\\''")}'`);
  const cmdOf = (p) => `${run} ${p.linter.bin} ${[...(p.linter.name === "biome" ? ["lint"] : []), ...(p.config ? [p.flag, p.config] : []), ...files].map(arg).join(" ")}`;
  const [first, ...more] = passes;
  const scriptOf = (p) => (p.config ? p.enforcement.scripts?.[0] : p.linter.scripts?.[0]);
  return {
    linter: first.linter.name, command: cmdOf(first), ...(scriptOf(first) ? { script: scriptOf(first) } : {}),
    ...(more.length ? { more: more.map((p) => ({ linter: p.linter.name, ...(p.config ? { config: p.config } : {}), command: cmdOf(p), ...(scriptOf(p) ? { script: scriptOf(p) } : {}) })) } : {}),
  };
}

/**
 * The lint passes to run: per linter, its default config when a design rule is on there, then each additional config
 * (`-c oxlint.design.json`) with a design rule on. Each pass carries its own enforcement (scripts, enforcedBy,
 * maxWarnings), so a violation's severity follows how the repo runs THAT config (LNT-6).
 */
export function lintPasses(lint, only = null) {
  const out = [];
  const shDefault = new Set((lint?.shadcnLint?.configs ?? []));
  for (const l of lint?.linters ?? []) {
    if (only && !only.includes(l.name)) continue;
    const rules = (lint.designRules ?? []).filter((r) => r.linter === l.name && !r.config);
    if (rules.length || (l.configs ?? []).some((c) => shDefault.has(c))) out.push({ linter: l, config: null, flag: null, rules, enforcement: l });
    for (const x of l.extraConfigs ?? []) {
      const xr = (lint.designRules ?? []).filter((r) => r.linter === l.name && r.config === x.path);
      if (xr.length) out.push({ linter: l, config: x.path, flag: x.flag ?? (l.name === "eslint" ? "--config" : "-c"), rules: xr, enforcement: x });
    }
  }
  return out;
}

/** Package manager from lockfiles (same rule as run.mjs › detectPM, without importing the runner). */
export function packageManager(repo) {
  const pkg = readJson(join(repo, "package.json")) ?? {};
  return /^(pnpm|yarn|bun|npm)@/.exec(pkg.packageManager ?? "")?.[1]
    ?? (exists(join(repo, "pnpm-lock.yaml")) ? "pnpm" : exists(join(repo, "yarn.lock")) ? "yarn" : exists(join(repo, "bun.lockb")) || exists(join(repo, "bun.lock")) ? "bun" : "npm");
}
