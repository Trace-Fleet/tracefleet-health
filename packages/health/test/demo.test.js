import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { access, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const MAIN = fileURLToPath(new URL("../src/main.js", import.meta.url));
const run = promisify(execFile);

test("demo walks haiku from green to amber to red through the collector, then hands status back", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tfh-demo-"));
  const env = { ...process.env, TRACEFLEET_HEALTH_STORE: join(dir, "calls.jsonl") };
  const { stdout } = await run(process.execPath, [MAIN, "demo", "--phase-seconds", "0"], { env });

  assert.deepEqual(stdout.trim().split("\n"), [
    `demo store ${join(dir, "demo", "calls.jsonl")}`,
    "phase normal: claude-haiku-5-5 Normal, claude-sonnet-5-5 Normal",
    "phase slow: claude-haiku-5-5 Slower than usual, claude-sonnet-5-5 Normal",
    "phase failing: claude-haiku-5-5 Failing, claude-sonnet-5-5 Normal",
    "demo done; status reads the real store again",
  ]);

  const stored = (await readFile(join(dir, "demo", "calls.jsonl"), "utf8")).trim().split("\n").map(JSON.parse);
  assert.equal(stored.length, 400 + 3 * 40);
  assert.equal(stored.filter((c) => !c.ok).length, 10);
  await assert.rejects(access(join(dir, "demo.json")));
  await assert.rejects(access(join(dir, "calls.jsonl")));

  const { stdout: after } = await run(process.execPath, [MAIN, "status"], { env });
  assert.equal(JSON.parse(after).state, "notReporting");
  assert.equal(JSON.parse(after).demo, false);
});

test("a demo marker whose process is gone is ignored", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tfh-demo-"));
  const env = { ...process.env, TRACEFLEET_HEALTH_STORE: join(dir, "calls.jsonl") };
  await writeFile(join(dir, "demo.json"), JSON.stringify({ pid: 2 ** 22 + 1, store: join(dir, "demo", "calls.jsonl") }));
  const { stdout } = await run(process.execPath, [MAIN, "status"], { env });
  assert.equal(JSON.parse(stdout).demo, false);
});

test("a bad --phase-seconds exits 1 with a message", async () => {
  await assert.rejects(run(process.execPath, [MAIN, "demo", "--phase-seconds", "soon"]), (error) => {
    assert.equal(error.code, 1);
    assert.equal(error.stdout, "");
    assert.match(error.stderr, /--phase-seconds needs a number of seconds/);
    return true;
  });
});

test("a demo marker with pid 0 or a negative pid is ignored", async () => {
  for (const pid of [0, -1]) {
    const dir = await mkdtemp(join(tmpdir(), "tfh-demo-"));
    const env = { ...process.env, TRACEFLEET_HEALTH_STORE: join(dir, "calls.jsonl") };
    await writeFile(join(dir, "demo.json"), JSON.stringify({ pid, store: join(dir, "demo", "calls.jsonl") }));
    const { stdout } = await run(process.execPath, [MAIN, "status"], { env });
    assert.equal(JSON.parse(stdout).demo, false, `pid ${pid}`);
  }
});
