import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { writeSnapshotFile } from "@tracefleet-health/collector/flight-recorder";
import {
  canaryCallsIn,
  canaryConfigFrom,
  InvalidCanaryConfig,
  loadCanaryConfig,
  nextDelayMs,
  planCanaryPass,
  runCanaryPass,
} from "../src/canary.js";
import { CANARY_PROMPT, CANARY_TARGETS, postJson } from "../src/canary-transport.js";
import { parseCall, readCalls, userCalls } from "../src/store.js";
import { report } from "../src/engine.js";
import { listSnapshots } from "../src/flight.js";

const execute = promisify(execFile);
const MAIN = fileURLToPath(new URL("../src/main.js", import.meta.url));
const NOW = Date.parse("2026-12-18T12:00:00.000Z");
const HOUR = 3_600_000;
const KEYS = {
  ANTHROPIC_API_KEY: "sk-ant-api03-testkey123456",
  XAI_API_KEY: "fixture-xai-canary-key",
  OPENAI_API_KEY: "fixture-openai-canary-key",
  GOOGLE_API_KEY: "AIzaTestKeyNotReal123456789",
};

function configWith(overrides = {}) {
  return canaryConfigFrom({ enabled: true, providers: { anthropic: {}, openai: {} }, ...overrides });
}

async function storeIn() {
  const dir = await mkdtemp(join(tmpdir(), "tfh-canary-"));
  return { dir, storePath: join(dir, "state", "calls.jsonl") };
}

function scripted(outcomes) {
  const sent = [];
  const transport = async (request) => {
    sent.push(request);
    return outcomes.shift() ?? { statusCode: 200, error: null, durationMs: 120 };
  };
  return { transport, sent };
}

function userCall(atMs, overrides = {}) {
  return {
    source: "claude_code",
    provider: "anthropic",
    model: "claude-opus-5-5",
    ok: true,
    at: new Date(atMs).toISOString(),
    durationMs: 900,
    ttftMs: 200,
    inputTokens: 10,
    outputTokens: 5,
    reasoningTokens: null,
    cacheReadTokens: null,
    cacheCreationTokens: null,
    costUsd: null,
    statusCode: null,
    error: null,
    attempt: null,
    sessionId: "s-1",
    requestId: null,
    ...overrides,
  };
}

test("canary is off by default: a missing canary.json sends nothing even when keys are set", async () => {
  const config = await loadCanaryConfig(join(await mkdtemp(join(tmpdir(), "tfh-canary-none-")), "canary.json"));
  assert.equal(config.enabled, false);
  assert.deepEqual(config.providers, {});
  const { storePath } = await storeIn();
  const { transport, sent } = scripted([]);
  const pass = await runCanaryPass({ config: configWith({ enabled: false }), env: KEYS, storePath, nowMs: NOW, transport });
  assert.equal(sent.length, 0);
  assert.deepEqual(pass.results, []);
  assert.deepEqual(
    pass.skipped.map((s) => s.reason),
    ["canary is disabled; set enabled to true in canary.json", "canary is disabled; set enabled to true in canary.json"],
  );
  await assert.rejects(stat(storePath));
});

test("canary.json validation names the field that is wrong", () => {
  const rejects = (raw, pattern) => assert.throws(() => canaryConfigFrom(raw), (error) => error instanceof InvalidCanaryConfig && pattern.test(error.message), pattern.source);
  rejects({ enabled: "yes" }, /enabled must be true or false/);
  rejects({ enabled: true, maxCa: 2 }, /unknown keys: maxCa/);
  rejects({ maxTokens: 0 }, /maxTokens must be a whole number from 1 to 64/);
  rejects({ intervalMinutes: 1 }, /intervalMinutes must be/);
  rejects({ timeoutMs: 10 }, /timeoutMs must be/);
  rejects({ providers: { mistral: {} } }, /unknown provider "mistral"/);
  rejects({ providers: { anthropic: { modle: "x" } } }, /unknown keys: modle/);
  rejects({ providers: { anthropic: { model: "" } } }, /needs a model name/);
  rejects({ providers: { anthropic: { baseUrl: "ftp://example.invalid" } } }, /must be http or https/);
  rejects({ providers: { anthropic: { baseUrl: "not a url" } } }, /baseUrl is not a URL/);
});

