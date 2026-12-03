# 10 · Detect: does this repo have a design system?

Run once per repo, and again when a PR touches a design source file (global CSS, theme config, `components/ui/`,
`components.json`, DESIGN.md). Output: a maturity level, a per-category status, the surfaces map, and the start
of `design-index.json`. Then go to **2a Document** (partial or mature) or **2b Bootstrap** (none or partial,
`20-bootstrap`).

Deterministic code gathers facts (file discovery, token parsing, usage counts, contrast maths). The model reads the
files and decides what they mean. Never guess a value the code could have measured.

---

## Procedure

1. **Stack.** Read `package.json` (and workspace packages). Record: framework (Next, Vite, Remix…), Tailwind major
   version (v3 `tailwind.config.*` vs v4 `@import "tailwindcss"` + `@theme`), component kit or headless library,
   icon packages, motion libraries, `next-themes`. **Lint** (`80-lint` › LNT-1, measured by `index.mjs` into
   `design-index.json › lint`): which linter (ESLint / Oxlint / Biome) and version, what runs it (scripts,
   lint-staged, CI) and with which `--max-warnings`, whether `@shadcn/lint` is installed and which rules are on,
   which of the repo's own lint rules enforce design rules, and whether lint enforcement is present, available or
   unavailable (and why).
2. **Existing contract.** Look for `DESIGN.md` (root, `docs/`, `.seam/`), `design-index.json`, Storybook
   (`.storybook/`, `*.stories.tsx`), `components.json`, DTCG / Style Dictionary `*.tokens.json`. If a DESIGN.md
   exists, it is the starting point: verify it against code, don't rewrite it.
3. **Tokens.** Parse global CSS (`:root`, `.dark`, `@theme`, `@theme inline`), `tailwind.config.*` `theme` /
   `extend`, token JSON. For each category (colour, type, spacing, radius, shadow, z-index, motion, icons) record
   what is declared.
4. **Usage census.** Over product source (exclude tests, stories, generated): count colour literals (hex, `rgb(`,
   `oklch(`, arbitrary `bg-[#…]`), palette classes (`bg-blue-600`), arbitrary sizes (`p-[13px]`, `text-[13px]`,
   `rounded-[7px]`), `z-[n]`, ms / `cubic-bezier(` literals, icon imports, raw `<button>` / `<input>` / `<select>`
   vs ui-component call sites.
5. **Components.** List files under the ui path (`components.json` › `aliases.ui`, else `components/ui/`,
   `src/ui/`, `packages/ui/`). For each: variant API (`cva(`, `tv(`), variants, states present (`hover:`,
   `focus-visible:`, `disabled:`, `aria-invalid:`, loading prop), headless base, usage count. Group other component
   files by role (button, input, dialog, card, toast, table, empty state…) and mark likely duplicates (same role +
   same root element + similar props or classes).
6. **Surfaces.** Map globs to `product` / `marketing` / `other` (route groups, folder names, separate apps in a
   monorepo). Ask the owner once if it's ambiguous; write the answer into DESIGN.md `seam.surfaces`.
7. **Classify** (below), then write the results into `design-index.json` (`templates/design-index.schema.json`).

---

## Signals

