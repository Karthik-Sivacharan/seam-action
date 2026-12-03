# Solutions

Copy a workflow into `.github/workflows/` and adjust. The same files are in [`examples/`](../examples). All of them assume an `ANTHROPIC_API_KEY` secret ([setup](./setup.md)).

## Review every UI pull request

The [quickstart](../README.md#quickstart) workflow. Skips drafts, and cancels an in-flight review when a newer push arrives.

## Review with your lint rules

If your repo enforces design rules with a linter (a Tailwind plugin, `@shadcn/lint`, your own rules), Seam can run it on the changed files and turn the violations into one grouped finding, then spend its own findings on what lint can't judge.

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

      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci   # or pnpm / yarn / bun

      - uses: Karthik-Sivacharan/seam-action@v1
        with:
          anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}
          lint: true
```

Lint runs in check mode only (never `--fix`). Seam won't run it when the PR itself changes the lint config or a local lint plugin.

## Only UI changes

Add a `paths` filter so backend-only PRs don't spend a run:

```yaml
on:
  pull_request:
    types: [opened, synchronize, ready_for_review]
    paths:
      - "**/*.tsx"
      - "**/*.jsx"
      - "**/*.css"
      - "**/*.vue"
      - "**/*.svelte"
      - "DESIGN.md"
      - "tailwind.config.*"
      - "components.json"
```

## Gate merges

```yaml
      - uses: Karthik-Sivacharan/seam-action@v1
        with:
          anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}
          fail_on: warning   # blocker (default) | warning | never
```

Then make the `review` job a required check under **Settings → Branches → Branch protection**. Start with `fail_on: never` for a week to see what Seam flags before it can block anyone.

## Onboarding: get a DESIGN.md written for you

Run once from the Actions tab. Seam reads the repo and proposes a `DESIGN.md` describing the system you already have, a tokens file if you're missing one, a plan for consolidating duplicate components, and the lint rules it would add. Nothing in your repo changes; the files come back as an artifact.

```yaml
name: Seam onboarding

on: workflow_dispatch

permissions:
  contents: read

jobs:
  onboard:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - uses: Karthik-Sivacharan/seam-action@v1
        id: seam
        with:
          command: onboard
          anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}

      - uses: actions/upload-artifact@v4
        with:
          name: seam-proposal
          path: ${{ steps.seam.outputs.proposal_dir }}
```

Download `seam-proposal`, read it, and commit the `DESIGN.md` you agree with. From then on reviews cite it.

## Hand the review to an agent

The `review_json` output lists every finding with file, line, rule, severity and the exact `after`. Feed it to the next step, for example to open a fix PR or post to Slack:

```yaml
      - uses: Karthik-Sivacharan/seam-action@v1
        id: seam
        with:
          anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}
          fail_on: never

      - if: steps.seam.outputs.verdict != 'Ready'
        run: |
          jq -r '.findings[] | "\(.severity) \(.location.path):\(.location.line) \(.ruleId)"' "${{ steps.seam.outputs.review_json }}"
```

Locally, paste the comment's **For agents** block into Claude Code, Cursor or Codex and ask it to apply the fixes.

## Claude Pro or Max

Run `claude setup-token` on your machine, store the token as a `CLAUDE_CODE_OAUTH_TOKEN` secret, and pass it instead of the API key:

```yaml
      - uses: Karthik-Sivacharan/seam-action@v1
        with:
          claude_code_oauth_token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
```
