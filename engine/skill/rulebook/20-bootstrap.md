# 20 · Bootstrap: give a repo a design system

For repos at maturity `none`, and for the missing categories of a `partial` repo. The base system is real files:
`../base/globals.css` (tokens) and `../base/DESIGN.md` (the filled-in contract). This file says how to apply them.

Seam does not invent a design language. The base is **shadcn's `globals.css` contract** (same variable names, same
`@theme inline` mapping) plus **Tailwind v4's default scales**, with the gaps filled (status colours, elevation,
z-index, motion, icon sizes) and shadcn's two contrast failures fixed.

---

## Hard rules

### B-1 · Propose, never impose · `block`
- **Rule:** Bootstrap output is one PR titled "Design system: bootstrap" for a human to accept. Never push to the
  default branch, never auto-merge.
- **Why:** A design system is a team decision.

### B-2 · The first PR changes no call sites · `block`
- **Rule:** PR 1 adds tokens, DESIGN.md, `design-index.json` and (if consolidating) canonical components. Existing
  screens are untouched, so the PR has no visual change except where a value was already identical.
- **Why:** Small, safe, reversible. Migration comes in later PRs (B-9).

### B-3 · Repo values win · `block`
- **Rule:** Every token the repo already defines is kept byte-for-byte, with its name. Seam only adds what is
  missing, anchored on what it found. A repo-owned value that fails a gate (contrast, scale) becomes a *proposal* in
  the PR body with the measured number and the computed fix.
- **Why:** Silently changing a brand colour is the one thing a team will never forgive.

### B-4 · No new runtime dependency unless needed · `warn`
- **Rule:** Don't add a motion library, icon library or kit the repo lacks. CSS covers motion except gestures. The
  only default additions are what shadcn itself needs (`tw-animate-css`, `class-variance-authority`, `clsx`,
  `tailwind-merge`) and only when components are being added.
- **Why:** Every dependency is the team's maintenance.
- **Lint:** `@shadcn/lint` is a devDependency and is never added by onboarding itself: it is proposed with its own
  argument (`80-lint` › LNT-3), in its own config when the repo's lint runs under a warning cap (LNT-4).

### B-5 · Document what was kept, added and proposed · `warn`
- **Rule:** Each DESIGN.md section starts with one line: "Kept: … · Added: … · Proposed: …".
- **Why:** The owner reviews a diff of decisions, not a wall of tokens.
- **Lint or judgement:** Every Do / Don't and Components rule in the DESIGN.md onboarding writes ends with `[lint: <rule>]` (a
  rule that is on in the repo today, `index › lint.designRules`) or `[judgement]` (`80-lint` › LNT-2). When
  `index › lint.shadcnLint.status` is not `unavailable` and `lint-facts.mjs propose` proposes something (it proposes
  only the `@shadcn/lint` rules the repo's lint does not already cover, even when the repo's own rules already
  enforce others), add it to the PR as its own section, never as edits to the repo's lint config (LNT-3…LNT-5); a
  rule it proposes stays `[judgement]` (lint proposed: …) until merged. When lint is `unavailable`, every rule is
  `[judgement]` and the PR says why in one line (the reasons in the index). The reader sees which rules a machine
  guarantees and which need a person.

---

## The base system (summary; exact values in `../base/globals.css`)

