import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FEED_POLICY, parseFeed, providerStatuses } from "../src/feeds.js";

const NOW = Date.parse("2026-12-09T13:30:00Z");

const claudeSummary = {
  page: { id: "tymt9n04zgry", name: "Claude" },
  status: { indicator: "minor", description: "Minor Service Outage" },
  components: [{ name: "Claude API (api.anthropic.com)", status: "degraded_performance" }],
  incidents: [{ name: "Elevated errors", status: "investigating", impact: "minor", created_at: "2026-12-09T13:05:10.351Z", started_at: "2026-12-09T13:05:10.343Z" }],
};

const xaiSummary = { status: { indicator: "none", description: "All systems operational" }, components: [{ id: "api-chat", status: "available" }], incidents: [] };

const openaiIncidents = {
  page: { id: "01JMDK9XYNY6RXSED6SDWW50WY", name: "OpenAI" },
  incidents: [
    { name: "Elevated errors with ChatGPT conversations", status: "resolved", impact: "critical", created_at: "2026-12-08T07:00:16Z", started_at: null },
    { name: "Slow Codex responses", status: "monitoring", impact: "major", created_at: "2026-12-09T13:05:00Z", started_at: null },
  ],
};

const googleIncidents = [
  { begin: "2026-12-09T12:40:00+00:00", end: null, status_impact: "SERVICE_DISRUPTION", affected_products: [{ title: "Vertex Gemini API", id: "Z0FZJAMvEB4j3NbCJs6B" }] },
  { begin: "2026-12-09T10:00:00+00:00", end: null, status_impact: "SERVICE_OUTAGE", affected_products: [{ title: "Cloud Storage", id: "x" }] },
  { begin: "2026-02-27T12:37:00+00:00", end: "2026-02-27T14:35:00+00:00", status_impact: "SERVICE_OUTAGE", affected_products: [{ title: "Vertex Gemini API", id: "y" }] },
];

test("a statuspage summary gives its indicator and when the open incident started", () => {
  assert.deepEqual(parseFeed("statuspage", claudeSummary), { level: "minor", sinceMs: Date.parse("2026-12-09T13:05:10.343Z") });
  assert.deepEqual(parseFeed("statuspage", xaiSummary), { level: "none", sinceMs: null });
});

test("an incident list without an indicator takes the worst open incident and ignores resolved ones", () => {
  assert.deepEqual(parseFeed("statuspage", openaiIncidents), { level: "major", sinceMs: Date.parse("2026-12-09T13:05:00Z") });
  assert.deepEqual(parseFeed("statuspage", { incidents: [openaiIncidents.incidents[0]] }), { level: "none", sinceMs: null });
});

test("Google's feed counts only open incidents that touch Gemini", () => {
  assert.deepEqual(parseFeed("googleCloud", googleIncidents), { level: "major", sinceMs: Date.parse("2026-12-09T12:40:00Z") });
  assert.deepEqual(parseFeed("googleCloud", googleIncidents.slice(1)), { level: "none", sinceMs: null });
});

test("a feed that is not the expected shape is unavailable", () => {
  assert.equal(parseFeed("statuspage", "down"), null);
  assert.equal(parseFeed("statuspage", { status: { indicator: "on fire" } }), null);
  assert.deepEqual(parseFeed("googleCloud", { not: "a list" }), { level: "none", sinceMs: null });
});

