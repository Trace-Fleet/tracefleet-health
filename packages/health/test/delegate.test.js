import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { execFileSync, spawn } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { delegate, DELEGATES, delegateTargets, delegationsDir, DIFF_MAX_BYTES, REVIEW_KINDS } from "../src/delegate.js";
import { PROVIDER_IDS } from "../src/preferred-provider.js";
import { git, openedFile, script, t3Fixture, until } from "./t3-fixture.js";

const MAIN = fileURLToPath(new URL("../src/main.js", import.meta.url));

const CLI_STUB = `
const { writeFileSync, readFileSync, readdirSync } = require("node:fs");
const { basename, join } = require("node:path");
const reply = JSON.parse(readFileSync(join(__dirname, "reply.json"), "utf8"));
const input = readFileSync(0, "utf8");
writeFileSync(join(__dirname, "seen.json"), JSON.stringify({ cli: basename(process.argv[1]), pid: process.pid, args: process.argv.slice(2), input, cwd: process.cwd(), files: readdirSync(".") }));
process.stderr.write(reply.stderr ?? "");
process.stdout.write(reply.stdout ?? "");
process.exitCode = reply.code ?? 0;
if (reply.family) {
  const { spawn } = require("node:child_process");
  const ignoring = reply.family === "stubborn" ? 'process.on("SIGTERM", () => {});' : "";
  const child = spawn(process.execPath, ["-e", ignoring + 'require("node:fs").writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000);', join(__dirname, "family.pid")], { stdio: reply.pipes ? "inherit" : "ignore" });
  child.unref();
}
if (reply.stubborn) process.on("SIGTERM", () => {});
if (reply.hang) setInterval(() => {}, 1000);
`;

async function reviewFixture(options = {}) {
  const fixture = await t3Fixture(options);
  const { bin, worktree, context } = fixture;
  const gitPath = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  await symlink(gitPath, join(bin, "git"));
  await symlink(process.execPath, join(bin, "node"));
  context.env.PATH = bin;
  for (const { cli } of Object.values(DELEGATES)) await script(join(bin, cli), CLI_STUB);
  const answer = (reply) => writeFile(join(bin, "reply.json"), JSON.stringify(reply));
  await answer({ stdout: "\u001b[1mLooks risky.\u001b[0m\n\n1. a.txt:2\n" });
  await writeFile(join(worktree, "a.txt"), "one\ncommitted\n");
  git(worktree, "commit", "-qam", "work");
  await writeFile(join(worktree, "a.txt"), "one\ncommitted\nstaged\n");
  git(worktree, "add", "a.txt");
  await writeFile(join(worktree, "a.txt"), "one\ncommitted\nstaged\nunstaged\n");
  await writeFile(join(worktree, "untracked.env"), "TOKEN=untracked-contents\n");
  return { ...fixture, answer, seen: async () => JSON.parse(await readFile(join(bin, "seen.json"), "utf8")) };
}

async function treeState(worktree) {
  const gitDir = git(worktree, "rev-parse", "--absolute-git-dir");
  const digest = ({ bytes }) => createHash("sha256").update(bytes).digest("hex");
  const index = await openedFile(join(gitDir, "index"));
  return {
    index: digest(index),
    indexWritten: index.mtimeNs,
    file: digest(await openedFile(join(worktree, "a.txt"))),
    files: await readdir(worktree),
    gitDir: (await readdir(gitDir)).sort(),
    refs: git(worktree, "for-each-ref"),
    head: git(worktree, "rev-parse", "HEAD"),
  };
}

const review = (worktree, extra = {}) => ({ provider: "xai", kind: "diff-review", path: worktree, ...extra });