| Category | Base |
|---|---|
| **Colour** | shadcn neutral OKLCH theme with two fixes (`--muted-foreground` 0.53, `--ring` 0.64) plus `success`, `warning`, `info`, each with `-foreground`. With a brand colour: generated scales (§Colour algorithm) |
| **Type** | Tailwind `--text-*` fixed steps. Product allow-list `xs sm base lg xl 2xl`; marketing adds `3xl`–`6xl` (may use `clamp()`, max ≤ 2.5× min). `text-sm` = app UI default, `text-base` = body and mobile inputs. One sans + one mono. Weights 400 / 500 / 600. `tabular-nums` for data; `text-wrap: balance` on h1–h3; prose `max-w-prose` (65ch) |
| **Spacing** | `--spacing: 0.25rem` (4px base). Steps 2, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96px. `gap` on parents. Cards `p-4`–`p-6`, form fields `gap-4`, sections `py-16`–`py-24` (marketing) |
| **Layout** | Tailwind breakpoints (640/768/1024/1280/1536). App shell `max-w-7xl`, forms `max-w-2xl`, gutter `px-4 sm:px-6 lg:px-8`. Container queries for components that live in narrow and wide slots. `100dvh` for app shells |
| **Controls** | `h-8` sm / `h-9` default / `h-10` lg. Hit target ≥ 24px (WCAG 2.5.8), 44px on touch (pseudo-element hit area is fine) |
| **Radius** | `--radius: 0.625rem`; `sm` ×0.6 (badges), `md` ×0.8 (buttons, inputs), `lg` ×1 (cards, popovers), `xl` ×1.4 (dialogs); `2xl+` marketing only; `full` for avatars and pills. Nested: inner = outer − padding |
| **Border** | 1px `border-border`; `border-input` on controls; nothing over 2px except selected / focus. Alpha borders allowed (dark mode uses `oklch(1 0 0 / 10%)`) |
| **Focus** | `focus-visible:` ring 2–3px in `--ring` at **full** opacity (≥ 3:1), offset 2px. Any hue that passes 3:1 |
| **Shadow** | Flat + border by default. `shadow-elevation-1..4` (layered, neutral-tinted). Dark mode: lighter surfaces, elevation 1–2 off |
| **Blur** | `backdrop-blur-sm` on a ≥ 80% opaque sticky header; `md` max (command palette). Never decorative glass. Scrim `bg-black/50` |
| **z-index** | `--z-base 0`, `raised 10`, `sticky 20`, `overlay 40`, `modal 50`, `popover 60`, `toast 70`, `tooltip 80`. Used as `z-(--z-modal)`. Prefer `isolation: isolate` |
| **Icons** | `lucide-react` only. `size-4` default (with `text-sm`), `size-3` with `text-xs`, `size-5` nav / `text-lg`. Stroke 2 (1.5 at ≥ 24px). `gap-2` to label, `shrink-0` in flex rows. Name goes on the button, not the svg |
| **Motion** | Durations `instant 0`, `press 100`, `hover 150`, `popover 200`, `modal 250`, `drawer 300`, `page 400` ms; `stagger 40ms`. Easing `ease-out-strong` (default), `ease-in-out-strong` (on-screen moves), `ease-drawer`; `ease` for colour; `linear` only for constant motion. Springs (only if Motion is installed): `snappy`, `smooth` (bounce 0), `bouncy` (0.2, gestures only). Reduced motion: movement off, fades kept |

---

## Colour algorithm (accessible by construction)

Deterministic code, about 60 lines (use `culori` for OKLCH, gamut and WCAG contrast; `apca-w3` for an advisory
number). Gate on **WCAG 2.2 AA** ratios; report APCA Lc as advice only (APCA is not normative).

```text
INPUT  every colour literal in the repo with usage count and context
OUTPUT --brand-1..12, --neutral-1..12, status scales; light + dark; shadcn semantic tokens

1 FIND THE BRAND
  parse all colours to OKLCH; drop alpha < 1 and near-white/black (L > 0.97 or L < 0.08)
  chromatic = C ≥ 0.03; cluster by hue (20° buckets), weight = usages, ×3 if named primary|brand|accent
  brand = most-used member of the heaviest cluster (exact value kept as --brand)
  no chromatic colour → brand is "ink": ship the base neutral theme as is, stop

2 SCALE(seed L,C,H; mode)            # same for brand, neutral and status
  steps 1–8: L from a fixed table per mode, C = seedC × curve[i], capped to the sRGB gamut at that L
    L_LIGHT = .993 .982 .962 .940 .915 .885 .840 .770     L_DARK = .160 .190 .230 .260 .295 .335 .390 .470
    curve   = .03 .06 .14 .22 .30 .38 .50 .70
  step 9 = the seed (dark: raise L until 3:1 on step 1); step 10 = step 9 ∓ 0.04–0.05 L (hover)
  step 11 = solve L for ≥ 4.5:1 on step 3     step 12 = solve L for ≥ 11:1 on step 3
  hue never shifts across a scale; chroma is capped, never clipped

3 NEUTRAL = SCALE(L .55, C .02, brand hue)   → greys tinted ~0.005–0.015 toward the brand
4 STATUS  = SCALE per hue: destructive 27°, warning 84°, success 150°, info 260°
            if a status hue is within 25° of the brand, rotate it 25° away (a green brand is not "success")
5 ON-COLOUR(fill): foreground = white or neutral-12/1, whichever contrasts more;
            if < 4.5:1, step the fill's L away from the foreground by 0.01 until it passes
            → adjusted value is --primary; untouched --brand stays for logos and marketing
6 MAP     background white | neutral-1 (dark); foreground neutral-12; card/popover = background | neutral-2
          primary = ON-COLOUR(brand-9); secondary, muted, accent = neutral-3; muted-foreground = neutral-11
          border neutral-6; input neutral-7; ring = first of brand-9/10/11 with ≥ 3:1 on background
          link text = brand-11 (never primary: amber or emerald primary is ~2:1 as text)
          status = status-9 via ON-COLOUR; chart-1 = brand-9, chart-2..5 = brand hue + 60/150/210/285°
7 GATE    ≥ 4.5: foreground on background and card; muted-foreground on background AND muted;
                 every *-foreground on its fill; brand-11 on background
          ≥ 3  : ring on background and card; status-9 used as an icon
          report only: input border (3:1 is needed only when the border is the control's only cue)
          a failing repo-owned value → proposal in the PR (B-3), never auto-applied
```

