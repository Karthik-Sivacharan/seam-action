# FAQ

**What does it cost?**
You pay Anthropic directly. Cost grows with the size of the PR and of your design system. In our tests a small PR took about 20 seconds and cost under $0.50. `max_budget_usd` caps every run, and the quickstart's `concurrency` block cancels a run when a newer push arrives.

**Which frameworks does it support?**
React and Next.js with Tailwind or CSS variables get the most out of it, including shadcn/ui projects. Vue, Svelte and Astro files are reviewed too, with fewer measured facts.

**Do I need a DESIGN.md?**
No. Seam reviews against the tokens and components it finds. A `DESIGN.md` makes reviews sharper; [onboarding](./solutions.md#onboarding-get-a-designmd-written-for-you) drafts one.

**Can I use OpenAI, Gemini or another provider?**
Not yet. Seam runs on Claude through Claude Code.

**Does it push code or approve PRs?**
No. It only comments, and can fail the check if you set `fail_on`.

**It flagged something that's intentional.**
Add a `design-ignore` comment on that line, or add a row to the **Overrides** table in `DESIGN.md` to turn a rule off, change its severity or scope it to some paths. Seam follows `DESIGN.md` over its own defaults, except the accessibility floor (contrast, accessible names, focus), which can be scoped away from specific paths with a reason but not turned off. Debt the PR only copied from the base branch is grouped into one note, not repeated per line.

**The run failed with "No credentials".**
The secret is missing, misnamed, or the PR comes from a fork (forks don't get secrets). See [setup](./setup.md).

**The run failed with "Can't find … in the checkout".**
Use `actions/checkout@v4` with `fetch-depth: 0`.

**No comment appeared.**
Give the job `permissions: pull-requests: write`. The review is always in the job summary too.

**Can my coding agent use Seam while it builds, not just at review time?**
Paste the comment's **For agents** block into Claude Code, Cursor or Codex to apply the fixes. A committed `DESIGN.md` also helps agents follow your system while they build.
