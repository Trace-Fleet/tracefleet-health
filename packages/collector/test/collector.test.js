import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, stat } from "node:fs/promises";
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
const CODEX_FIXTURES = new URL("./fixtures/codex-0.177.4/", import.meta.url);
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

test("a Codex sampling span stores one openai call and ignores the nested attempt, catalog noise and identity", async (t) => {
  const collector = await startCollector(t);
  const response = await collector.post("/v1/traces", await readFile(new URL("sampling.json", CODEX_FIXTURES), "utf8"));
  assert.equal(response.status, 200);
  assert.deepEqual(await collector.storedCalls(), [
    {
      source: "codex",
      provider: "openai",
      model: "gpt-6.3-astra",
      ok: true,
      at: "2026-12-15T14:30:31.872Z",
      durationMs: 1432,
      ttftMs: null,
      inputTokens: null,
      outputTokens: null,
      reasoningTokens: null,
      cacheReadTokens: null,
      cacheCreationTokens: null,
      costUsd: null,
      statusCode: null,
      error: null,
      attempt: null,
      sessionId: null,
      requestId: null,
    },
    {
      source: "codex",
      provider: "openai",
      model: "gpt-6.3-astra",
      ok: true,
      at: "2026-12-15T14:30:32.000Z",
      durationMs: 128,
      ttftMs: null,
      inputTokens: null,
      outputTokens: null,
      reasoningTokens: null,
      cacheReadTokens: null,
      cacheCreationTokens: null,
      costUsd: null,
      statusCode: null,
      error: null,
      attempt: null,
      sessionId: null,
      requestId: null,
    },
  ]);
  const text = await collector.readStore();
  for (const key of [...IDENTITY_KEYS, "cwd", "prompt"]) {
    assert.ok(!text.includes(key), `store holds ${key}`);
  }
  assert.ok(!text.includes("fake@example.invalid"));
  assert.ok(!text.includes("Reply with exactly"));
  assert.ok(!text.includes("/tmp/secret-project"));
});

test("Codex sampling spans with numeric JSON timestamps still store calls", async (t) => {
  const collector = await startCollector(t);
  const body = JSON.parse(await readFile(new URL("sampling.json", CODEX_FIXTURES), "utf8"));
  for (const span of body.resourceSpans[0].scopeSpans[0].spans) {
    span.startTimeUnixNano = Number(span.startTimeUnixNano);
    span.endTimeUnixNano = Number(span.endTimeUnixNano);
  }
  const response = await collector.post("/v1/traces", JSON.stringify(body));
  assert.equal(response.status, 200);
  assert.deepEqual(
    (await collector.storedCalls()).map((call) => ({ model: call.model, ok: call.ok, durationMs: call.durationMs, requestId: call.requestId })),
    [
      { model: "gpt-6.3-astra", ok: true, durationMs: 1432, requestId: null },
      { model: "gpt-6.3-astra", ok: true, durationMs: 128, requestId: null },
    ],
  );
});

test("Codex sampling spans over protobuf store the same openai calls", async (t) => {
  const collector = await startCollector(t);
  const response = await collector.post(
    "/v1/traces",
    await readFile(new URL("sampling.pb", CODEX_FIXTURES)),
    "application/x-protobuf",
  );
  assert.equal(response.status, 200);
  assert.deepEqual(
    (await collector.storedCalls()).map((call) => ({
      source: call.source,
      provider: call.provider,
      model: call.model,
      ok: call.ok,
      durationMs: call.durationMs,
      error: call.error,
      requestId: call.requestId,
    })),
    [
      {
        source: "codex",
        provider: "openai",
        model: "gpt-6.3-astra",
        ok: true,
        durationMs: 1432,
        error: null,
        requestId: null,
      },
      {
        source: "codex",
        provider: "openai",
        model: "gpt-6.3-astra",
        ok: true,
        durationMs: 128,
        error: null,
        requestId: null,
      },
    ],
  );
});

test("an OTLP ERROR status on a sampling span stores a failed openai call", async (t) => {
  const collector = await startCollector(t);
  const response = await collector.post(
    "/v1/traces",
    JSON.stringify({
      resourceSpans: [
        {
          scopeSpans: [
            {
              spans: [
                {
                  name: "run_sampling_request",
                  startTimeUnixNano: "1797345031872000000",
                  endTimeUnixNano: "1797345032000000000",
                  status: { code: 2, message: "stream closed" },
                  attributes: [{ key: "model", value: { stringValue: "gpt-6.3-astra" } }],
                },
              ],
            },
          ],
        },
      ],
    }),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await collector.storedCalls(), [
    {
      source: "codex",
      provider: "openai",
      model: "gpt-6.3-astra",
      ok: false,
      at: "2026-12-15T14:30:32.000Z",
      durationMs: 128,
      ttftMs: null,
      inputTokens: null,
      outputTokens: null,
      reasoningTokens: null,
      cacheReadTokens: null,
      cacheCreationTokens: null,
      costUsd: null,
      statusCode: null,
      error: "stream closed",
      attempt: null,
      sessionId: null,
      requestId: null,
    },
  ]);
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
