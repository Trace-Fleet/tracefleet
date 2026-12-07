import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(path, "utf8");

test("LICENSE stays the existing MIT notice", () => {
  const text = read("LICENSE");
  assert.equal(text.startsWith("MIT License\n"), true);
  assert.match(text, /^Copyright \(c\) 2026 Trace Fleet$/m);
  assert.equal(text.includes("Apache"), false);
});

test("README does not call the project a fork and names the replay commands", () => {
  const text = read("README.md");
  assert.equal(/fork/i.test(text), false);
  assert.match(text, /pnpm install/);
  assert.match(text, /pnpm replay/);
  assert.match(text, /```mermaid/);
  assert.match(text, /HANDOFF\.md/);
  assert.match(text, /NOTICE\.md/);
});

test("NOTICE separates prior art from copied code", () => {
  const text = read("NOTICE.md");
  assert.match(text, /Prior art \/ inspiration \(no code used\)/);
  assert.equal(text.includes("https://github.com/s3onghyun/agent-otel-kit"), true);
  assert.equal(text.includes("https://github.com/briancaffey/hermes-otel"), true);
  assert.match(text, /fb115fe62993f5eaa8bc648ee5f37151c489d892/);
  assert.match(text, /ead500947cffdfc8307ec55fb150d9fbc720e781/);
  assert.match(text, /Copyright \(c\) 2026 Lauren Tan \(portions derived from pstack\)/);
  assert.match(text, /Copyright \(c\) 2026 potetos-for-everyone contributors/);
  assert.match(text, /f494e1ab9f275a7c93cdb0389f0c99ac22df389e/);
  assert.match(text, /ec4d8e43dee639d6f5d94aed3ca16af7b298ecfc/);
  assert.match(text, /eaa1d5cce36f73e33e81d4855bb2fc47e33d0b24/);
  assert.match(text, /@sentry\/node/);
  assert.match(text, /FSL-1\.1-Apache-2\.0/);
});

test("community docs exist", () => {
  for (const path of [
    "CONTRIBUTING.md",
    "CODE_OF_CONDUCT.md",
    "SECURITY.md",
    "SUPPORT.md",
    "CHANGELOG.md",
    ".github/ISSUE_TEMPLATE/bug.md",
    ".github/ISSUE_TEMPLATE/feature.md",
    ".github/ISSUE_TEMPLATE/config.yml",
    ".github/pull_request_template.md",
    ".github/about.md",
  ]) {
    assert.equal(read(path).length > 0, true, path);
  }
  const conduct = read("CODE_OF_CONDUCT.md");
  assert.match(conduct, /version 2\.1/);
  assert.equal(
    conduct.includes("https://github.com/Trace-Fleet/tracefleet/security/advisories/new"),
    true,
  );
  const withoutUrls = conduct
    .split(/\s+/)
    .filter((word) => !word.startsWith("http://") && !word.startsWith("https://"))
    .join(" ");
  assert.equal(withoutUrls.includes("@"), false);
});
