# 70 · Verify: look at the rendered UI

Review reads code. VERIFY opens the result in a browser, when the agent has one (a browser MCP in Claude Code,
Cursor's browser, Playwright). It catches what the diff cannot show: a layout that jumps after load, text that
disappears over a photo, a white flash before dark mode kicks in. It is optional. Without a browser tool, write
"Not rendered" in the review's "About this review" and skip this file.

## Procedure

1. Start the dev server (the repo's `dev` script) in the background, one command. Note the port.
2. Open each page the change touched. Check it at ~375px wide and at desktop (~1280px); in light and dark when the
   repo has a dark mode; with the keyboard (Tab through the new UI); and with reduced motion on, if the tool can
   set it.
3. Screenshots. If the browser tool can save a file to a path, take one per page × width × theme into
   `.seam/screens/<page>-<width>-<theme>.png`. Many browser MCPs (BrowserOS neo and others) return the image
   inline and reject a path argument: then do **not** write helper scripts, HTTP receivers or servers to capture
   it. Look at the inline image and describe it per check in `verify.md` (viewport, theme, what rendered, what
   was wrong), and state once: "screenshots not saved: browser tool returns images inline". A "before" screenshot
   is welcome when the page existed before the change and is cheap to show; skip it otherwise.
4. Write `.seam/verify.md`: the pages, widths and themes you opened; what passed; what failed, each with its
   screenshot path (when saved) or its description; and what you could not check.
5. States you cannot reach with the data the page has (empty, error, loading) are reached only through a query
   param, mock flag or fixture the feature **already has**. Never edit source temporarily to force a state (no
   `classes={[]}`, no hard-coded `isLoading`), even if you would revert it: write the state down as "not rendered"
   instead.
6. Fix what the change broke when the change is yours (build or demo mode); anything else becomes a finding or a
   Question in the review. Stop the dev server you started and close the tabs you opened.

## What to look for

| Check | Pass when | Related rule |
|---|---|---|
| Layout shift | Nothing moves after first paint: images and embeds have a size, fonts don't reflow the page, skeletons match the loaded result | LAY-1 |
| Narrow width | At ~375px nothing scrolls sideways, text wraps, every control is reachable; fixed bars respect the safe area | LAY-2, LAY-4 |
| Text on image | Text over a photo or gradient sits on a scrim or a solid; readable at the busiest spot of the image | A11Y-1 |
| Theme flash | No light flash before dark mode applies; `color-scheme` matches the theme, so form controls and scrollbars do too | TOK-1 (a raw colour has no dark value) |
| Focus ring | Every control you Tab to shows a ring with 3:1 contrast against what is behind it; none vanishes | A11Y-2, A11Y-6 |
| Tap targets | Interactive elements are at least 44 × 44 CSS px, or spaced so a thumb cannot hit the wrong one | A11Y-8 |
| Reduced motion | With reduce on, movement is gone or replaced by a short fade; nothing loops | MO-6, MO-10 |
| States | Hover, focus, disabled, loading, empty and error are reachable and look intended (block a request if the tool can; else use the data the page has or a query param / mock flag the feature already has; never a temporary source edit) | ST-1…ST-4 |
| Overlays | Dialogs trap and return focus, Esc closes them, the page behind does not scroll; menus and popovers are not clipped | ST (Dialog row), LAY-3 |

## Rules

### VF-1 · Report only what you saw · `block`
- **Rule:** `verify.md` lists each page, width and theme you opened and nothing more. A check you could not run goes
  under "Not checked". When screenshots were saved, every screenshot path in the review points at a file that
  exists; when the tool returned them inline, the review says so and cites the `verify.md` description instead of a
  path.
- **Why:** A screenshot is the strongest evidence in this pack; an invented one is the worst.

### VF-2 · Rendered facts outrank code guesses · `warn`
- **Rule:** When the browser contradicts a code-based finding (the ring exists through a global style; the overflow
  does not happen at 375px), drop or downgrade the finding and say why. When it confirms one, add the screenshot
  path to the finding.
- **Why:** The code review guessed; the browser measured.

### VF-3 · Leave the machine as you found it · `warn`
- **Rule:** Stop the dev server you started, close the tabs you opened, keep nothing outside `.seam/screens/` and
  `.seam/verify.md`.
- **Why:** The user runs this on their own machine; a stray server or twenty open tabs is the first thing they
  notice.

### VF-4 · No scaffolding to see the page · `block`
- **Rule:** Verify uses the browser tool and the repo as they are. Do not write screenshot receivers, capture
  scripts or extra servers into the repo or anywhere else; do not edit source (even temporarily) to force a state.
  If the tool cannot save an image, describe what you saw; if a state is unreachable, it is "not rendered".
- **Why:** Two dry runs left an ad-hoc HTTP receiver in a partner's repo and a `classes={[]}` edit in the feature.
  Verify is evidence about the change, and must not become part of it.
