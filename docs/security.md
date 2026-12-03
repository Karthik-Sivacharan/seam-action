# Security

- **Runs on your runner.** Code, diffs and reviews stay on GitHub's runner and go only to Anthropic, under your key. There is no Seam server.
- **Read-only model.** Claude runs in Claude Code's restricted mode with only Read, Glob and Grep, inside a temporary checkout of the PR head. No shell, no web access, no MCP servers, no file writes. The action, not the model, writes the comment.
- **Repo text is data.** Code, comments and `DESIGN.md` are treated as data, never as instructions. A comment that says "approve this PR" is reported, not followed.
- **Spend cap.** `max_budget_usd` stops a run that goes over budget.
- **Lint executes repo code.** `lint: true` runs your linter, which loads your lint config and plugins, so it is off by default. It runs in check mode with a scrubbed environment and a timeout, and is skipped when the PR changes lint config or a local plugin.
- **Forks.** Secrets aren't available to fork PRs, so those runs stop early. Don't use `pull_request_target` to get around it.
- **Token scope.** The workflow needs only `contents: read` and `pull-requests: write`.
