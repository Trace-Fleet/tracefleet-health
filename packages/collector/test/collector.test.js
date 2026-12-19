import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { connect } from "node:net";
import { createCollector } from "../src/server.js";
import { decodeLogsRequest } from "../src/protobuf.js";
import { parseLogsRequest } from "../src/otlp.js";

const FIXTURES = new URL("./fixtures/claude-code-2.1.340/", import.meta.url);
const GROK_FIXTURES = new URL("./fixtures/grok-1.0.106/", import.meta.url);
const ANTIGRAVITY_FIXTURES = new URL("./fixtures/antigravity-1.5.27/", import.meta.url);
const CODEX_LOG_FIXTURES = new URL("./fixtures/codex-0.175.0/", import.meta.url);
const CODEX_TRACE_FIXTURES = new URL("./fixtures/codex-0.177.4/", import.meta.url);
const GEMINI_FIXTURES = new URL("./fixtures/gemini-cli-0.34.0/", import.meta.url);
const IDENTITY_KEYS = [
  "user.id",
  "user.email",
  "user.account_uuid",
  "user.account_id",
  "organization.id",
  "prompt",
];
const FAKE_USER_ID = "deadbeef".repeat(8);

async function fixture(name) {
  return readFile(new URL(name, FIXTURES), "utf8");
}

async function grokFixture(name) {
  return readFile(new URL(name, GROK_FIXTURES));
}

async function antigravityFixture(name) {
  return readFile(new URL(name, ANTIGRAVITY_FIXTURES));
}

async function codexFixture(name) {
  return readFile(new URL(name, CODEX_LOG_FIXTURES), "utf8");
}

function codexCall(fields) {
  return {
    source: "codex",
    provider: "openai",
    model: "gpt-6.2-astra",
    ok: true,
    inputTokens: null,
    outputTokens: null,
    reasoningTokens: null,
    cacheReadTokens: null,
    cacheCreationTokens: null,
    ttftMs: null,
    costUsd: null,
    statusCode: null,
    error: null,
    attempt: null,
    requestId: null,
    ...fields,
  };
}

function antigravityCall(fields) {
  return {
    source: "antigravity",
    provider: "google",
    model: "gemini-4-neon",
    ok: true,
    cacheCreationTokens: 0,
    costUsd: null,
    statusCode: null,
    error: null,
    attempt: null,
    ...fields,
  };
}

const ANTIGRAVITY_FAILURE = {
  ok: false,
  at: "2026-12-10T00:04:07.108Z",
  durationMs: null,
  ttftMs: null,
  inputTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
  cacheReadTokens: 0,
  error: "generator_error",
  sessionId: "00000000-0000-4000-8000-000000000009",
  requestId: null,
};

async function startCollector(t) {
  const dir = await mkdtemp(join(tmpdir(), "tfh-collector-"));
  const storePath = join(dir, "state", "calls.jsonl");
  const server = createCollector({ storePath });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, contentType = "application/json") =>
    fetch(base + path, { method: "POST", headers: { "content-type": contentType }, body });
  const readStore = () => readFile(storePath, "utf8").catch(() => "");
  const storedCalls = async () =>
    (await readStore()).split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return { base, post, storePath, readStore, storedCalls };
}

test("real auth-error logs store two failed calls without identity", async (t) => {
  const collector = await startCollector(t);
  const response = await collector.post("/v1/logs", await fixture("logs.json"));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {});

  const calls = await collector.storedCalls();
  assert.equal(calls.length, 2);
  assert.deepEqual(
    calls.map((call) => ({
      source: call.source,
      provider: call.provider,
      model: call.model,
      ok: call.ok,
      at: call.at,
      durationMs: call.durationMs,
      statusCode: call.statusCode,
      attempt: call.attempt,
      requestId: call.requestId,
      sessionId: call.sessionId,
    })),
    [
      {
        source: "claude_code",
        provider: "anthropic",
        model: "claude-haiku-5-5",
        ok: false,
        at: "2026-12-09T01:14:07.001Z",
        durationMs: 6,
        statusCode: null,
        attempt: 1,
        requestId: null,
        sessionId: "e1a90450-24e9-4b02-9721-1d3e6ae07a46",
      },
      {
        source: "claude_code",
        provider: "anthropic",
        model: "claude-opus-5-5",
        ok: false,
        at: "2026-12-09T01:14:07.002Z",
        durationMs: 7,
        statusCode: null,
        attempt: 1,
        requestId: null,
        sessionId: "e1a90450-24e9-4b02-9721-1d3e6ae07a46",
      },
    ],
  );
  for (const call of calls) {
    assert.match(call.error, /^Could not resolve authentication method/);
  }

  const text = await collector.readStore();
  for (const key of IDENTITY_KEYS) assert.ok(!text.includes(key), `store holds ${key}`);
  assert.ok(!text.includes(FAKE_USER_ID));
});

test("documented api_request stores a successful call with tokens, cost and ttft, and no reasoning tokens", async (t) => {
  const collector = await startCollector(t);
  const response = await collector.post("/v1/logs", await fixture("api-request.documented.json"));
  assert.equal(response.status, 200);

  assert.deepEqual(await collector.storedCalls(), [
    {
      source: "claude_code",
      provider: "anthropic",
      model: "claude-opus-5-5",
      ok: true,
      at: "2026-12-09T01:15:00.000Z",
      durationMs: 2450,
      ttftMs: 610,
      inputTokens: 1200,
      outputTokens: 85,
      reasoningTokens: null,
      cacheReadTokens: 18000,
      cacheCreationTokens: 2400,
      costUsd: 0.0123,
      statusCode: null,
      error: null,
      attempt: null,
      sessionId: "00000000-0000-4000-8000-000000000003",
      requestId: "req_fake0000000000000001",
    },
  ]);
  const text = await collector.readStore();
  for (const key of IDENTITY_KEYS) assert.ok(!text.includes(key), `store holds ${key}`);
  assert.ok(!text.includes("fake@example.invalid"));
});

function apiErrorLogs(attributes) {
  return JSON.stringify({
    resourceLogs: [
      {
        scopeLogs: [
          {
            logRecords: [
              {
                timeUnixNano: "1796778847001000000",
                body: { stringValue: "claude_code.api_error" },
                attributes: Object.entries(attributes).map(([key, value]) => ({ key, value })),
              },
            ],
          },
        ],
      },
    ],
  });
}

