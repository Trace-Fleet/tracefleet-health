import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { get as httpGet } from "node:http";
import { get as httpsGet } from "node:https";
import { join } from "node:path";

export const FEED_POLICY = { freshMs: 5 * 60_000, timeoutMs: 2000, maxBytes: 2 * 1024 * 1024 };

const LEVELS = ["none", "maintenance", "minor", "major", "critical"];
const SETTLED = new Set(["resolved", "postmortem", "completed"]);
const GOOGLE_IMPACT = { SERVICE_INFORMATION: "minor", SERVICE_DISRUPTION: "major", SERVICE_OUTAGE: "critical" };

function worst(levels) {
  return levels.reduce((a, b) => (LEVELS.indexOf(b) > LEVELS.indexOf(a) ? b : a), "none");
}

function earliest(times) {
  const ms = times.map((t) => Date.parse(t)).filter((t) => !Number.isNaN(t));
  return ms.length === 0 ? null : Math.min(...ms);
}

function list(value) {
  return Array.isArray(value) ? value.filter((item) => item !== null && typeof item === "object") : [];
}

const PARSERS = {
  statuspage(body) {
    const open = list(body.incidents).filter((i) => !SETTLED.has(i.status));
    const level = body.status?.indicator ?? worst(open.map((i) => i.impact).filter((impact) => LEVELS.includes(impact)));
    return { level, sinceMs: earliest(open.map((i) => i.started_at ?? i.created_at)) };
  },
  googleCloud(body) {
    const open = list(body).filter((i) => !i.end && list(i.affected_products).some((p) => /gemini/i.test(String(p.title))));
    return { level: worst(open.map((i) => GOOGLE_IMPACT[i.status_impact] ?? "minor")), sinceMs: earliest(open.map((i) => i.begin)) };
  },
};

export function parseFeed(format, body) {
  if (body === null || typeof body !== "object") return null;
  const status = PARSERS[format](body);
  return LEVELS.includes(status.level) ? status : null;
}

function fetchJson(url, policy) {
  const get = url.startsWith("https:") ? httpsGet : httpGet;
  const headers = { accept: "application/json", "user-agent": "tracefleet-health" };
  return new Promise((resolve, reject) => {
    const fail = (error) => {
      reject(error);
      request.destroy();
    };
    const request = get(url, { headers, signal: AbortSignal.timeout(policy.timeoutMs) }, (response) => {
      response.on("error", reject);
      if (response.statusCode !== 200) {
        fail(new Error(`${url} answered ${response.statusCode}`));
        return;
      }
      const chunks = [];
      let size = 0;
      response.on("data", (chunk) => {
        size += chunk.length;
        if (size > policy.maxBytes) fail(new Error(`${url} sent more than ${policy.maxBytes} bytes`));
        else chunks.push(chunk);
      });
      response.on("end", () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        } catch (error) {
          reject(error);
        }
      });
    });
    request.on("error", reject);
  });
}

async function readCache(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return null;
  }
}

async function feedStatus(provider, { dir, nowMs, policy }) {
  const path = join(dir, `${provider.id}.json`);
  const cached = await readCache(path);
  if (Number.isFinite(cached?.fetchedAtMs) && nowMs - cached.fetchedAtMs >= 0 && nowMs - cached.fetchedAtMs < policy.freshMs) {
    return LEVELS.includes(cached.status?.level) ? cached.status : null;
  }
  let status;
  try {
    status = parseFeed(provider.feed.format, await fetchJson(provider.feed.url, policy));
  } catch {
    status = null;
  }
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const temp = `${path}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify({ fetchedAtMs: nowMs, status }), { mode: 0o600 });
  await rename(temp, path);
  return status;
}

export async function providerStatuses(providers, { dir, nowMs, policy = FEED_POLICY }) {
  const withFeed = providers.filter((p) => p.feed);
  return Object.fromEntries(await Promise.all(withFeed.map(async (p) => [p.id, await feedStatus(p, { dir, nowMs, policy })])));
}
