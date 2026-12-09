import { createServer } from "node:http";
import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { parseLogsRequest } from "./otlp.js";
import { toApiCalls } from "./normalise.js";

const PROTOCOL_FIX =
  "Only OTLP/HTTP JSON is accepted. Set OTEL_EXPORTER_OTLP_PROTOCOL=http/json on the exporter.";

class BadRequest extends Error {}

function reply(response, status, body) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

function isJson(request) {
  const mediaType = (request.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  return mediaType === "application/json";
}

async function readJson(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new BadRequest("Body is not valid JSON.");
  }
}

function apiCallsFrom(logsRequest) {
  try {
    return toApiCalls(parseLogsRequest(logsRequest));
  } catch {
    throw new BadRequest("Body is not an OTLP logs request.");
  }
}

async function appendCalls(storePath, calls) {
  if (calls.length === 0) return;
  await mkdir(dirname(storePath), { recursive: true, mode: 0o700 });
  const lines = calls.map((call) => JSON.stringify(call) + "\n").join("");
  await appendFile(storePath, lines, { mode: 0o600 });
}

export function createCollector({ storePath }) {
  const ignore = async (request) => {
    await readJson(request);
  };
  const routes = {
    "POST /v1/logs": async (request) => {
      await appendCalls(storePath, apiCallsFrom(await readJson(request)));
    },
    "POST /v1/metrics": ignore,
    "POST /v1/traces": ignore,
  };

  return createServer(async (request, response) => {
    const route = `${request.method} ${URL.parse(request.url, "http://collector")?.pathname}`;
    if (!Object.hasOwn(routes, route)) return reply(response, 404, { message: "Not found." });
    if (!isJson(request)) return reply(response, 415, { message: PROTOCOL_FIX });
    try {
      await routes[route](request);
      reply(response, 200, {});
    } catch (error) {
      if (error instanceof BadRequest) return reply(response, 400, { message: error.message });
      reply(response, 500, { message: "Could not store the request." });
    }
  });
}