test("api_error keeps an HTTP status code and caps the error at 500 chars", async (t) => {
  const collector = await startCollector(t);
  await collector.post(
    "/v1/logs",
    apiErrorLogs({
      "event.timestamp": { stringValue: "2026-12-09T02:00:00.000Z" },
      model: { stringValue: "claude-opus-5-5" },
      error: { stringValue: "x".repeat(2000) },
      status_code: { stringValue: "529" },
      duration_ms: { intValue: "30000" },
      attempt: { intValue: 3 },
    }),
  );
  const [call] = await collector.storedCalls();
  assert.equal(call.ok, false);
  assert.equal(call.statusCode, 529);
  assert.equal(call.attempt, 3);
  assert.equal(call.durationMs, 30000);
  assert.equal(call.error.length, 500);
});

test("an event without event.timestamp takes its time from timeUnixNano to the exact millisecond", async (t) => {
  const collector = await startCollector(t);
  const body = JSON.parse(
    apiErrorLogs({ model: { stringValue: "claude-opus-5-5" }, duration_ms: { intValue: "12" } }),
  );
  body.resourceLogs[0].scopeLogs[0].logRecords[0].timeUnixNano = "1796778847250000000";
  await collector.post("/v1/logs", JSON.stringify(body));
  const [call] = await collector.storedCalls();
  assert.equal(call.at, "2026-12-09T01:14:07.250Z");
});

test("an api event missing its model or duration is dropped", async (t) => {
  const collector = await startCollector(t);
  const response = await collector.post(
    "/v1/logs",
    apiErrorLogs({ "event.timestamp": { stringValue: "2026-12-09T02:00:00.000Z" } }),
  );
  assert.equal(response.status, 200);
  assert.equal(await collector.readStore(), "");
});

test("an api_error without a duration is kept with durationMs null, an api_request without one is dropped", async (t) => {
  const collector = await startCollector(t);
  const grokEvent = (name, attributes) => ({
    timeUnixNano: "1796823660250000000",
    eventName: name,
    attributes: Object.entries(attributes).map(([key, value]) => ({ key, value })),
  });
  const body = JSON.stringify({
    resourceLogs: [
      {
        scopeLogs: [
          {
            logRecords: [
              grokEvent("grok_code.api_error", {
                model: { stringValue: "grok-4.7" },
                error_category: { stringValue: "network" },
              }),
              grokEvent("grok_code.api_request", { model: { stringValue: "grok-4.7" } }),
            ],
          },
        ],
      },
    ],
  });
  assert.equal((await collector.post("/v1/logs", body)).status, 200);
  const calls = await collector.storedCalls();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].ok, false);
  assert.equal(calls[0].durationMs, null);
  assert.equal(calls[0].error, "network");
  assert.equal(calls[0].at, "2026-12-09T13:41:00.250Z");
});

test("events outside the registry are dropped, including Object prototype names", async (t) => {
  const collector = await startCollector(t);
  const body = JSON.stringify({
    resourceLogs: [
      {
        scopeLogs: [
          {
            logRecords: ["claude_code.user_prompt", "toString", "constructor"].map((name) => ({
              body: { stringValue: name },
              attributes: [],
            })),
          },
        ],
      },
    ],
  });
  const response = await collector.post("/v1/logs", body);
  assert.equal(response.status, 200);
  assert.equal(await collector.readStore(), "");
});

test("metrics and traces are accepted and store nothing", async (t) => {
  const collector = await startCollector(t);
  const metrics = await collector.post("/v1/metrics", await fixture("metrics.json"));
  assert.equal(metrics.status, 200);
  assert.deepEqual(await metrics.json(), {});
  const traces = await collector.post("/v1/traces", JSON.stringify({ resourceSpans: [] }));
  assert.equal(traces.status, 200);
  assert.equal(await collector.readStore(), "");
});

test("Codex sampling spans are accepted and store nothing", async (t) => {
  const collector = await startCollector(t);
  const json = await collector.post("/v1/traces", await readFile(new URL("sampling.json", CODEX_TRACE_FIXTURES), "utf8"));
  assert.equal(json.status, 200);
  const protobuf = await collector.post(
    "/v1/traces",
    await readFile(new URL("sampling.pb", CODEX_TRACE_FIXTURES)),
    "application/x-protobuf",
  );
  assert.equal(protobuf.status, 200);
  assert.equal(await collector.readStore(), "");
});

test("a real Codex call split across two requests is timed from its request, and the warm-up is not a call", async (t) => {
  const collector = await startCollector(t);
  await collector.post("/v1/logs", await codexFixture("plain-request.json"));
  assert.deepEqual(await collector.storedCalls(), []);
  await collector.post("/v1/logs", await codexFixture("plain-reply.json"));
  assert.deepEqual(await collector.storedCalls(), [
    codexCall({
      at: "2026-12-10T21:42:41.655Z",
      durationMs: 2079,
      ttftMs: 2021,
      inputTokens: 21254,
      outputTokens: 5,
      reasoningTokens: 0,
      cacheReadTokens: 13568,
      cacheCreationTokens: 0,
      sessionId: "00000000-0000-4000-8000-000000000001",
    }),
  ]);
});

test("a real Codex turn with a tool stores one call per model request and none of the tool's text", async (t) => {
  const collector = await startCollector(t);
  await collector.post("/v1/logs", await codexFixture("tool.json"));
  const calls = await collector.storedCalls();
  assert.deepEqual(
    calls.map((call) => [call.ok, call.at, call.durationMs, call.ttftMs, call.outputTokens]),
    [
      [true, "2026-12-10T21:42:52.077Z", 3239, 2810, 36],
      [true, "2026-12-10T21:42:54.174Z", 2004, 1900, 6],
    ],
  );
  const text = await collector.readStore();
  for (const key of ["email", "account", "arguments", "output\"", "prompt"]) {
    assert.ok(!text.includes(key), `store holds ${key}`);
  }
});

test("a real Codex call the model refuses is a failed call with its message", async (t) => {
  const collector = await startCollector(t);
  await collector.post("/v1/logs", await codexFixture("refused.json"));
  assert.deepEqual(await collector.storedCalls(), [
    codexCall({
      model: "gpt-6.2-nonexistent",
      ok: false,
      at: "2026-12-10T21:43:57.442Z",
      durationMs: 297,
      error: "The 'gpt-6.2-nonexistent' model is not supported when using Codex with a ChatGPT account.",
      sessionId: "00000000-0000-4000-8000-000000000004",
    }),
  ]);
});