test("every provider's CLI runs with its own read-only arguments and the prompt on stdin", async () => {
  const { worktree, context, seen } = await reviewFixture();
  assert.deepEqual(Object.keys(DELEGATES).sort(), [...PROVIDER_IDS].sort());
  const expected = {
    anthropic: ["claude", ["--safe-mode", "--strict-mcp-config", "--no-chrome"], [["--permission-mode", "plan"], ["--tools", ""]]],
    openai: ["codex", ["exec", "--ephemeral", "--ignore-user-config"], [["--sandbox", "read-only"], ["--disable", "apps"], ["--disable", "plugins"], ["--disable", "shell_tool"]]],
    google: ["gemini", [], [["--approval-mode", "plan"], ["--extensions", "none"], ["--prompt", ""]]],
    xai: ["grok", ["-p", "--disable-web-search", "--no-subagents"], [["--permission-mode", "plan"], ["--tools", "read_file"], ["--disallowed-tools", "read_file,search_tool,use_tool"]]],
  };
  for (const [provider, [cli, flags, pairs]] of Object.entries(expected)) {
    await delegate(review(worktree, { provider }), context);
    const ran = await seen();
    assert.equal(ran.cli, cli);
    for (const flag of flags) assert.ok(ran.args.includes(flag), `${cli} misses ${flag}`);
    for (const [flag, value] of pairs) assert.ok(ran.args.some((arg, index) => arg === flag && ran.args[index + 1] === value), `${cli} misses ${flag} ${value}`);
    assert.ok(!ran.args.some((arg) => /yolo|bypass|danger|full-access|workspace-write|always-approve|auto_edit|acceptEdits/i.test(arg)), cli);
    assert.ok(ran.input.includes("+unstaged"));
  }
});

test("a review reads the branch and leaves the worktree, index and threads alone", async () => {
  const fixture = await reviewFixture({ threads: [{ id: "t1", status: "running" }], show: { status: "running" } });
  const { worktree, context, seen } = fixture;
  const before = await treeState(worktree);
  const result = await delegate({ provider: "xai", kind: "security-review", thread: "t1", prompt: "Is $(id) safe?" }, context);
  assert.deepEqual(await treeState(worktree), before);
  assert.deepEqual(await fixture.calls(), []);

  const ran = await seen();
  assert.deepEqual(ran.files, []);
  assert.ok(!ran.cwd.startsWith(worktree));
  await assert.rejects(stat(ran.cwd), { code: "ENOENT" });
  for (const part of [REVIEW_KINDS["security-review"], "Is $(id) safe?", "Branch: feat/x", before.head, "Compared with: `main` at", " work", "MM a.txt", "?? untracked.env", "+committed", "+staged", "+unstaged"]) {
    assert.ok(ran.input.includes(part), `the prompt misses ${part}`);
  }
  assert.ok(!ran.input.includes("untracked-contents"));

  const { outputPath, durationMs, ...rest } = result;
  assert.deepEqual(rest, {
    provider: "xai",
    cli: "grok",
    kind: "security-review",
    branch: "feat/x",
    commitSha: before.head,
    worktreePath: worktree,
    base: "main",
    truncated: false,
    uncommittedOnly: false,
    summary: "Looks risky.\n\n1. a.txt:2",
    output: "Looks risky.\n\n1. a.txt:2",
  });
  assert.ok(durationMs >= 0);
  const dir = delegationsDir(context.env, context.home);
  assert.match(outputPath, /\/\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-xai-security-review\.md$/);
  const report = await openedFile(outputPath);
  assert.equal(report.mode, 0o600);
  assert.equal((await stat(dir)).mode & 0o777, 0o700);
  assert.ok(report.text.includes("Looks risky."));
});

test("a long diff is cut at the cap, on a whole character, and the prompt says so", async () => {
  const { worktree, context, seen } = await reviewFixture();
  await writeFile(join(worktree, "a.txt"), "æøå🥔".repeat(40_000));
  const result = await delegate(review(worktree), context);
  assert.equal(result.truncated, true);
  const { input } = await seen();
  const diff = input.slice(input.indexOf("<git-diff>"), input.indexOf("</git-diff>"));
  assert.ok(Buffer.byteLength(diff) <= DIFF_MAX_BYTES + 20);
  assert.ok(Buffer.byteLength(diff) > DIFF_MAX_BYTES - 100);
  assert.ok(!input.includes("\ufffd"));
  assert.ok(input.includes("The diff was cut at 48 KiB"));
  assert.ok(Buffer.byteLength(input) < DIFF_MAX_BYTES + 4096);
});

test("--base picks what the diff is compared with, and only takes a commit", async () => {
  const { worktree, context } = await reviewFixture();
  const planned = await delegate(review(worktree, { base: "HEAD", dryRun: true }), context);
  assert.equal(planned.base, "HEAD");
  assert.ok(planned.prompt.includes("+staged") && !planned.prompt.includes("+committed"));
  for (const base of ["", "nope", "--output=/tmp/x", "main\n"]) await assert.rejects(delegate(review(worktree, { base }), context), /--base does not name a commit/);
});

