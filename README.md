# Seam Design Review

**A design engineer on every pull request.** Seam reads your design system (tokens, components, DESIGN.md, your own lint rules) and reviews each PR's UI changes against it. It leaves one comment with a verdict and exact before-and-after fixes, and updates that comment on every push.

It runs on your GitHub runner with your own Anthropic key. Your code and your key never go through us.

## What it catches

- **System drift:** raw hex values next to a token that already exists, spacing and radius off your scale, a hand-rolled `<button>` that re-implements your `Button`.
- **Things users feel:** text that fails contrast (measured, not guessed), missing focus, hover, disabled and loading states, a click target that's too small.
- **Gaps in the system itself:** when a PR builds a data table, tabs or a combobox by hand, Seam proposes the reusable component, with its variants and states.
- **Your own rules:** with `lint: true` it runs your ESLint, oxlint or Biome config on the changed lines and folds design-rule violations into one finding.

It stays quiet about debt the PR only copied from existing code, keeps to at most 7 findings, and credits what the PR does right.

## What a review looks like

> **Verdict:** Blocked · 1 blocker · 2 warnings · 1 suggestion
>
> Adds a page with one hand-styled Save button. The blocker is the button's label: #999 text on a #3b5bdb fill is about 2.0:1, below the 4.5:1 AA minimum. Using the existing Button component fixes the contrast, the raw colours and the hand-rolled styling at once.
>
> **`bg-[#3b5bdb]` is a raw near-copy of the --primary token** · `warn` · `app/page.tsx:1` · [TOK-1]
>
> | Before | After | Why |
> | --- | --- | --- |
> | `bg-[#3b5bdb] text-[#999]` | `bg-primary text-white` | A raw value drifts away from --primary and won't follow a theme or rebrand change. |

Each comment ends with a short **For agents** block, one line per fix, so Claude Code, Cursor or Codex can apply the review directly.

## Quick start

1. Add your Anthropic API key as a repository secret named `ANTHROPIC_API_KEY` (Settings → Secrets and variables → Actions).
2. Add `.github/workflows/seam-review.yml`:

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

3. Open a pull request that touches UI.

No DESIGN.md yet? Seam still reviews against the tokens and components it finds in the repo. To get a DESIGN.md written for you, run the onboarding workflow below once.

## Inputs

| Input | Default | What it does |
| --- | --- | --- |
| `anthropic_api_key` | | Your Anthropic API key. Required unless you set `claude_code_oauth_token`. |
| `claude_code_oauth_token` | | Bill a Claude Pro or Max plan instead. Create one with `claude setup-token`. |
| `command` | `review` | `review` comments on the PR. `onboard` writes a DESIGN.md proposal to `.seam/proposal/`. |
| `lint` | `false` | Run your repo's own linter on the changed files. Install dependencies in an earlier step. |
| `fail_on` | `blocker` | Fail the check on `blocker` (verdict Blocked), on `warning` (Blocked or Fix before merge), or `never`. |
| `comment` | `true` | Post the review as a PR comment. The review always goes to the job summary too. |
| `model` | `claude-opus-5-5` | Claude model to run. |
| `max_budget_usd` | `10` | Hard cap on model spend per run. |
| `base` / `head` | PR base / head | Refs to compare, for runs outside `pull_request`. |
| `claude_code_version` | `latest` | Claude Code CLI version to install. |
| `github_token` | `github.token` | Token used to post the comment. |

## Outputs

| Output | |
| --- | --- |
| `verdict` | `Ready`, `Ready · nits`, `Fix before merge` or `Blocked` |
| `findings` | Number of findings |
| `review_json` | Path to the review as JSON, to feed other steps or tools |
| `review_md` | Path to the comment as Markdown |
| `proposal_dir` | `onboard` only: folder with DESIGN.md, the tokens file, CONSOLIDATION.md and PR.md |

## More setups

**With your lint rules.** See [`examples/seam-review-with-lint.yml`](examples/seam-review-with-lint.yml). It installs dependencies, then sets `lint: true`. Seam runs your linter in check mode only (never `--fix`), and skips it when the PR itself changes the lint config.

**Onboarding.** [`examples/seam-onboard.yml`](examples/seam-onboard.yml) runs on demand from the Actions tab. It reads the repo and uploads a proposal as an artifact: a DESIGN.md describing the system you already have, a tokens file if you're missing one, and a plan for consolidating duplicate components. It doesn't change your repo.

**Only UI PRs.** Add a `paths:` filter to the trigger, as in the lint example, so backend-only PRs don't run Seam.

## Cost and speed

You pay Anthropic directly for the model calls. Cost grows with the size of the PR and of your design system. A small PR in our tests took about 20 seconds and cost under $0.50. `max_budget_usd` caps every run, and `concurrency` in the quick start cancels a run when a newer push arrives.

## Security

- The model gets read-only tools (Read, Glob, Grep) on a checkout of the PR, with no shell and no network tools. Text in your repo is treated as data, never as instructions.
- `lint: true` executes your repo's lint config and plugins, so it is off by default.
- GitHub doesn't pass secrets to workflows run from forks, so PRs from forks are not reviewed. Don't switch to `pull_request_target` to get around this: it would run untrusted code with your key.

## FAQ

**Which frameworks?** React, Next.js and other JSX codebases with Tailwind or CSS variables get the most out of it, including shadcn/ui. Vue and Svelte files are reviewed too, with fewer measured facts.

**Does it need DESIGN.md?** No. It uses one when it exists, and otherwise uses the tokens and components it indexes from your code.

**Can I use another LLM provider?** Not yet. Seam runs on Claude through Claude Code.

**Does it push or change code?** No. It only comments, and `onboard` writes to `.seam/` inside the runner.

## License

MIT. See [LICENSE](LICENSE).
