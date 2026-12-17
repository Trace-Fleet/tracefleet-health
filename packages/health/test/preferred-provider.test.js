import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PREFERENCE_MAX_AGE_MS,
  clearPreference,
  historyPath,
  isStale,
  parsePreference,
  preferredProviderPath,
  readPreference,
  writePreference,
} from "../src/preferred-provider.js";

const HOME = "/home/example";

function record(overrides = {}) {
  return {
    version: 1,
    provider: "xai",
    from: "openai",
    setAt: "2026-12-17T20:10:00.000Z",
    source: "health-panel",
    reason: "Codex is failing; Grok is working normally.",
    ...overrides,
  };
}

test("the preferred-provider path follows the override, then XDG state, then the home default", () => {
  assert.equal(
    preferredProviderPath({ TRACEFLEET_PREFERRED_PROVIDER_FILE: "/tmp/pref.json", XDG_STATE_HOME: "/xdg" }, HOME),
    "/tmp/pref.json",
  );
  assert.equal(preferredProviderPath({ TRACEFLEET_PREFERRED_PROVIDER_FILE: "", XDG_STATE_HOME: "/xdg" }, HOME), "/xdg/tracefleet/preferred-provider.json");
  assert.equal(preferredProviderPath({ XDG_STATE_HOME: "/xdg" }, HOME), "/xdg/tracefleet/preferred-provider.json");
  assert.equal(preferredProviderPath({}, HOME), "/home/example/.local/state/tracefleet/preferred-provider.json");
});

test("schema version 1 accepts the shared fields and rejects anything else", () => {
  assert.deepEqual(parsePreference(record()), record());
  assert.deepEqual(parsePreference(record({ from: null })), record({ from: null }));
  assert.equal(parsePreference(record({ version: 2 })), null);
  assert.equal(parsePreference(record({ provider: "grok" })), null);
  assert.equal(parsePreference(record({ from: "codex" })), null);
  assert.equal(parsePreference(record({ setAt: "yesterday" })), null);
  assert.equal(parsePreference(record({ source: "" })), null);
  assert.equal(parsePreference(record({ reason: "line\nbreak" })), null);
  assert.equal(parsePreference(null), null);
});

test("a preference older than 24 hours is stale", () => {
  const setAt = Date.parse("2026-12-17T20:10:00.000Z");
  assert.equal(isStale(record(), setAt + PREFERENCE_MAX_AGE_MS), false);
  assert.equal(isStale(record(), setAt + PREFERENCE_MAX_AGE_MS + 1), true);
});

test("writing is atomic, owner-only, and records a switch history line", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tfh-pref-"));
  const path = join(dir, "nested", "preferred-provider.json");
  await writePreference(path, record());
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), record());
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.equal((await stat(join(dir, "nested"))).mode & 0o777, 0o700);
  const leftovers = (await readdir(join(dir, "nested"))).filter((name) => name.endsWith(".tmp"));
  assert.deepEqual(leftovers, []);
  const history = (await readFile(historyPath(path), "utf8")).trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(history, [{ ...record(), action: "switch" }]);
  assert.equal((await stat(historyPath(path))).mode & 0o777, 0o600);
});

test("clear deletes the preference file and appends a clear history line", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tfh-pref-"));
  const path = join(dir, "preferred-provider.json");
  await writePreference(path, record());
  const line = await clearPreference(path, {
    source: "cli",
    reason: "Cleared the preferred provider.",
    nowMs: Date.parse("2026-12-17T21:00:00.000Z"),
  });
  await assert.rejects(readFile(path, "utf8"));
  assert.equal(await readPreference(path, Date.parse("2026-12-17T21:00:00.000Z")), null);
  assert.deepEqual(line, {
    version: 1,
    provider: "xai",
    from: "openai",
    setAt: "2026-12-17T21:00:00.000Z",
    source: "cli",
    reason: "Cleared the preferred provider.",
    action: "clear",
  });
  const history = (await readFile(historyPath(path), "utf8")).trim().split("\n").map((entry) => JSON.parse(entry));
  assert.equal(history.length, 2);
  assert.equal(history[1].action, "clear");
});

test("the reader ignores a missing, invalid, or stale preference", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tfh-pref-"));
  const path = join(dir, "preferred-provider.json");
  assert.equal(await readPreference(path), null);
  await writePreference(path, record({ setAt: "2026-12-16T20:09:59.000Z" }));
  assert.equal(await readPreference(path, Date.parse("2026-12-17T20:10:00.000Z")), null);
  await writePreference(path, record());
  assert.deepEqual(await readPreference(path, Date.parse("2026-12-17T20:10:00.000Z")), record());
});
