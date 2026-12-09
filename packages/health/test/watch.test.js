import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const MAIN = fileURLToPath(new URL("../src/main.js", import.meta.url));
const HIDE = "\x1b[?25l";
const SHOW = "\x1b[?25h";

function startWatch(storePath) {
  const child = spawn(process.execPath, [MAIN, "watch", "--interval", "0.2"], {
    env: { ...process.env, TRACEFLEET_HEALTH_STORE: storePath },
  });
  let out = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  const exited = once(child, "close");
  return { child, output: () => out, exited };
}

async function firstFrame(watch) {
  while (!watch.output().includes("tracefleet-health")) await new Promise((r) => setTimeout(r, 20));
}

for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) {
  test(`watch shows the cursor again on ${signal}`, async () => {
    const dir = await mkdtemp(join(tmpdir(), "tfh-watch-"));
    const watch = startWatch(join(dir, "calls.jsonl"));
    await firstFrame(watch);
    assert.ok(watch.output().startsWith(HIDE));
    watch.child.kill(signal);
    await watch.exited;
    assert.ok(watch.output().endsWith(`${SHOW}\n`), JSON.stringify(watch.output().slice(-20)));
  });
}

test("watch shows the cursor again when reading the store fails", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tfh-watch-"));
  const watch = startWatch(dir);
  const [code] = await watch.exited;
  assert.equal(code, 1);
  assert.ok(watch.output().endsWith(`${SHOW}\n`), JSON.stringify(watch.output()));
});
