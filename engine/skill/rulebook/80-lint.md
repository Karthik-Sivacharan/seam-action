# 80 · Lint: enforce the checkable rules deterministically

A natural-language rule can be skipped, or applied one way today and another way tomorrow. A lint rule can't. So
everything in DESIGN.md that a linter can check is enforced by one, at edit time and in CI; the model keeps the
judgement calls. DESIGN.md stays the source of truth: lint config is derived from it, and every DESIGN.md rule says
which of the two enforces it.

The deterministic layer is the repo's own linter (ESLint or Oxlint, sometimes with its own design rules) plus, where
the preconditions hold, [`@shadcn/lint`](https://github.com/shadcn-ui/lint) (v0.2.x: an ESLint >= 9.30 / Oxlint >=
1.80 plugin for Tailwind v4, Node >= 20.19; no CLI, no autofix, no custom-rule API). It does not see plain CSS,
`@apply`, accessibility, motion or anything rendered, and by design it lets new `@theme` tokens and disable comments
through: those stay review work.

Scripts: `index.mjs` records the measured facts in `design-index.json › lint` (static reads, runs nothing);
`lint-facts.mjs` runs the repo's linter on changed files (review), on touched files (`check`, build), or prints the
onboarding proposal (`propose`).

## Who checks what

| DESIGN.md rule | Lint rule (when on) | Seam rule | The model still decides |
|---|---|---|---|
| `className` on a system component is layout only | `shadcn/no-restyle` (+ per-component `contracts`) | CMP-3 | whether a new look should be a variant, a composition or a new component (EV-1) |
| Semantic colour tokens, no palette classes or literals | `shadcn/no-raw-colors`, or a repo rule (`acme/no-palette-color`) | TOK-1, TOK-2 | whether a *new* token was needed (TOK-6, EV-5); contrast of new pairs (A11Y-1) |
| Values on the scale, no arbitrary values | `shadcn/no-arbitrary-values` | TOK-3, TOK-5 | one-off media widths, whether a value deserves a token |
| No inline styles for looks | `shadcn/no-inline-styles` | TOK-1, TOK-3 | dynamic positioning that is inline on purpose |
| Classes the linter can read; classes that exist | `shadcn/require-static-classes`, `shadcn/no-unknown-classes` | CMP-3 | |
| Raw `<button>` / `<input>` where a primitive exists | repo plugin rules (`acme/no-raw-button`); core rules such as `no-restricted-syntax` are not measured (LNT-1 reads namespaced rules only), so they stay `[judgement]` | CMP-1 | composite widgets (CMP-2, EV first-use) |
| Accessible names, keyboard on clickables, alt text | `jsx-a11y/*`, Biome `a11y/*` | A11Y-3, A11Y-4, A11Y-9 | contrast, focus visibility, target size (A11Y-1, -2, -6, -8) |
| States, hierarchy, copy, motion, layout at real widths | none | ST, CPY, MO, LAY | all of it |

---

### LNT-1 · Measure lint, don't assume it · `block`
- **Rule:** Use `design-index.json › lint`: the linters and versions (installed, or the package.json range when
  `node_modules` is missing), Tailwind major, `@shadcn/lint` status and rules on, the repo's own design rules
  (`designRules`, each mapped to a Seam family) and `enforcement.status`: **present** (a design rule already runs),
  **available** (no design rule yet, but `@shadcn/lint` preconditions hold) or **unavailable**, with the reasons
  (Tailwind v3, only Biome, ESLint < 9.30, legacy `.eslintrc`, no React / Vue / Svelte). `enforcedBy` lists what
  runs the linter (script, lint-staged, husky, CI); `maxWarnings` is its warning cap. A config the repo runs
  **in addition** to the linter's default one (`oxlint -c oxlint.design.json` in a `lint:design` script, an
  `eslint --config …` in lint-staged, a hook or a CI step, or the file name Seam's own proposal uses) is listed under
  `extraConfigs` with its own scripts, `enforcedBy` and cap; its rules carry `config`. Detection reads configs the
  repo names, never JSON files guessed by name.
- **Why:** Detection is cheap and exact; a guess about the repo's lint is a wrong finding waiting to happen.
- **Check:** Never install a package or run the linter to find out (that is LNT-9's decision, not detect's).
  `lint-facts.mjs` runs each config as its own pass (the default config, then `-c` / `--config <file>` per
  additional config) and re-reads these facts from the checkout it lints, so a design config added after the index
  was written is never missed.
  `designRules` matched by name or description are candidates: read the rule's `description` / source before you
  cite it as enforcing a DESIGN.md rule.