test("a real Codex reply that drops partway fails, and so does each HTTPS retry, but not a WebSocket reconnect", async (t) => {
  const collector = await startCollector(t);
  await collector.post("/v1/logs", await codexFixture("dropped.json"));
  const calls = await collector.storedCalls();
  assert.deepEqual(
    calls.map((call) => [call.ok, call.at, call.durationMs, call.attempt, call.error.slice(0, 37)]),
    [
      [false, "2026-12-10T21:44:23.599Z", 5833, null, "stream disconnected before completion"],
      [false, "2026-12-10T21:44:29.788Z", 10, 1, "error sending request"],
      [false, "2026-12-10T21:44:30.003Z", 0, 2, "error sending request"],
    ],
  );
});

test("a Codex call over HTTPS is timed from when its request was sent, and model list fetches are not calls", async (t) => {
  const collector = await startCollector(t);
  const event = (attributes) => ({
    timeUnixNano: "0",
    eventName: "event otel/src/events/session_telemetry.rs:1",
    attributes: Object.entries(attributes).map(([key, value]) => ({ key, value: { stringValue: value } })),
  });
  const shared = { model: "gpt-6.2-astra", "conversation.id": "c1" };
  const request = { ...shared, "event.name": "codex.api_request", endpoint: "/responses" };
  const logRecords = [
    event({ "event.name": "codex.api_request", endpoint: "/models", duration_ms: "900", "error.message": "error sending request" }),
    event({
      ...request,
      "event.timestamp": "2026-12-10T10:00:01.000Z",
      duration_ms: "400",
      "http.response.status_code": "503",
      attempt: "0",
    }),
    event({
      ...request,
      "event.timestamp": "2026-12-10T10:00:02.000Z",
      duration_ms: "300",
      "http.response.status_code": "200",
      attempt: "1",
    }),
    event({
      ...shared,
      "event.name": "codex.sse_event",
      "event.kind": "response.completed",
      "event.timestamp": "2026-12-10T10:00:03.000Z",
      ttft_ms: "500",
    }),
  ];
  await collector.post("/v1/logs", JSON.stringify({ resourceLogs: [{ scopeLogs: [{ logRecords }] }] }));
  const calls = await collector.storedCalls();
  assert.deepEqual(
    calls.map((call) => [call.ok, call.durationMs, call.statusCode, call.attempt, call.error, call.requestId]),
    [
      [false, 400, 503, 1, null, null],
      [true, 1300, null, null, null, null],
    ],
  );
});

test("Codex requestId stays null and never uses turn_id", async (t) => {
  const collector = await startCollector(t);
  await collector.post("/v1/logs", await codexFixture("plain-request.json"));
  await collector.post("/v1/logs", await codexFixture("plain-reply.json"));
  const [call] = await collector.storedCalls();
  assert.equal(call.requestId, null);
  const text = await collector.readStore();
  assert.ok(!text.includes("turn_id"));
});

test("Codex replies that arrive before their request still time once the request lands", async (t) => {
  const collector = await startCollector(t);
  await collector.post("/v1/logs", await codexFixture("plain-reply.json"));
  assert.deepEqual(await collector.storedCalls(), []);
  await collector.post("/v1/logs", await codexFixture("plain-request.json"));
  assert.deepEqual(await collector.storedCalls(), [
    codexCall({
      at: "2026-12-10T21:42:41.655Z",
      durationMs: 2079,
      ttftMs: 2021,
      inputTokens: 21254,
      outputTokens: 5,
      reasoningTokens: 0,
      cacheReadTokens: 13568,
      cacheCreationTokens: 0,
      sessionId: "00000000-0000-4000-8000-000000000001",
    }),
  ]);
});

test("Codex queues multiple in-flight requests per conversation instead of overwriting", async (t) => {
  const collector = await startCollector(t);
  const event = (attributes) => ({
    timeUnixNano: "0",
    eventName: "event otel/src/events/session_telemetry.rs:1",
    attributes: Object.entries(attributes).map(([key, value]) => ({
      key,
      value: typeof value === "number" ? { intValue: String(value) } : { stringValue: value },
    })),
  });
  const conversation = "00000000-0000-4000-8000-000000000099";
  const shared = { model: "gpt-6.3-astra", "conversation.id": conversation };
  await collector.post(
    "/v1/logs",
    JSON.stringify({
      resourceLogs: [
        {
          scopeLogs: [
            {
              logRecords: [
                event({
                  ...shared,
                  "event.name": "codex.websocket_request",
                  "event.timestamp": "2026-12-10T10:00:00.000Z",
                  duration_ms: "0",
                }),
                event({
                  ...shared,
                  "event.name": "codex.websocket_request",
                  "event.timestamp": "2026-12-10T10:00:05.000Z",
                  duration_ms: "0",
                }),
              ],
            },
          ],
        },
      ],
    }),
  );
  await collector.post(
    "/v1/logs",
    JSON.stringify({
      resourceLogs: [
        {
          scopeLogs: [
            {
              logRecords: [
                event({
                  ...shared,
                  "event.name": "codex.sse_event",
                  "event.kind": "response.completed",
                  "event.timestamp": "2026-12-10T10:00:02.000Z",
                  ttft_ms: 500,
                  input_token_count: "100",
                  output_token_count: "10",
                  cached_token_count: "20",
                  cache_write_token_count: "0",
                  reasoning_token_count: "1",
                }),
                event({
                  ...shared,
                  "event.name": "codex.sse_event",
                  "event.kind": "response.completed",
                  "event.timestamp": "2026-12-10T10:00:08.000Z",
                  ttft_ms: 400,
                  input_token_count: "200",
                  output_token_count: "20",
                  cached_token_count: "50",
                  cache_write_token_count: "0",
                  reasoning_token_count: "2",
                }),
              ],
            },
          ],
        },
      ],
    }),
  );
  assert.deepEqual(
    (await collector.storedCalls()).map((call) => [call.durationMs, call.inputTokens, call.outputTokens, call.reasoningTokens]),
    [
      [2000, 100, 10, 1],
      [3000, 200, 20, 2],
    ],
  );
});

