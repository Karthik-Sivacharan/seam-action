---
# DESIGN.md template (Google Stitch format, version "alpha", plus a `seam:` block).
# Stitch tools (`npx @google/design.md lint|diff|export`) read the keys below `version`; unknown keys and extra
# `##` sections are preserved. The token blocks are GENERATED from code (design-index.json); don't hand-edit them.
# Replace every <…>. Delete a token block you don't need.
version: alpha
name: <Product name>
description: <One line: what the product is and how it should feel.>

colors:                       # generated; hex approximations of the source values (source wins)
  primary: "<#hex>"
  on-primary: "<#hex>"
  background: "<#hex>"
  foreground: "<#hex>"
  muted-foreground: "<#hex>"
  border: "<#hex>"
  destructive: "<#hex>"
typography:                   # generated
  body: { fontFamily: <Family>, fontSize: 0.875rem, fontWeight: 400, lineHeight: 1.25rem }
  heading: { fontFamily: <Family>, fontSize: 1.5rem, fontWeight: 600, lineHeight: 2rem, letterSpacing: -0.015em }
rounded:                      # generated
  sm: <6px>
  md: <8px>
  lg: <10px>
spacing:                      # generated
  base: <4px>
components:                   # optional, generated
  button-primary: { backgroundColor: "{colors.primary}", textColor: "{colors.on-primary}", rounded: "{rounded.md}" }

seam:
  index: design-index.json    # generated facts: tokens, components, patterns, rules, overrides
  sources: [<src/app/globals.css>, <components.json>]
  maturity: <none | partial | mature>
  surfaces:
    product: ["<app/(app)/**>"]
    marketing: ["<app/(marketing)/**>"]
    other: ["**/*.test.tsx", "**/*.stories.tsx", "<emails/**>"]
  owners: ["<@github-handle>"]  # approve design-system changes (rulebook EV-5)
  lint:                         # measured (design-index.json › lint); rulebook 80-lint. Omit when there is no linter.
    status: <present | available | unavailable>   # unavailable: say why, e.g. "Tailwind v3"
    linter: <oxlint 1.80.0>     # the one that runs the design rules
    config: [<oxlint.config.ts>, <oxlint.design.json>]   # every config lint runs, a -c design config included
    command: <pnpm exec oxlint <files>; pnpm exec oxlint -c oxlint.design.json <files>>   # one per config (LNT-8)
    proposed: <.seam/proposal/LINT.md>    # only while a lint proposal is open (LNT-3)
---

# <Product name> design system

<!-- How to write this file:
- Name tokens, don't repeat values: `--primary` / `bg-primary`, not the hex. Values live in design-index.json.
- Every Do / Don't must be checkable in a diff. Taste goes in Overview.
- Every rule bullet (Do's and Don'ts, Components › Rules) ends with one tag: `[lint: <rule-id>]` when a lint rule that
  is ON in the repo enforces it, else `[judgement]` (rulebook 80-lint › LNT-2). A proposed lint rule stays
  `[judgement]` with "(lint proposed: `shadcn/no-restyle`)" until it is merged.
- Say what is missing ("Motion: not declared yet") so the reviewer doesn't invent rules.
- Each section starts with "Kept · Added · Proposed" after a bootstrap; delete that line once accepted.
- Target 150–400 lines. -->

## Overview