### LNT-2 · Every DESIGN.md rule is tagged lint or judgement · `warn`
- **Rule:** Each Do / Don't and each Components › Rules bullet ends with exactly one tag: `[lint: <rule-id>]` (one
  or more ids, comma-separated, of rules that are **on** in the repo's config today) or `[judgement]`. A rule
  only proposed (LNT-3) stays `[judgement]` until the proposal is merged; say "(lint proposed: `shadcn/no-restyle`)"
  after the tag. The front matter's `seam.lint` names the linter, the command and the config file(s).
- **Why:** The reader sees the split at a glance, the reviewer knows which rules not to re-derive, and the tags are
  where lint config is derived from.
- **Check:** No untagged rule; no `[lint: …]` for a rule that `index › lint` does not show as on. The tags sit at
  the end of the bullet, so Stitch tools (which ignore section prose) keep reading the file.

### LNT-3 · Propose lint, never impose it · `block`
- **Rule:** The gate is `index › lint.shadcnLint.status`, not the overall `enforcement.status`: when it is
  `available` or `installed`, or `present` with some of `no-restyle` / `no-raw-colors` / `no-arbitrary-values`
  still off, onboarding proposes the rules the repo's lint does not already cover (`lint-facts.mjs propose`; the
  headless runner writes it to `.seam/proposal/LINT.md`). A repo whose own lint already enforces some design rules
  (`enforcement: present`) still gets the `@shadcn/lint` rules it lacks; a family its own rule covers is left out
  (LNT-5). The proposal holds the rules, `settings.shadcn`, `contracts` only for the repo's real container
  components and their real parts (from the index, never a guessed `Header|Content|Footer` list), and every ui folder
  the index found as an exemption (a monorepo has one per app or site). Messages stay the plugin's own: they name
  the offending class, its category and every variant; Seam never sets `message`, and adds its DESIGN.md pointer
  with `settings.shadcn.note`, which the plugin appends to every message. A design config Seam proposed before
  (`oxlint.design.json`) is regenerated in place. It is a
  proposal for a person to merge (B-1): never edit the repo's lint config, `package.json` or lockfile for it, and
  never add `@shadcn/lint` as part of another change. The PR body argues the dependency (B-4): dev-only, what it
  enforces, what it costs, and that Seam reviews the same rules itself without it.
- **Why:** A linter changes everyone's build. It is the team's decision, and an unasked-for devDependency is the
  same surprise as an unasked-for runtime one.

### LNT-4 · Day one never fails the build · `block`
- **Rule:** Proposed rules start at `warn`. If a script already runs the linter with `--max-warnings` (a cap of 0
  makes every warning fail), the design rules go in their **own** config and script (`oxlint.design.json` /
  `eslint.design.config.mjs`, `lint:design`), so the existing check is untouched; that config carries the repo's
  own ignore patterns. The install line works where it runs: `-w` at a pnpm workspace root, and an exact version
  (`-E`) when the repo pins its other linters exactly. The ratchet: run once, set
  `--max-warnings N` to the measured count, lower N as findings are fixed, switch a rule to `error` when it reaches
  0. The ui folder is exempt from `no-restyle` and `no-arbitrary-values` (components own their look);
  `no-raw-colors` and `no-inline-styles` stay on there.
- **Why:** A lint proposal that turns the main branch red gets reverted, and the rules with it.

### LNT-5 · Don't duplicate a rule the repo already enforces · `warn`
- **Rule:** A repo rule that already covers a family wins: with `acme/no-palette-color` on, don't propose
  `shadcn/no-raw-colors`; tag the DESIGN.md colour rule with the repo's rule instead, and list the shadcn rule
  under "Later" with what it would add (hex literals, undeclared tokens, SVG fills). Never propose a second rule
  that reports the same line for the same reason.
- **Why:** Two errors for one problem teach people to ignore both.

### LNT-6 · Lint results are facts: one grouped finding · `block`
- **Rule:** In review, the `<lint>` block (from `lint-facts.mjs`) lists the design-rule violations the repo's own
  linter reports **on introduced lines** (P-1; same definition as diff-facts). Don't re-derive them and don't spend
  findings on them: they are **one** finding, rule `LNT-6` (the runner adds it). Up to 8 violations: a row each.
  More: the finding stays readable instead of listing all of them: its title counts by rule with the Seam family,
  its body names how many lines and files and the busiest files, the rows are up to 8 representative locations
  (every rule, then spread over the busiest files), and it gives the repo command that lists the rest. The facts
  (`<lint>` block) do the same: totals by rule, by family and by file, top files, about 10 representative
  locations, and the command; `--json --all` prints every location. Every location still folds the model's
  re-derivations into the finding. Its
  severity follows how the repo enforces the rule: `error` and run by a script, hook or CI → `block`; `error`
  but run by nothing → `warn`; `warn` under a `--max-warnings` cap → `warn` (cap 0 → as `error`); a plain `warn`
  → `suggest`. A rule the repo enforces is the repo's decision (P-8, OV-5), so maturity (P-6) does not lower it.
  Non-design results (`no-unused-vars`, comment rules, formatting) are never findings; violations on lines the PR
  did not introduce are ignored.