test("a canary.json that is not JSON stops the run with its path", async () => {
  const path = join(await mkdtemp(join(tmpdir(), "tfh-canary-json-")), "canary.json");
  await writeFile(path, "{ enabled: true");
  await assert.rejects(loadCanaryConfig(path), (error) => error instanceof InvalidCanaryConfig && error.message.includes(path));
});

test("the plan sends one prompt to each configured provider that has a key and says why it skipped the rest", () => {
  const config = configWith({ enabled: true, providers: { anthropic: {}, xai: {}, openai: {}, google: {} } });
  const plan = planCanaryPass({ config, env: { ANTHROPIC_API_KEY: KEYS.ANTHROPIC_API_KEY, GOOGLE_API_KEY: KEYS.GOOGLE_API_KEY }, calls: [], nowMs: NOW });
  assert.deepEqual(plan.planned.map((p) => p.provider), ["anthropic", "google"]);
  assert.deepEqual(plan.skipped, [
    { provider: "xai", reason: "no API key in XAI_API_KEY" },
    { provider: "openai", reason: "no API key in OPENAI_API_KEY" },
  ]);
});

test("the daily budget counts only canary rows from the last 24 hours and stops the pass when it is used up", () => {
  const calls = [
    parseCall(JSON.stringify({ provider: "anthropic", model: "m", ok: true, at: new Date(NOW - HOUR).toISOString(), durationMs: 1, canary: true })),
    parseCall(JSON.stringify({ provider: "openai", model: "m", ok: true, at: new Date(NOW - 2 * HOUR).toISOString(), durationMs: 1, canary: true })),
    parseCall(JSON.stringify({ provider: "openai", model: "m", ok: true, at: new Date(NOW - 25 * HOUR).toISOString(), durationMs: 1, canary: true })),
    parseCall(JSON.stringify({ provider: "openai", model: "m", ok: true, at: new Date(NOW - HOUR).toISOString(), durationMs: 1 })),
  ];
  assert.equal(canaryCallsIn(calls, NOW), 2);
  const config = configWith({ enabled: true, maxCallsPerDay: 3, providers: { anthropic: {}, openai: {}, xai: {} } });
  const plan = planCanaryPass({ config, env: { ...KEYS }, calls, nowMs: NOW });
  assert.deepEqual(plan.planned.map((p) => p.provider), ["anthropic"]);
  assert.deepEqual(plan.skipped.map((s) => s.provider), ["xai", "openai"]);
  assert.match(plan.skipped[0].reason, /daily canary budget of 3 calls is used up/);
});

test("a pass records each outcome as a canary row with no prompt, scrubs the error, and keeps user sessions clean", async () => {
  const { storePath } = await storeIn();
  const { transport, sent } = scripted([
    { statusCode: 200, error: null, durationMs: 150 },
    { statusCode: null, error: "connect failed Bearer sk-proj-testkey123456", durationMs: 90 },
  ]);
  const config = configWith({ enabled: true, providers: { anthropic: {}, openai: {} } });
  const pass = await runCanaryPass({ config, env: KEYS, storePath, nowMs: NOW, transport });

  assert.deepEqual(pass.results, [
    { provider: "anthropic", model: "claude-haiku-4-5", ok: true, statusCode: 200, durationMs: 150, error: null },
    { provider: "openai", model: "gpt-6-luna", ok: false, statusCode: null, durationMs: 90, error: "connect failed Bearer [redacted]" },
  ]);
  assert.equal(sent[0].url.href, "https://api.anthropic.com/v1/messages");
  assert.equal(sent[0].headers["x-api-key"], KEYS.ANTHROPIC_API_KEY);
  assert.equal(sent[0].body.max_tokens, 8);

  const raw = await readFile(storePath, "utf8");
  assert.ok(!raw.includes(CANARY_PROMPT), "store holds the canary prompt");
  assert.ok(!raw.includes("sk-proj-testkey"), "store holds a key");
  assert.equal((await stat(storePath)).mode & 0o777, 0o600);
  const calls = await readCalls(storePath);
  assert.deepEqual(calls.map((c) => [c.provider, c.canary, c.sessionId]), [
    ["anthropic", true, null],
    ["openai", true, null],
  ]);
  assert.deepEqual(userCalls(calls), []);
});