| Signal | Where | Counts as |
|---|---|---|
| Semantic colour variables | `--background`, `--primary`, `--muted-foreground`… in `:root` and `.dark` | defined |
| Tailwind theme | v4 `@theme` with custom `--color-*`, `--font-*`, `--radius-*`; v3 `theme.extend` | defined |
| Token files | `*.tokens.json`, Style Dictionary config | defined (source of truth for tokens) |
| shadcn | `components.json`; or kebab-case files in `components/ui` + `cn()` on `tailwind-merge` + `--background` vars | defined |
| Variant API | `cva(`, `tv(`, `recipe(`, `styled` with `variants` | defined |
| Headless / kit | `@radix-ui/*`, `radix-ui`, `@base-ui-components/react`, `react-aria-components`, `@headlessui/react`; full kits MUI, Chakra, Mantine, antd, Primer, Polaris | defined (a full kit *is* the system) |
| Motion tokens | `--ease-*`, `--duration-*`, `--animate-*`, `motion.ts` / `transitions.ts` exports, `MotionConfig` | defined |
| Catalog / docs | Storybook, `/design` or `/kitchen-sink` route, DESIGN.md, component MDX | documented |
| Enforcement | ESLint `no-restricted-imports` / `no-restricted-syntax` on raw elements or old paths; a design lint rule that is on (`@shadcn/lint`, the repo's own plugin, `index › lint.enforcement` = present); visual tests, a11y tests on `ui/` | enforced |
| Adoption | share of interactive call sites using ui components; share of colour usages that are tokens | measured |
| Duplicates | two or more files with the same role | negative |

---

## Maturity

### D-1 · Classify the repo as none, partial or mature · `block`
- **Rule:** Pick the highest level whose signals all hold.

| Level | All of these hold |
|---|---|
| **none** | No semantic tokens beyond framework defaults; no ui folder or kit, or fewer than 3 shared primitives; no DESIGN.md. Raw `<button className="…">` and palette classes dominate |
| **partial** | Some system exists (semantic colour vars, or a ui folder / kit with 3+ primitives) **but** at least one gap: duplicates of a core role, component adoption under ~70%, primitives missing states, categories undeclared (often motion and z-index), no docs |
| **mature** | Semantic tokens for colour (light + dark), type, spacing and radius; ui primitives with typed variants on a headless base; adoption ~90% or more; docs (DESIGN.md or Storybook); at least one enforcement; no unresolved duplicates of core roles |

- **Why:** "Having a library is partial; using it consistently, with states, docs and a guard, is mature." Maturity
  sets review severity (P-6) and whether to bootstrap.
- **Check:** Write the level and the 3–5 signals that decided it into `design-index.json` › `maturity`.
  The 70% / 90% thresholds are first guesses; record the measured numbers so they can be calibrated.

### D-2 · Record a status per category · `warn`
- **Rule:** For each of colour, typography, spacing, radius, elevation, z-index, motion, icons, components, record
  `system` (named tokens, mostly used), `implicit` (no tokens, but usage clusters tightly, e.g. 80% of durations
  are 150/200/300), or `none`.
- **Why:** A repo can be mature for colour and have no motion system. Reviews only enforce categories with a
  `system` (P-2); bootstrap fills the `none` ones.
- **Check:** A category is `system` when about 60% or more of its usages resolve to a declared token.

### D-3 · Record what is missing, explicitly · `warn`
- **Rule:** In DESIGN.md, a category with no system says so: "Motion: not declared yet." Don't invent values for it
  in the document.
- **Why:** The reviewer then knows not to enforce rules there (CorridorKey does this).

### D-4 · Never treat library defaults as drift · `block`
- **Rule:** Classes and values that come from the repo's kit (shadcn `animate-in`, Radix CSS variables,
  `tw-animate-css`, Sonner, Vaul, cmdk) are part of the system.
- **Why:** Flagging the library the team chose is the fastest way to lose trust.

### D-5 · Existing debt is recorded, not reviewed · `warn`
- **Rule:** Measured debt (duplicates, off-system literals, contrast failures in repo tokens, 500ms dropdowns) goes
  into DESIGN.md › Do's and Don'ts as "known debt" and `design-index.json` › `debt`. It never becomes per-PR comments.
- **Why:** Base-side debt as per-PR noise was v1's biggest failure.

---

## What happens next

| Maturity | Next step | Output |
|---|---|---|
| none | **2b Bootstrap** the base system (`20-bootstrap`), proposed as a PR | `globals.css` patch, DESIGN.md, index, consolidation plan |
| partial | **2a Document** what exists, then **2b fill** only the missing categories | DESIGN.md (kept / added / proposed per category), index, migration list |
| mature | **2a Document** only. Import the existing docs; never replace them | DESIGN.md that links to the existing docs, index |

**2a Document** means: write DESIGN.md from `templates/DESIGN.md` using the repo's own names and values, one
Components entry per primitive (path, variants, states, "use instead of", status), the duplicates as a migration
list, the measured debt, and the surfaces. Values belong in `design-index.json`; DESIGN.md names tokens and says
what they are for.

Non-React stacks (Vue, Svelte, native) use the same procedure with their own file signals; the maturity rules
carry over unchanged.
