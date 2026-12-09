import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(path, "utf8");

test("LICENSE stays the MIT notice for Trace Fleet", () => {
  const text = read("LICENSE");
  assert.equal(text.startsWith("MIT License\n"), true);
  assert.match(text, /^Copyright \(c\) 2026 Trace Fleet$/m);
});

test("README names the setup commands, the architecture and NOTICE", () => {
  const text = read("README.md");
  assert.match(text, /pnpm install/);
  assert.match(text, /pnpm test/);
  assert.match(text, /```mermaid/);
  assert.match(text, /NOTICE\.md/);
});

test("NOTICE keeps the upstream license texts for copied files", () => {
  const text = read("NOTICE.md");
  assert.match(text, /Copyright \(c\) 2026 Lauren Tan \(portions derived from pstack\)/);
  assert.match(text, /Copyright \(c\) 2026 potetos-for-everyone contributors/);
  assert.match(text, /ec4d8e43dee639d6f5d94aed3ca16af7b298ecfc/);
  assert.match(text, /Prior art \/ inspiration \(no code used\)/);
});

test("security links point at this repository", () => {
  for (const path of [
    "SECURITY.md",
    "SUPPORT.md",
    "CODE_OF_CONDUCT.md",
    ".github/ISSUE_TEMPLATE/bug.md",
    ".github/ISSUE_TEMPLATE/config.yml",
  ]) {
    const text = read(path);
    assert.equal(text.includes("Trace-Fleet/tracefleet/security"), false, path);
    assert.equal(text.includes("Trace-Fleet/tracefleet-health/security/advisories/new"), true, path);
  }
});

test("community docs exist", () => {
  for (const path of [
    "CONTRIBUTING.md",
    "CODE_OF_CONDUCT.md",
    "SECURITY.md",
    "SUPPORT.md",
    "CHANGELOG.md",
    "HANDOFF.md",
    ".github/ISSUE_TEMPLATE/bug.md",
    ".github/ISSUE_TEMPLATE/feature.md",
    ".github/ISSUE_TEMPLATE/config.yml",
    ".github/pull_request_template.md",
    ".github/about.md",
  ]) {
    assert.equal(read(path).length > 0, true, path);
  }
});
