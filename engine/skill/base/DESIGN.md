---
# Seam base design system. This is what a repo with no system gets on bootstrap (rulebook 20-bootstrap),
# before Seam replaces the placeholders with the repo's name, brand colour, font, paths and owners.
# Colours below are sRGB hex conversions of the OKLCH values in globals.css (the CSS is the source).
version: alpha
name: Seam Base
description: Quiet, fast, accessible product UI. Neutral ink with one accent, flat surfaces, short motion.

colors:
  primary: "#171717"
  on-primary: "#fafafa"
  background: "#ffffff"
  foreground: "#0a0a0a"
  muted: "#f5f5f5"
  muted-foreground: "#6c6c6c"
  border: "#e5e5e5"
  ring: "#8c8c8c"
  destructive: "#e7000b"
  success: "#008236"
  warning: "#fbc031"
  on-warning: "#441c06"
  info: "#155dfc"
typography:
  caption: { fontFamily: system-ui, fontSize: 0.75rem, fontWeight: 400, lineHeight: 1rem, letterSpacing: 0.01em }
  ui: { fontFamily: system-ui, fontSize: 0.875rem, fontWeight: 400, lineHeight: 1.25rem }
  label: { fontFamily: system-ui, fontSize: 0.875rem, fontWeight: 500, lineHeight: 1.25rem }
  body: { fontFamily: system-ui, fontSize: 1rem, fontWeight: 400, lineHeight: 1.5rem }
  title: { fontFamily: system-ui, fontSize: 1.25rem, fontWeight: 600, lineHeight: 1.75rem, letterSpacing: -0.01em }
  page-title: { fontFamily: system-ui, fontSize: 1.5rem, fontWeight: 600, lineHeight: 2rem, letterSpacing: -0.015em }
  mono: { fontFamily: ui-monospace, fontSize: 0.8125rem, fontWeight: 400, lineHeight: 1.25rem }
rounded:
  sm: 6px
  md: 8px
  lg: 10px
  xl: 14px
  full: 9999px
spacing:
  base: 4px
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  2xl: 48px
components:
  button-primary: { backgroundColor: "{colors.primary}", textColor: "{colors.on-primary}", rounded: "{rounded.md}", height: 36px, padding: 0 16px, typography: "{typography.label}" }
  button-destructive: { backgroundColor: "{colors.destructive}", textColor: "#ffffff", rounded: "{rounded.md}", height: 36px }
  input: { backgroundColor: "{colors.background}", textColor: "{colors.foreground}", rounded: "{rounded.md}", height: 36px }
  card: { backgroundColor: "{colors.background}", textColor: "{colors.foreground}", rounded: "{rounded.lg}", padding: 24px }

seam:
  index: design-index.json
  sources: [src/app/globals.css, components.json]
  maturity: none            # set by detect; becomes partial once this PR merges
  surfaces:
    product: ["app/(app)/**", "src/app/(app)/**"]
    marketing: ["app/(marketing)/**", "src/app/(marketing)/**", "**/landing/**"]
    other: ["**/*.test.*", "**/*.stories.*", "emails/**"]
  owners: []                # filled in from CODEOWNERS or by asking
  lint:                     # from design-index.json › lint (rulebook 80-lint); delete when there is no linter
    status: unavailable     # present | available | unavailable (with the reason)
---

# Seam Base design system

The default system Seam proposes for a repo that has none. It is shadcn/ui's contract and Tailwind v4's scales with
the gaps filled: status colours, elevation, z-index layers, motion, and two contrast fixes. Values live in
`globals.css`; this file says what each one is for.

## Overview

For product UI people use every day: dashboards, settings, tools. Quiet, fast and legible. Personality: **calm,
precise, unhurried**. Density: comfortable-compact (36px controls).

Principles:
1. **Compose, don't invent.** A new screen is existing components in a new arrangement. A new component is a
   reviewed decision, not a side effect of a feature.
