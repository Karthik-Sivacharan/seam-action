#!/usr/bin/env node
// GitHub Action entrypoint: runs engine/run.mjs (review or onboard), posts or updates one PR comment,
// writes the job summary and step outputs, and sets the exit code from the verdict and `fail_on`.
// Node 22+, no dependencies.

import { spawnSync, execFileSync } from "node:child_process";
import { readFileSync, existsSync, appendFileSync, mkdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const RUNNER = resolve(HERE, "../engine/run.mjs");
export const MARKER = "<!-- seam-design-review -->";
const COMMENT_LIMIT = 65_000; // GitHub's hard limit is 65,536 characters

const env = (k, d = "") => (process.env[k] ?? "").trim() || d;
const truthy = (v) => /^(1|true|yes|on)$/i.test(String(v).trim());

function setOutput(name, value) {
  const f = process.env.GITHUB_OUTPUT;
  const v = String(value ?? "");
  if (!f) return console.log(`output ${name}=${v}`);
  const delim = `SEAM_${Math.random().toString(36).slice(2)}`;
  appendFileSync(f, `${name}<<${delim}\n${v}\n${delim}\n`);
}

function summary(md) {
  const f = process.env.GITHUB_STEP_SUMMARY;
  if (f) appendFileSync(f, md + "\n");
}

const fail = (msg) => { console.log(`::error title=Seam::${msg.replace(/\n/g, "%0A")}`); process.exit(1); };

/** Which verdicts fail the check for a given `fail_on` setting. */
export function shouldFail(verdict, failOn) {
  const v = String(verdict ?? "");
  if (failOn === "never") return false;
  if (failOn === "warning") return v === "Blocked" || v === "Fix before merge";
  return v === "Blocked"; // "blocker" and anything unrecognised
}

/** The comment body: marker first so the next run finds and updates it; truncated under GitHub's limit. */
export function commentBody(md, { runUrl = "", sha = "" } = {}) {
  const footer = `\n---\n<sub>Seam design review${sha ? ` of ${sha.slice(0, 7)}` : ""}${runUrl ? ` · [run log](${runUrl})` : ""}. Updated on every push.</sub>\n`;
  let body = `${MARKER}\n## Seam design review\n\n${md.trim()}\n`;
  if (body.length + footer.length > COMMENT_LIMIT) {
    body = body.slice(0, COMMENT_LIMIT - footer.length - 200) + `\n\n… truncated. The full review is in the job summary${runUrl ? ` ([run](${runUrl}))` : ""}.\n`;
  }
  return body + footer;
}

async function gh(path, { method = "GET", body } = {}) {
  const api = env("GITHUB_API_URL", "https://api.github.com");
  const res = await fetch(`${api}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${env("GITHUB_TOKEN")}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "seam-design-review-action",
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`GitHub API ${method} ${path}: ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res.status === 204 ? null : res.json();
}

async function upsertComment(repo, number, body) {
  for (let page = 1; page <= 10; page++) {
    const list = await gh(`/repos/${repo}/issues/${number}/comments?per_page=100&page=${page}`);
    const mine = list.find((c) => c.body?.startsWith(MARKER));
    if (mine) return gh(`/repos/${repo}/issues/comments/${mine.id}`, { method: "PATCH", body: { body } });
    if (list.length < 100) break;
  }
  return gh(`/repos/${repo}/issues/${number}/comments`, { method: "POST", body: { body } });
}

function git(repo, ...args) {
  return execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function hasCommit(repo, ref) {
  try { git(repo, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`); return true; } catch { return false; }
}

/** Make sure base and head exist locally (a shallow checkout has neither the base nor the PR head). */
function ensureCommits(repo, refs) {
  const missing = refs.filter((r) => !hasCommit(repo, r));
  if (!missing.length) return;
  try { git(repo, "fetch", "--no-tags", "--quiet", "origin", ...missing); } catch { /* checked below */ }
  if (git(repo, "rev-parse", "--is-shallow-repository") === "true") {
    try { git(repo, "fetch", "--no-tags", "--quiet", "--unshallow", "origin"); } catch { /* checked below */ }
  }
  const still = refs.filter((r) => !hasCommit(repo, r));
  if (still.length) fail(`Can't find ${still.join(", ")} in the checkout. Use actions/checkout with \`fetch-depth: 0\`.`);
}

function runEngine(args) {
  console.log(`::group::seam ${args.join(" ")}`);
  // Empty credential inputs arrive as empty strings; drop them so Claude Code doesn't read "" as a key.
  const childEnv = { ...process.env };
  for (const k of ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"]) if (!childEnv[k]?.trim()) delete childEnv[k];
  const r = spawnSync(process.execPath, [RUNNER, ...args], { env: childEnv, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", maxBuffer: 64 << 20 });
  process.stdout.write(r.stdout ?? "");
  process.stderr.write(r.stderr ?? "");
  console.log("::endgroup::");
  if (r.status !== 0) {
    const last = (r.stderr || r.stdout || "").trim().split("\n").filter(Boolean).slice(-3).join("\n");
    fail(`Seam ${args[0]} failed (exit ${r.status}). ${last}`);
  }
  return r.stdout ?? "";
}

async function main() {
  const repoDir = env("GITHUB_WORKSPACE", process.cwd());
  const command = env("SEAM_COMMAND", "review");
  const dry = truthy(env("SEAM_DRY_RUN"));
  // SEAM_LOCAL_AUTH=1: local testing with an existing `claude` login instead of a key.
  if (!dry && !truthy(env("SEAM_LOCAL_AUTH")) && !env("ANTHROPIC_API_KEY") && !env("CLAUDE_CODE_OAUTH_TOKEN")) {
    fail("No credentials. Add your Anthropic key as a repository secret and pass it as `anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}`. Secrets are not available to pull requests from forks.");
  }
  if (!existsSync(join(repoDir, ".git"))) fail("No git checkout found. Add `actions/checkout@v4` with `fetch-depth: 0` before this step.");

  const common = ["--model", env("SEAM_MODEL", "claude-opus-5-5"), "--budget", env("SEAM_BUDGET", "10"), ...(dry ? ["--dry-run"] : [])];

  if (command === "onboard") {
    runEngine(["onboard", "--repo", repoDir, ...common]);
    const dir = join(repoDir, ".seam", "proposal");
    setOutput("proposal_dir", dir);
    const pr = existsSync(join(dir, "PR.md")) ? readFileSync(join(dir, "PR.md"), "utf8") : "";
    summary(`## Seam onboarding proposal\n\nFiles are in \`.seam/proposal/\`. Upload them with actions/upload-artifact to download.\n\n${pr}`);
    return;
  }
  if (command !== "review") fail(`Unknown command "${command}". Use review or onboard.`);

  const event = process.env.GITHUB_EVENT_PATH && existsSync(process.env.GITHUB_EVENT_PATH)
    ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")) : {};
  const pr = event.pull_request;
  const base = env("SEAM_BASE") || pr?.base?.sha;
  const head = env("SEAM_HEAD") || pr?.head?.sha;
  if (!base || !head) fail("Not a pull request event. Run on `pull_request`, or set `base` and `head`.");
  ensureCommits(repoDir, [base, head]);

  const out = join(env("RUNNER_TEMP", join(repoDir, ".seam")), "seam");
  mkdirSync(out, { recursive: true });
  const jsonOut = join(out, "review.json"), mdOut = join(out, "review.md");
  runEngine(["review", "--repo", repoDir, "--base", base, "--head", head, "--json", jsonOut, "--md", mdOut,
    ...(truthy(env("SEAM_LINT")) ? ["--lint"] : []), ...common]);
  if (dry) return console.log("dry run: prompt written under .seam/runs/, no model call, no comment");

  const review = JSON.parse(readFileSync(jsonOut, "utf8"));
  const md = readFileSync(mdOut, "utf8");
  const verdict = review.verdict;
  setOutput("verdict", verdict);
  setOutput("findings", review.findings?.length ?? 0);
  setOutput("review_json", jsonOut);
  setOutput("review_md", mdOut);

  const server = env("GITHUB_SERVER_URL", "https://github.com");
  const runUrl = process.env.GITHUB_RUN_ID ? `${server}/${env("GITHUB_REPOSITORY")}/actions/runs/${process.env.GITHUB_RUN_ID}` : "";
  const cost = review.meta?.cost_usd != null ? ` · $${review.meta.cost_usd}` : "";
  summary(`## Seam design review${cost}\n\n${md}`);

  if (truthy(env("SEAM_COMMENT", "true")) && pr?.number) {
    try {
      await upsertComment(env("GITHUB_REPOSITORY"), pr.number, commentBody(md, { runUrl, sha: head }));
      console.log(`commented on #${pr.number}`);
    } catch (e) {
      console.log(`::warning title=Seam::Couldn't post the comment (${e.message}). Give the job \`permissions: pull-requests: write\`. The review is in the job summary.`);
    }
  }

  const failOn = env("SEAM_FAIL_ON", "blocker");
  if (shouldFail(verdict, failOn)) fail(`Verdict: ${verdict} (fail_on: ${failOn}). See the review comment.`);
  console.log(`Verdict: ${verdict}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => fail(e.stack || e.message));
}
