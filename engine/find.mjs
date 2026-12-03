#!/usr/bin/env node
// BUILD-mode lookups (rulebook 60-build): what a coding agent asks before and while it writes UI.
//
//   node find.mjs <repo> component <name|role>   → matching components: path, variants, states, missing states
//   node find.mjs <repo> token <value>           → nearest token for a raw value (#3b82f6, p-[13px], 200ms, bg-blue-500)
//   node find.mjs <repo> check <file…>           → self-check: raw values (with the token to use), raw elements a
//                                                  component covers (not inside the ui path, not elements with their own
//                                                  ARIA role), required states missing per component file that renders JSX
//   add --json for machine output. Reads <repo>/.seam/design-index.json, else builds the index in memory.
//
// Facts only, like the other scripts: the agent decides.

import { join, basename } from "node:path";
import { pathToFileURL } from "node:url";
import { read, readJson, roleOf, statesIn, REQUIRED_STATES, MARKUP_EXT } from "./lib.mjs";
import { buildIndex } from "./index.mjs";
import { buildPool, provisionalTokens, rawValues, nearestToken, roleFromMarkup, openingTag } from "./lookups.mjs";

export function loadIndex(repo) {
  const index = readJson(join(repo, ".seam/design-index.json"));
  if (index) return { index, facts: readJson(join(repo, ".seam/design-facts.json")) };
  return buildIndex(repo);
}

export function poolFor(index, facts) {
  const hasColour = (index?.tokens ?? []).some((t) => t.type === "color");
  const usages = Object.entries(facts?.colourUsages ?? {}).map(([value, count]) => ({ value, count }));
  return buildPool(index, { provisional: hasColour ? [] : provisionalTokens(usages) });
}

const isSystem = (index, c) => c.layer === "primitive" || (index?.stack?.uiPath && c.path.startsWith(index.stack.uiPath + "/"));

/** Components matching a name or role; system primitives first. */
export function findComponents(index, query) {
  const q = String(query).toLowerCase().replace(/[-_\s]/g, "");
  const role = roleOf(query) ?? (index.components ?? []).find((c) => c.role === query)?.role ?? null;
  const scored = [];
  for (const c of index.components ?? []) {
    const n = c.name.toLowerCase();
    const score = (n === q ? 3 : n.includes(q) || q.includes(n) ? 2 : 0) + (role && c.role === role ? 2 : 0) + (isSystem(index, c) ? 1 : 0);
    if (score > 1) scored.push({ score, c });
  }
  return scored.sort((a, b) => b.score - a.score || (b.c.usages ?? 0) - (a.c.usages ?? 0)).map(({ c }) => ({
    name: c.name, path: c.path, role: c.role, system: !!isSystem(index, c), variants: c.variants ?? {}, states: c.states ?? [],
    missingStates: c.missingStates ?? [], usages: c.usages ?? 0, ...(c.duplicates?.length ? { duplicates: c.duplicates } : {}), ...(c.status ? { status: c.status } : {}),
  }));
}

/** Nearest token for one raw value; accepts a bare value, a class or a CSS declaration. */
export function findToken(pool, value) {
  const v = String(value).trim();
  const tries = [v, `padding: ${v};`, `transition: all ${v};`];
  for (const [i, t] of tries.entries()) {
    const rvs = rawValues(t, { css: i > 0 || /:\s/.test(v) });
    for (const rv of rvs) {
      const n = nearestToken(rv, pool);
      if (n) return { raw: v, kind: rv.kind, ...n };
    }
  }
  return null;
}

