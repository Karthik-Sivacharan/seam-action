# 30 · Review: check each PR against the system

Inputs: the diff (with base versions of changed files), DESIGN.md, `design-index.json`, this rulebook. Apply
`00-principles` (introduced-only, caps, surfaces) and DESIGN.md › Overrides (`50-overrides`) first.

## Procedure

1. **Scope.** List changed UI files; tag each `product` / `marketing` / `other` (P-7). Skip `other` for style.
1b. **Lint.** If the prompt has a `<lint>` block (`80-lint`): its design-rule violations on introduced lines are one
   grouped `LNT-6` finding (LNT-6), never re-derived as TOK / CMP / A11Y findings; review the disable comments,
   new tokens and lint-config changes it lists (LNT-7). No block, or "lint: not run": review every rule yourself.
2. **Index diff.** If a design source changed (global CSS, theme, `ui/`), regenerate the index on head and diff it
   against base: new / changed / removed tokens, components, variants. These feed `TOK-6` and `40-evolve`.
3. **Read the new UI as a user would.** What does this screen or component do, which states can it be in, what
   happens with real data (0, 1, 1,000 items; a 60-character name; an error)?
4. **Walk the checklist** below, top to bottom. Each rule: *Rule · Why · Check · severity*. *product* = skipped on
   marketing files.
5. **Filter.** Drop anything not introduced (P-1), without a system reference (P-2), without a fix (P-3), or not
   confident (P-4 → Questions). Apply the caps (P-5).
6. **Write the comment** (format at the end). If an EVOLVE case came up, add it as a proposal (`40-evolve`).

---

## Tokens (`TOK`)

**TOK-1 · Raw colour where a colour token exists** · `warn` · *product*
- Why: hard-coded colours break dark mode and theming, and drift.
- Check: hex / `rgb(` / `hsl(` / `oklch(` literals, arbitrary `bg-[#…]`, inline `style={{ color }}` on new lines.
  Name the nearest token by role and value. Skip: translucent black/white scrims, SVG illustrations and logos,
  chart series colours when `--chart-*` doesn't fit, files under `other`.
