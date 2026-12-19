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

test("NOTICE records each prior-art project with its license and decision", () => {
  const rows = [
    ["otel-tui", "Apache-2.0", "Ideas only"],
    ["otelite", "Apache-2.0 text", "Ideas only"],
    ["otel-desktop-viewer", "Apache-2.0", "Ideas only"],
    ["otel-viewer", "Apache-2.0", "Not adopted"],
    ["ArgusLM", "Apache-2.0", "Ideas only"],
    ["llmprobe", "MIT", "Ideas only"],
    ["agent-observability", "Not located", "Not located"],
    ["ai-usagebar", "MIT", "Ideas only"],
    ["clauchy", "MIT", "Ideas only"],
    ["waybar-ai-usage", "MIT", "Ideas only"],
  ];
  const table = read("NOTICE.md").split("\n").filter((line) => line.startsWith("| "));
  for (const [name, license, decision] of rows) {
    const row = table.find((line) => line.startsWith(`| ${name} |`));
    assert.ok(row, `NOTICE.md has no prior-art row for ${name}`);
    assert.ok(row.includes(license), `${name} row lacks its license ${license}`);
    assert.ok(row.includes(decision), `${name} row lacks its decision ${decision}`);
  }
});

test("HANDOFF marks build order step 10 done and points prior art at NOTICE", () => {
  const text = read("HANDOFF.md");
  assert.match(text, /^10\. Live fleet map and replay scrubber\. Done\./m);
  assert.match(text, /## Prior art to evaluate\n[^#]*NOTICE\.md/);
});
