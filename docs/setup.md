# Setup

## 1. Credentials

Seam runs Claude through Claude Code on your runner. Pick one:

| Option | Secret | Input |
| --- | --- | --- |
| Anthropic API key (pay per use) | `ANTHROPIC_API_KEY`, from [console.anthropic.com](https://console.anthropic.com) | `anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}` |
| Claude Pro or Max plan | `CLAUDE_CODE_OAUTH_TOKEN`, from running `claude setup-token` locally | `claude_code_oauth_token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}` |

Add the secret under **Settings → Secrets and variables → Actions → New repository secret**, or from a terminal:

```sh
gh secret set ANTHROPIC_API_KEY -R your-org/your-repo
```

For many repos, set it once as an organization secret instead.

## 2. Permissions

The job needs:

```yaml
permissions:
  contents: read        # check out the code
  pull-requests: write  # post and update the review comment
```

Without `pull-requests: write`, Seam still runs and puts the review in the job summary, and logs a warning that it couldn't comment.

## 3. Checkout

Use `actions/checkout@v4` with `fetch-depth: 0`. Seam compares the PR's base and head commits and looks at the base side for copied debt, so it needs history. With a shallow checkout it tries to fetch what it needs, and fails with a clear message if it can't.

## 4. Optional: a DESIGN.md

Seam works without one, from the tokens and components it indexes. A `DESIGN.md` at the repo root (or `docs/DESIGN.md`) makes reviews sharper: Seam cites it, follows its rules and respects its Migration table. Run [onboarding](./solutions.md#onboarding-get-a-designmd-written-for-you) to get one drafted.

## Forks

GitHub doesn't give secrets to workflows triggered by pull requests from forks, so those runs stop with a "No credentials" error. Don't switch to `pull_request_target` to work around it: that runs the fork's code with your key. For open-source repos, either skip forks:

```yaml
if: github.event.pull_request.head.repo.full_name == github.repository
```

or have a maintainer run Seam with `workflow_dispatch` after reading the PR.

## Private actions

If you fork `seam-action` into a private repo, enable **Settings → Actions → General → Access → Accessible from repositories owned by you** so your other repos can use it.