- Facts: the review's *Facts › Nearest tokens* gives each raw colour's nearest token, its OKLab ΔE and a verdict.
  `exact` and `near-duplicate` mean the value is (almost) a token written raw: name that token in the fix.
  `off-palette` means nothing is close: check the role (a new colour may be an `EV` proposal, not a swap). With
  no colour tokens yet, the lookup uses provisional tokens (the base's brand and recurring colours) and the fix
  names the repo's existing value. A verdict is a measurement, not a finding.

**TOK-2 · Palette class instead of the semantic role** · `suggest` (`warn` if DESIGN.md marks it MUST) · *product*
- Why: `bg-blue-600` survives a rebrand; `bg-primary` changes with it.
- Check: Tailwind palette classes (`bg-gray-100`, `text-zinc-500`, `border-slate-200`) where a semantic token covers
  the same role (`bg-muted`, `text-muted-foreground`, `border-border`). Name the token.

**TOK-3 · Off-scale value where a scale exists** · `suggest` (`warn` when mature) · *product*
- Why: a 13px gap or a 7px radius is how a product starts to feel slightly off.
- Check: arbitrary `p-[13px]`, `gap-[10px]`, `text-[13px]`, `rounded-[7px]`, `w-[317px]` for spacing, size or
  radius kinds the repo has a scale for. Suggest the nearest step. Layout widths for one-off media are fine.
  *Facts › Nearest tokens* gives the step and its px distance (`exact` = the raw value equals a step: use the class).

**TOK-4 · Manual `dark:` colour overrides** · `suggest` · *product*
- Why: dark mode belongs in the semantic tokens; `dark:bg-zinc-900` on one card drifts from the rest.
- Check: new `dark:` colour utilities in a repo whose tokens already have `.dark` values.

**TOK-5 · z-index outside the scale** · `warn`
- Why: `z-[9999]` starts a stacking war; the next overlay needs 99999.
- Check: `z-[n]`, `z-index: n` not from the scale (base: `--z-*`). Name the layer (`z-(--z-popover)`). shadcn's `z-50`
  equals `--z-modal` and is fine.

**TOK-6 · Token added or changed without need** · `warn`
- Why: a second token with the same value and role splits the system; changing a semantic token changes every
  screen.
- Check: from the index diff. A new token duplicating an existing value + role → "reuse `--x`". A changed or removed
  semantic token → label the PR *design-system change* and ask for owner approval (`EV-5`).

## Components (`CMP`)

**CMP-1 · Reinvented primitive** · `warn` (`suggest` at maturity none)
- Why: a sixth button handles focus, loading and disabled its own way, or not at all.
- Check: a new raw `<button>`, `<input>`, `<select>`, `<textarea>`, or a new component whose role matches an indexed
  component. Name it with the exact mapping: "`<Button variant="outline" size="sm">` from
  `@/components/ui/button`".
- Facts: *Facts › Component matches* scores each new component or raw element against the index (role, native
  element, class Jaccard against the best variant, props) and guesses the variant. Read both files before using
  it; a match that only shares the role may still be a genuinely new component (`40-evolve`).

**CMP-2 · Hand-rolled overlay or complex widget** · `warn`
- Why: dialogs, dropdowns, comboboxes, toasts and tooltips need focus trap, Esc, ARIA and collision handling that
  the headless library already solves.
- Check: `fixed inset-0` + backdrop with manual focus code; a `div`-based menu or listbox; a new toast system when
  Sonner or the repo's toast exists. Point to the repo's component, or to its headless library.

**CMP-3 · Restyling a system component with `className`** · `warn` if it recreates an existing variant, else
`suggest`
- Why: `className` is for layout; looks belong in variants, or every Button is slightly different.
- Check: colour, type, radius or shadow classes passed to a system component (`<Button className="bg-red-600">` →
  `variant="destructive"`). Margin, width, grid placement and `flex-1` are fine.

**CMP-4 · Deprecated component or old path** · `warn`
- Why: the migration map (`B-9`) only finishes if new code stops adding old usages.
- Check: imports of anything DESIGN.md or the index marks `deprecated`, or listed in a component's `replaces`. Name
  the replacement.
- Migration: rows in DESIGN.md › Migration are matched by the runner (*migration* block): a new use of an `active`
  old item is `warn` until its Until date and `block` after it; `done` rows always `block`; `planned` rows are not
  flagged. The runner adds these findings itself (rule ID `DESIGN.md › Migration`), so don't repeat them. Old uses
  the PR leaves in place are never flagged; old → new migrations get a one-line thank-you, not a finding.

**CMP-5 · Feature logic inside `ui/`, or a primitive forked into a feature** · `suggest`
- Why: `ui/` stays generic so everyone can reuse it; a forked copy stops getting fixes.
- Check: API calls, feature-specific props or copy added to a `ui/` file; a `ui/` file copied into a feature folder.
  Compose outside `ui/` instead.

## States (`ST`)

Required states by component type (also the EVOLVE checklist). Base for every interactive element: **default,
hover (pointer devices), focus-visible, active, disabled**.

| Type | Also required |
|---|---|
| Button | loading (keeps width, `aria-busy`, blocks double submit), icon-only with a name, `type="button"` default |
| Input / Textarea / Select | label, invalid (`aria-invalid` + message via `aria-describedby`), helper text, read-only; select: empty options, loading options |
| Checkbox / Radio / Switch | checked, unchecked, indeterminate (checkbox), invalid; label toggles the control |
| Dialog / Sheet / Drawer | focus trapped and returned, Esc, scroll lock, long-content scroll, submitting, error inside, title (visible or hidden) |
| Popover / Menu / Tooltip | keyboard open/close, flip at edges, tooltip on focus too; tooltips hold nothing interactive or essential |
| Table / List / Grid / Widget | loading (skeleton shaped like the result), empty, no-results-for-filter (different from empty), error with retry; long text; numeric columns `tabular-nums` |
| Toast / Alert | info, success, warning, error; action; pause on hover and when the tab is hidden; errors needing action don't auto-dismiss |
| Form | submitting (disabled while pending), field errors inline, form-level error, success |
| Avatar / Image | loading, fallback (initials), broken image, alt text |

**ST-1 · Data view without loading, empty and error** · `warn`
- Why: these are the states that actually ship; a blank screen on failure looks like data loss.
- Check: a new list, table, card grid or widget fed by a request with no branch for `isLoading`, `error` and
  `length === 0`. Name the repo's pattern (`DESIGN.md › Patterns › collection-states`) and components (`Skeleton`,
  `EmptyState`).

**ST-2 · Empty shown for a failed or loading request** · `warn`
- Why: "No projects yet" after a 500 tells the user their data is gone.
- Check: an empty branch reachable while `error` is set or before data arrives.

