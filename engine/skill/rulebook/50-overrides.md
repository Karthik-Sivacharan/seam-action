# 50 · Overrides: how a repo's DESIGN.md changes the rulebook

The rulebook is the default. A repo's DESIGN.md is the contract. When they disagree, DESIGN.md wins, within the
limits below. The reviewer reads overrides **before** applying any rule (P-8).

## Precedence (highest first)

1. A `design-ignore` comment on the line (OV-4).
2. DESIGN.md › **Overrides** table (OV-2), most specific scope first.
3. DESIGN.md › **Do's and Don'ts** (repo-specific rules; they add to the rulebook).
4. Repo tokens and component names (the reviewer uses them in place of base names).
5. This rulebook.

---

### OV-1 · What can be overridden · `block`
- **Rule:** Any rule in `30-review` can be turned `off`, changed in severity, re-scoped (paths or surfaces), or given
  a different threshold — **except the accessibility floor** (`A11Y-1` to `A11Y-5`, `ST-5`). Floor rules can be
  scoped away from specific paths with a reason (a legacy admin tool, a third-party embed) and can be raised, but
  not turned off repo-wide or lowered below `warn`.
- **Why:** Teams own their taste; nobody gets to opt out of users being able to read and operate the product.

### OV-2 · Overrides are a table in DESIGN.md · `block`
- **Rule:** One row per change. All columns required.

```markdown
## Overrides

| Rule | Change | Scope | Reason | Owner | Date |
|---|---|---|---|---|---|
| MO-3 | threshold 350ms | product | Our full-screen dialogs enter at 350ms on purpose; tested on the mobile app | @kim | 2026-10-18 |
| TOK-2 | severity warn | `app/(app)/**` | We finished the palette migration; palette classes are now a regression | @kim | 2026-10-18 |
| CPY-1 | off | all | Product copy is reviewed by the content team in a separate pass | @lee | 2026-10-18 |
| A11Y-8 | off | `app/kiosk/**` | Kiosk build ships with 64px targets from its own layout | @lee | 2026-10-18 |
| CRAFT-1 | off | marketing | Brand uses gradient type on purpose (see Overview) | @kim | 2026-10-18 |
```

- **Change** is one of: `off` · `severity block|warn|suggest` · `threshold <value>` · `scope <surfaces or globs>`.
- **Scope** is `all`, a surface (`product`, `marketing`), or path globs.
- **Why:** A table is diffable, reviewable and parseable; a reason and owner stop overrides piling up silently.
- **Check:** A row missing a reason or owner is ignored, and the review says so once.

### OV-3 · Overrides are mirrored in the index · `warn`
- **Rule:** The generator copies the table into `design-index.json` › `overrides` (`templates/design-index.schema.json`)
  so the review runner can apply them deterministically. DESIGN.md stays the source; the index is never edited by
  hand.

### OV-4 · Line-level ignore, with a reason · `warn`
- **Rule:** `// design-ignore TOK-1: brand gradient from the logo file` (or `{/* … */}` in JSX, `/* … */` in CSS) on
  the line, or the line above, silences that one rule on that one line. The rule ID and the reason after the colon
  are required. Floor rules (OV-1) can't be silenced this way.
- **Why:** Exceptions stay visible in code review, next to the code they excuse.
- **Check:** An ignore with no ID or no reason is itself worth one `suggest` note. A linter's disable comment
  (`eslint-disable…`, `oxlint-disable…`, `biome-ignore`) on a design lint rule is the same kind of exception and is
  reviewed under `80-lint` › LNT-7.

### OV-5 · Do's and Don'ts add repo rules · `warn`
- **Rule:** Each Do / Don't is written so it can be checked in a diff, with MUST / SHOULD / NEVER, and is
  reviewed like a rulebook rule: MUST and NEVER → `warn` (or `block` when the repo enforces them with lint or tests,
  P-6); SHOULD → `suggest`. A rule tagged `[lint: <rule>]` is checked by the linter, not by you: its violations
  arrive as the one `LNT-6` finding, with the severity `80-lint` › LNT-6 derives from how the repo enforces it. Cite them as `DESIGN.md › Do's and Don'ts › <first words>`.
- **Why:** These are the rules that make the review feel like *this* team's reviewer ("NEVER use switches for
  yes/no questions; use checkboxes").
- **Check:** A Do / Don't that can't be checked in a diff (taste, "feel premium") is context for the reviewer, not a
  rule. Leave it in Overview.

### OV-6 · Changing overrides is a system change · `block`
- **Rule:** Adding, removing or editing a row in Overrides needs owner approval (`EV-5`). A PR that adds an
  override for the very rule it would otherwise break is called out in the verdict.
- **Why:** Otherwise the fastest way to pass review is to switch the reviewer off.

### OV-7 · Repo names replace base names · `warn`
- **Rule:** When the repo has its own token or component for a base role (`--motion-fast` for `--duration-hover`,
  `<Btn>` for `<Button>`), every finding uses the repo's name. The role mapping lives in `design-index.json`
  (`tokens[].role`, `motion.tokens`).
- **Why:** A finding that names a token the repo doesn't have is wrong, however right the principle.
