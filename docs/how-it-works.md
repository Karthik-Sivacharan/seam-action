# How it works

A review is mostly measurement, with the model reserved for judgement.

1. **Index the system.** Seam reads your token CSS (`:root`, `.dark`, Tailwind `@theme`), `tailwind.config`, `components.json`, your UI components and their variants (cva), `DESIGN.md`, and your lint setup. A committed `.seam/design-index.json` is used as is.
2. **Measure the diff.** For every introduced line it computes facts: the nearest token for each raw value (colours by ΔE in OKLab, spacing, radius, type and motion by distance to your scale), new components or raw elements that match an existing component, contrast pairs, hand-rolled widgets, values the PR only copied from code already on the base branch, and Migration deadlines from `DESIGN.md`. With `lint: true` it also runs your linter on the changed files.
3. **Review.** Claude reads the diff, the facts, your `DESIGN.md` and the Seam rulebook, and opens the changed files and any component it cites. It has read-only tools (Read, Glob, Grep) and no shell.
4. **Clean up.** Findings with one root cause are merged into one. Copied debt becomes a single grouped note instead of many complaints. Nit-class findings never hold a merge. At most 7 findings are kept (at most 2 suggestions); the rest go under "Also noticed". The verdict comes from the severities.
5. **Report.** One PR comment, the job summary, and JSON and Markdown outputs.

## What it checks

| Family | Examples |
| --- | --- |
| **Tokens** (`TOK`) | Raw hex next to an existing token, near-duplicate colours, spacing and radius off the scale, arbitrary values |
| **Components** (`CMP`) | A raw `<button>` or hand-rolled modal that re-implements a system component, a variant that should exist, `className` overriding a component's look |
| **States** (`ST`) | Missing hover, focus-visible, active, disabled, loading, empty and error states |
| **Accessibility** (`A11Y`) | Contrast below AA, unlabeled icon buttons, small hit targets, focus that disappears |
| **Motion** (`MO`) | Durations and easings off your scale, animating layout properties, no reduced-motion fallback |
| **Layout** (`LAY`) | Layout shift, breaking at real widths or with real data, overlays clipped by their container, mobile viewport edges |
| **Copy** (`CPY`) | Labels that don't say what happens, errors that don't help, hand-built plurals and dates, terms that differ from `DESIGN.md` |
| **Lint** (`LNT`) | Your own design-rule violations, new disable comments, tokens declared outside the system |
| **Evolve** (`EV`) | Components worth adding to the system, and reviews of PRs that change the system itself |

Each finding cites its rule ID, so you can look it up, or change it for your repo in `DESIGN.md` (see the FAQ).

## Changes to the design system itself

When a PR touches token CSS, `tailwind.config`, `components.json`, a `ui/` component or `DESIGN.md`, Seam labels it a design-system change. It classifies it (breaking, changed, additive, docs), counts the existing usages on the base branch, and asks for a Migration row when something is renamed or removed.