test("a token-bearing Codex reply without ttft is stored, and a zero-output warm-up is not", async (t) => {
  const collector = await startCollector(t);
  const event = (attributes) => ({
    timeUnixNano: "0",
    eventName: "event otel/src/events/session_telemetry.rs:1",
    attributes: Object.entries(attributes).map(([key, value]) => ({ key, value: { stringValue: value } })),
  });
  const shared = { model: "gpt-6.3-astra", "conversation.id": "warm" };
  await collector.post(
    "/v1/logs",
    JSON.stringify({
      resourceLogs: [
        {
          scopeLogs: [
            {
              logRecords: [
                event({
                  ...shared,
                  "event.name": "codex.websocket_request",
                  "event.timestamp": "2026-12-10T10:00:00.000Z",
                  duration_ms: "0",
                }),
                event({
                  ...shared,
                  "event.name": "codex.sse_event",
                  "event.kind": "response.completed",
                  "event.timestamp": "2026-12-10T10:00:01.000Z",
                  input_token_count: "2",
                  output_token_count: "0",
                  cached_token_count: "0",
                  cache_write_token_count: "0",
                  reasoning_token_count: "0",
                }),
                event({
                  ...shared,
                  "conversation.id": "real",
                  "event.name": "codex.websocket_request",
                  "event.timestamp": "2026-12-10T10:00:02.000Z",
                  duration_ms: "0",
                }),
                event({
                  ...shared,
                  "conversation.id": "real",
                  "event.name": "codex.sse_event",
                  "event.kind": "response.completed",
                  "event.timestamp": "2026-12-10T10:00:03.500Z",
                  input_token_count: "21254",
                  output_token_count: "5",
                  cached_token_count: "13568",
                  cache_write_token_count: "0",
                  reasoning_token_count: "0",
                }),
              ],
            },
          ],
        },
      ],
    }),
  );
  assert.deepEqual(await collector.storedCalls(), [
    codexCall({
      model: "gpt-6.3-astra",
      at: "2026-12-10T10:00:03.500Z",
      durationMs: 1500,
      ttftMs: null,
      inputTokens: 21254,
      outputTokens: 5,
      reasoningTokens: 0,
      cacheReadTokens: 13568,
      cacheCreationTokens: 0,
      sessionId: "real",
    }),
  ]);
});

test("malformed OTLP traces get 400 and store nothing", async (t) => {
  const collector = await startCollector(t);
  const badJson = await collector.post("/v1/traces", JSON.stringify({ resourceSpans: {} }));
  assert.equal(badJson.status, 400);
  const badPb = await collector.post("/v1/traces", new Uint8Array([10, 127]), "application/x-protobuf");
  assert.equal(badPb.status, 400);
  assert.equal(await collector.readStore(), "");
});

test("Codex SSE errors that are not response.completed are not stored as a second failure", async (t) => {
  const collector = await startCollector(t);
  const event = (attributes) => ({
    timeUnixNano: "0",
    eventName: "event otel/src/events/session_telemetry.rs:1",
    attributes: Object.entries(attributes).map(([key, value]) => ({ key, value: { stringValue: value } })),
  });
  const shared = { model: "gpt-6.2-astra", "conversation.id": "https-fail" };
  await collector.post(
    "/v1/logs",
    JSON.stringify({
      resourceLogs: [
        {
          scopeLogs: [
            {
              logRecords: [
                event({
                  ...shared,
                  "event.name": "codex.websocket_request",
                  "event.timestamp": "2026-12-10T10:00:00.000Z",
                  duration_ms: "0",
                }),
                event({
                  ...shared,
                  "event.name": "codex.sse_event",
                  "event.kind": "response.failed",
                  "event.timestamp": "2026-12-10T10:00:01.100Z",
                  "error.message": "stream disconnected",
                }),
                event({
                  ...shared,
                  "event.name": "codex.sse_event",
                  "event.kind": "response.completed",
                  "event.timestamp": "2026-12-10T10:00:01.100Z",
                  "error.message": "stream disconnected",
                }),
              ],
            },
          ],
        },
      ],
    }),
  );
  assert.deepEqual(
    (await collector.storedCalls()).map((call) => [call.ok, call.durationMs, call.error, call.requestId]),
    [[false, 1100, "stream disconnected", null]],
  );
});

test("a warm-up reply after a newer request does not steal that request's sent time", async (t) => {
  const collector = await startCollector(t);
  const event = (attributes) => ({
    timeUnixNano: "0",
    eventName: "event otel/src/events/session_telemetry.rs:1",
    attributes: Object.entries(attributes).map(([key, value]) => ({ key, value: { stringValue: value } })),
  });
  const shared = { model: "gpt-6.2-astra", "conversation.id": "00000000-0000-4000-8000-000000000001" };
  await collector.post(
    "/v1/logs",
    JSON.stringify({
      resourceLogs: [
        {
          scopeLogs: [
            {
              logRecords: [
                event({
                  ...shared,
                  "event.name": "codex.websocket_request",
                  "event.timestamp": "2026-12-10T21:42:39.579Z",
                  duration_ms: "3",
                }),
                event({
                  ...shared,
                  "event.name": "codex.sse_event",
                  "event.kind": "response.completed",
                  "event.timestamp": "2026-12-10T21:42:39.221Z",
                  input_token_count: "2",
                  output_token_count: "0",
                  cached_token_count: "0",
                  cache_write_token_count: "0",
                  reasoning_token_count: "0",
                }),
              ],
            },
          ],
        },
      ],
    }),
  );
  await collector.post("/v1/logs", await codexFixture("plain-reply.json"));
  assert.deepEqual(await collector.storedCalls(), [
    codexCall({
      at: "2026-12-10T21:42:41.655Z",
      durationMs: 2079,
      ttftMs: 2021,
      inputTokens: 21254,
      outputTokens: 5,
      reasoningTokens: 0,
      cacheReadTokens: 13568,
      cacheCreationTokens: 0,
      sessionId: "00000000-0000-4000-8000-000000000001",
    }),
  ]);
});

test("an early warm-up reply still consumes its later send", async (t) => {
  const collector = await startCollector(t);
  const event = (attributes) => ({
    timeUnixNano: "0",
    eventName: "event otel/src/events/session_telemetry.rs:1",
    attributes: Object.entries(attributes).map(([key, value]) => ({
      key,
      value: typeof value === "number" ? { intValue: String(value) } : { stringValue: value },
    })),
  });
  const shared = { model: "gpt-6.3-astra", "conversation.id": "early-warm" };
  await collector.post(
    "/v1/logs",
    JSON.stringify({
      resourceLogs: [
        {
          scopeLogs: [
            {
              logRecords: [
                event({
                  ...shared,
                  "event.name": "codex.sse_event",
                  "event.kind": "response.completed",
                  "event.timestamp": "2026-12-10T10:00:01.000Z",
                  input_token_count: "2",
                  output_token_count: "0",
                  cached_token_count: "0",
                  cache_write_token_count: "0",
                  reasoning_token_count: "0",
                }),
              ],
            },
          ],
        },
      ],
    }),
  );
  await collector.post(
    "/v1/logs",
    JSON.stringify({
      resourceLogs: [
        {
          scopeLogs: [
            {
              logRecords: [
                event({
                  ...shared,
                  "event.name": "codex.websocket_request",
                  "event.timestamp": "2026-12-10T10:00:00.500Z",
                  duration_ms: "0",
                }),
              ],
            },
          ],
        },
      ],
    }),
  );
  await collector.post(
    "/v1/logs",
    JSON.stringify({
      resourceLogs: [
        {
          scopeLogs: [
            {
              logRecords: [
                event({
                  ...shared,
                  "event.name": "codex.sse_event",
                  "event.kind": "response.completed",
                  "event.timestamp": "2026-12-10T10:00:03.000Z",
                  ttft_ms: 400,
                  input_token_count: "100",
                  output_token_count: "10",
                  cached_token_count: "20",
                  cache_write_token_count: "0",
                  reasoning_token_count: "1",
                }),
              ],
            },
          ],
        },
      ],
    }),
  );
  assert.deepEqual(await collector.storedCalls(), []);
  await collector.post(
    "/v1/logs",
    JSON.stringify({
      resourceLogs: [
        {
          scopeLogs: [
            {
              logRecords: [
                event({
                  ...shared,
                  "event.name": "codex.websocket_request",
                  "event.timestamp": "2026-12-10T10:00:02.000Z",
                  duration_ms: "0",
                }),
              ],
            },
          ],
        },
      ],
    }),
  );
  assert.deepEqual(
    (await collector.storedCalls()).map((call) => [call.durationMs, call.inputTokens, call.outputTokens, call.requestId]),
    [[1000, 100, 10, null]],
  );
});