test("a canary failure counts toward the error rate but never refreshes last seen", () => {
  const calls = [
    parseCall(JSON.stringify(userCall(NOW - 30 * 60_000))),
    parseCall(JSON.stringify({ provider: "anthropic", model: "claude-opus-5-5", ok: false, at: new Date(NOW - 5 * 60_000).toISOString(), statusCode: 503, error: "HTTP 503", canary: true })),
  ];
  const health = report(calls, NOW, HOUR);
  const [model] = health.providers[0].models;
  assert.equal(model.current.calls, 2);
  assert.equal(model.current.errorRate, 0.5);
  assert.equal(model.lastSeenMs, NOW - 30 * 60_000);
});

test("parseCall keeps the canary marker and userCalls removes canary rows", () => {
  const canary = parseCall(JSON.stringify({ provider: "google", model: "gemini-4-neon", ok: true, at: new Date(NOW).toISOString(), durationMs: 5, canary: true }));
  const user = parseCall(JSON.stringify(userCall(NOW)));
  assert.equal(canary.canary, true);
  assert.equal(user.canary, false);
  assert.deepEqual(userCalls([canary, user]), [user]);
});

test("each provider's request names its key in a header, never the URL, and uses the limit field its API expects", () => {
  const key = "k-123";
  const build = (provider) => CANARY_TARGETS[provider].build({ model: CANARY_TARGETS[provider].model, maxTokens: 8, key });
  const anthropic = build("anthropic");
  assert.equal(anthropic.path, "/v1/messages");
  assert.equal(anthropic.headers["x-api-key"], key);
  assert.equal(anthropic.body.max_tokens, 8);
  assert.equal(build("xai").headers.authorization, `Bearer ${key}`);
  assert.equal(build("xai").body.max_tokens, 8);
  assert.equal(build("openai").body.max_completion_tokens, 8);
  assert.equal("max_tokens" in build("openai").body, false);
  const google = build("google");
  assert.equal(google.path, "/v1beta/models/gemini-4-neon:generateContent");
  assert.equal(google.headers["x-goog-api-key"], key);
  assert.equal(google.body.generationConfig.maxOutputTokens, 8);
});

test("postJson reads the status of a real HTTP answer and an error status becomes an error", async (t) => {
  const server = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      response.writeHead(request.url === "/fail" ? 503 : 201);
      response.end("{}");
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const ok = await postJson({ url: new URL(`${base}/ok`), headers: {}, body: { a: 1 }, timeoutMs: 2000 });
  assert.deepEqual([ok.statusCode, ok.error], [201, null]);
  const failed = await postJson({ url: new URL(`${base}/fail`), headers: {}, body: {}, timeoutMs: 2000 });
  assert.deepEqual([failed.statusCode, failed.error], [503, "HTTP 503"]);
});

test("postJson gives up at its timeout and frees the socket", async (t) => {
  const server = createServer(() => {});
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const outcome = await postJson({ url: new URL(`http://127.0.0.1:${server.address().port}/hang`), headers: {}, body: {}, timeoutMs: 100 });
  assert.equal(outcome.statusCode, null);
  assert.equal(outcome.error, "timeout");
  assert.ok(outcome.durationMs < 2000, `took ${outcome.durationMs} ms`);
});

test("a refused connection is an error outcome, not a thrown exception", async () => {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  const outcome = await postJson({ url: new URL(`http://127.0.0.1:${port}/x`), headers: {}, body: {}, timeoutMs: 2000 });
  assert.equal(outcome.statusCode, null);
  assert.equal(outcome.error, "ECONNREFUSED");
});

