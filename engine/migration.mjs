// Migration mode (DESIGN.md › Migration). Parses the old → new table deterministically and turns a PR diff into
// facts: new uses of an old item (warn before the "until" date, block after it or when the row is done), old uses
// the PR only touched or left alone (never flagged), and old → new migrations (a short positive note).
//
// DESIGN.md table (column order free, header names matter; Kind and Notes optional):
//
//   ## Migration
//   | Kind | Old | New | Until | Status | Notes |
//   |---|---|---|---|---|---|
//   | component | `<PrimaryBtn>` | `<Button>` | 2026-12-01 | active | |
//   | token | `--brand-blue` | `--primary` | 2026-11-15 | active | |
//   | token | `text-gray-500` | `text-muted-foreground` | 2026-11-01 | done | |
//
// Status: planned (announced, not enforced) · active (warn until the date, block after) · done (old is gone; any new
// use blocks). Rows without a valid Until stay warn while active.

const STATUSES = new Set(["planned", "active", "done"]);
const TW_PREFIX = "bg|text|border|ring|fill|stroke|outline|from|to|via|divide|placeholder|decoration|shadow|accent|caret|rounded|font|duration|ease|z|gap|p|m|w|h|size";
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const unwrap = (s) => String(s ?? "").trim().replace(/^`+|`+$/g, "").trim();

/** Split a markdown table row into cells (handles `\|`). */
function cells(row) {
  const t = row.trim().replace(/^\||\|$/g, "");
  return t.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, "|").trim());
}

