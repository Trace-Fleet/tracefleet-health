import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { historyPath } from "../src/preferred-provider.js";
import { runSwitch } from "../src/switch-command.js";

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

function healthy(provider, model) {
  return [
    ...Array.from({ length: 25 }, (_, i) => apiCall(3600 + i * 60, { provider, model })),
    ...Array.from({ length: 4 }, (_, i) => apiCall(i * 30, { provider, model })),
  ];
}

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "tfh-switch-"));
  const storePath = join(dir, "calls.jsonl");
  const preferencePath = join(dir, "state", "preferred-provider.json");
  return { dir, storePath, preferencePath };
}

async function writeStore(storePath, calls) {
  await writeFile(storePath, calls.map((call) => JSON.stringify(call)).join("\n") + "\n");
}

function xdgState(storePath) {
  return join(dirname(storePath), "xdg");
}

function idle(provider, model) {
  return Array.from({ length: 5 }, (_, i) => apiCall(2 * 86_400 + i * 60, { provider, model }));
}

async function writeQuota({ storePath }, id, percent) {
  const dir = join(xdgState(storePath), "omarchy", "agents", "usage");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${id}.json`), JSON.stringify({ id, limits: [{ label: "Weekly (7-day)", percent, resetsAt: "" }] }));
}

function envFor({ storePath, preferencePath }) {
  return {
    ...process.env,
    TRACEFLEET_HEALTH_STORE: storePath,
    TRACEFLEET_PREFERRED_PROVIDER_FILE: preferencePath,
    XDG_STATE_HOME: xdgState(storePath),
    TZ: "UTC",
  };
}

async function switchCmd(paths, args) {
  const { stdout } = await run(process.execPath, [MAIN, "switch", ...args], { env: envFor(paths) });
  return stdout.trim();
}

test("switch --to writes the shared preference when the target is normal", async () => {
  const paths = await fixture();
  await writeStore(paths.storePath, [
    ...healthy("xai", "grok-5"),
    ...healthy("openai", "gpt-5.5-codex").map((call, i) => (i >= 25 ? { ...call, ok: false, durationMs: null, ttftMs: null } : call)),
  ]);
  const printed = JSON.parse(
    await switchCmd(paths, ["--to", "xai", "--from", "openai", "--reason", "Codex is failing; Grok is working normally.", "--source", "health-panel"]),
  );
  assert.equal(printed.version, 1);
  assert.equal(printed.provider, "xai");
  assert.equal(printed.from, "openai");
  assert.equal(printed.source, "health-panel");
  assert.equal(printed.reason, "Codex is failing; Grok is working normally.");
  assert.match(printed.setAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(JSON.parse(await readFile(paths.preferencePath, "utf8")), printed);
  const shown = JSON.parse(await switchCmd(paths, ["--show"]));
  assert.equal(shown.provider, "xai");
  assert.equal(shown.stale, false);
});

test("switch refuses amber, red, learning, and not-reporting targets", async () => {
  const paths = await fixture();
  await writeStore(paths.storePath, [
    ...healthy("xai", "grok-5"),
    ...Array.from({ length: 25 }, (_, i) => apiCall(3600 + i * 60, { provider: "anthropic", model: "claude-haiku-5-5" })),
    ...Array.from({ length: 4 }, (_, i) => apiCall(i * 30, { provider: "anthropic", model: "claude-haiku-5-5", durationMs: 1400 })),
    ...Array.from({ length: 25 }, (_, i) => apiCall(3600 + i * 60, { provider: "openai", model: "gpt-5.5-codex" })),
    ...Array.from({ length: 3 }, (_, i) => apiCall(i * 30, { provider: "openai", model: "gpt-5.5-codex", ok: false, durationMs: null, ttftMs: null })),
    ...Array.from({ length: 3 }, (_, i) => apiCall(i * 30, { provider: "google", model: "gemini-4-neon" })),
  ]);
  await assert.rejects(switchCmd(paths, ["--to", "anthropic"]), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /Cannot switch to Claude: it is slower than usual/);
    return true;
  });
  await assert.rejects(switchCmd(paths, ["--to", "openai"]), (error) => {
    assert.match(error.stderr, /Cannot switch to Codex: it is failing/);
    return true;
  });
  await assert.rejects(switchCmd(paths, ["--to", "google"]), (error) => {
    assert.match(error.stderr, /Cannot switch to Gemini: it is still learning/);
    return true;
  });
  const empty = await fixture();
  await writeStore(empty.storePath, healthy("xai", "grok-5"));
  await assert.rejects(switchCmd(empty, ["--to", "anthropic"]), (error) => {
    assert.match(error.stderr, /Cannot switch to Claude: it is not reporting/);
    return true;
  });
  await assert.rejects(readFile(paths.preferencePath, "utf8"));
});

test("switch --to takes an idle target with calls this week and headroom, and writes the same file and history", async () => {
  const paths = await fixture();
  await writeStore(paths.storePath, idle("xai", "grok-5"));
  await writeQuota(paths, "grok", 0.36);
  const printed = JSON.parse(await switchCmd(paths, ["--to", "xai", "--source", "fleet-health-app", "--reason", "Picked with Use next."]));
  const { setAt, ...rest } = printed;
  assert.deepEqual(rest, { version: 1, provider: "xai", from: null, source: "fleet-health-app", reason: "Picked with Use next." });
  assert.deepEqual(JSON.parse(await readFile(paths.preferencePath, "utf8")), printed);
  assert.deepEqual(JSON.parse(await readFile(historyPath(paths.preferencePath), "utf8")), { ...printed, action: "switch" });
  const mode = async (path) => (await stat(path)).mode & 0o777;
  assert.equal(await mode(paths.preferencePath), 0o600);
  assert.equal(await mode(historyPath(paths.preferencePath)), 0o600);
  assert.equal(await mode(dirname(paths.preferencePath)), 0o700);
  assert.equal(JSON.parse(await switchCmd(paths, ["--show"])).provider, "xai");
});

test("switch --to takes an idle target whose quota is not reported", async () => {
  const paths = await fixture();
  await writeStore(paths.storePath, idle("google", "gemini-4-neon"));
  assert.equal(JSON.parse(await switchCmd(paths, ["--to", "google"])).provider, "google");
});

test("switch refuses an idle target without headroom", async () => {
  const paths = await fixture();
  await writeStore(paths.storePath, idle("xai", "grok-5"));
  await writeQuota(paths, "grok", 0.88);
  await assert.rejects(switchCmd(paths, ["--to", "xai"]), (error) => {
    assert.match(error.stderr, /Cannot switch to Grok: it is idle with only 12% of its weekly quota left\./);
    return true;
  });
  await assert.rejects(readFile(paths.preferencePath, "utf8"));
});

test("switch takes a normal target whatever its quota says", async () => {
  const paths = await fixture();
  await writeStore(paths.storePath, healthy("xai", "grok-5"));
  await writeQuota(paths, "grok", 0.95);
  assert.equal(JSON.parse(await switchCmd(paths, ["--to", "xai"])).provider, "xai");
});

test("switch refuses idle cards without 7-day calls, learning cards and demo panels", async () => {
  const paths = await fixture();
  const attempt = (view) =>
    runSwitch(["--to", "xai"], { env: envFor(paths), home: paths.dir, loadPanel: async () => ({ demo: false, ...view }) });
  const card = (state, weekCalls) => ({ providers: [{ id: "xai", state, weekCalls }] });
  await assert.rejects(attempt(card("idle", 0)), /Cannot switch to Grok: it is idle/);
  await assert.rejects(attempt(card("learning", 0)), /Cannot switch to Grok: it is still learning/);
  await assert.rejects(attempt(card("notReporting", 0)), /Cannot switch to Grok: it is not reporting/);
  await assert.rejects(attempt({ ...card("idle", 5), demo: true }), /Cannot switch while demo data is showing/);
  await assert.rejects(readFile(paths.preferencePath, "utf8"));
});

test("switch --clear removes the file and records history", async () => {
  const paths = await fixture();
  await writeStore(paths.storePath, healthy("xai", "grok-5"));
  await switchCmd(paths, ["--to", "xai", "--reason", "Grok is working normally."]);
  const cleared = JSON.parse(await switchCmd(paths, ["--clear"]));
  assert.equal(cleared.action, "clear");
  assert.equal(cleared.provider, "xai");
  assert.equal(await switchCmd(paths, ["--show"]), "null");
  const history = (await readFile(historyPath(paths.preferencePath), "utf8")).trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(
    history.map((line) => line.action),
    ["switch", "clear"],
  );
});

test("switch --window judges the target with the same window the panel shows", async () => {
  const paths = await fixture();
  await writeStore(paths.storePath, [
    ...Array.from({ length: 25 }, (_, i) => apiCall(2 * 86_400 + i * 60, { provider: "xai", model: "grok-5" })),
    ...Array.from({ length: 96 }, (_, i) => apiCall(1800 + i, { provider: "xai", model: "grok-5" })),
    ...Array.from({ length: 4 }, (_, i) => apiCall(i * 30, { provider: "xai", model: "grok-5", durationMs: 2200 })),
  ]);
  await assert.rejects(switchCmd(paths, ["--to", "xai"]), (error) => {
    assert.match(error.stderr, /Cannot switch to Grok/);
    return true;
  });
  const printed = JSON.parse(await switchCmd(paths, ["--to", "xai", "--window", "1h", "--reason", "Grok is working normally."]));
  assert.equal(printed.provider, "xai");
  await assert.rejects(switchCmd(paths, ["--to", "xai", "--window", "2w"]), (error) => {
    assert.match(error.stderr, /--window takes 15m, 1h, 1d/);
    return true;
  });
});

test("switch refuses to persist a preference judged from demo data", async () => {
  const paths = await fixture();
  await writeStore(paths.storePath, healthy("xai", "grok-5"));
  const demoStore = join(paths.dir, "demo", "calls.jsonl");
  await mkdir(join(paths.dir, "demo"));
  await writeStore(demoStore, healthy("xai", "grok-5"));
  await writeFile(join(paths.dir, "demo.json"), JSON.stringify({ pid: process.pid, store: demoStore }));
  await assert.rejects(switchCmd(paths, ["--to", "xai", "--reason", "Grok is working normally."]), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /Cannot switch while demo data is showing/);
    return true;
  });
  await assert.rejects(readFile(paths.preferencePath, "utf8"));
});

test("invalid switch input is rejected", async () => {
  const paths = await fixture();
  await writeStore(paths.storePath, healthy("xai", "grok-5"));
  for (const args of [[], ["--to", "grok"], ["--to", "xai", "--from", "xai"], ["--show", "--clear"], ["--to", "xai", "--source", ""], ["--unknown"]]) {
    await assert.rejects(switchCmd(paths, args), (error) => {
      assert.equal(error.code, 1);
      return true;
    });
  }
});

test("status includes a fresh preference and omits a stale one", async () => {
  const paths = await fixture();
  await writeStore(paths.storePath, healthy("xai", "grok-5"));
  await switchCmd(paths, ["--to", "xai", "--from", "openai", "--reason", "Codex is failing; Grok is working normally."]);
  const { stdout } = await run(process.execPath, [MAIN, "status"], { env: envFor(paths) });
  const view = JSON.parse(stdout);
  assert.equal(view.preference.provider, "xai");
  assert.equal(view.providers.find((card) => card.id === "xai").state, "normal");

  const stale = {
    version: 1,
    provider: "xai",
    from: "openai",
    setAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
    source: "cli",
    reason: "old",
  };
  await writeFile(paths.preferencePath, `${JSON.stringify(stale)}\n`);
  const again = JSON.parse((await run(process.execPath, [MAIN, "status"], { env: envFor(paths) })).stdout);
  assert.equal(again.preference, null);
  const shown = JSON.parse(await switchCmd(paths, ["--show"]));
  assert.equal(shown.stale, true);
});