/** The file renders JSX (markup extension and a tag in expression position); a `.ts` helper or a type-only module does not. */
export const rendersJsx = (path, src) => MARKUP_EXT.test(path) && /(?:\breturn|=>|[(,?:]|&&|\|\|)\s*\(?\s*<[A-Za-z]/.test(src);

/**
 * Self-check for one file: raw values, raw elements a system component covers, missing required states.
 * Raw elements are not reported inside the ui path (that is where primitives are built, indexed or not) or when the element
 * sets an ARIA role other than button (`<button role="switch">` is a switch primitive, not a raw button). Role, missing
 * states and state hints apply only to files that render JSX: `lib/notifications.ts` is not a toast.
 */
export function checkSource(index, pool, path, src) {
  const css = /\.(css|scss)$/.test(path);
  const renders = !css && rendersJsx(path, src);
  const raw = [];
  src.split("\n").forEach((line, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
    const text = css ? line.replace(/--[\w-]+\s*:[^;]*;?/g, " ") : line; // token definitions are not uses
    for (const rv of rawValues(text, { css })) {
      const n = nearestToken(rv, pool);
      if (!n || n.verdict === "scrim") continue;
      if (rv.kind === "palette" && pool.provisional && n.verdict === "off-palette") continue;
      if (n.verdict === "exact" && n.stock && rv.kind !== "palette") continue; // on the Tailwind scale already
      const provisional = String(n.nearestToken).startsWith("provisional");
      raw.push({ line: i + 1, raw: rv.raw, kind: rv.kind, verdict: provisional ? "no token yet" : n.verdict, nearestToken: n.nearestToken,
        use: provisional ? "a token (the repo has none yet; propose one in DESIGN.md)" : n.use });
    }
  });
  const system = (index.components ?? []).filter((c) => isSystem(index, c));
  const byRole = new Map(system.map((c) => [c.role, c.name]));
  const own = basename(path).replace(/\.\w+$/, "");
  const uiPath = index?.stack?.uiPath;
  const ownIsSystem = system.some((c) => c.path === path) || (uiPath && path.startsWith(uiPath + "/"));
  const elements = [];
  if (!ownIsSystem && renders) {
    src.split("\n").forEach((line, i) => {
      for (const m of line.matchAll(/<(button|input|select|textarea|dialog|table)\b/g)) {
        const comp = byRole.get(m[1]);
        if (!comp) continue;
        const ariaRole = openingTag(src, i + 1, m[1]).match(/\brole\s*=\s*["']([\w-]+)["']/)?.[1];
        if (ariaRole && ariaRole !== m[1]) continue; // a primitive with its own ARIA role, not a raw element
        elements.push({ line: i + 1, element: m[1], use: `<${comp}>` });
      }
    });
  }
  const role = renders ? roleOf(own) ?? roleFromMarkup(src) : null;
  const required = REQUIRED_STATES[role] ?? [];
  const have = statesIn(src);
  const missingStates = required.filter((s) => !have.includes(s));
  const hints = [];
  if (renders && /\.map\(/.test(src) && !/\.length\s*(===?|<|>|\?|&&)|EmptyState|empty/i.test(src)) hints.push("renders a list (.map) with no empty state");
  if (renders && /\b(fetch|useQuery|useSWR|await)\b/.test(src) && !/\b(loading|isLoading|pending|Skeleton|Spinner|aria-busy)\b/i.test(src)) hints.push("loads data with no loading state");
  if (renders && /\b(fetch|useQuery|useSWR|await)\b/.test(src) && !/\b(error|isError|catch)\b/i.test(src)) hints.push("loads data with no error state");
  return { file: path, role, rawValues: raw, rawElements: elements, missingStates, hints };
}

function render(cmd, out) {
  if (cmd === "component") {
    if (!out.length) return "no matching component: check DESIGN.md › Components, then follow reuse → variant → new";
    return out.map((c) => `${c.system ? "system " : "       "}${c.name}  ${c.path}  [${c.role ?? "?"}] · ${c.usages} uses${Object.keys(c.variants).length ? `\n    variants ${Object.entries(c.variants).map(([k, v]) => `${k}: ${v.join("/")}`).join("; ")}` : ""}${c.states.length ? `\n    states ${c.states.join(", ")}` : ""}${c.missingStates.length ? `\n    missing ${c.missingStates.join(", ")}` : ""}${c.duplicates ? `\n    duplicates ${c.duplicates.join(", ")}` : ""}`).join("\n");
  }
  if (cmd === "token") return out ? `${out.raw} [${out.kind}] → ${out.verdict}: ${out.nearestToken} = ${out.tokenValue} (${out.unit} ${out.distance}); use ${out.use}` : "no token of that kind in this repo";
  return out.map((r) => {
    const lines = [`${r.file}${r.role ? ` [${r.role}]` : ""}`];
    for (const v of r.rawValues) lines.push(`  L${v.line} ${v.raw} [${v.kind}] → ${v.verdict}: use ${v.use} (${v.nearestToken})`);
    for (const e of r.rawElements) lines.push(`  L${e.line} raw <${e.element}> → use ${e.use}`);
    if (r.missingStates.length) lines.push(`  missing states: ${r.missingStates.join(", ")}`);
    for (const h of r.hints) lines.push(`  hint: ${h}`);
    if (lines.length === 1) lines.push("  ok");
    return lines.join("\n");
  }).join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2).filter((a) => a !== "--json");
  const json = process.argv.includes("--json");
  const [repo = ".", cmd, ...rest] = args;
  const { index, facts } = loadIndex(repo);
  let out;
  if (cmd === "component") out = findComponents(index, rest.join(" "));
  else if (cmd === "token") out = findToken(poolFor(index, facts), rest.join(" "));
  else if (cmd === "check") { const pool = poolFor(index, facts); out = rest.map((f) => checkSource(index, pool, f, read(join(repo, f)))); }
  else { console.error("usage: find.mjs <repo> component <name|role> | token <value> | check <file…> [--json]"); process.exit(1); }
  console.log(json ? JSON.stringify(out, null, 2) : render(cmd, out));
}