2. **Tokens, not values.** Every colour, size, radius, shadow, layer and duration comes from a token.
3. **Every state ships.** Loading, empty and error are part of the feature.
4. **One accent.** The primary colour marks the main action and the current selection, nothing else.
5. **Motion explains, briefly.** Under 300ms, ease-out, and nothing animates that people do a hundred times a day.

Code layers:

| Layer | Path | Rule |
|---|---|---|
| Tokens | `src/app/globals.css` | The only place values are defined |
| Primitives | `src/components/ui/` | shadcn-style, generic, no business logic. Changes are design-system changes |
| Shared compositions | `src/components/shared/` | Built from primitives; used by 2+ features |
| Feature components | `src/features/*/components/` | Compose primitives; `className` for layout only |

## Colors

Neutral "ink" theme in OKLCH. When the repo has a brand colour, the brand and neutral scales are generated from it
(rulebook `20-bootstrap` › Colour algorithm) and the neutrals pick up its hue at about 0.01 chroma.

| Role | Token / class | Use for | Never for |
|---|---|---|---|
| Page | `--background` `bg-background`, `--foreground` `text-foreground` | page, app shell, body text | |
| Surface | `--card`, `--popover` (+ `-foreground`) | cards, menus, dialogs | |
| Primary | `--primary` `bg-primary` + `text-primary-foreground` | the one main action per view; selected state | decoration, large areas, link text |
| Secondary | `--secondary` | secondary buttons | |
| Subtle | `--muted` (quiet fills), `--accent` (hover of menu items and ghost buttons) | | brand accent: `accent` is a neutral |
| Secondary text | `--muted-foreground` `text-muted-foreground` | helper text, metadata, placeholders | text under 12px |
| Destructive | `--destructive` + `-foreground` | delete, irreversible actions, error text and icons | warnings |
| Success / Warning / Info | `--success`, `--warning`, `--info` (+ `-foreground`) | status badges, alerts, toasts | primary actions |
| Lines | `--border` (dividers), `--input` (control borders), `--ring` (focus) | | |
| Charts | `--chart-1..5` | data series | UI chrome |
| Sidebar | `--sidebar-*` | the app sidebar only (shadcn's one component-tier set) | |

Contrast (WCAG 2.2, light / dark): foreground on background 19.8 / 19.0 · muted-foreground on muted 4.84 / 5.83 ·
ring on background 3.36 / 4.18 · destructive 4.76 / 6.84 · success 4.94 / 8.90 · warning 9.03 / 8.97 · info 5.26 /
7.51. Borders are decorative (1.26:1) and exempt; a control whose border is its only cue needs 3:1.

Dark mode: `.dark` on `<html>` (`next-themes`, `attribute="class"`, `disableTransitionOnChange`). Surfaces get
lighter as they rise (background 0.145 → card 0.205 → muted 0.269). No pure black. Hairlines are alpha white.
Components never use `dark:` colour overrides.

## Typography

| Role | Class | Size / line-height | Use |
|---|---|---|---|
| Caption | `text-xs` | 12 / 16 | badges, timestamps, meta (never body) |
| UI | `text-sm` | 14 / 20 | **default**: buttons, inputs, tables, menus |
| Body | `text-base` | 16 / 24 | reading text; form controls on mobile (stops iOS zoom) |
| Lead / small heading | `text-lg` | 18 / 28, `-0.01em` | |
| Section title | `text-xl` | 20 / 28, `-0.01em` | card and section headings |
| Page title | `text-2xl` | 24 / 32, `-0.015em` | one per page |
| Display | `text-3xl` … `text-6xl` | 30–60, `tracking-tight` | marketing only; may use `clamp()` (max ≤ 2.5× min) |

Product UI uses `xs` to `2xl` only. Families: `--font-sans` (system stack until the repo picks a font; load it with
`next/font` and a metric-matched fallback), `--font-mono`. Weights: 400 body, 500 labels and buttons, 600 headings.
Weight never changes on hover or selection. `tabular-nums` on prices, counters, timers and numeric columns.
`h1`–`h3` balance their lines; prose is `max-w-prose` (65ch). All-caps labels get `tracking-wide`.

## Layout

- Spacing: 4px base (`--spacing: 0.25rem`). Steps 2, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96px (`0.5` … `24`).
  `gap` on the parent, not margins on children. `gap-2` icon to label and inline groups; `gap-4` form fields;
  `p-4`–`p-6` cards; `gap-6`/`gap-8` between page sections; `py-16`–`py-24` between marketing sections.
- Containers: app shell `max-w-7xl`; settings and forms `max-w-2xl`; prose `max-w-prose`; marketing `max-w-6xl`.
  Gutter `px-4 sm:px-6 lg:px-8`.
- Breakpoints: Tailwind defaults (`sm` 640, `md` 768, `lg` 1024, `xl` 1280, `2xl` 1536) for page layout; container
  queries (`@container`, `@sm:`) for components used in narrow and wide slots.
- App shells use `h-dvh`; fixed bottom bars pad `env(safe-area-inset-bottom)`.
- Controls: `h-8` small, `h-9` default, `h-10` large. Hit targets ≥ 24px; 44px on touch layouts (a pseudo-element
  hit area is fine). Compact density (`h-8`, `py-1.5` rows) is for data tables only.

## Elevation & Depth

| Level | Class | Use |
|---|---|---|
| 0 | `border` only | cards on the page (default: flat + border) |
| 1 | `shadow-elevation-1` | buttons, inputs |
| 2 | `shadow-elevation-2` | raised cards, hover lift |
| 3 | `shadow-elevation-3` | dropdowns, popovers, tooltips |
| 4 | `shadow-elevation-4` | dialogs, sheets, toasts |

Shadows are layered and soft: if you clearly notice one, it is too strong. Dark mode: levels 1–2 are off; 3–4 are a
hairline plus a deep soft shadow; depth comes from the lighter surface.

Blur: `backdrop-blur-sm` on a sticky header whose background is ≥ 80% opaque (`bg-background/80`), so it reads
without the blur; `backdrop-blur-md` at most, for a command palette. Never glass as decoration. Modal scrim
`bg-black/50`, blur optional. Blur drops under `prefers-reduced-transparency`.

Layers, used as `z-(--z-modal)`: `--z-base` 0 · `--z-raised` 10 (sticky table headers) · `--z-sticky` 20 (page
header, sidebar) · `--z-overlay` 40 (scrim) · `--z-modal` 50 (dialog, sheet; equals shadcn's `z-50`) ·
`--z-popover` 60 (menus, also inside modals) · `--z-toast` 70 · `--z-tooltip` 80. Prefer `isolation: isolate` over a
z-index for local stacking.

## Shapes

`--radius: 0.625rem`. `rounded-sm` 6px badges, checkboxes · `rounded-md` 8px buttons, inputs, menu items ·
`rounded-lg` 10px cards, popovers · `rounded-xl` 14px dialogs, sheets · `rounded-2xl`+ marketing panels ·
`rounded-full` avatars, pills, switches. Nested corners are concentric: inner radius = outer radius − padding.

Borders: 1px `border-border` (set globally); `border-input` on form controls; nothing thicker than 2px except
selected and focus states. Focus: `focus-visible:outline-2 outline-offset-2 outline-ring` (or a 2–3px ring) at full
opacity.

### Icons

`lucide-react` only; brand logos in `src/components/icons.tsx`. Sizes follow the text: `size-3` with `text-xs`,
`size-4` with `text-sm` (default), `size-5` in navigation and with `text-lg`, `size-6`–`size-8` in empty states.
Stroke 2 (1.5 at 24px and up). `gap-2` between icon and label; `shrink-0` in flex rows; colour is `currentColor`.
Decorative icons stay `aria-hidden` (Lucide's default). Icon-only buttons get `<span className="sr-only">Delete</span>`
on the button and a tooltip with the same text. One icon per meaning across the product.

## Motion

| Token | Value | Use |
|---|---|---|
| `--duration-instant` | 0ms | command menu, list highlight, tab switches, anything keyboard-driven |
| `--duration-press` | 100ms | `active:scale-[0.97]`, toggles, checkbox tick |
| `--duration-hover` | 150ms | hover colour, focus ring, tooltip (also the default for bare `transition`) |
| `--duration-popover` | 200ms | dropdown, popover, select, context menu |
| `--duration-modal` | 250ms | dialog, toast, alert |
| `--duration-drawer` | 300ms | sheet, drawer |
| `--duration-page` | 400ms | page and view transitions (ceiling) |
| `--stagger` | 40ms | per list item; animate the first ~6–8, cap near 300ms |
| `ease-out-strong` | `cubic-bezier(0.23, 1, 0.32, 1)` | default: anything entering or leaving |
| `ease-out-soft` | `cubic-bezier(0.215, 0.61, 0.355, 1)` | small micro-interactions |
| `ease-in-out-strong` | `cubic-bezier(0.77, 0, 0.175, 1)` | something already on screen moving (tab indicator, reorder) |
| `ease-drawer` | `cubic-bezier(0.32, 0.72, 0, 1)` | drawers and sheets |
| `ease` (built-in) | | colour-only hovers |
| `linear` (built-in) | | spinners, marquees, progress only |
| `animate-enter` / `animate-exit` | fade + scale 0.96, 200 / 160ms | menus and popovers without a library animation |

- Animate `transform` and `opacity`. Never `transition-all`; never `width`/`height`/`top`/`left`/`margin`
  (accordions use the library keyframes or `grid-template-rows`).
- Enter from `scale(0.95)` + `opacity: 0`, never `scale(0)`. Exits run about 80% of the enter time.
- Popovers scale from their trigger (`origin-(--radix-popover-content-transform-origin)`); modals stay centred.
- Press feedback lives in Button (`active:scale-[0.97]`, `--duration-press`).
- Springs, only if the repo uses Motion: `snappy` `{ visualDuration: 0.2, bounce: 0 }` for interruptible UI,
  `smooth` `{ visualDuration: 0.3, bounce: 0 }` for drawers and shared layout, `bouncy` `{ visualDuration: 0.35,
  bounce: 0.2 }` for drag release only. Export them from `src/lib/motion.ts`.
- Reduced motion: movement is removed and fades stay (global rule in `globals.css`). Motion apps also wrap the tree
  in `<MotionConfig reducedMotion="user">`.

## Components

Proposed on bootstrap from what the repo already has (rulebook B-7 to B-9). Base set:

| Component | Path | Variants | States | Use instead of | Status |
|---|---|---|---|---|---|
| Button | `src/components/ui/button.tsx` | variant: default, outline, secondary, ghost, destructive, link · size: sm, default, lg, icon | hover, focus-visible, active, disabled, loading | raw `<button className=…>` | ready |
| Input / Textarea | `…/input.tsx`, `…/textarea.tsx` | — | focus-visible, invalid, disabled, read-only | raw `<input>` | ready |
| Label + Field | `…/label.tsx`, `…/field.tsx` | — | invalid, with description | placeholder-as-label | ready |
| Select / Combobox | `…/select.tsx`, `…/combobox.tsx` | — | open, empty options, loading, invalid, disabled | raw `<select>`, div listboxes | ready |
| Checkbox / Switch / RadioGroup | `…/checkbox.tsx` … | — | checked, indeterminate, invalid, disabled | native lookalikes | ready |
| Dialog / AlertDialog / Sheet | `…/dialog.tsx` … | Sheet side: top, right, bottom, left | open, submitting, error | `fixed inset-0` overlays | ready |
| DropdownMenu / Popover / Tooltip | `…/dropdown-menu.tsx` … | — | open, keyboard, flip | absolute menus in `overflow-hidden` | ready |
| Card | `…/card.tsx` | — | interactive (hover + focus on one link), selected, loading | bordered `div`s | ready |
| Table | `…/table.tsx` | — | loading, empty, no-results, error | | ready |
| Skeleton | `…/skeleton.tsx` | — | reduced motion | page spinners | ready |
| EmptyState | `…/empty-state.tsx` | kind: first-use, no-results, error, no-permission · size: sm, default | | "No items" text | experimental |
| Toast | `sonner` via `…/sonner.tsx` | info, success, warning, error | action, pause when hidden | custom toasts | ready |

Rules:
<!-- Each rule ends with [lint: <rule-id>] when a lint rule that is ON enforces it, else [judgement] (80-lint › LNT-2).
     A repo with no design lint yet: everything is [judgement]; a proposed rule says "(lint proposed: …)". -->
- `className` on a system component is for layout (margin, width, grid placement). A new look is a variant.
  `[judgement]` (lint proposed: `shadcn/no-restyle`)
- Links that look like buttons: `<Button asChild><Link href=…>…</Link></Button>`. `[judgement]`
- Buttons default to `type="button"`. `loading` keeps the width, shows a spinner, sets `aria-busy` and disables.
  `[judgement]`

## Patterns

**collection-states** (lists, tables, card grids, widgets). Never show "empty" for a failed or loading request.

| State | Show | Action |
|---|---|---|
| Loading | `Skeleton` rows shaped like the result; the heading stays | — |
| Empty (first use) | `EmptyState kind="first-use"`: what this is and why it's empty | the primary create action |
| No results | `EmptyState kind="no-results"`: which filters are active | Clear filters |
| Error | inline `Alert` in the collection area: what failed, in plain words | Retry; keep the filters |
| No permission | `EmptyState kind="no-permission"` | who can grant access |

**form**: each field is Label + control + description + error, linked with `aria-describedby`; `aria-invalid` on
error; validate on blur and on submit; the submit button is `loading` and disabled while pending; a form-level error
sits above the actions. Inputs use the right `type`, `inputMode` and `autoComplete`.

**destructive-confirm**: reversible → do it, then a toast with Undo. Irreversible → `AlertDialog` that names the
object and count ("Delete 3 projects?"); the confirm button says the action ("Delete projects") in the destructive
variant; Cancel has focus by default.

**copy**: buttons are verb + object ("Save changes"); errors say what happened and how to fix it; loading says what
is happening ("Saving draft…"); plurals and numbers use `Intl`.

## Do's and Don'ts

- MUST use semantic colour tokens in product UI. Palette classes (`bg-zinc-100`) are for marketing only.
  `[judgement]` (lint proposed: `shadcn/no-raw-colors`)
- MUST give every data view loading, empty and error states (pattern: collection-states). `[judgement]`
- MUST confirm irreversible destructive actions with AlertDialog, or make them undoable. `[judgement]`
- NEVER use a z-index outside the layer scale. `[judgement]` (lint proposed: `shadcn/no-arbitrary-values`)
- NEVER remove a focus outline without a `focus-visible` replacement. `[judgement]`
- NEVER animate width, height, top, left or margin; NEVER `transition-all`. `[judgement]`
- SHOULD use `EmptyState` for empty collections and `Skeleton` for loading. `[judgement]`
- SHOULD keep `className` on system components to layout. `[judgement]` (lint proposed: `shadcn/no-restyle`)

## Migration

Old → new for tokens and components (rulebook EV-9). New uses of an old item: `warn` until the date, `block` after
it. Status: planned · active · done.

| Kind | Old | New | Until | Status | Notes |
|---|---|---|---|---|---|

## Overrides

None. The base system follows the rulebook as written.

| Rule | Change | Scope | Reason | Owner | Date |
|---|---|---|---|---|---|

## Changelog

- 2026-10-18 · Seam Base v1: shadcn neutral theme with muted-foreground and ring contrast fixes; success, warning,
  info; elevation 1–4; z-index layers; motion tokens; reduced-motion rule.
