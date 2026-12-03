# Seam v2 rulebook: the auto design engineer

A short, opinionated rulebook that a Claude agent follows to find a repo's design system, write it down (or create
one), review every PR against it, and grow it. The model is the reviewer; these files are its guidance. Code only
measures facts (file discovery, token parsing, usage counts, contrast maths).

Sources: Emil Kowalski's published skills (`emil-design-eng`, `review-animations`), Impeccable 4.7, shadcn/ui,
Tailwind v4, WCAG 2.2, and v1's precision round. Full list with links and credits: `SOURCES.md`. Research
notes: `../research/`.

## The steps

```
              ┌───────────── once per repo, and when a design file changes ─────────────┐
              │                                                                          │
  repo ──▶  1 DETECT  (10-detect)                                                        │
              │  maturity: none · partial · mature   + status per category + surfaces    │
              │                                                                          │
              ├── partial / mature ──▶ 2a DOCUMENT what exists                          │
              │                          DESIGN.md + design-index.json                   │
              │                                                                          │
              └── none / gaps ───────▶ 2b BOOTSTRAP the base (20-bootstrap, ../base/)   │
                                         tokens + DESIGN.md + index + consolidation plan  │
                                         → one proposal PR, no call sites changed         │
              └──────────────────────────────────────────────────────────────────────────┘

  every PR ─▶ 3 REVIEW  (00-principles, 30-review, 50-overrides)
                 diff + DESIGN.md + index → one comment: verdict, ≤ 7 findings, Before/After/Why
                 │
                 └─ something the system lacks? ─▶ 4 EVOLVE (40-evolve)
                                                     reuse → variant → composition → new component
                                                     separate PR · all states · DESIGN.md + index · owner approves
                                                     → change set in .seam/evolve/<name>/

  while coding ─▶ BUILD (60-build): look up components and tokens → reuse → variant → new → self-check
                  (the AGENTS.md / CLAUDE.md section onboarding writes is its short form)
                  from a screenshot of another product (65-reference): its structure, this system's values

  throughout ──▶ LINT (80-lint): DESIGN.md rules a linter can check are enforced by the repo's linter
                 (@shadcn/lint and the repo's own rules), tagged [lint: …] in DESIGN.md; everything else
                 is [judgement]. Detect measures it, onboarding proposes it, build runs it, review groups it.
```

## Files

| File | What it decides | Rules |
|---|---|---|
| `00-principles.md` | What gets posted: introduced-only, cite the system, caps, surfaces, what never to flag | P-1…P-13 |
| `10-detect.md` | Maturity none / partial / mature, signals, procedure | D-1…D-5 |
| `20-bootstrap.md` | The base system, the accessible-colour algorithm, adapting partial systems, consolidating components | B-1…B-9 |
| `30-review.md` | The per-PR checklist, the comment format, Emil-vs-Impeccable decisions | TOK, CMP, ST, A11Y, MO, LAY, CPY, CRAFT |
| `40-evolve.md` | New vs variant vs composition, the component package, docs, owner approval | EV-1…EV-8 |
| `50-overrides.md` | How DESIGN.md changes the rules, and what it can't change | OV-1…OV-7 |
| `60-build.md` | For coding agents writing UI: look up, reuse → variant → new, tokens, states, self-check | BLD-1…BLD-5 |
| `65-reference.md` | Building from a screenshot of another product: what to take (structure) and not (values), map by role, translation table, when to ask | REF-1…REF-7 |
| `70-verify.md` | Optional, with a browser tool: what to check on the rendered UI (shift, scrim, theme flash, focus, targets, reduced motion) | VF-1…VF-4 |
| `80-lint.md` | Deterministic enforcement: measure the repo's lint, tag DESIGN.md rules lint or judgement, propose `@shadcn/lint` (never impose), one grouped finding for lint results, what lint lets through, running repo code | LNT-1…LNT-10 |
| `../templates/DESIGN.md` | The DESIGN.md template (Stitch-compatible) | |
| `../templates/design-index.schema.json` | Schema for the generated index | |
| `../base/globals.css`, `../base/DESIGN.md` | The base design system as real files | |

**Severity:** `block` (fix before merge; in other steps: a hard rule), `warn` (fix in this PR; the default),
`suggest` (worth knowing, only if there is room). Full definitions in `00-principles`.