async function feedServer(handler) {
  let hits = 0;
  const server = createServer((request, response) => {
    hits += 1;
    handler(request, response);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: `http://127.0.0.1:${server.address().port}/feed.json`,
    hits: () => hits,
    close: () => server.closeAllConnections() || server.close(),
  };
}

function provider(url) {
  return { id: "anthropic", maker: "Anthropic", feed: { url, format: "statuspage" } };
}

test("a fetched status is cached for 5 minutes in a private file, then fetched again", async (t) => {
  const server = await feedServer((_, response) => response.end(JSON.stringify(claudeSummary)));
  t.after(server.close);
  const dir = join(await mkdtemp(join(tmpdir(), "tfh-feeds-")), "feeds");
  const providers = [provider(server.url)];

  const first = await providerStatuses(providers, { dir, nowMs: NOW });
  assert.equal(first.anthropic.level, "minor");
  await providerStatuses(providers, { dir, nowMs: NOW + FEED_POLICY.freshMs - 1 });
  assert.equal(server.hits(), 1);
  await providerStatuses(providers, { dir, nowMs: NOW + FEED_POLICY.freshMs });
  assert.equal(server.hits(), 2);

  assert.equal((await stat(dir)).mode & 0o777, 0o700);
  assert.equal((await stat(join(dir, "anthropic.json"))).mode & 0o777, 0o600);
  assert.equal(JSON.parse(await readFile(join(dir, "anthropic.json"), "utf8")).status.level, "minor");
});

test("a failing feed is unavailable and is not asked again for 5 minutes", async (t) => {
  const server = await feedServer((_, response) => {
    response.statusCode = 503;
    response.end("down");
  });
  t.after(server.close);
  const dir = join(await mkdtemp(join(tmpdir(), "tfh-feeds-")), "feeds");
  assert.deepEqual(await providerStatuses([provider(server.url)], { dir, nowMs: NOW }), { anthropic: null });
  assert.deepEqual(await providerStatuses([provider(server.url)], { dir, nowMs: NOW + 60_000 }), { anthropic: null });
  assert.equal(server.hits(), 1);
});

test("a feed that never answers gives up after the timeout instead of holding the bar", async (t) => {
  const server = await feedServer(() => {});
  t.after(server.close);
  const dir = join(await mkdtemp(join(tmpdir(), "tfh-feeds-")), "feeds");
  const started = performance.now();
  const result = await providerStatuses([provider(server.url)], { dir, nowMs: NOW, policy: { ...FEED_POLICY, timeoutMs: 300 } });
  assert.deepEqual(result, { anthropic: null });
  assert.ok(performance.now() - started < 1500, `took ${performance.now() - started} ms`);
});

test("an oversized feed is unavailable", async (t) => {
  const server = await feedServer((_, response) => response.end(JSON.stringify({ ...xaiSummary, padding: "x".repeat(5000) })));
  t.after(server.close);
  const dir = join(await mkdtemp(join(tmpdir(), "tfh-feeds-")), "feeds");
  const result = await providerStatuses([provider(server.url)], { dir, nowMs: NOW, policy: { ...FEED_POLICY, maxBytes: 1000 } });
  assert.deepEqual(result, { anthropic: null });
});

test("a feed whose connection drops partway is unavailable", { timeout: 2000 }, async (t) => {
  const server = await feedServer((_, response) => {
    response.writeHead(200, { "content-length": "5000" });
    response.write("{", () => setTimeout(() => response.destroy(), 20));
  });
  t.after(server.close);
  const dir = join(await mkdtemp(join(tmpdir(), "tfh-feeds-")), "feeds");
  const result = await providerStatuses([provider(server.url)], { dir, nowMs: NOW });
  assert.deepEqual(result, { anthropic: null });
});

test("a feed that stalls after headers gives up after the timeout", async (t) => {
  const server = await feedServer((_, response) => {
    response.writeHead(200, { "content-length": "100" });
    response.write("{");
  });
  t.after(server.close);
  const dir = join(await mkdtemp(join(tmpdir(), "tfh-feeds-")), "feeds");
  const started = performance.now();
  const result = await providerStatuses([provider(server.url)], { dir, nowMs: NOW, policy: { ...FEED_POLICY, timeoutMs: 300 } });
  assert.deepEqual(result, { anthropic: null });
  assert.ok(performance.now() - started < 1500, `took ${performance.now() - started} ms`);
});

test("providers without a feed are skipped", async () => {
  const dir = join(await mkdtemp(join(tmpdir(), "tfh-feeds-")), "feeds");
  assert.deepEqual(await providerStatuses([{ id: "mistral", maker: "mistral" }], { dir, nowMs: NOW }), {});
});

test("a feed whose host never answers lets the process exit right after the timeout", async () => {
  const feeds = fileURLToPath(new URL("../src/feeds.js", import.meta.url));
  const dir = join(await mkdtemp(join(tmpdir(), "tfh-feeds-")), "feeds");
  const script = `
    const { providerStatuses, FEED_POLICY } = await import(${JSON.stringify(feeds)});
    const provider = { id: "x", feed: { url: "http://10.255.255.1/feed.json", format: "statuspage" } };
    console.log(JSON.stringify(await providerStatuses([provider], { dir: ${JSON.stringify(dir)}, nowMs: 0, policy: { ...FEED_POLICY, timeoutMs: 300 } })));
  `;
  const started = performance.now();
  const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script]);
  assert.equal(stdout.trim(), '{"x":null}');
  assert.ok(performance.now() - started < 2000, `exited after ${Math.round(performance.now() - started)} ms`);
});