test("a same-batch real reply does not steal a queued warm-up's send", async (t) => {
  const collector = await startCollector(t);
  const event = (attributes) => ({
    timeUnixNano: "0",
    eventName: "event otel/src/events/session_telemetry.rs:1",
    attributes: Object.entries(attributes).map(([key, value]) => ({
      key,
      value: typeof value === "number" ? { intValue: String(value) } : { stringValue: value },
    })),
  });
  const shared = { model: "gpt-6.3-astra", "conversation.id": "same-batch-warm" };
  await collector.post(
    "/v1/logs",
    JSON.stringify({
      resourceLogs: [
        {
          scopeLogs: [
            {
              logRecords: [
                event({
                  ...shared,
                  "event.name": "codex.sse_event",
                  "event.kind": "response.completed",
                  "event.timestamp": "2026-12-10T10:00:01.000Z",
                  input_token_count: "2",
                  output_token_count: "0",
                  cached_token_count: "0",
                  cache_write_token_count: "0",
                  reasoning_token_count: "0",
                }),
              ],
            },
          ],
        },
      ],
    }),
  );
  await collector.post(
    "/v1/logs",
    JSON.stringify({
      resourceLogs: [
        {
          scopeLogs: [
            {
              logRecords: [
                event({
                  ...shared,
                  "event.name": "codex.websocket_request",
                  "event.timestamp": "2026-12-10T10:00:00.500Z",
                  duration_ms: "0",
                }),
                event({
                  ...shared,
                  "event.name": "codex.sse_event",
                  "event.kind": "response.completed",
                  "event.timestamp": "2026-12-10T10:00:03.000Z",
                  ttft_ms: 400,
                  input_token_count: "100",
                  output_token_count: "10",
                  cached_token_count: "20",
                  cache_write_token_count: "0",
                  reasoning_token_count: "1",
                }),
              ],
            },
          ],
        },
      ],
    }),
  );
  assert.deepEqual(await collector.storedCalls(), []);
  await collector.post(
    "/v1/logs",
    JSON.stringify({
      resourceLogs: [
        {
          scopeLogs: [
            {
              logRecords: [
                event({
                  ...shared,
                  "event.name": "codex.websocket_request",
                  "event.timestamp": "2026-12-10T10:00:02.000Z",
                  duration_ms: "0",
                }),
              ],
            },
          ],
        },
      ],
    }),
  );
  assert.deepEqual(
    (await collector.storedCalls()).map((call) => [call.durationMs, call.inputTokens, call.outputTokens, call.requestId]),
    [[1000, 100, 10, null]],
  );
});

test("a delayed warm-up send still matches when a later send arrived first", async (t) => {
  const collector = await startCollector(t);
  const event = (attributes) => ({
    timeUnixNano: "0",
    eventName: "event otel/src/events/session_telemetry.rs:1",
    attributes: Object.entries(attributes).map(([key, value]) => ({
      key,
      value: typeof value === "number" ? { intValue: String(value) } : { stringValue: value },
    })),
  });
  const shared = { model: "gpt-6.3-astra", "conversation.id": "unsorted-warm-send" };
  await collector.post(
    "/v1/logs",
    JSON.stringify({
      resourceLogs: [
        {
          scopeLogs: [
            {
              logRecords: [
                event({
                  ...shared,
                  "event.name": "codex.sse_event",
                  "event.kind": "response.completed",
                  "event.timestamp": "2026-12-10T10:00:01.000Z",
                  input_token_count: "2",
                  output_token_count: "0",
                  cached_token_count: "0",
                  cache_write_token_count: "0",
                  reasoning_token_count: "0",
                }),
              ],
            },
          ],
        },
      ],
    }),
  );
  await collector.post(
    "/v1/logs",
    JSON.stringify({
      resourceLogs: [
        {
          scopeLogs: [
            {
              logRecords: [
                event({
                  ...shared,
                  "event.name": "codex.websocket_request",
                  "event.timestamp": "2026-12-10T10:00:05.000Z",
                  duration_ms: "0",
                }),
                event({
                  ...shared,
                  "event.name": "codex.websocket_request",
                  "event.timestamp": "2026-12-10T10:00:00.500Z",
                  duration_ms: "0",
                }),
              ],
            },
          ],
        },
      ],
    }),
  );
  await collector.post(
    "/v1/logs",
    JSON.stringify({
      resourceLogs: [
        {
          scopeLogs: [
            {
              logRecords: [
                event({
                  ...shared,
                  "event.name": "codex.sse_event",
                  "event.kind": "response.completed",
                  "event.timestamp": "2026-12-10T10:00:07.000Z",
                  ttft_ms: 300,
                  input_token_count: "90",
                  output_token_count: "9",
                  cached_token_count: "10",
                  cache_write_token_count: "0",
                  reasoning_token_count: "0",
                }),
              ],
            },
          ],
        },
      ],
    }),
  );
  assert.deepEqual(
    (await collector.storedCalls()).map((call) => [call.durationMs, call.inputTokens, call.outputTokens, call.requestId]),
    [[2000, 90, 9, null]],
  );
});

