import { createServer } from "node:http";
import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { parseLogsRequest } from "./otlp.js";
import { createMemory, restoreCodexQueues, snapshotCodexQueues, toApiCalls } from "./normalise.js";
import { decodeLogsRequest, decodeTracesRequest } from "./protobuf.js";

const PROTOCOL_FIX =
  "Only OTLP/HTTP is accepted. Set OTEL_EXPORTER_OTLP_PROTOCOL to http/json or http/protobuf on the exporter.";

const MAX_BODY_BYTES = 4 * 1024 * 1024;

class BadRequest extends Error {}

class PayloadTooLarge extends Error {}

function reply(response, status, body) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

function parseJson(body) {
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    throw new BadRequest("Body is not valid JSON.");
  }
}

const FORMATS = {
  "application/json": { logsRequest: parseJson, tracesRequest: parseJson, check: parseJson },
  "application/x-protobuf": { logsRequest: decodeLogsRequest, tracesRequest: decodeTracesRequest, check: () => {} },
};

function formatOf(request) {
  const mediaType = (request.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  return Object.hasOwn(FORMATS, mediaType) ? FORMATS[mediaType] : null;
}

async function readBody(request) {
  if (Number(request.headers["content-length"]) > MAX_BODY_BYTES) throw new PayloadTooLarge();
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new PayloadTooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function apiCallsFrom(format, body, memory) {
  try {
    return toApiCalls(parseLogsRequest(format.logsRequest(body)), memory);
  } catch (error) {
    if (error instanceof BadRequest) throw error;
    throw new BadRequest("Body is not an OTLP logs request.");
  }
}

function validateTraces(format, body) {
  try {
    const request = format.tracesRequest(body);
    if (!Array.isArray(request?.resourceSpans)) throw new BadRequest("Body is not an OTLP traces request.");
  } catch (error) {
    if (error instanceof BadRequest) throw error;
    throw new BadRequest("Body is not an OTLP traces request.");
  }
}

async function appendCalls(storePath, calls) {
  if (calls.length === 0) return;
  await mkdir(dirname(storePath), { recursive: true, mode: 0o700 });
  const lines = calls.map((call) => JSON.stringify(call) + "\n").join("");
  await appendFile(storePath, lines, { mode: 0o600 });
}

function createLogsQueue() {
  let tail = Promise.resolve();
  return (work) => {
    const run = tail.then(work, work);
    tail = run.then(
      () => {},
      () => {},
    );
    return run;
  };
}

export function createCollector({ storePath }) {
  const memory = createMemory();
  const enqueueLogs = createLogsQueue();
  const ignore = async (request, format) => {
    format.check(await readBody(request));
  };
  const routes = {
    "POST /v1/logs": async (request, format) => {
      const body = await readBody(request);
      await enqueueLogs(async () => {
        const queuesBefore = snapshotCodexQueues(memory);
        let calls;
        try {
          calls = apiCallsFrom(format, body, memory);
        } catch (error) {
          restoreCodexQueues(memory, queuesBefore);
          throw error;
        }
        try {
          await appendCalls(storePath, calls);
        } catch (error) {
          restoreCodexQueues(memory, queuesBefore);
          throw error;
        }
      });
    },
    "POST /v1/metrics": ignore,
    "POST /v1/traces": async (request, format) => {
      validateTraces(format, await readBody(request));
    },
  };

  return createServer(async (request, response) => {
    const route = `${request.method} ${URL.parse(request.url, "http://collector")?.pathname}`;
    if (!Object.hasOwn(routes, route)) return reply(response, 404, { message: "Not found." });
    const format = formatOf(request);
    if (format === null) return reply(response, 415, { message: PROTOCOL_FIX });
    try {
      await routes[route](request, format);
      reply(response, 200, {});
    } catch (error) {
      if (error instanceof PayloadTooLarge) {
        response.setHeader("connection", "close");
        return reply(response, 413, { message: "Body is larger than 4 MiB." });
      }
      if (error instanceof BadRequest) return reply(response, 400, { message: error.message });
      reply(response, 500, { message: "Could not store the request." });
    }
  });
}
