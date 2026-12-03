import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldFail, commentBody, MARKER } from "../scripts/entrypoint.mjs";

test("fail_on", () => {
  assert.equal(shouldFail("Blocked", "blocker"), true);
  assert.equal(shouldFail("Fix before merge", "blocker"), false);
  assert.equal(shouldFail("Fix before merge", "warning"), true);
  assert.equal(shouldFail("Ready · nits", "warning"), false);
  assert.equal(shouldFail("Blocked", "never"), false);
});

test("comment starts with the marker and stays under GitHub's limit", () => {
  const body = commentBody("x".repeat(80_000), { runUrl: "https://example.com/run", sha: "abcdef1234" });
  assert.ok(body.startsWith(MARKER));
  assert.ok(body.length <= 65_000);
  assert.match(body, /truncated/);
  assert.match(body, /abcdef1/);
});