test("a later reply keeps an earlier unmatched send for its own reply", async (t) => {
  const collector = await startCollector(t);
  const event = (attributes) => ({
    timeUnixNano: "0",
    eventName: "event otel/src/events/session_telemetry.rs:1",
    attributes: Object.entries(attributes).map(([key, value]) => ({
      key,
      value: typeof value === "number" ? { intValue: String(value) } : { stringValue: value },
    })),
  });
  const shared = { model: "gpt-6.3-astra", "conversation.id": "keep-earlier-send" };
  await collector.post(
    "/v1/logs",
    JSON.stringify({
      resourceLogs: [
        {
          scopeLogs: [
            {
              logRecords: [
                event({
                  ...shared,
                  "event.name": "codex.websocket_request",
                  "event.timestamp": "2026-12-10T10:00:00.000Z",
                  duration_ms: "0",
                }),
                event({
                  ...shared,
                  "event.name": "codex.websocket_request",
                  "event.timestamp": "2026-12-10T10:00:05.000Z",
                  duration_ms: "0",
                }),
                event({
                  ...shared,
                  "event.name": "codex.sse_event",
                  "event.kind": "response.completed",
                  "event.timestamp": "2026-12-10T10:00:08.000Z",
                  ttft_ms: 400,
                  input_token_count: "200",
                  output_token_count: "20",
                  cached_token_count: "50",
                  cache_write_token_count: "0",
                  reasoning_token_count: "2",
                }),
                event({
                  ...shared,
                  "event.name": "codex.sse_event",
                  "event.kind": "response.completed",
                  "event.timestamp": "2026-12-10T10:00:03.000Z",
                  ttft_ms: 500,
                  input_token_count: "100",
                  output_token_count: "10",
                  cached_token_count: "20",
                  cache_write_token_count: "0",
                  reasoning_token_count: "1",
                }),
              ],
            },
          ],
        },
      ],
    }),
  );
  assert.deepEqual(
    (await collector.storedCalls()).map((call) => [call.at, call.durationMs, call.inputTokens, call.outputTokens]),
    [
      ["2026-12-10T10:00:08.000Z", 3000, 200, 20],
      ["2026-12-10T10:00:03.000Z", 3000, 100, 10],
    ],
  );
});

test("a pending reply without a send does not block a later pair", async (t) => {
  const collector = await startCollector(t);
  const event = (attributes) => ({
    timeUnixNano: "0",
    eventName: "event otel/src/events/session_telemetry.rs:1",
    attributes: Object.entries(attributes).map(([key, value]) => ({
      key,
      value: typeof value === "number" ? { intValue: String(value) } : { stringValue: value },
    })),
  });
  const shared = { model: "gpt-6.3-astra", "conversation.id": "skip-blocked-reply" };
  await collector.post(
    "/v1/logs",
    JSON.stringify({
      resourceLogs: [
        {
          scopeLogs: [
            {
              logRecords: [
                event({
                  ...shared,
                  "event.name": "codex.sse_event",
                  "event.kind": "response.completed",
                  "event.timestamp": "2026-12-10T10:00:01.000Z",
                  ttft_ms: 100,
                  input_token_count: "50",
                  output_token_count: "5",
                  cached_token_count: "0",
                  cache_write_token_count: "0",
                  reasoning_token_count: "0",
                }),
                event({
                  ...shared,
                  "event.name": "codex.sse_event",
                  "event.kind": "response.completed",
                  "event.timestamp": "2026-12-10T10:00:04.000Z",
                  ttft_ms: 200,
                  input_token_count: "80",
                  output_token_count: "8",
                  cached_token_count: "10",
                  cache_write_token_count: "0",
                  reasoning_token_count: "1",
                }),
              ],
            },
          ],
        },
      ],
    }),
  );
  assert.deepEqual(await collector.storedCalls(), []);
  await collector.post(
    "/v1/logs",
    JSON.stringify({
      resourceLogs: [
        {
          scopeLogs: [
            {
              logRecords: [
                event({
                  ...shared,
                  "event.name": "codex.websocket_request",
                  "event.timestamp": "2026-12-10T10:00:02.000Z",
                  duration_ms: "0",
                }),
              ],
            },
          ],
        },
      ],
    }),
  );
  assert.deepEqual(
    (await collector.storedCalls()).map((call) => [call.at, call.durationMs, call.inputTokens, call.outputTokens, call.requestId]),
    [["2026-12-10T10:00:04.000Z", 2000, 80, 8, null]],
  );
});

test("a failed append does not erase a prior Codex request's sent time", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "tfh-collector-"));
  const storePath = join(dir, "state", "calls.jsonl");
  const server = createCollector({ storePath });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (body) =>
    fetch(`${base}/v1/logs`, { method: "POST", headers: { "content-type": "application/json" }, body });
  assert.equal((await post(await codexFixture("plain-request.json"))).status, 200);
  await mkdir(storePath, { recursive: true });
  assert.equal((await post(await codexFixture("tool.json"))).status, 500);
  await rm(storePath, { recursive: true, force: true });
  assert.equal((await post(await codexFixture("plain-reply.json"))).status, 200);
  const calls = (await readFile(storePath, "utf8"))
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].inputTokens, 21254);
  assert.equal(calls[0].requestId, null);
});

test("real Grok protobuf logs decode to event names, attributes and times", async () => {
  const events = parseLogsRequest(decodeLogsRequest(await grokFixture("logs-tool.pb")));
  assert.deepEqual(
    events.map((event) => event.name),
    ["grok_code.api_request", "grok_code.tool_decision", "grok_code.tool_result"],
  );
  const [apiRequest] = events;
  assert.equal(new Date(Number(apiRequest.timeUnixNano) / 1e6).toISOString(), "2026-12-09T13:00:18.343Z");
  assert.deepEqual(
    {
      model: apiRequest.attributes.model,
      duration_ms: apiRequest.attributes.duration_ms,
      reasoning_tokens: apiRequest.attributes.reasoning_tokens,
      cost_usd_micros: apiRequest.attributes.cost_usd_micros,
      stop_reason: apiRequest.attributes.stop_reason,
      "session.id": apiRequest.attributes["session.id"],
    },
    {
      model: "grok-4.7",
      duration_ms: 1875,
      reasoning_tokens: 26,
      cost_usd_micros: 36650,
      stop_reason: "toolcalls",
      "session.id": "00000000-0000-4000-8000-000000000008",
    },
  );
  assert.equal(events[2].attributes.success, true);
});