**What the agent loads:** detect and bootstrap load `10`, `20`, `80` and `../base/`. Review loads `00`, `30`, `50`, the
repo's DESIGN.md and index, and `80` when there are lint facts. Evolve loads `40` (and `30` › States) when review
finds something new. Build loads `60`, the repo's DESIGN.md and index, `30` › States, and `80` › LNT-8 when the
repo enforces design rules with lint; with a reference image (a screenshot or mock of another product), also `65`.

## Beginner glossary

- **Design system.** The shared decisions (colours, type sizes, spacing, components and their rules) that make every
  screen look and behave like the same product.
- **Design token.** A named design decision, such as `--primary` = "the colour of the main button". Code uses the
  name, so changing the value in one place changes it everywhere.
- **Primitive vs semantic token.** A primitive names a value (`--blue-600`); a semantic token names a job
  (`--primary`, `--muted-foreground`) and points at a primitive. Components use semantic tokens, which is what
  makes dark mode and rebrands cheap.
- **`-foreground` pair.** shadcn's convention: every fill (`--primary`) has a text colour meant to sit on it
  (`--primary-foreground`), so contrast can be checked pair by pair.
- **OKLCH.** A way to write colours as Lightness, Chroma (colourfulness) and Hue, where equal steps *look* equal.
  Good for generating scales.
- **Contrast ratio.** How different two colours are in brightness, from 1:1 to 21:1. WCAG AA asks 4.5:1 for normal
  text and 3:1 for large text, icons, control borders and focus rings.
- **WCAG.** The web accessibility guidelines. "AA" is the level most laws point to.
- **Tailwind `@theme`.** Where Tailwind v4 reads tokens; `--color-primary` there creates the `bg-primary` class.
- **shadcn/ui.** Components copied into your repo (`components/ui/button.tsx`) so you own them; built on Radix or
  Base UI for keyboard and screen-reader behaviour.
- **cva variants.** `class-variance-authority`: one place that lists a component's allowed looks
  (`variant: default | outline | ghost`) and sizes, so "is this a new variant?" is a diff against one object.
- **Headless library.** Components with behaviour but no styling (Radix, Base UI, React Aria). Use them for dialogs,
  menus and comboboxes instead of building focus handling yourself.
- **States.** The looks a component can have: hover, focus-visible (keyboard focus), active (pressed), disabled,
  loading, empty, error. A data view always needs loading, empty and error.
- **Surface.** What kind of screen a file is: *product* (the app people work in), *marketing* (pages that persuade),
  *other* (tests, emails). Some rules only apply to product.
- **Introduced finding.** A problem the PR created, on a line it added or changed. Seam only comments on these.
- **Maturity.** How far a repo's system has come: *none*, *partial* (exists but leaky), *mature* (used everywhere,
  documented, enforced).
- **DESIGN.md.** The repo's design contract, written for people and agents: what each token and component is for,
  the rules, the overrides. Uses Google Stitch's format so other tools can read it.
- **design-index.json.** The machine-readable facts behind DESIGN.md (tokens, components, variants, paths),
  generated from code and never edited by hand.
- **Easing.** How motion speeds up and slows down. *Ease-out* (fast start, gentle stop) for things appearing;
  *ease-in-out* for things moving on screen; never *ease-in* for UI.
- **Reduced motion.** An OS setting (`prefers-reduced-motion`) for people who get dizzy from movement. Seam's rule:
  remove the movement, keep short fades.
- **Spring.** Motion driven by physics instead of a fixed duration. Good for drags because it keeps its speed when
  redirected.
- **z-index.** Which layer sits on top. A fixed, named scale (sticky, modal, popover, toast, tooltip) replaces
  `z-[9999]`.
- **Variant vs composition vs new component.** Same thing, different look → variant. Existing pieces arranged
  together → composition. New behaviour → new component.
- **Override.** A row in DESIGN.md that turns a rulebook rule off or changes it for this repo, with a reason and an
  owner. The accessibility floor can't be turned off.
- **Linter.** A program (ESLint, Oxlint, Biome) that checks code against rules without running the app. A *design*
  lint rule checks a design-system rule (`shadcn/no-raw-colors`: no palette colours). Lint is exact and cheap;
  it can't judge whether a new component should exist, so Seam splits rules into `[lint: …]` and `[judgement]`.
- **Ratchet.** Adopting lint on old code: rules start as warnings, `--max-warnings N` stops the count from growing,
  N goes down as warnings are fixed, and a rule becomes an error at 0.
