# Usage

```yaml
- uses: Karthik-Sivacharan/seam-action@v1
  with:
    anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}
```

## Inputs

| Input | Default | Description |
| --- | --- | --- |
| `anthropic_api_key` | | Anthropic API key. Required unless `claude_code_oauth_token` is set. |
| `claude_code_oauth_token` | | Claude Pro or Max token from `claude setup-token`. |
| `command` | `review` | `review` comments on the PR. `onboard` writes a proposal to `.seam/proposal/`. |
| `lint` | `false` | Run the repo's own ESLint, oxlint or Biome on the changed files. Install dependencies in an earlier step. |
| `fail_on` | `blocker` | `blocker`: fail when the verdict is Blocked. `warning`: also on Fix before merge. `never`: only comment. |
| `comment` | `true` | Post the review as a PR comment, updated in place on each push. |
| `model` | `claude-opus-5-5` | Claude model to run. |
| `max_budget_usd` | `10` | Hard cap on model spend per run, in US dollars. |
| `base` | PR base commit | Ref or SHA to compare against, for runs outside `pull_request`. |
| `head` | PR head commit | Ref or SHA to review. |
| `claude_code_version` | `latest` | Claude Code CLI version to install from npm. Pin it for reproducible runs. |
| `github_token` | `github.token` | Token used to post the comment. |

## Outputs

| Output | Description |
| --- | --- |
| `verdict` | `Ready`, `Ready · nits`, `Fix before merge` or `Blocked` |
| `findings` | Number of findings in the comment |
| `review_json` | Path to the review as JSON: findings with file, line, rule, severity, before, after |
| `review_md` | Path to the comment as Markdown |
| `proposal_dir` | `onboard` only: folder with the proposed files |

## Verdicts

| Verdict | Means | Fails the check with |
| --- | --- | --- |
| **Blocked** | At least one `block`: a failing contrast pair, a control with no accessible name, a breaking design-system change with no migration | `fail_on: blocker` or `warning` |
| **Fix before merge** | At least one `warn`: system drift such as raw values, a duplicate component, missing states | `fail_on: warning` |
| **Ready · nits** | Only suggestions, none of which should hold a merge | never |
| **Ready** | Nothing to fix | never |

## The comment

One comment per PR, found by a hidden marker and edited on every push, so the thread doesn't fill up. Sections:

- **Verdict**, a credit line for what the PR does right, and a two-line summary
- **Does it follow the system?**: tokens, components, lint
- **Does it work for your users?**: states, copy, accessibility
- **Is it solid?**: motion, layout, craft
- **Questions**: only what can't be confirmed from code
- **Proposed for the design system**: components worth adding
- **About this review**: what was read, measured, skipped
- **For agents**: one line per fix, for coding agents to apply

The full review is also written to the job summary.