test("a pass through a gateway keeps the gateway's path prefix and records the real HTTP outcome", async (t) => {
  const seen = [];
  const server = createServer((request, response) => {
    seen.push({ url: request.url, key: request.headers["x-api-key"] });
    request.resume();
    request.on("end", () => {
      response.writeHead(200);
      response.end("{}");
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const { storePath } = await storeIn();
  const config = configWith({ enabled: true, providers: { anthropic: { baseUrl: `http://127.0.0.1:${server.address().port}/gateway/` } } });
  const pass = await runCanaryPass({ config, env: KEYS, storePath, nowMs: NOW });
  assert.deepEqual(seen, [{ url: "/gateway/v1/messages", key: KEYS.ANTHROPIC_API_KEY }]);
  assert.equal(pass.results[0].ok, true);
  assert.equal((await readCalls(storePath))[0].canary, true);
});

test("nextDelayMs waits out the rest of the interval and never goes negative", () => {
  assert.equal(nextDelayMs(1000, 1500, 1000), 500);
  assert.equal(nextDelayMs(0, 5000, 1000), 0);
});

test("the snapshot listing shows each frozen file's reason, call count, and mode, and ignores other files", async () => {
  const dir = join(await mkdtemp(join(tmpdir(), "tfh-flight-list-")), "flight");
  assert.deepEqual(await listSnapshots(dir), []);
  writeSnapshotFile(dir, "flight-2026-12-18T12-00-00-000Z-manual-aaaaaa.json", JSON.stringify({ reason: "manual", frozenAt: "2026-12-18T12:00:00.000Z", calls: [{}] }));
  await writeFile(join(dir, "notes.txt"), "not a snapshot");
  const [snapshot] = await listSnapshots(dir);
  assert.equal(snapshot.reason, "manual");
  assert.equal(snapshot.calls, 1);
  assert.equal(snapshot.mode, "600");
});

test("canary run --dry-run prints the plan from the real CLI, sends nothing, and never prints a key", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tfh-canary-cli-"));
  const configPath = join(dir, "canary.json");
  await writeFile(configPath, JSON.stringify({ enabled: true, providers: { anthropic: {}, openai: {} } }));
  const env = { ...process.env, HOME: dir, XDG_STATE_HOME: join(dir, "state"), TRACEFLEET_CANARY_CONFIG: configPath, ...KEYS };
  const { stdout } = await execute(process.execPath, [MAIN, "canary", "run", "--dry-run"], { env });
  const plan = JSON.parse(stdout);
  assert.deepEqual(plan.planned.map((p) => [p.provider, p.model]), [
    ["anthropic", "claude-haiku-4-5"],
    ["openai", "gpt-6-luna"],
  ]);
  assert.equal(plan.skipped.length, 0);
  assert.ok(!stdout.includes(KEYS.ANTHROPIC_API_KEY));
  await assert.rejects(stat(join(dir, "state")));
});

test("canary run from the real CLI with enabled false records nothing and says it is disabled", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tfh-canary-off-"));
  const configPath = join(dir, "canary.json");
  await writeFile(configPath, JSON.stringify({ enabled: false, providers: { anthropic: {} } }));
  const env = { ...process.env, HOME: dir, XDG_STATE_HOME: join(dir, "state"), TRACEFLEET_CANARY_CONFIG: configPath, ...KEYS };
  const { stdout } = await execute(process.execPath, [MAIN, "canary", "run"], { env });
  const pass = JSON.parse(stdout);
  assert.deepEqual(pass.results, []);
  assert.match(pass.skipped[0].reason, /canary is disabled/);
  await assert.rejects(stat(join(dir, "state")));
});

test("canary watch refuses to start while canary is disabled", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tfh-canary-watch-"));
  const configPath = join(dir, "canary.json");
  await writeFile(configPath, JSON.stringify({ enabled: false, providers: { anthropic: {} } }));
  const env = { ...process.env, HOME: dir, XDG_STATE_HOME: join(dir, "state"), TRACEFLEET_CANARY_CONFIG: configPath };
  await assert.rejects(execute(process.execPath, [MAIN, "canary", "watch"], { env }), (error) => /canary is disabled/.test(error.stderr));
});
