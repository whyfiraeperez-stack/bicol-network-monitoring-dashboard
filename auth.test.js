import test from "node:test";
import assert from "node:assert/strict";
import { parseAllowedGoogleEmails, isAllowedGoogleEmail } from "./src/auth.js";

test("parses comma-separated allowlists and normalizes case", () => {
  assert.deepEqual(parseAllowedGoogleEmails("NOC@example.com, Ops@Example.com"), ["noc@example.com", "ops@example.com"]);
});

test("accepts semicolons and whitespace as separators", () => {
  assert.deepEqual(parseAllowedGoogleEmails("a@example.com; b@example.com\\nC@example.com"), ["a@example.com", "b@example.com", "c@example.com"]);
});

test("ignores empty allowlist values", () => {
  assert.deepEqual(parseAllowedGoogleEmails(" , ;  "), []);
});

test("matches authorized emails case-insensitively", () => {
  assert.equal(isAllowedGoogleEmail("OPS@example.com", "ops@example.com, noc@example.com"), true);
});

test("rejects emails that are not explicitly allowed", () => {
  assert.equal(isAllowedGoogleEmail("outside@example.com", "ops@example.com"), false);
  assert.equal(isAllowedGoogleEmail("", "ops@example.com"), false);
});