test("a dry run shows the prompt and runs no CLI", async () => {
  const { worktree, context, seen } = await reviewFixture();
  const planned = await delegate(review(worktree, { dryRun: true }), context);
  assert.deepEqual([planned.dryRun, planned.available, planned.args], [true, true, DELEGATES.xai.args]);
  await assert.rejects(seen(), { code: "ENOENT" });
  await assert.rejects(stat(delegationsDir(context.env, context.home)), { code: "ENOENT" });
});

test("a CLI that is not installed is unavailable, not a crash", async () => {
  const { bin, worktree, context } = await reviewFixture();
  await script(join(bin, "gemini"), "");
  const { chmod } = await import("node:fs/promises");
  await chmod(join(bin, "gemini"), 0o644);
  const { targets, kinds, worktrees, problem } = await delegateTargets(context);
  assert.deepEqual(Object.fromEntries(targets.map(({ provider, available }) => [provider, available])), { anthropic: true, openai: true, google: false, xai: true });
  assert.deepEqual(kinds, ["diff-review", "security-review", "second-opinion"]);
  assert.deepEqual(worktrees.map(({ path, branch }) => [path, branch]), [[worktree, "feat/x"], [join(worktree, "../../repo"), null]]);
  assert.equal(problem, null);
  await assert.rejects(delegate(review(worktree, { provider: "google" }), context), /gemini command was not found, so this provider is unavailable/);
  assert.equal((await delegate(review(worktree, { provider: "google", dryRun: true }), context)).available, false);
});

test("unknown providers, kinds, folders and threads are refused before any CLI runs", async () => {
  const { dir, worktree, context, seen } = await reviewFixture();
  for (const provider of [undefined, "", "grok", "__proto__", "mistral"]) await assert.rejects(delegate(review(worktree, { provider }), context), /--provider takes/);
  for (const kind of [undefined, "", "fix-it", "constructor"]) await assert.rejects(delegate(review(worktree, { kind }), context), /--kind takes/);
  for (const path of ["", ".", "relative", "/no/such/folder", dir, `${worktree}\n`]) await assert.rejects(delegate(review(path), context));
  await assert.rejects(delegate({ provider: "xai", kind: "diff-review", thread: "nope" }, context), /--thread is not a thread/);
  await assert.rejects(delegate({ provider: "xai", kind: "diff-review" }, context), /one of --path or --thread/);
  await assert.rejects(delegate(review(worktree, { thread: "t1" }), context), /one of --path or --thread/);
  await assert.rejects(delegate(review(worktree, { prompt: "x".repeat(8001) }), context), /at most 8000/);
  await assert.rejects(seen(), { code: "ENOENT" });
});

test("a branch with no changes needs a question", async () => {
  const { repo, context, seen } = await reviewFixture();
  await assert.rejects(delegate(review(repo), context), /nothing to review/);
  await delegate(review(repo, { kind: "second-opinion", prompt: "Is this layout sane?" }), context);
  assert.ok((await seen()).input.includes("Is this layout sane?"));
});

test("a CLI that fails, hangs or says nothing is reported and saves nothing", async () => {
  const { worktree, context, answer } = await reviewFixture();
  await answer({ code: 1, stderr: "Not signed in." });
  await assert.rejects(delegate(review(worktree), context), /Not signed in/);
  await answer({ stdout: " \n", stderr: "quota reached" });
  await assert.rejects(delegate(review(worktree), context), /answered with nothing\. quota reached/);
  await answer({ stdout: "partial", hang: true });
  await assert.rejects(delegate(review(worktree), { ...context, timeoutMs: 500 }), /did not finish within/);
  await assert.rejects(stat(delegationsDir(context.env, context.home)), { code: "ENOENT" });
});

test("the base is found whatever the default branch is called", async () => {
  const { repo, worktree, context } = await reviewFixture();
  const planned = () => delegate(review(worktree, { dryRun: true }), context);
  const remote = (name) => git(repo, "update-ref", `refs/remotes/${name}`, git(worktree, "rev-parse", "HEAD~1"));
  for (const name of ["trunk", "develop"]) {
    git(repo, "branch", "-m", name);
    const local = await planned();
    assert.deepEqual([local.base, local.uncommittedOnly], [name, false]);
    assert.ok(local.prompt.includes("+committed"));
  }
  git(repo, "branch", "-m", "house-style");
  for (const name of ["origin/develop", "origin/trunk"]) {
    remote(name);
    assert.equal((await planned()).base, name);
  }
  remote("fork/oddly-named");
  git(repo, "symbolic-ref", "refs/remotes/fork/HEAD", "refs/remotes/fork/oddly-named");
  assert.equal((await planned()).base, "fork/oddly-named");
});