- **Why:** The founder's point: a checkable rule should cost the reviewer nothing. The finding cap (P-5) is for what
  lint can't judge.
- **Check:** Your other findings never cite a line + rule family lint already reported (the runner folds them into
  LNT-6). Without a runner (the pack), write the one grouped finding yourself, from the `<lint>` block's counts,
  top files and representative locations; never paste hundreds of rows.

### LNT-7 · Review what lint lets through · `warn`
- **Rule:** Three things pass lint by design; the `<lint>` block lists them on introduced lines:
  1. **Disable comments** (`eslint-disable…`, `oxlint-disable…`, `biome-ignore`). One that silences a design rule
     without a reason → `warn` ("say why, or fix it"); with a reason, judge the reason: a real exception →
     credit-neutral, mention it in About this review; "to make lint pass" → `warn` (BLD-4). A blanket disable with
     no rule list → `warn`. In this rulebook's terms it is a line-level override (OV-4).
  2. **New tokens** in `:root` / `.dark` / `@theme`: TOK-6 (duplicate value and role) and EV-5 (owner approval).
  3. **Lint config or plugin changes** in the PR (a loosened contract, a rule turned off, a new `allow`): a system
     change, like editing DESIGN.md › Overrides (OV-6): owner approval, called out in the verdict when it unblocks
     the PR's own violations.
- **Why:** These are exactly the holes a linter leaves; a reviewer that trusts a green lint run misses them.

### LNT-8 · Build: lint before "done" · `block`
- **Rule:** When enforcement is present, a coding agent runs the repo's lint on the files it touched
  (`lint-facts.mjs check <repo> <files…>`, or the command the AGENTS.md section names) and fixes every design-rule
  error before it says done. It never adds a disable comment, an `allow` entry or a contract to make lint pass;
  a real exception is a question to the user. `find.mjs check` still runs: it covers what lint can't (states,
  missing tokens, raw elements in repos with no such lint rule).
- **Why:** Lint feedback is the cheapest correction loop an agent has; a silenced rule is drift with a permit.

### LNT-9 · Running repo code is a decision, not a side effect · `block`
- **Rule:** Running a linter executes the repo's lint config and plugins. Seam v1 never ran repo code, and the
  default stays that way:
  - **Interactive (pack, skill):** the agent runs `lint-facts.mjs` as one visible command the user approves, the
    same as the build it already runs in setup. Allowed.
  - **Headless runner:** only with `run.mjs review --lint`. It runs in the temporary head worktree with the repo's
    `node_modules` linked in, and skips lint (status `not-run`) when the PR changes the lint config or a local lint
    plugin, unless `--lint-trust-config` is also given.
  - **Always:** the repo's installed binary only (`node_modules/.bin`, never `npx` downloads or a global), check
    mode (never `--fix`, `--write`, `--cache`), JSON output, a timeout, an environment without tokens or keys, and
    nothing written into the repo except under `.seam/`. Never on untrusted PR code in a job that holds credentials.
- **Why:** A PR can change a lint plugin; running it with secrets present is running the PR.

### LNT-10 · No lint, same Seam · `block`
- **Rule:** When enforcement is unavailable, `--lint` is not given, or the linter fails (missing binary, crash,
  non-JSON output, timeout), the review and build behave exactly as without this file: the model checks every
  rule, `find.mjs check` is the self-check. Say "lint: not run (<reason>)" in About this review; never guess what
  lint would have said.
- **Why:** Lint is an accelerator, not a dependency.

## What stays the model's job

Reuse vs variant vs composition vs new component (EV-1, BLD-1); whether a new token or variant should exist (TOK-6,
EV-5); every state (ST); hierarchy and layout at real widths and data (LAY); copy (CPY); motion (MO); the
accessibility floor beyond what a11y lint rules see (contrast, focus, targets); whether an exception or a disable
comment is reasonable (LNT-7); and everything rendered (`70-verify`).
