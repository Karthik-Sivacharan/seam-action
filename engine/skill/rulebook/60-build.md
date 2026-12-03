# 60 · Build: write UI that already follows the system

Review catches drift after the fact. BUILD is the same knowledge used **before and while** a coding agent writes
UI, so the review has nothing to say. It reads the repo's DESIGN.md and design-index.json, decides reuse → variant
→ new (the same order as EV-1), and runs a self-check before it calls the work done. The "Seam design system"
section that onboarding writes into AGENTS.md / CLAUDE.md is the short form of this file.

## Procedure

1. **Look up.** Read DESIGN.md › Components, Patterns, Do's and Don'ts. For each piece of UI the task needs, run
   `find.mjs <repo> component <role>` (button, input, dialog, card, table, empty-state, …). For each value you are
   about to write, run `find.mjs <repo> token <value>`. No index yet? `index.mjs <repo>` first. Building from a
   screenshot or mock of another product follows `65-reference` too: list the reference's pieces before step 2, map
   each value by role, never by measuring the image (REF-2), and put its translation table next to the step 2
   decisions.
2. **Decide** per piece (BLD-1), stop at the first yes. Say the decision in one line in your plan or PR body
   ("Reuse `<Button variant="secondary">`", "Variant: `Badge tone=info`", "New: `<Combobox>`, no existing role").
3. **Build** with tokens only (BLD-2) and every state the piece needs (BLD-3).
4. **Self-check** (BLD-4) on every file you touched: the repo's lint when it enforces design rules
   (`lint-facts.mjs check <repo> <files…>`, `80-lint` › LNT-8), then `find.mjs <repo> check <files…>`, then the list
   below by hand.
5. **Record** a variant or a new component in DESIGN.md and the index in the same change (BLD-5). If the task is
   someone else's feature and the new component is general, finish the feature with what exists and hand the
   component to EVOLVE (`40-evolve`) as its own proposal instead of growing the system inside the feature.

---

### BLD-1 · Reuse, then variant, then new · `block`
- **Rule:**
  1. **Reuse** the system component: props for behaviour, `className` for layout only (margin, width, grid
     placement), `asChild` / a render prop for a different element (`<Button asChild><Link/></Button>`).
  2. **Variant**: same element, behaviour and semantics, different look or size → add a value to the component's
     variant map (`cva` `variant` / `size`, or the repo's API). Only when 2+ call sites need it; a one-off stays a
     `className` at the call site. A new variant **axis** is a system change (EV-5): ask.
  3. **New component**: new behaviour, ARIA role, keyboard model or DOM root. Lives in the ui path (or
     `components/<feature>/` for a composition of existing pieces), on the headless library where one exists.
- **Why:** Most "new components" are a variant or a composition. Each re-implementation is a future migration.
- **Check:** `find.mjs component` returns a system component for the role → you are in step 1 or 2, not 3.

### BLD-2 · Tokens, never raw values · `block`
- **Rule:** Colour, spacing, radius, font size, shadow, z-index, duration and easing come from the repo's tokens
  (the tokens file DESIGN.md names), through the classes that resolve to them (`bg-primary`,
  `text-muted-foreground`, `rounded-md`, `duration-(--duration-base)`). No hex / rgb / oklch literals, no palette
  classes (`bg-blue-500`) when semantic tokens exist, no arbitrary values (`p-[13px]`, `z-[9999]`).
- **Why:** A raw value is invisible to dark mode, rebrands and the index.
- **Check:** `find.mjs token` gives the nearest token. Off-scale by a pixel → use the step. Nothing close → the value
  needs a token: propose it (EV-8) rather than inlining it. A repo with no tokens yet: use the onboarding proposal's
  tokens file, or keep raw values to the ones the repo already repeats and say so.

### BLD-3 · Every state the piece needs · `warn`
- **Rule:** The `30-review` › States table is the checklist. Every interactive element: hover, focus-visible
  (visible ring, `focus-visible:` not `focus:`), active, disabled. Buttons that submit: loading that keeps width and
  blocks double submit. Inputs: label, invalid with `aria-invalid` and a message. Anything fed by a request or a
  list: loading (skeleton shaped like the result), empty with a next step, no-results when filtered, error with
  retry. Dialogs: on the repo's dialog primitive, focus trap and return, Esc, title.
- **Why:** These are the states that ship. Hover without focus is the most common miss.

### BLD-4 · Self-check before you finish · `warn`
- **Rule:** Before saying "done", confirm each line; fix or say why not:
  - [ ] Lint (when `index › lint.enforcement` is present): the repo's lint on the touched files has no design-rule
        error, and you added no disable comment, `allow` entry or contract to get there (LNT-8).
  - [ ] Each new piece names its BLD-1 decision; no raw `<button>` / `<input>` / `<dialog>` where a system
        component covers the role (`check` lists them).
  - [ ] No raw colour, off-scale size or literal duration in the diff (`check` lists them with the token to use).
  - [ ] Interactive elements: hover, focus-visible, active, disabled; icon-only controls have an accessible name.
  - [ ] Data views: loading, empty, error (and no-results if filtered); submit buttons: pending state.
  - [ ] Contrast: new colour pairs are token pairs that pass (`contrast.mjs pairs`), not new combinations.
  - [ ] Motion: tokens for duration and easing, `prefers-reduced-motion` respected (`30-review` › MO).
  - [ ] New variant or component: DESIGN.md › Components entry + Changelog line, index regenerated (`index.mjs`).
  - [ ] Copy: verb + object on actions, errors say what failed and how to recover (`30-review` › CPY).
- **Why:** The reviewer will check the same list; catching it here is cheaper. Lint first, because its errors name
  the fix; `find.mjs check` covers what lint can't see (states, tokens in plain CSS, repos without such rules).

### BLD-5 · System changes travel with docs · `warn`
- **Rule:** A new variant or component updates DESIGN.md › Components (path, purpose, variants, states, "use instead
  of", status `experimental`) and the Changelog, and the index is regenerated, never hand-edited (EV-4). A new
  token, variant axis or changed token value is a system change that needs the owner (EV-5): note it in the PR
  body, don't slip it in.
- **Why:** An undocumented component is invisible to the next agent, who will build it again.