test("an upstream is the base only when it is another branch", async () => {
  const { repo, worktree, context } = await reviewFixture();
  const planned = () => delegate(review(worktree, { dryRun: true }), context);
  const track = (name) => {
    git(repo, "config", "remote.origin.url", "https://example.invalid/x");
    git(repo, "config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*");
    git(repo, "config", "branch.feat/x.remote", "origin");
    git(repo, "config", "branch.feat/x.merge", `refs/heads/${name}`);
  };
  git(repo, "update-ref", "refs/remotes/origin/release/9", git(worktree, "rev-parse", "HEAD~1"));
  track("release/9");
  assert.equal((await planned()).base, "origin/release/9");

  git(repo, "update-ref", "refs/remotes/origin/feat/x", git(worktree, "rev-parse", "HEAD"));
  track("feat/x");
  const pushed = await planned();
  assert.equal(pushed.base, "main");
  assert.ok(pushed.prompt.includes("+committed"));
});

test("a review without a base says that commits are missing from it", async () => {
  const { repo, worktree, context, seen } = await reviewFixture();
  git(repo, "branch", "-m", "house-style");
  const result = await delegate(review(worktree), context);
  assert.deepEqual([result.base, result.uncommittedOnly], [null, true]);
  const { input } = await seen();
  assert.ok(input.includes("+unstaged") && !input.includes("+committed"));
  for (const text of [input, (await openedFile(result.outputPath)).text]) assert.match(text, /No base branch was found, so only uncommitted changes are included/);

  git(worktree, "commit", "-qam", "all of it");
  await assert.rejects(delegate(review(worktree), context), /nothing to review.*No base branch was found.*--base/s);
});

function running(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function hangingReview(reply) {
  const fixture = await reviewFixture();
  const { bin, worktree, context, answer, seen } = fixture;
  await answer({ stdout: "partial", hang: true, ...reply });
  const parent = spawn(process.execPath, [MAIN, "delegate", "--provider", "xai", "--kind", "diff-review", "--path", worktree], { env: context.env });
  const familyPid = async () => Number(await readFile(join(bin, "family.pid"), "utf8").catch(() => ""));
  await until(async () => (await seen().catch(() => null)) !== null && (!reply.family || (await familyPid()) > 0), "the CLI");
  const { pid, cwd } = await seen();
  return { ...fixture, parent, cwd, pids: reply.family ? [pid, await familyPid()] : [pid] };
}

for (const [name, signal, reply] of [
  ["the CLI", "SIGTERM", {}],
  ["the CLI on Ctrl+C", "SIGINT", {}],
  ["a CLI that ignores the signal", "SIGTERM", { stubborn: true }],
  ["the CLI's children", "SIGTERM", { family: "plain" }],
  ["the CLI's children that hold its output open", "SIGTERM", { family: "plain", pipes: true }],
  ["the CLI's children that ignore the signal", "SIGTERM", { family: "stubborn" }],
  ["a whole family that ignores the signal", "SIGTERM", { family: "stubborn", stubborn: true, pipes: true }],
]) {
  test(`signalling only tracefleet-health stops ${name}`, async () => {
    const { parent, cwd, pids, context } = await hangingReview(reply);
    try {
      assert.ok(pids.every(running));
      parent.kill(signal);
      await until(() => parent.exitCode !== null || parent.signalCode !== null, "tracefleet-health to stop");
      assert.notEqual(parent.exitCode, 0);
      await until(() => !pids.some(running), "every process of the review to stop");
      await assert.rejects(stat(cwd), { code: "ENOENT" });
      await assert.rejects(stat(delegationsDir(context.env, context.home)), { code: "ENOENT" });
    } finally {
      for (const pid of [...pids, parent.pid].filter(running)) process.kill(pid, "SIGKILL");
    }
  });
}

test("a review that times out takes the CLI's children with it", async () => {
  const { bin, worktree, context, answer } = await reviewFixture();
  await answer({ stdout: "partial", hang: true, family: "plain" });
  await assert.rejects(delegate(review(worktree), { ...context, timeoutMs: 1500 }), /did not finish within/);
  const pid = Number(await readFile(join(bin, "family.pid"), "utf8"));
  try {
    await until(() => !running(pid), "the CLI's child to stop");
  } finally {
    if (running(pid)) process.kill(pid, "SIGKILL");
  }
});