/** The `## Migration` section's text, or null. */
export function migrationSection(md) {
  if (!md) return null;
  const m = md.match(/^##\s+Migration\b[^\n]*\n([\s\S]*?)(?=^##\s|(?![\s\S]))/m);
  return m ? m[1] : null;
}

/** Infer the kind of an old/new item: `<Name …>` is a component, anything else a token / class. */
export const kindOf = (old) => (/^<[A-Z]/.test(old) ? "component" : "token");

/** Parse DESIGN.md › Migration into entries. Invalid rows are returned in `errors`, never guessed. */
export function parseMigration(md) {
  const sec = migrationSection(md);
  const out = { entries: [], errors: [] };
  if (sec == null) return out;
  const rows = sec.split("\n").filter((l) => /^\s*\|/.test(l));
  if (rows.length < 2) return out;
  const head = cells(rows[0]).map((h) => h.toLowerCase().replace(/[^a-z]/g, ""));
  const col = (name) => head.findIndex((h) => h === name || (name === "until" && /^(until|deadline|by|date)$/.test(h)));
  const ix = { kind: col("kind"), old: col("old"), new: col("new"), until: col("until"), status: col("status"), notes: col("notes") };
  if (ix.old < 0 || ix.new < 0) { out.errors.push("Migration table needs Old and New columns"); return out; }
  for (const row of rows.slice(1)) {
    if (/^\s*\|?\s*:?-{2,}/.test(row)) continue;
    const c = cells(row);
    const old = unwrap(c[ix.old]), nu = unwrap(c[ix.new]);
    if (!old || /^<…>$|^<\.\.\.>$/.test(old) || old.startsWith("<…")) continue; // template placeholder
    const rawStatus = (ix.status >= 0 ? c[ix.status] : "active").toLowerCase().replace(/[`*]/g, "").trim() || "active";
    const status = STATUSES.has(rawStatus) ? rawStatus : null;
    const untilRaw = ix.until >= 0 ? unwrap(c[ix.until]) : "";
    const until = /^\d{4}-\d{2}-\d{2}$/.test(untilRaw) ? untilRaw : null;
    const kind = ix.kind >= 0 && /^(token|component)$/i.test(unwrap(c[ix.kind])) ? unwrap(c[ix.kind]).toLowerCase() : kindOf(old);
    const e = { kind, old, new: nu, until, status: status ?? "active", ...(ix.notes >= 0 && c[ix.notes] ? { notes: c[ix.notes] } : {}) };
    if (!status) out.errors.push(`${old}: unknown status "${rawStatus}" (planned | active | done); treated as active`);
    if (untilRaw && !until) out.errors.push(`${old}: Until "${untilRaw}" is not YYYY-MM-DD; no deadline applied`);
    e.match = matcherFor(e);
    out.entries.push(e);
  }
  return out;
}

/**
 * Build a matcher for an old (or new) item. Returns { re, tag?, attrs? } where `re` finds candidate uses in a line.
 * - `<Name>` / `<Name variant="x">` → JSX `<Name` (and every given attribute inside the opening tag), plus imports.
 * - `--token` → var(--token), Tailwind v4 `(--token)` and utility classes derived from its name.
 * - a class (`text-gray-500`) → that class, with variant prefixes (`hover:`) allowed.
 */
export function matcherFor(e, which = "old") {
  const item = e[which];
  if (!item) return null;
  const comp = item.match(/^<([A-Z][\w.]*)([^>]*?)\/?>$/);
  if (comp) {
    const attrs = [...comp[2].matchAll(/([\w-]+)=(?:"([^"]*)"|'([^']*)'|\{([^}]*)\})/g)].map((m) => ({ name: m[1], value: m[2] ?? m[3] ?? m[4] }));
    return { kind: "component", tag: comp[1], attrs, re: new RegExp(`<${esc(comp[1])}(?![\\w.])`, "g") };
  }
  if (item.startsWith("--")) {
    const n = item.slice(2);
    const short = n.replace(/^(color|radius|shadow|font|text|spacing|duration|ease|z)-/, "");
    const names = [...new Set([n, short])].map(esc).join("|");
    return { kind: "token", re: new RegExp(`var\\(\\s*${esc(item)}\\s*[,)]|\\(${esc(item)}\\)|(?<![\\w-])(?:[a-z-]+:)*(?:${TW_PREFIX})-(?:${names})(?:\\/\\d+)?(?![\\w-])`, "g"), def: new RegExp(`^\\s*${esc(item)}\\s*:`) };
  }
  return { kind: "token", re: new RegExp(`(?<![\\w-])(?:[a-z-]+:)*${esc(item)}(?![\\w-])`, "g") };
}

/** Uses of a matcher on one line of source (opening tag text lets `<Button variant="x">` rows match multi-line tags). */
export function usesOn(text, m, tagSrc) {
  if (!m) return 0;
  if (m.def?.test(text)) return 0; // the token's own definition
  if (m.kind === "component") {
    let n = 0;
    for (const hit of text.matchAll(m.re)) {
      if (!m.attrs.length) { n++; continue; }
      const tag = tagSrc?.(m.tag) ?? text.slice(hit.index);
      if (m.attrs.every((a) => new RegExp(`\\b${esc(a.name)}=(?:"${esc(a.value)}"|'${esc(a.value)}'|\\{\\s*["'\`]?${esc(a.value)}["'\`]?\\s*\\})`).test(tag))) n++;
    }
    return n;
  }
  return (text.match(m.re) ?? []).length;
}

const isDesignDoc = (p) => /(^|\/)(DESIGN|design)\.md$|\.mdx?$/.test(p);

/**
 * Migration facts for a PR.
 * files: [{ path, added: [{ line, text, onBase?, moved?, tagSrc?(tagName) → the full opening tag from that line }], removed: [text] }]
 * today: "YYYY-MM-DD" (UTC). Returns { entries, uses, touched, migrated, errors }.
 */
export function migrationFacts({ entries, errors = [], files, today = new Date().toISOString().slice(0, 10) }) {
  const out = { today, entries: entries.map(({ match, ...e }) => ({ ...e, ...(e.until ? { overdue: today > e.until } : {}) })), uses: [], touched: [], migrated: [], errors };
  if (!entries.length) return out;
  for (const e of entries) {
    const newM = matcherFor(e, "new");
    let removedOld = 0, addedOld = 0, addedNew = 0;
    const migratedFiles = [];
    for (const f of files) {
      if (isDesignDoc(f.path)) continue;
      const rOld = f.removed.reduce((n, t) => n + usesOn(t, e.match), 0);
      const rNew = f.removed.reduce((n, t) => n + usesOn(t, newM), 0);
      let budget = rOld; // old uses on rewritten lines: the PR touched them, it didn't add them
      let fNew = 0, fOld = 0;
      for (const a of f.added) {
        const tag = a.tagSrc;
        const k = usesOn(a.text, e.match, tag);
        fNew += usesOn(a.text, newM, tag);
        if (!k) continue;
        fOld += k;
        if (a.onBase || a.moved) { out.touched.push({ file: f.path, line: a.line, old: e.old, reason: a.onBase ? "line unchanged from base" : "moved" }); continue; }
        const keep = Math.min(budget, k); budget -= keep;
        if (keep) out.touched.push({ file: f.path, line: a.line, old: e.old, reason: "rewritten line kept an existing use" });
        if (k - keep <= 0) continue;
        if (e.status === "planned") continue;
        const severity = e.status === "done" || (e.until && today > e.until) ? "block" : "warn";
        out.uses.push({ file: f.path, line: a.line, kind: e.kind, old: e.old, new: e.new, until: e.until, status: e.status, severity, count: k - keep, text: (e.match.attrs?.length && tag ? tag(e.match.tag) : a.text).trim().replace(/\s*\n\s*/g, " ").slice(0, 160) });
      }
      removedOld += rOld; addedOld += fOld; addedNew += Math.max(0, fNew - rNew);
      if (rOld > fOld && fNew > rNew) migratedFiles.push(f.path);
    }
    if (removedOld > addedOld && migratedFiles.length) out.migrated.push({ old: e.old, new: e.new, removed: removedOld - addedOld, files: migratedFiles });
  }
  return out;
}

/** Deterministic review findings for new uses of old items (one per entry per file, lines grouped). */
export function migrationFindings(mig) {
  const groups = new Map();
  for (const u of mig?.uses ?? []) {
    const k = `${u.file}\u0000${u.old}`;
    const g = groups.get(k);
    if (g) { g.lines.push(u.line); if (u.severity === "block") g.severity = "block"; continue; }
    groups.set(k, { ...u, lines: [u.line] });
  }
  return [...groups.values()].map((g) => ({
    file: g.file, line: g.lines[0], ...(g.lines.length > 1 ? { endLine: g.lines[g.lines.length - 1] } : {}),
    ruleId: "DESIGN.md › Migration", severity: g.severity, source: "migration",
    title: `New use of ${g.old}, which is being migrated to ${g.new}`,
    body: `DESIGN.md › Migration maps ${g.old} → ${g.new}${g.until ? ` until ${g.until}` : ""} (status ${g.status}${g.severity === "block" ? g.status === "done" ? "; the migration is done" : "; the date has passed" : ""}).${g.lines.length > 1 ? ` Lines ${g.lines.join(", ")}.` : ""}`,
    before: g.text, after: replaceOld(g.text, g), why: `New code must not add uses of an item on the migration map; old uses this PR doesn't touch are not flagged.`,
  }));
}

/** Best-effort replacement text for the Before → After of a migration finding. */
export function replaceOld(text, e) {
  const o = e.old, n = e.new;
  const oc = o.match(/^<([A-Z][\w.]*)([^>]*?)\/?>$/), nc = n.match(/^<([A-Z][\w.]*)([^>]*?)\/?>$/);
  if (oc && nc) {
    let t = text.replace(new RegExp(`<(/?)${esc(oc[1])}(?![\\w.])`, "g"), `<$1${nc[1]}`);
    for (const a of oc[2].matchAll(/\s*[\w-]+=(?:"[^"]*"|'[^']*'|\{[^}]*\})/g)) t = t.replace(a[0], "");
    const extra = nc[2].trim();
    if (extra) t = t.replace(new RegExp(`<${esc(nc[1])}(?![\\w.])`), `<${nc[1]} ${extra}`);
    return t;
  }
  if (o.startsWith("--") && n.startsWith("--")) {
    const os = o.slice(2).replace(/^(color|radius|shadow|font|text|spacing|duration|ease|z)-/, ""), ns = n.slice(2).replace(/^(color|radius|shadow|font|text|spacing|duration|ease|z)-/, "");
    return text.replaceAll(o, n).replace(new RegExp(`((?:${TW_PREFIX})-)${esc(os)}(?![\\w-])`, "g"), `$1${ns}`);
  }
  return text.replace(new RegExp(`(?<![\\w-])${esc(o)}(?![\\w-])`, "g"), n);
}

/** Short positive notes for migrated items. */
export function migrationNotes(mig) {
  return (mig?.migrated ?? []).map((m) => `Migrated ${m.removed} use${m.removed === 1 ? "" : "s"} of ${m.old} → ${m.new} (${m.files.join(", ")}). Thanks for moving the migration along.`);
}

/** Prompt block text. */
export function renderMigration(mig) {
  if (!mig?.entries?.length && !mig?.declaredInPr?.length) return "";
  const out = [`DESIGN.md › Migration (today ${mig.today}): ${mig.entries.map((e) => `${e.old} → ${e.new} [${e.status}${e.until ? `, until ${e.until}${e.overdue ? ", overdue" : ""}` : ""}]`).join("; ")}.`];
  out.push(mig.uses.length ? "New uses of old items (the runner adds these findings itself; don't duplicate them):" : "No new uses of old items.");
  for (const u of mig.uses) out.push(`  ${u.file}:${u.line} ${u.old} → ${u.new} · ${u.severity}`);
  if (mig.touched.length) out.push(`Old uses the PR left in place or only touched (not findings): ${mig.touched.length}.`);
  for (const m of mig.migrated) out.push(`Migrated: ${m.old} → ${m.new}, ${m.removed} use(s) in ${m.files.join(", ")}.`);
  if (mig.declaredInPr?.length) out.push(`Rows this PR adds (not enforced until merged; a human should check them): ${mig.declaredInPr.map((e) => `${e.old} → ${e.new}`).join("; ")}.`);
  for (const e of mig.errors) out.push(`Table problem: ${e}`);
  return out.join("\n");
}

/**
 * Merge the deterministic migration findings into the model's: a model finding on the same file and line range
 * that names the same old item is replaced (the runner's severity and fix win); everything else is kept.
 */
export function mergeMigrationFindings(findings, mig) {
  const det = migrationFindings(mig);
  if (!det.length) return findings;
  const overlaps = (f, d) => f.file === d.file && f.line >= d.line && f.line <= (d.endLine ?? d.line);
  const names = (d) => [d.title.match(/New use of (.+?), which/)?.[1]].filter(Boolean);
  const kept = findings.filter((f) => !det.some((d) => overlaps(f, d) && (/Migration|CMP-4/.test(f.ruleId) || names(d).some((n) => `${f.title} ${f.body} ${f.before}`.includes(n.replace(/^<|>$/g, ""))))));
  return [...det, ...kept];
}