test("real Grok api_request logs store one xai call each with reasoning tokens and cost", async (t) => {
  const collector = await startCollector(t);
  for (const name of ["logs-plain.pb", "logs-tool.pb"]) {
    const response = await collector.post("/v1/logs", await grokFixture(name), "application/x-protobuf");
    assert.equal(response.status, 200);
  }
  const grokCall = (fields) => ({
    source: "grok_code",
    provider: "xai",
    model: "grok-4.7",
    ok: true,
    ttftMs: null,
    cacheReadTokens: 7040,
    cacheCreationTokens: 0,
    statusCode: null,
    error: null,
    attempt: null,
    requestId: null,
    ...fields,
  });
  assert.deepEqual(await collector.storedCalls(), [
    grokCall({
      at: "2026-12-09T13:00:08.539Z",
      durationMs: 1448,
      inputTokens: 23413,
      outputTokens: 31,
      reasoningTokens: 30,
      costUsd: 0.036452,
      sessionId: "00000000-0000-4000-8000-000000000002",
    }),
    grokCall({
      at: "2026-12-09T13:00:18.343Z",
      durationMs: 1875,
      inputTokens: 23425,
      outputTokens: 60,
      reasoningTokens: 26,
      costUsd: 0.03665,
      sessionId: "00000000-0000-4000-8000-000000000008",
    }),
  ]);
  const text = await collector.readStore();
  for (const key of [...IDENTITY_KEYS, "team.id", "prompt.id", "tool_use_id"]) {
    assert.ok(!text.includes(key), `store holds ${key}`);
  }
  for (const value of ["example.invalid", "fake10", "00000000-0000-4000-8000-000000000006"]) {
    assert.ok(!text.includes(value), `store holds ${value}`);
  }
});

test("documented Grok api_error stores a failed xai call with its category and status", async (t) => {
  const collector = await startCollector(t);
  const response = await collector.post(
    "/v1/logs",
    await readFile(new URL("api-error.documented.json", GROK_FIXTURES), "utf8"),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await collector.storedCalls(), [
    {
      source: "grok_code",
      provider: "xai",
      model: "grok-4.7",
      ok: false,
      at: "2026-12-09T13:41:00.250Z",
      durationMs: 30012,
      ttftMs: null,
      inputTokens: null,
      outputTokens: null,
      reasoningTokens: null,
      cacheReadTokens: null,
      cacheCreationTokens: null,
      costUsd: null,
      statusCode: 503,
      error: "server_error",
      attempt: null,
      sessionId: "00000000-0000-4000-8000-000000000021",
      requestId: null,
    },
  ]);
  const text = await collector.readStore();
  assert.ok(!text.includes("fake@example.invalid"));
  assert.ok(!text.includes("00000000-0000-4000-8000-000000000023"));
});

test("real Grok protobuf metrics are accepted and store nothing", async (t) => {
  const collector = await startCollector(t);
  const response = await collector.post("/v1/metrics", await grokFixture("metrics.pb"), "application/x-protobuf");
  assert.equal(response.status, 200);
  assert.equal(await collector.readStore(), "");
});

test("real Antigravity usage logs store one google call each, from protobuf and from JSON", async (t) => {
  const collector = await startCollector(t);
  await collector.post("/v1/logs", await antigravityFixture("logs-plain.pb"), "application/x-protobuf");
  await collector.post("/v1/logs", await antigravityFixture("logs-tool.json"));

  assert.deepEqual(await collector.storedCalls(), [
    antigravityCall({
      at: "2026-12-10T00:02:57.170Z",
      durationMs: 2072,
      ttftMs: 2028,
      inputTokens: 15164,
      outputTokens: 15,
      reasoningTokens: 13,
      cacheReadTokens: 0,
      sessionId: "00000000-0000-4000-8000-000000000001",
      requestId: "fake4-fake4-fake4-fake4",
    }),
    antigravityCall({
      at: "2026-12-10T00:03:11.490Z",
      durationMs: 3348,
      ttftMs: 3170,
      inputTokens: 2399,
      outputTokens: 81,
      reasoningTokens: 30,
      cacheReadTokens: 12961,
      sessionId: "00000000-0000-4000-8000-000000000005",
      requestId: "fake8-fake8-fake8-fake8",
    }),
  ]);
});

test("a failed Antigravity call is stored under the model name an earlier success gave its placeholder", async (t) => {
  const collector = await startCollector(t);
  await collector.post("/v1/logs", await antigravityFixture("logs-tool.json"));
  await collector.post("/v1/logs", await antigravityFixture("logs-error.json"));
  const calls = await collector.storedCalls();
  assert.deepEqual(calls[1], antigravityCall(ANTIGRAVITY_FAILURE));
});

test("a failed Antigravity call before any success keeps the placeholder model name", async (t) => {
  const collector = await startCollector(t);
  await collector.post("/v1/logs", await antigravityFixture("logs-error.json"));
  assert.deepEqual(await collector.storedCalls(), [antigravityCall({ ...ANTIGRAVITY_FAILURE, model: "MODEL_PLACEHOLDER_M534" })]);
});

test("an Antigravity reply with no streaming time takes as long as its first token", async (t) => {
  const collector = await startCollector(t);
  const body = JSON.parse(await antigravityFixture("logs-tool.json"));
  for (const record of body.resourceLogs.flatMap((r) => r.scopeLogs.flatMap((s) => s.logRecords))) {
    record.attributes = record.attributes.filter((a) => a.key !== "antigravity.streaming_duration_ms");
  }
  await collector.post("/v1/logs", JSON.stringify(body));
  const [call] = await collector.storedCalls();
  assert.deepEqual([call.ok, call.durationMs, call.ttftMs], [true, 3170, 3170]);
});

async function geminiFixture(name) {
  return readFile(new URL(name, GEMINI_FIXTURES), "utf8");
}

function geminiLog(name, attributes) {
  return JSON.stringify({
    resourceLogs: [
      {
        scopeLogs: [
          {
            logRecords: [
              {
                timeUnixNano: "1797140100000000000",
                body: { stringValue: name },
                attributes: [
                  { key: "event.name", value: { stringValue: name } },
                  ...Object.entries(attributes).map(([key, value]) => ({ key, value })),
                ],
              },
            ],
          },
        ],
      },
    ],
  });
}

test("documented Gemini CLI api_response stores one google call with split cache tokens and no identity or reply text", async (t) => {
  const collector = await startCollector(t);
  const response = await collector.post("/v1/logs", await geminiFixture("api-response.documented.json"));
  assert.equal(response.status, 200);

  assert.deepEqual(await collector.storedCalls(), [
    {
      source: "gemini_cli",
      provider: "google",
      model: "gemini-4-neon",
      ok: true,
      at: "2026-12-16T14:55:00.000Z",
      durationMs: 1840,
      ttftMs: null,
      inputTokens: 300,
      outputTokens: 42,
      reasoningTokens: 96,
      cacheReadTokens: 1000,
      cacheCreationTokens: null,
      costUsd: null,
      statusCode: 200,
      error: null,
      attempt: null,
      sessionId: "00000000-0000-4000-8000-000000000011",
      requestId: null,
    },
  ]);
  const text = await collector.readStore();
  for (const secret of ["fake@example.invalid", "installation", "00000000-0000-4000-8000-000000000012", "fake reply text"]) {
    assert.ok(!text.includes(secret), `store holds ${secret}`);
  }
});

