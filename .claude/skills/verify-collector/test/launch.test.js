import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { cp, mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SKILL = fileURLToPath(new URL("..", import.meta.url));
const run = promisify(execFile);

const READY = `console.log(\`tracefleet-health collector on http://127.0.0.1:\${process.env.TRACEFLEET_HEALTH_PORT}, storing calls in x\`);`;
const STAY = "setInterval(() => {}, 1000);";

async function fakeRepo(collectorSource) {
  const repo = join(await mkdtemp(join(tmpdir(), "tfh-launch-")), "repo with space");
  await mkdir(join(repo, "packages/collector/src"), { recursive: true });
  await writeFile(join(repo, "packages/collector/src/main.js"), collectorSource);
  await cp(SKILL, join(repo, ".claude/skills/verify-collector"), { recursive: true });
  const git = (...args) => run("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args]);
  await git("init", "-q");
  await git("add", "-A");
  await git("commit", "-qm", "fake");
  return { repo, helper: join(repo, ".claude/skills/verify-collector/bin/verify-collector") };
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("launch output survives eval when the repo path has spaces", async () => {
  const { repo, helper } = await fakeRepo(READY + STAY);
  const { stdout } = await run("bash", ["-c", 'eval "$("$0" launch)" && printf "%s\\n%s" "$RUN" "$PID"', helper]);
  const [runDir, pid] = stdout.split("\n");
  try {
    assert.match(runDir, new RegExp(`^${repo}/\\.potetos/verify-collector/[^/]+$`));
    assert.ok(alive(Number(pid)));
  } finally {
    await run("bash", [helper, "cleanup", runDir]).catch(() => process.kill(Number(pid)));
  }
});

test("launch stops the collector it started when the ready line never comes", async () => {
  const { repo, helper } = await fakeRepo(STAY);
  await assert.rejects(run("bash", [helper, "launch"]), /did not print its ready line/);
  const root = join(repo, ".potetos/verify-collector");
  const [runName] = await readdir(root);
  const pid = Number(await readFile(join(root, runName, "pid"), "utf8"));
  const stillAlive = alive(pid);
  if (stillAlive) process.kill(pid);
  assert.equal(stillAlive, false, `collector ${pid} was left running`);
});

test("launch kills a collector that ignores SIGTERM when the ready line never comes", async () => {
  const { repo, helper } = await fakeRepo(`process.on("SIGTERM", () => {});${STAY}`);
  await assert.rejects(run("bash", [helper, "launch"]), /did not print its ready line/);
  const root = join(repo, ".potetos/verify-collector");
  const [runName] = await readdir(root);
  const pid = Number(await readFile(join(root, runName, "pid"), "utf8"));
  const stillAlive = alive(pid);
  if (stillAlive) process.kill(pid, "SIGKILL");
  assert.equal(stillAlive, false, `collector ${pid} was left running`);
});
