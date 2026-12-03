# 40 · Evolve: grow the system on purpose

A design system that never changes gets bypassed. EVOLVE runs when a review finds something the system doesn't
cover yet, or when a PR changes the system itself. The output is a **proposal**, never a change to the author's PR
without their say.

## When it triggers

| Seen in a PR | EVOLVE action |
|---|---|
| A new component whose role matches nothing in the index, used (or clearly about to be used) in 2+ places | Run the decision (EV-1); if "new component", propose it (EV-2) |
| A hand-rolled composite widget with its own keyboard / ARIA model (data table with sort / filter / select / paginate, stepper, date picker, combobox, tabs, dropdown menu, radio-grid or segmented option picker) whose kind is absent from DESIGN.md › Components | Propose the reusable component **at first use** (EV-2: name, path, variants, states, parts, the call site it replaces). Fold the widget's line-level gaps into the proposal's states; post separate findings only for `block`s. If the system has it, the decision is reuse |
| The same composition (Card + Avatar + Button) appearing for the 3rd time across features | Propose a shared pattern or composition |
| A new file in `ui/` | Check the component package (EV-2); missing parts become a `warn` list |
| A new variant | Check it is used more than once; a one-off is `className` at the call site |
| A new, changed or removed token, or a removed component | System change (EV-5, EV-9) |
| DESIGN.md names something that no longer exists, or the index has things DESIGN.md never mentions | One `suggest` note (EV-6) |

---

### EV-1 · Decide: reuse, variant, composition or new component · `block`
- **Rule:** Ask in order, stop at the first yes.
  1. **Reuse.** Can an existing component do it with props, `className` for layout, or `asChild` for a different
     element? → use it.
  2. **Variant.** Same element, same behaviour and semantics, different looks or size? → add a value to the cva
     `variant` / `size` map. If the new axis would be used in one place, use `className` instead.
  3. **Composition.** Existing pieces arranged together? → a component in `components/<feature>/`, not in `ui/`.
     Promote to a shared pattern at 3+ uses.
  4. **New component.** New behaviour, ARIA role, keyboard model or DOM root (combobox vs select, data table vs
     table)? → a new `ui/` component, on the headless library where one exists.
- **Why:** Most "new components" are a variant or a composition. Same behaviour + same semantics → variant;
  arranged parts → composition; new behaviour → new component.
- **Check:** Smells that the choice is wrong: boolean-prop soup (`primary large rounded`), a variant that changes
  behaviour, a prop that takes config for sub-parts (`header={{ title }}` → compound `Card.Header`), more than ~4
  variant axes or ~8 values on one axis (it is two components).

