import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const MAIN = fileURLToPath(new URL("../src/main.js", import.meta.url));
const run = promisify(execFile);

function apiCall(secondsAgo, overrides = {}) {
  return {
    source: "claude_code",
    provider: "anthropic",
    model: "claude-haiku-5-5",
    ok: true,
    at: new Date(Date.now() - secondsAgo * 1000).toISOString(),
    durationMs: 900,
    ttftMs: 800,
    costUsd: 0.001,
    ...overrides,
  };
}

async function storeWith(calls) {
  const dir = await mkdtemp(join(tmpdir(), "tfh-status-"));
  const storePath = join(dir, "calls.jsonl");
  await writeFile(storePath, calls.map((c) => JSON.stringify(c)).join("\n") + "\n");
  return storePath;
}

async function status(storePath) {
  const { stdout } = await run(process.execPath, [MAIN, "status"], {
    env: { ...process.env, TRACEFLEET_HEALTH_STORE: storePath },
  });
  return JSON.parse(stdout);
}

test("status prints one entry per provider with text, tooltip and class", async () => {
  const baseline = Array.from({ length: 25 }, (_, i) => apiCall(3600 + i * 60));
  const slow = Array.from({ length: 4 }, (_, i) => apiCall(i * 30, { durationMs: 2000 }));
  const grok = Array.from({ length: 3 }, (_, i) => apiCall(i * 30, { provider: "xai", model: "grok-5" }));
  const result = await status(await storeWith([...baseline, ...slow, ...grok]));

  assert.equal(result.class, "red");
  assert.deepEqual(
    result.providers.map(({ provider, text, class: c }) => [provider, text, c]),
    [
      ["anthropic", "anthropic", "red"],
      ["xai", "xai", "green"],
    ],
  );
  const lines = result.providers[0].tooltip.split("\n");
  assert.equal(lines[0], "anthropic: red");
  assert.equal(lines[1], "claude-haiku-5-5 red: p95 latency 2.2x baseline (2000ms vs 900ms)");
  assert.equal(lines[2], "  last 15m: 4 calls  p50 2.0s  p95 2.0s  ttft 800ms  errors 0%  cost $0.0040");
  assert.equal(lines[3], "  baseline 7d: 25 calls  p50 900ms  p95 900ms  ttft 800ms  errors 0%  cost $0.0250");
  assert.equal(result.providers[1].tooltip.split("\n")[1], "grok-5 green: learning baseline");
});

test("status with no store prints no providers and class idle", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tfh-status-"));
  const result = await status(join(dir, "missing.jsonl"));
  assert.equal(result.class, "idle");
  assert.deepEqual(result.providers, []);
});

test("an unknown command prints usage and exits 2", async () => {
  await assert.rejects(run(process.execPath, [MAIN, "nope"]), (error) => {
    assert.equal(error.code, 2);
    assert.match(error.stderr, /^usage: tracefleet-health <command>/);
    return true;
  });
});