<Who uses it, where, and under what conditions, in one sentence ("Ops engineers triaging incidents on a laptop,
often at night").> <Personality in three words.> <Density: compact | comfortable.>

Principles:
1. **Compose, don't invent.** A new screen is existing components in a new arrangement. A new component is a
   reviewed decision (rulebook `40-evolve`), not a side effect of a feature.
2. **Tokens, not values.** Colours, sizes, radii, shadows, layers and durations come from the tokens below.
3. **Every state ships.** Loading, empty and error are part of the feature, not follow-ups.
4. <Product-specific principle.>

Code layers:

| Layer | Path | Rule |
|---|---|---|
| Tokens | `<src/app/globals.css>` | The only place values are defined |
| Primitives | `<src/components/ui/>` | Generic, no business logic. Changes are design-system changes |
| Shared compositions | `<src/components/shared/>` | Built from primitives; used by 2+ features |
| Feature components | `<src/features/*/components/>` | Compose primitives; `className` for layout only |

## Colors

<Kept · Added · Proposed: …>

| Role | Token / class | Use for | Never for |
|---|---|---|---|
| Page | `--background` / `bg-background`, `text-foreground` | page and app shell | |
| Surface | `--card`, `--popover` | cards, menus, dialogs | |
| Primary | `--primary` / `bg-primary` | the one main action per view; selected state | decoration, large areas |
| Subtle | `--muted`, `--accent` | quiet fills; hover of menu items and ghost buttons | |
| Secondary text | `--muted-foreground` | helper text, metadata | text under 12px |
| Status | `--destructive`, `--success`, `--warning`, `--info` (+ `-foreground`) | status, destructive actions | brand moments |
| Lines | `--border`, `--input`, `--ring` | dividers, control borders, focus | |
| Charts | `--chart-1..5` | data series only | UI chrome |

Dark mode: <how it is switched (`next-themes`, `.dark` class)>. Surfaces get lighter as they get higher; no pure
black. Components never use `dark:` colour overrides.

Contrast: all text pairs ≥ 4.5:1, focus ring and meaningful icons ≥ 3:1 (checked by `seam index --check`).

## Typography

<Kept · Added · Proposed: …>

| Role | Class | Use |
|---|---|---|
| Caption / meta | `text-xs` | badges, timestamps (never body) |
| UI (default) | `text-sm` | buttons, inputs, tables, menus |
| Body | `text-base` | reading text; inputs on mobile (16px stops iOS zoom) |
| Section title | `text-lg` / `text-xl` | card and section headings |
| Page title | `text-2xl` | one per page |
| Display | `text-3xl`+ | marketing only |

Families: `--font-sans` <Family>, `--font-mono` <Family>. Weights: 400 body, 500 labels, 600 headings.
Numbers that change or align use `tabular-nums`. Headings `text-balance`; prose `max-w-prose`.

## Layout

Spacing: 4px base (`--spacing: 0.25rem`); steps <2, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96px>. Use `gap` on the
parent. Tight inside groups (`gap-2`), generous between sections (`gap-8`+).

Containers: app <`max-w-7xl`>, forms <`max-w-2xl`>, prose `max-w-prose`. Page gutter <`px-4 sm:px-6 lg:px-8`>.
Breakpoints: <Tailwind defaults>. App shells use `h-dvh`. Controls: `h-8` / `h-9` / `h-10`; hit targets ≥ 24px
(44px on touch).

## Elevation & Depth

| Level | Token / class | Use |
|---|---|---|
| 0 | border only | cards on the page (default) |
| 1 | `shadow-elevation-1` | buttons, inputs |
| 2 | `shadow-elevation-2` | raised cards, hover lift |
| 3 | `shadow-elevation-3` | dropdowns, popovers, tooltips |
| 4 | `shadow-elevation-4` | dialogs, sheets, toasts |

Dark mode: depth from lighter surfaces; levels 1–2 have no shadow. Blur: `backdrop-blur-sm` on ≥ 80% opaque sticky
headers only. Scrim: `bg-black/50`.

Layers (`z-(--z-*)`): base 0 · raised 10 · sticky 20 · overlay 40 · modal 50 · popover 60 · toast 70 ·
tooltip 80. No other z-index values.

## Shapes

`--radius` <0.625rem>: `rounded-sm` badges · `rounded-md` buttons, inputs · `rounded-lg` cards, popovers ·
`rounded-xl` dialogs · `rounded-full` avatars, pills. Nested corners: inner = outer − padding. Borders 1px
(`border-border`, `border-input` on controls); focus ring 2px `--ring`, offset 2px.

### Icons

<`lucide-react`> only. `size-4` with `text-sm`, `size-3` with `text-xs`, `size-5` in navigation. `gap-2` between
icon and label; `shrink-0` in flex rows. Icon-only buttons carry the name (`sr-only` text or `aria-label`) and a
tooltip. One icon per meaning. Brand logos live in `<components/icons.tsx>`.

## Motion

<Kept · Added · Proposed: … — or "Not declared yet: use Tailwind defaults; reviews only enforce the
accessibility and performance rules.">

| Token | Value | Use |
|---|---|---|
| `--duration-instant` | 0ms | keyboard-driven and very frequent actions (command menu, list highlight) |
| `--duration-press` | 100ms | `active:scale-[0.97]`, toggles |
| `--duration-hover` | 150ms | hover colour, focus ring, tooltip |
| `--duration-popover` | 200ms | dropdown, popover, select |
| `--duration-modal` | 250ms | dialog, toast |
| `--duration-drawer` | 300ms | sheet, drawer |
| `--duration-page` | 400ms | page / view transitions (ceiling) |
| `ease-out-strong` | cubic-bezier(0.23, 1, 0.32, 1) | default: anything entering or leaving |
| `ease-in-out-strong` | cubic-bezier(0.77, 0, 0.175, 1) | things already on screen moving |
| `ease-drawer` | cubic-bezier(0.32, 0.72, 0, 1) | drawers and sheets |

Animate `transform` and `opacity`; never `transition-all`. Exits ≈ 80% of the enter time. Popovers scale from the
trigger; modals stay centred. Reduced motion: movement off, short fades kept (global rule in `globals.css`; JS
animations use `<MotionConfig reducedMotion="user">`). Springs: <`lib/motion.ts` presets, or "not used">.

## Components

| Component | Path | Variants | States | Use instead of | Status |
|---|---|---|---|---|---|
| Button | `<src/components/ui/button.tsx>` | variant: default, outline, ghost, destructive, link · size: sm, default, lg, icon | hover, focus-visible, active, disabled, loading | `<button className=…>`, `PrimaryBtn` | ready |
| Input | `<…/input.tsx>` | — | focus-visible, invalid, disabled, read-only | raw `<input>` | ready |
| Dialog / AlertDialog | `<…/dialog.tsx>` | — | open, submitting, error | `fixed inset-0` overlays | ready |
| EmptyState | `<…/empty-state.tsx>` | kind: first-use, no-results, error, no-permission | | "No items" text | experimental |
| <Name> | <path> | <axes> | <states> | <what it replaces> | experimental · ready · deprecated → <replacement> |

Rules:
- `className` on a system component is for layout (margin, width, grid placement), not colour or type. Need a new
  look? Propose a variant. `[lint: shadcn/no-restyle]`
- Links that look like buttons: `<Button asChild><Link …/></Button>`. `[judgement]`

Old components and their replacements live in **Migration** below.

## Patterns

**collection-states** (lists, tables, grids, widgets). Never show "empty" for a failed or loading request.

| State | Show | Action |
|---|---|---|
| Loading | `Skeleton` rows shaped like the result; heading stays | — |
| Empty (first use) | `EmptyState kind="first-use"`: what this is, why it's empty | primary create action |
| No results | `EmptyState kind="no-results"`: the active filters | Clear filters |
| Error | inline `Alert` in the collection area: what failed | Retry; keep filters |
| No permission | `EmptyState kind="no-permission"` | who to ask |

**form**: Label + control + description + error per field (`aria-describedby`); validate on blur and submit;
submit button `loading` and disabled while pending; form-level error above the actions.

**destructive-confirm**: reversible → act immediately + toast with Undo. Irreversible → `AlertDialog` naming the
object and count ("Delete 3 projects?"), destructive button labelled with the action.

**<pattern>**: <uses which components, which states, one rule>.

## Do's and Don'ts

<!-- MUST / SHOULD / NEVER, each checkable in a diff. Reviewed as repo rules (rulebook OV-5). Each ends with
`[lint: <rule-id>]` (enforced by a lint rule that is on) or `[judgement]` (the reviewer checks it), 80-lint › LNT-2. -->
- MUST use semantic colour tokens in product UI; palette classes are for marketing only. `[lint: shadcn/no-raw-colors]`
- NEVER add a z-index value outside the layer scale. `[lint: shadcn/no-arbitrary-values]`
- NEVER use a raw `<button>` / `<input>` where a ui primitive covers the role. `[lint: <repo-rule-id>]`
- SHOULD use `EmptyState` for every empty collection. `[judgement]`
- <Repo rule.> `<[lint: …] | [judgement]>`

Known debt (recorded at detect time; not reviewed per PR):
- <`src/features/billing/PayButton.tsx` duplicates Button (migration pending).>

## Migration

<!-- Old → new for tokens and components (from consolidation, renames, removals). Parsed by the reviewer
(design-engineer/migration.mjs), so keep the columns. One item per cell, in backticks:
- component: `<Name>` or `<Name prop="value">` (only call sites with that prop value match)
- token: a CSS variable `--name` (matches `var(--name)`, `(--name)` and utilities like `bg-name`) or a class `text-gray-500`
Until: YYYY-MM-DD. New uses of an old item get `warn` until that date and `block` after it.
Status: planned (announced, not enforced) · active (enforced) · done (old is gone; any new use blocks).
Old uses a PR doesn't touch are never flagged; a PR that moves old → new gets a short thank-you note.
A breaking system change (token removed or renamed, variant / prop / component removed) needs a row here. -->

| Kind | Old | New | Until | Status | Notes |
|---|---|---|---|---|---|
| component | `<PrimaryBtn>` | `<Button>` | <2026-12-01> | active | <consolidation PR 2> |
| component | `<DangerButton>` | `<Button variant="destructive">` | <2026-12-01> | active | |
| component | `<Button variant="ghost-link">` | `<Button variant="link">` | <YYYY-MM-DD> | planned | |
| token | `--brand-blue` | `--primary` | <YYYY-MM-DD> | active | |
| token | `text-gray-500` | `text-muted-foreground` | | done | |

## Overrides

<!-- Changes to rulebook rules for this repo. All columns required; changes need owner approval (OV-6).
The accessibility floor (A11Y-1…5, ST-5) can be scoped by path but not turned off. -->

| Rule | Change | Scope | Reason | Owner | Date |
|---|---|---|---|---|---|
| <MO-3> | <threshold 350ms> | <product> | <why> | <@owner> | <YYYY-MM-DD> |

## Changelog

<!-- Newest first. One line per system change: date · what · PR. -->
- <YYYY-MM-DD> · <bootstrap: tokens, DESIGN.md, index> · <#PR>