### EV-2 · A system component ships as a complete package · `warn`
- **Rule:** A new `ui/` component (or one promoted into `ui/`) comes with:
  - cva (or the repo's variant API) `variant` / `size` with `defaultVariants`; `className` passthrough via `cn()`;
    `asChild` or a render prop where it wraps an element; forwarded ref; spread props; `type="button"` on buttons.
  - Every required state for its type (`30-review` › States table), including **loading, empty, error, disabled**
    where they apply, and focus-visible.
  - Tokens only: no raw colours, off-scale sizes or literal durations.
  - Examples: a `*.stories.tsx` if Storybook exists, else an examples file or the catalog route, showing every
    variant and every state.
  - Tests if the repo tests `ui/` (keyboard, ARIA, states).
  - A DESIGN.md › Components entry and an updated `design-index.json` (EV-4).
- **Why:** A component without its states is a one-off with a nicer path.
- **Check:** List the missing parts in the proposal; don't block the author's PR on them.

```tsx
// Skeleton of a proposed component: variants + states in one place
const emptyStateVariants = cva("flex flex-col items-center gap-3 text-center", {
  variants: { size: { sm: "py-8", default: "py-16" } },
  defaultVariants: { size: "default" },
});
type EmptyStateProps = VariantProps<typeof emptyStateVariants> & {
  kind?: "first-use" | "no-results" | "error" | "no-permission";
  title: string; description?: string; action?: React.ReactNode; className?: string;
};
```

### EV-3 · Propose in a separate PR, small · `block`
- **Rule:** The proposal is a separate PR (or a suggested-change comment, if the repo prefers) titled "Design
  system: add `<Name>`". The PR body says which EV-1 step decided it and why reuse / variant / composition didn't
  fit, shows screenshots of every state, and lists the call sites it replaces. The author's PR is not blocked on it.
- **Change set:** The proposal is concrete, not a description. `run.mjs evolve` writes it to
  `.seam/evolve/<name>/`, built against the base branch, never the reviewed PR:
  - `files/<path>`: the new component file (or the existing one with the variant added), with every state (EV-2);
  - `files/DESIGN.md`: DESIGN.md with the Components entry and a Changelog line (EV-4);
  - `index-entry.json`: the component's entry from the index regenerated with the change applied (EV-4);
  - `changes.patch` (applies with `git apply` on the base), `PR.md` (title + body as above), `evolve.json` (data,
    deterministic state check, cost).
- **Why:** The author shipped a feature; growing the system is a separate, reviewable decision.

### EV-4 · Code first, docs in the same change · `warn`
- **Rule:** Every system change updates, in the same PR:
  - **DESIGN.md › Components** entry: name, path, purpose ("use when / don't use when"), variants, states, "use
    instead of", status `experimental`.
  - **DESIGN.md › Patterns** if a pattern changed; **Changelog** line: `2026-10-18 · added <EmptyState> (#123)`.
  - **design-index.json**, regenerated from code, never hand-edited. CI can check it is current (regenerate and
    fail on a diff, like a lockfile).
- **Why:** Hand-copied values drift. The index carries values; DESIGN.md carries intent.

### EV-5 · System changes need the owner's approval · `block`
- **Rule:** Changing a semantic token's value, removing a token or component, adding a new variant axis, changing a
  base rule, or editing DESIGN.md › Overrides is a *design-system change*. Label the PR, name it at the top of the
  review, and require approval from the owner listed in DESIGN.md front matter (`seam.owners`; else CODEOWNERS for
  the design files; else ask). Never auto-approve.
- **Why:** One token change restyles every screen.
- **Check:** The review says "Design-system change: `--primary` light 0.205 → 0.25. Needs approval from @owner."
  plus the contrast results for every pair the token is in.

### EV-6 · Flag drift once, fix it when touched · `suggest`
- **Rule:** DESIGN.md referencing a missing token or component (a broken ref), or the index holding components
  DESIGN.md never documents, gets one low-severity note per review at most. Fix it only when the PR touches that
  area.
- **Why:** Bring touched screens up to the standard; leave old screens alone (Temps' rule).

### EV-7 · Status lifecycle · `warn`
- **Rule:** `experimental` → `ready` once an owner approves and it has 2+ real usages. `ready` → `deprecated` with a
  named replacement in `replaces` (and a `@deprecated` JSDoc tag); deleted when usages reach zero.
- **Why:** Primer's lifecycle, kept small; reviewers point to `deprecated` items with CMP-4.

### EV-8 · New tokens fit a tier and a role · `warn`
- **Rule:** A new token is semantic (named for its role, `--surface-raised`) unless it is a primitive scale step.
  It has light and dark values, a `-foreground` pair if it is a fill, and passes the contrast gate
  (`20-bootstrap` › Colour algorithm step 7). Components use semantic tokens; component tokens (`--sidebar-*`) only
  when a component truly needs values different from the global roles.
- **Why:** Role names survive rebrands; value names (`--gray-500-text`) don't.

### EV-9 · Review a system change as a system change · `block` when breaking without a migration, else `warn`
- **Rule:** When diff-facts reports `systemChange` (label `design-system-change`: token files, Tailwind theme,
  `components.json`, a shared component in the ui / shared dirs, or DESIGN.md), open the review with one line naming
  it, its classification and its blast radius, then check:
  1. **DESIGN.md updated** in the same PR (EV-4): Components entry for a changed variant / state, Changelog line.
  2. **States and variants preserved:** every state and variant on base still exists at head (`statesRemoved`,
     `variantsRemoved`, `axesRemoved`). A lost `focus-visible` or `disabled` is an A11Y / ST finding on the
     component file.
  3. **Breaking changes have a Migration entry:** a removed or renamed token, or a removed component, export,
     variant or prop (`missingMigration`), needs a DESIGN.md › Migration row old → new with an Until date, or the
     call sites migrated in this PR (`remainingAtHead` = 0). Breaking with neither → `block`. Enforcement uses the
     table on base; a row this PR adds counts (`migrationDeclaredInPr`) but the review says so for a human to check.
  4. **Blast radius:** name the number of affected usages and files. A changed semantic token value lists the
     contrast pairs it is in (EV-5). Large radius (≥ 20 usages or ≥ 5 files) → ask for screenshots of the
     affected routes in Questions.
  5. **Owner approval** (EV-5) for anything other than `additive` or `docs`.
- **Why:** A token or primitive change restyles every screen that uses it; the diff alone shows one file.
- **Check:** "Design-system change (breaking): `Button` variant `ghost-link` removed, 3 call sites in 2 files;
  DESIGN.md not updated; no Migration row. Needs approval from @owner."