test("documented Gemini CLI api_error stores a failed google call with its status, duration and message", async (t) => {
  const collector = await startCollector(t);
  const response = await collector.post("/v1/logs", await geminiFixture("api-error.documented.json"));
  assert.equal(response.status, 200);

  assert.deepEqual(await collector.storedCalls(), [
    {
      source: "gemini_cli",
      provider: "google",
      model: "gemini-4-neon",
      ok: false,
      at: "2026-12-16T14:56:40.000Z",
      durationMs: 310,
      ttftMs: null,
      inputTokens: null,
      outputTokens: null,
      reasoningTokens: null,
      cacheReadTokens: null,
      cacheCreationTokens: null,
      costUsd: null,
      statusCode: 429,
      error: "[429] Resource exhausted: quota for this model is used up",
      attempt: null,
      sessionId: "00000000-0000-4000-8000-000000000011",
      requestId: null,
    },
  ]);
  assert.ok(!(await collector.readStore()).includes("fake@example.invalid"));
});

test("Gemini CLI api_response with more cached than input tokens never stores a negative input count", async (t) => {
  const collector = await startCollector(t);
  await collector.post(
    "/v1/logs",
    geminiLog("gemini_cli.api_response", {
      model: { stringValue: "gemini-4-neon" },
      status_code: { intValue: "200" },
      duration_ms: { intValue: "900" },
      input_token_count: { intValue: "10" },
      cached_content_token_count: { intValue: "50" },
      output_token_count: { intValue: "3" },
      "event.timestamp": { stringValue: "2026-12-16T14:55:00.000Z" },
    }),
  );
  const [call] = await collector.storedCalls();
  assert.equal(call.inputTokens, 0);
  assert.equal(call.cacheReadTokens, 50);
});

test("Gemini CLI requests and prompt logs store nothing, so prompt text never reaches the store", async (t) => {
  const collector = await startCollector(t);
  await collector.post(
    "/v1/logs",
    geminiLog("gemini_cli.api_request", {
      model: { stringValue: "gemini-4-neon" },
      duration_ms: { intValue: "5" },
      request_text: { stringValue: "a prompt that must stay out of the store" },
      "event.timestamp": { stringValue: "2026-12-16T14:55:00.000Z" },
    }),
  );
  await collector.post(
    "/v1/logs",
    geminiLog("gemini_cli.user_prompt", {
      prompt: { stringValue: "another prompt" },
      prompt_length: { intValue: "16" },
      "event.timestamp": { stringValue: "2026-12-16T14:55:00.000Z" },
    }),
  );
  assert.equal(await collector.readStore(), "");
});

test("truncated protobuf logs get 400 and store nothing", async (t) => {
  const collector = await startCollector(t);
  const response = await collector.post("/v1/logs", new Uint8Array([10, 200, 1, 8]), "application/x-protobuf");
  assert.equal(response.status, 400);
  assert.equal(await collector.readStore(), "");
});

test("other content types get 415 naming both protocols and store nothing", async (t) => {
  const collector = await startCollector(t);
  const response = await collector.post("/v1/logs", "{}", "text/plain");
  assert.equal(response.status, 415);
  assert.match(await response.text(), /http\/json or http\/protobuf/);
  assert.equal(await collector.readStore(), "");
});

test("malformed JSON gets 400 and stores nothing", async (t) => {
  const collector = await startCollector(t);
  const response = await collector.post("/v1/logs", "{\"resourceLogs\":[");
  assert.equal(response.status, 400);
  assert.equal(await collector.readStore(), "");
});

const MAX_BODY_BYTES = 4 * 1024 * 1024;

for (const [path, contentType] of [
  ["/v1/logs", "application/json"],
  ["/v1/logs", "application/x-protobuf"],
  ["/v1/metrics", "application/x-protobuf"],
]) {
  test(`${contentType} body over 4 MiB on ${path} gets 413 and stores nothing`, async (t) => {
    const collector = await startCollector(t);
    const response = await collector.post(path, Buffer.alloc(MAX_BODY_BYTES + 1, 0x20), contentType);
    assert.equal(response.status, 413);
    assert.match(await response.text(), /4 MiB/);
    assert.equal(await collector.readStore(), "");
  });
}

test("a chunked body over 4 MiB gets 413 without a content-length", async (t) => {
  const collector = await startCollector(t);
  const chunk = Buffer.alloc(1024 * 1024, 0x20);
  const body = new ReadableStream({
    start(controller) {
      for (let i = 0; i < 5; i += 1) controller.enqueue(chunk);
      controller.close();
    },
  });
  const response = await fetch(collector.base + "/v1/logs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
    duplex: "half",
  });
  assert.equal(response.status, 413);
  assert.equal(await collector.readStore(), "");
});

test("a body of exactly 4 MiB is still read", async (t) => {
  const collector = await startCollector(t);
  const json = JSON.stringify({ resourceLogs: [] });
  const body = json + " ".repeat(MAX_BODY_BYTES - json.length);
  const response = await collector.post("/v1/logs", body);
  assert.equal(response.status, 200);
});

test("unknown paths and methods get 404", async (t) => {
  const collector = await startCollector(t);
  assert.equal((await collector.post("/v1/other", "{}")).status, 404);
  assert.equal((await fetch(collector.base + "/v1/logs")).status, 404);
});

test("store file is created with mode 0600", async (t) => {
  const collector = await startCollector(t);
  await collector.post("/v1/logs", await fixture("logs.json"));
  const { mode } = await stat(collector.storePath);
  assert.equal(mode & 0o777, 0o600);
});

async function rawRequestStatusLine(base, requestText) {
  const socket = connect(Number(new URL(base).port), "127.0.0.1");
  await once(socket, "connect");
  socket.end(requestText);
  let received = "";
  for await (const chunk of socket) received += chunk;
  return received.split("\r\n")[0];
}

test("a malformed request target gets 404 and the collector keeps serving", async (t) => {
  const collector = await startCollector(t);
  const statusLine = await rawRequestStatusLine(
    collector.base,
    "POST http://[ HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}",
  );
  assert.equal(statusLine, "HTTP/1.1 404 Not Found");
  const response = await collector.post("/v1/logs", await fixture("logs.json"));
  assert.equal(response.status, 200);
});