**ST-3 · Submit without a pending state** · `warn`
- Why: double submits create duplicate records; no feedback reads as broken.
- Check: a form submit or mutation button that is not disabled / `loading` while pending.

**ST-4 · New interactive component missing base states** · `warn`
- Why: hover without focus is the most common miss; keyboard users lose their place.
- Check: a new component (or new variant) with no `focus-visible:` style, or no `disabled:` handling where it takes
  `disabled`.

**ST-5 · Irreversible destructive action in one click** · `block`
- Why: one mis-click deletes real data. Impeccable Reviews also treats this as its blocker.
- Check: delete / remove / revoke / cancel-subscription handlers on irreversible actions with neither a
  confirmation (AlertDialog naming the object and count) nor undo. Reversible actions should prefer undo (a toast
  with Undo) and get no finding.

**ST-6 · Spinner or blank where a skeleton belongs; empty state with no next step** · `suggest`
- Why: skeletons hold the page shape; an empty state should say what to do next.
- Check: a page- or list-level spinner that collapses the layout; "No items" with no action or explanation.

## Accessibility floor (`A11Y`)

These keep their severity on every surface and at every maturity (P-6). Only flag what is certain from the code.

**A11Y-1 · Text contrast below WCAG AA** · `block`
- Why: unreadable text excludes people; it is the most common real failure.
- Check: compute from tokens or literals when both colours are known: < 4.5:1 for normal text, < 3:1 for large text
  (≥ 24px, or ≥ 18.66px bold). Placeholder text counts. If the background is unknown (image, gradient), ask instead.

**A11Y-2 · Focus indicator removed** · `block`
- Why: keyboard users can't see where they are.
- Check: `outline-none` / `outline: none` / `focus:outline-none` with no `focus-visible:` ring or outline on the same
  element or its component.

**A11Y-3 · Control with no accessible name** · `block`
- Why: a screen reader announces "button" and nothing else.
- Check: icon-only `<button>` / `<a>` without `aria-label`, `aria-labelledby` or `sr-only` text; an input with no
  `<label>`, `aria-label` or `aria-labelledby` (placeholder is not a label).

