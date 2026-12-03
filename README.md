![Seam reviewing a pull request: a hand-styled Save button fails contrast, and the fix is to use the existing Button component](https://raw.githubusercontent.com/Karthik-Sivacharan/seam-action/main/assets/hero.png?v=3)

# Seam Design Review for Claude

A design engineer on every pull request. Seam reads your design system (tokens, components, `DESIGN.md` and your own lint rules) and reviews each PR's UI changes against it. It posts one comment with a verdict and exact before-and-after fixes, and updates that comment on every push. Built for teams whose UI is written by coding agents as much as by people: every comment ends with a block an agent can apply directly. It runs on your own GitHub runner with Claude, using your own Anthropic API key or Claude Pro/Max plan, so your code never goes through us.

## Features

- 🎨 **Knows your system**: indexes your tokens, components and variants, so findings name *your* `--primary` and *your* `Button`, not generic advice
- 🎯 **Exact fixes**: every finding has a file and line, a before and after, and the reason
- 🧩 **Reuse before reinvent**: catches a hand-rolled `<button>`, modal or table that re-implements a component you already have
- 📏 **Measured, not guessed**: contrast ratios, colour distance to the nearest token (ΔE), and px distance to your spacing and radius scales
- ♿ **Real states and a11y**: missing hover, focus, disabled, loading, empty and error states, contrast failures and unlabeled controls
- 🧹 **Your own lint rules**: runs your ESLint, oxlint or Biome config on the changed lines and folds design-rule violations into one finding
- 🧱 **Grows the system**: when a PR builds a data table, tabs or a combobox by hand, Seam proposes the reusable component, with its variants and states
- 🤫 **Low noise**: at most 7 findings, no complaints about debt the PR only copied, and credit for what the PR gets right
- 🤖 **Agent-ready output**: a `For agents` block plus JSON outputs, so Claude Code, Cursor or Codex can apply the fixes
- 🏃 **Runs on your infrastructure**: your runner, your key, read-only model tools, no Seam servers

## Quickstart

**1. Add your key.** In your repo, open Settings → Secrets and variables → Actions → New repository secret. Name it `ANTHROPIC_API_KEY` and paste your key from [console.anthropic.com](https://console.anthropic.com). On a Claude Pro or Max plan, you can run `claude setup-token` and store the result as `CLAUDE_CODE_OAUTH_TOKEN` instead (see [Setup](./docs/setup.md)).

**2. Add the workflow.** Create `.github/workflows/seam-review.yml`:

```yaml
name: Seam design review

on:
  pull_request:
    types: [opened, synchronize, ready_for_review]

permissions:
  contents: read
  pull-requests: write

concurrency:
  group: seam-${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  review:
    if: github.event.pull_request.draft == false
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - uses: Karthik-Sivacharan/seam-action@v1
        with:
          anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}
```

**3. Open a pull request that touches UI.** The review shows up as a comment within a minute or two, and in the job summary.

No `DESIGN.md` yet? Seam still reviews against the tokens and components it finds in your code. To get one written for you, run [onboarding](./docs/solutions.md#onboarding-get-a-designmd-written-for-you) once.

## 📚 Solutions

Ready-to-copy workflows in the **[Solutions guide](./docs/solutions.md)**:

- **🔍 Review every UI pull request**: the quickstart above
- **🧹 Review with your lint rules**: install dependencies, set `lint: true`
- **📂 Only UI changes**: skip backend-only PRs with a `paths` filter
- **🚦 Gate merges**: fail the check on blockers, or on warnings too
- **🧭 Onboarding**: get a `DESIGN.md`, tokens file and consolidation plan proposed for your repo
- **🤖 Hand the review to an agent**: use the JSON output to drive a fix step
- **💳 Claude Pro or Max**: bill your plan instead of the API

## Documentation

- **[Solutions guide](./docs/solutions.md)**: **🎯 ready-to-use workflows**
- [Setup guide](./docs/setup.md): keys, permissions, private repos and forks
- [Usage](./docs/usage.md): every input and output
- [How it works](./docs/how-it-works.md): what Seam checks, the rule families, and how a review is built
- [Security](./docs/security.md): what the model can and can't touch
- [FAQ](./docs/faq.md): cost, frameworks, troubleshooting

## What a review looks like

> **Verdict:** Blocked · 1 blocker · 2 warnings · 1 suggestion
>
> Adds a page with one hand-styled Save button. The blocker is the button's label: #999 text on a #3b5bdb fill is about 2.0:1, below the 4.5:1 AA minimum. Using the existing Button component fixes the contrast, the raw colours and the hand-rolled styling at once.
>
> ### Does it follow the system?
>
> **`bg-[#3b5bdb]` is a raw near-copy of the --primary token** · `warn` · `app/page.tsx:1` · [TOK-1]
>
> | Before | After | Why |
> | --- | --- | --- |
> | `bg-[#3b5bdb] text-[#999]` | `bg-primary text-white` | A raw value drifts away from --primary and won't follow a theme or rebrand change. |

Reviews are grouped into three questions: *Does it follow the system?*, *Does it work for your users?* and *Is it solid?* The verdict is one of **Ready**, **Ready · nits**, **Fix before merge** or **Blocked**.

## License

MIT. See [LICENSE](LICENSE).