Checked on five seeds (indigo, emerald, amber, rose, slate ink) in light and dark: every gated pair passed after
two fixes now baked in (solve step 11 against step 3, not 2; ring from brand-9+, not brand-8).

---

## Adapting a partial system

The same five steps for every category: **detect → keep → fill → snap → propose.**

| Category | Keep | Fill from | Snap |
|---|---|---|---|
| Colour | every existing token | the most-used colour → algorithm; missing `.dark` → same seeds with `L_DARK` | off-system literals to the nearest token if OKLCH ΔE < 0.02, else list as "unclassified" |
| Tailwind palette in use (`indigo-600` everywhere) | the palette | map roles to its steps (1:50, 3:100, 6:200, 7:300, 9:600, 10:700, 11:700, 12:900); don't generate a new scale | |
| Type | families, weights, any `--text-*` set | missing line-height pairs | 13 / 15 / 17px to the nearest step (ties go smaller) |
| Spacing | a 4px or 8px base → Tailwind default | a different base (5/10/20) → custom `--spacing`, documented | `p-[13px]` to the nearest allowed step |
| Radius | existing scale | `--radius` = most common card radius (or button radius ÷ 0.8) | |
| Shadow | the one shadow in use → `--elevation-2` | levels 1, 3, 4 by scaling offset and blur ×0.5, ×2, ×4 | |
| z-index | existing variables | the base scale for missing layers | stray numbers to the nearest layer |
| Motion | existing tokens (indexed by role) | census clusters → tokens **with the repo's values** if within the rules (180ms dropdowns stay 180) | values outside the rules are recorded as debt, not changed |
| Icons | one consistent library (Heroicons, Phosphor…) | size and label rules | two libraries → propose the one with more usages |

### B-6 · Only add a token the repo will use · `warn`
- **Rule:** A category gets tokens when the repo has usages to anchor them, or a base rule needs them (z-index,
  focus ring, reduced motion). Don't ship a 12-step secondary scale nobody asked for.
- **Why:** Unused tokens are noise in the index and in every review prompt.

---

## Consolidating ad-hoc components into `components/ui`

Goal: one canonical component per role, reached in small PRs. Never a big-bang rewrite.

### B-7 · Inventory and group by role · `warn`
- **Rule:** List every component file and raw interactive element; group by role. A file is a likely duplicate of
  role R when two or more hold: name matches the role (`*Btn*`, `*Modal*`); same root element or primitive; similar
  props (`variant`, `size`, `disabled`, `loading`); similar class sets (Jaccard > ~0.6). The model confirms "same
  intent?" Similar-looking things with different intent stay separate.
- **Why:** You can only consolidate what you have found.

### B-8 · Pick the canonical component and fold differences into cva variants · `warn`
- **Rule:** Prefer, in order: a kit / shadcn primitive already in the repo → the most-used local version → a fresh
  shadcn primitive. Real differences become cva `variant` / `size` values; one-off differences stay as `className`
  at the call site. Add every required state (`30-review` › States). Only extract what repeats 3+ times with the
  same intent.
- **Why:** Premature abstraction is worse than duplication (Impeccable, Emil agree).

```tsx
// components/ui/button.tsx — PrimaryBtn, DangerButton and .btn-sm folded into one cva
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium transition-[color,background-color,transform] duration-(--duration-press) ease-out-strong active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: { default: "bg-primary text-primary-foreground hover:bg-primary/90",
                 destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
                 outline: "border border-input bg-background hover:bg-accent",
                 ghost: "hover:bg-accent", link: "text-primary underline-offset-4 hover:underline" },
      size: { sm: "h-8 px-3", default: "h-9 px-4", lg: "h-10 px-6", icon: "size-9" },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);
// + `loading` prop: keeps width, shows a spinner, sets aria-busy and disabled; type="button" by default
```

### B-9 · Migrate in small PRs, with a map · `block`
- **Rule:** Write the old → new map in DESIGN.md › Components (`PrimaryBtn` → `<Button>`, `DangerButton` →
  `<Button variant="destructive">`, `.btn-sm` → `<Button size="sm">`). Then: PR 1 adds the canonical component and
  examples, no call sites (B-2). PR 2..n migrate one role or one feature folder each, by codemod where mechanical;
  anything that doesn't map cleanly gets `// TODO(design-system)` and is listed, not guessed. Old components become
  `@deprecated` thin wrappers. The last PR deletes the wrappers and adds a lint guard (`no-restricted-imports`, or
  a `shadcn/no-restyle` contract for the new component, `80-lint`).
- **Why:** Each PR is reviewable and revertable; untouched code keeps working; the map also drives the reviewer
  (`CMP-4`).
- **Check:** Each migration PR passes typecheck and tests and has before/after screenshots of affected routes.
  Visual change is allowed only where it fixes a bug (a missing focus ring).