**A11Y-4 · Click handler on a non-interactive element** · `block`
- Why: no keyboard access, no focus, no role.
- Check: `onClick` on `div` / `span` / `li` / `img` without `role`, `tabIndex` and a key handler. Fix: `<button>` or
  `<Link>` (or the system's Button with `asChild`).

**A11Y-5 · Zoom blocked** · `block`
- Why: low-vision users can't enlarge the page.
- Check: viewport meta with `user-scalable=no` or `maximum-scale=1`.

**A11Y-6 · Non-text contrast below 3:1** · `warn`
- Why: icons, focus rings and control borders that are the only cue must be visible (WCAG 1.4.11).
- Check: computed from tokens: a focus ring, a meaningful icon, or a control border that is the control's only
  boundary. Decorative dividers are exempt.

**A11Y-7 · State shown by colour alone** · `warn`
- Why: about 1 in 12 men can't tell red from green.
- Check: an error shown only by a red border (no icon or text); status dots with no label.

**A11Y-8 · Small target** · `warn`
- Why: mis-taps; WCAG 2.5.8 sets 24×24 px.
- Check: an icon-only control explicitly sized under 24px with no padding or pseudo-element hit area. 44px on touch
  layouts is `suggest`.

**A11Y-9 · Image without alt** · `warn`
- Why: screen readers read the file name.
- Check: `<img>` / `<Image>` without `alt`. Decorative images use `alt=""`.

## Motion (`MO`)

Values are the repo's tokens if it has them, else the base (`--duration-*`, `ease-out-strong`). Library defaults
are not findings (D-4).

**MO-1 · `transition: all`** · `warn`
- Why: it animates whatever changes next, including layout, off the GPU.
- Check: `transition-all`, `transition: all`, `transition-property: all`. Fix: list the properties.

**MO-2 · Animating layout properties** · `warn`
- Why: `width`, `height`, `top`, `left`, `margin`, `padding` re-layout every frame and stutter.
- Check: those properties in transitions, `transition-[height]`, keyframes, Motion `animate={{ height }}`. Fix:
  `transform`, Motion `layout`, or `grid-template-rows: 0fr → 1fr`. Exempt: Radix/shadcn accordion height
  keyframes.

**MO-3 · Product UI animation over 300ms** · `warn` · *product*
- Why: slow UI feels like it is thinking; a 180ms dropdown beats a 400ms one.
- Check: `duration-NNN`, `NNNms`, Motion `duration` / `visualDuration` (seconds) over 300ms (400ms for page / view
  transitions). Marketing may go to ~800ms for entrances. Name the token (`--duration-popover`).

**MO-4 · `ease-in` on UI, or `linear` on non-constant motion** · `warn`
- Why: ease-in starts slow, exactly when the user is watching.
- Check: `ease-in` (not `ease-in-out`), accelerating `cubic-bezier`, `easeIn`, on enter or open animations; `linear`
  outside spinners, marquees and progress. Short exits may use either (see Decisions).

**MO-5 · Appearing from `scale(0)`** · `warn`
- Why: nothing in the real world appears from nothing.
- Check: `scale(0)`, `scale-0`, `initial={{ scale: 0 }}`, `zoom-in-0`. Fix: `scale(0.95)` + `opacity: 0`.

**MO-6 · New movement without a reduced-motion path** · `warn`
- Why: movement can cause dizziness and nausea for people with vestibular disorders.
- Check: a new transform / slide / scale / parallax animation with no `motion-reduce:` / `motion-safe:`, media query
  or `useReducedMotion` (global CSS does not stop Motion's JS animations; `MotionConfig reducedMotion="user"` does).
  The reduced path keeps short opacity / colour fades. Colour-only transitions need nothing.

**MO-7 · Animation on keyboard-initiated or very frequent actions** · `warn` · *product*
- Why: something used 100 times a day must feel instant; animation makes it feel slow.
- Check: transitions on `[data-highlighted]` / `aria-selected` list items, command-palette open, shortcut toggles,
  tab switches in a work tool. Fix: `--duration-instant`.

**MO-8 · Bouncy or untuned spring in product UI** · `suggest`
- Why: bounce in a work tool reads as a toy. Motion's default `bounce` is 0.25.
- Check: `bounce` > 0 on dialogs, menus, popovers; bare `type: "spring"` without a preset; `bounce` > 0.3
  anywhere. Drag and gesture release may use up to 0.3.

**MO-9 · Popover not scaling from its trigger** · `suggest`
- Why: origin-aware motion shows where a menu came from. Modals stay centred.
- Check: a scaling popover / dropdown / tooltip without `origin-(--radix-…-transform-origin)` or
  `var(--transform-origin)`.

**MO-10 · Endless or uninterruptible motion** · `suggest`
- Why: loops waste battery and distract; keyframes on toggled UI restart from zero when interrupted.
- Check: `infinite` / `repeat: Infinity` outside spinners without an off-screen pause or `motion-safe:`;
  `@keyframes` for open/close of rapidly toggled UI (toasts, toggles) where a transition would retarget.

**MO-11 · `will-change` as a blanket** · `suggest`
- Why: every promoted layer costs memory, and `will-change` fixes neither a wrong property nor a busy main thread.
- Check: `will-change` / `will-change-*` on `*`, `body`, layout containers or a repeated list-item template, or on
  an element with no transition or animation. Fix: drop it, or keep it on the one animating element that visibly
  shifts at the start or end of its motion.

## Layout and responsive (`LAY`)

**LAY-1 · Layout shift** · `warn`
- Why: content that jumps feels broken and moves the click target.
- Check: `<img>` without width/height or `aspect-ratio`; a skeleton with different dimensions from the result;
  `font-weight` / padding / border-width changes on `hover:`, `aria-selected:`, `data-[state=active]:`.

**LAY-2 · Breaks at real widths or with real data** · `warn`
- Why: demo data at 1440px hides most breaks.
- Check: fixed pixel widths on text containers; a new multi-column layout with no small-screen behaviour (320–390px);
  flex rows with text and an avatar / action missing `min-w-0` on the text or `shrink-0` on the fixed part;
  emails, URLs and IDs without `break-words` / `[overflow-wrap:anywhere]`; `truncate` without a `title` or tooltip.

**LAY-3 · Overlay clipped by its container** · `warn`
- Why: an absolutely positioned menu inside `overflow-hidden` is cut off.
- Check: `absolute` dropdown / popover inside an `overflow-hidden` / `overflow-auto` parent with no portal. Fix: the
  system's Popover or DropdownMenu (portalled).

**LAY-4 · Mobile viewport edges** · `suggest`
- Why: `100vh` overflows behind the mobile URL bar; fixed bars sit under the home indicator.
- Check: `h-screen` / `100vh` on app shells (use `h-dvh`); fixed bottom bars and sheets without
  `env(safe-area-inset-bottom)`; form controls under 16px on mobile (iOS zooms on focus).

**LAY-5 · Numbers that change or line up** · `suggest`
- Why: proportional digits jitter and misalign.
- Check: counters, prices, timers and numeric table columns without `tabular-nums`.

**LAY-6 · Custom drag surface that breaks under touch** · `warn`
- Why: a slider or drag handle built for the mouse either does nothing on a phone, fights page scroll, or stays
  stuck "dragging" after the browser cancels the gesture.
- Check: a new hand-built drag (slider, resizer, reorder handle, swipe strip) with any of: only `mouse*` handlers;
  `pointer*` handlers but no `touch-action` (`touch-none`, `touch-pan-y`) on the surface; drag state that nothing
  clears on `pointercancel` / `lostpointercapture`; no `setPointerCapture`. Fix: pointer events + capture +
  `touch-action`, or the system's Slider / dnd-kit / Motion `drag`, which already handle it. Library drags are exempt.

## Copy (`CPY`)

**CPY-1 · Labels that don't say what happens** · `suggest`
- Why: "OK" and "Submit" make people read the whole dialog again.
- Check: new buttons labelled OK, Submit, Yes / No, Click here, Confirm. Fix: verb + object ("Save changes");
  destructive labels name the object and count ("Delete 3 projects").

**CPY-2 · Errors that don't help** · `suggest`
- Why: an error should say what happened and how to fix it, without blaming the user.
- Check: new strings like "Something went wrong", "Invalid input", "Error" with no next step.

**CPY-3 · Hand-built plurals, numbers and dates** · `warn` if visibly wrong ("1 members"), else `suggest`
- Why: "1 members", "1234567" and "3 days ago" built by hand are bugs in other locales and often in English.
- Check: `` `${n} items` `` without plural handling, `toFixed` for display, hand-rolled relative time. Fix:
  `Intl.PluralRules`, `Intl.NumberFormat`, `Intl.RelativeTimeFormat` or the repo's helpers.

**CPY-4 · Terms that differ from DESIGN.md** · `suggest`
- Why: Delete / Remove / Trash for one concept makes users wonder whether they differ.
- Check: only when DESIGN.md has a glossary or Do's and Don'ts naming the term.

**CRAFT-1 · AI-default visual tells on new marketing surfaces** · `suggest` · *marketing only*, max 1 per review
- Why: gradient text, purple-to-blue glows, decorative glass, a coloured `border-left` / `border-right` over 1px,
  nested cards, an eyebrow or kicker above a heading, identical icon-card grids, hard offset shadows (`4px 4px 0`)
  and decorative 01 / 02 / 03 section numbers signal that nobody made a choice (Impeccable 4.7 craft-floor › Refuse).
- Check: only on newly added marketing sections, and only when DESIGN.md doesn't ask for that look. Judge side
  stripes per selector (a 2px left rule on a blockquote or a timeline is not a card stripe).

---

## Comment format

One PR comment (plus inline comments for findings with a line). Borrowed from Impeccable Reviews (verdict, three
questions, file:line + fix, a block for agents, what was not seen) and Emil (Before / After / Why table, explicit
decision).

```markdown
**Verdict:** Fix before merge · 1 blocker · 3 warnings · 1 suggestion
<Credit sentence from `credit`, when the PR does something right: "Uses Button, Card and the spacing scale correctly.">
<One or two plain sentences: what the change does and the one thing that matters most.>

### Does it follow the system?            ← TOK, CMP, MO token use
### Does it work for your users?          ← ST, CPY, A11Y
### Is it solid?                          ← MO, LAY

**<Plain title that states the fact>** · `block` · `src/app/settings/danger.tsx:42` · [ST-5]
<One or two sentences of evidence, quoting DESIGN.md when it applies: "DESIGN.md › Patterns › destructive-confirm:
irreversible actions use AlertDialog with the object name.">

| Before | After | Why |
| --- | --- | --- |
| `<Button onClick={deleteProject}>Delete</Button>` | `<AlertDialog>…<AlertDialogAction>Delete "Acme"</AlertDialogAction>` | Irreversible; one click loses the project |

### Questions
- Q · Does the table get an error state from its parent? None in this diff.

<details><summary>Also noticed (2, below the cap)</summary>
- `src/app/billing.tsx:39` [MO-10] `animate-bounce` loops forever on the upgrade CTA.
</details>

### About this review
Read: diff, DESIGN.md, design-index.json. Not rendered; contrast computed from tokens only. Skipped: 2 test files.

<details><summary>For agents</summary>

block · ST-5 · src/app/settings/danger.tsx:42 · fix: wrap in AlertDialog naming the project
warn · CMP-1 · src/features/billing/pay.tsx:18 · fix: <Button variant="outline" size="sm"> from @/components/ui/button
</details>
```

Rules for the comment:
- **Verdict** is one of: `Ready` (nothing to fix) · `Ready · nits` (no block, no warn that is a real defect; only
  `suggest`s and nit-class items, P-13) · `Fix before merge` (any other warn) · `Blocked` (any block). The nits tier
  is written with its count and leads with the credit sentence, before the suggestions:
  "**Verdict:** Ready · 2 nits" / "Uses Button, Card and the spacing scale correctly." A nit counts each `suggest`
  and each **Also noticed** line.
- Sections with no findings are left out. A clean PR is one line: "**Verdict:** Ready. Uses Button, Card and the
  collection-states pattern; nothing to fix." (the credit sentence, P-12, fills the middle).
- Improvements (P-12) are credited in that sentence, never posted as findings.
- Titles state facts ("Delete button deletes without confirming"), not advice ("Consider confirmation").
- One Before / After / Why table per finding. A finding with several locations (one root cause, P-5; copied
  debt, P-11) has one table with a Where column and a row per location. Code in backticks.
- **Questions** hold only what the code can't answer (data, rendering, intent), phrased as a question. Confirmed
  problems that didn't fit under the cap go in **Also noticed** (collapsed, one line each), never in Questions.
- An EVOLVE proposal ("this looks like a new system component") goes in its own short section at the end, never
  as a finding.
- Lint violations (`80-lint` › LNT-6) are one finding under "Does it follow the system?", rule `LNT-6`, with a Where
  row per location (up to 8; more: counts by rule and file, 8 representative rows and the command for the rest) and
  the lint rule in the Why column; it counts as one against the cap.

---

## Decisions where Emil and Impeccable disagree

| Topic | Decision | Why (one line) |
|---|---|---|
| Reduced motion | Remove movement, keep short opacity / colour fades; no blanket 0.01ms kill | Emil's public skills (newer than his animations.dev course skill) and Impeccable 4.7 (`audit` flags a global 0.01ms kill) both say "gentler, not zero" |
| Animatable properties | Flag layout properties only; blur, filter, clip-path, shadow are not findings | Layout is the real cost; Impeccable's materials are fine when bounded |
| Durations | Product ≤ 300ms (page 400); marketing entrances up to ~800ms | Emil's ceilings for tools people use daily, Impeccable's range where persuasion is the job |
| Hover easing | `ease` allowed for colour-only hovers | Imperceptible at 150ms; flagging it is noise |
| Exit easing | Short exits may use ease-out or ease-in; never flagged | Emil contradicts himself; neither choice hurts users |
| Bounce | None on dialogs / menus; ≤ 0.3 on drag and gestures | Impeccable 4.7 rejects bounce "by reflex" on UI and accepts it where the motion is literal; Emil's physics fits gestures |
| Modal origin | Centred; popovers from the trigger | A modal belongs to the screen, a menu to its button |
| Destructive actions | Undo for reversible, confirm for irreversible; one-click irreversible blocks | Impeccable's "undo beats confirm" plus Emil's safety |
| Focus ring colour | Any colour at ≥ 3:1 | The ratio is what users need; hue is taste |
| Alpha borders | Allowed | Emil's alpha hairlines read well on any surface; Impeccable 4.7 only warns about stacked overlays that make contrast unpredictable |
| Fonts and slop | No font or taste findings on product UI; slop tells `suggest` on new marketing only | Taste comments on app screens were v1's low-value noise |
| Body size | Inputs 16px on mobile; body size comes from the repo's scale | 16px everywhere is too strict for dense product UI (Hyperagent trial); Impeccable 4.7 now allows dense roles below it |
| Page scrollbars | Don't customise (Emil); not a review finding | Native behaviour; too minor to comment on |
| Hover weight change | Flag it (LAY-1) | Real layout shift; Impeccable is silent, not opposed |
