import { once } from "node:events";
import { request } from "node:http";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { createCollector } from "@tracefleet-health/collector/server";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const MODELS = [
  { model: "claude-haiku-5-5", durationMs: 1000, ttftMs: 600, degrades: true },
  { model: "claude-sonnet-5-5", durationMs: 1800, ttftMs: 900, degrades: false },
];

export const PHASES = [
  { name: "normal", calls: 20, slowdown: 1, errorRate: 0 },
  { name: "slow", calls: 20, slowdown: 1.7, errorRate: 0 },
  { name: "failing", calls: 20, slowdown: 3, errorRate: 0.5 },
];

function random(seed) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    return state / 2 ** 31;
  };
}

function attribute(key, value) {
  return { key, value: typeof value === "number" ? { intValue: Math.round(value) } : { stringValue: value } };
}

function logRecord(call) {
  const name = call.ok ? "claude_code.api_request" : "claude_code.api_error";
  const attributes = [
    attribute("model", call.model),
    attribute("duration_ms", call.durationMs),
    attribute("event.timestamp", new Date(call.atMs).toISOString()),
  ];
  if (call.ok) {
    attributes.push(attribute("ttft_ms", call.ttftMs), attribute("cost_usd_micros", 1000));
  } else {
    attributes.push(attribute("status_code", 529), attribute("error", "Overloaded (demo)"));
  }
  return { body: { stringValue: name }, attributes };
}

function otlpLogs(calls) {
  return JSON.stringify({ resourceLogs: [{ scopeLogs: [{ logRecords: calls.map(logRecord) }] }] });
}

function jitter(rand, value) {
  return value * (0.85 + rand() * 0.3);
}

export function baselineCalls(nowMs, rand) {
  const start = nowMs - 15 * MINUTE - 7 * DAY;
  return MODELS.flatMap((p) =>
    Array.from({ length: 200 }, (_, i) => ({
      model: p.model,
      ok: true,
      atMs: start + ((i + 0.5) / 200) * 7 * DAY,
      durationMs: jitter(rand, p.durationMs),
      ttftMs: jitter(rand, p.ttftMs),
    })),
  );
}

export function phaseCalls(phase, nowMs, rand) {
  return MODELS.flatMap((p) => {
    const degraded = p.degrades;
    return Array.from({ length: phase.calls }, (_, i) => ({
      model: p.model,
      ok: !(degraded && i < phase.calls * phase.errorRate),
      atMs: nowMs - i * 1000,
      durationMs: jitter(rand, p.durationMs * (degraded ? phase.slowdown : 1)),
      ttftMs: jitter(rand, p.ttftMs * (degraded ? phase.slowdown : 1)),
    }));
  });
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

function loopbackTarget(base) {
  const url = new URL(base);
  const hostname = url.hostname.replace(/^\[(.*)\]$/, "$1");
  if (url.protocol !== "http:" || !LOOPBACK_HOSTS.has(hostname)) {
    throw new Error(`demo collector must be a loopback http URL, got ${base}`);
  }
  return { hostname, port: url.port };
}

function postLogs(base, body) {
  const target = loopbackTarget(base);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        ...target,
        path: "/v1/logs",
        method: "POST",
        headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("error", reject);
        res.on("end", () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString() }));
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

async function post(base, calls) {
  const { status, text } = await postLogs(base, otlpLogs(calls));
  if (status !== 200) throw new Error(`collector answered ${status}: ${text}`);
}

export async function runDemo({ paths, phaseMs, onPhase, sleep }) {
  await rm(dirname(paths.store), { recursive: true, force: true });
  const server = createCollector({ storePath: paths.store });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  await mkdir(dirname(paths.marker), { recursive: true, mode: 0o700 });
  await writeFile(paths.marker, JSON.stringify({ pid: process.pid, store: paths.store }), { mode: 0o600 });
  try {
    const rand = random(42);
    await post(base, baselineCalls(Date.now(), rand));
    for (const phase of PHASES) {
      await post(base, phaseCalls(phase, Date.now(), rand));
      await onPhase(phase);
      await sleep(phaseMs);
    }
  } finally {
    await rm(paths.marker, { force: true });
    server.close();
  }
}
