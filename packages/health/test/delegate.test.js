import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { delegate, DELEGATES, delegateTargets, delegationsDir, DIFF_MAX_BYTES, REVIEW_KINDS } from "../src/delegate.js";
import { PROVIDER_IDS } from "../src/preferred-provider.js";
import { git, script, t3Fixture } from "./t3-fixture.js";

const CLI_STUB = `
const { writeFileSync, readFileSync, readdirSync } = require("node:fs");
const { basename, join } = require("node:path");
const reply = JSON.parse(readFileSync(join(__dirname, "reply.json"), "utf8"));
const input = readFileSync(0, "utf8");
writeFileSync(join(__dirname, "seen.json"), JSON.stringify({ cli: basename(process.argv[1]), args: process.argv.slice(2), input, cwd: process.cwd(), files: readdirSync(".") }));
process.stderr.write(reply.stderr ?? "");
process.stdout.write(reply.stdout ?? "");
process.exitCode = reply.code ?? 0;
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
  const hash = async (path) => createHash("sha256").update(await readFile(path)).digest("hex");
  const index = await stat(join(gitDir, "index"), { bigint: true });
  return {
    index: await hash(join(gitDir, "index")),
    indexWritten: index.mtimeNs,
    file: await hash(join(worktree, "a.txt")),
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
  for (const part of [REVIEW_KINDS["security-review"], "Is $(id) safe?", "Branch: feat/x", before.head, "Compared with: main at", " work", "MM a.txt", "?? untracked.env", "+committed", "+staged", "+unstaged"]) {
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
    summary: "Looks risky.\n\n1. a.txt:2",
    output: "Looks risky.\n\n1. a.txt:2",
  });
  assert.ok(durationMs >= 0);
  const dir = delegationsDir(context.env, context.home);
  assert.match(outputPath, /\/\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-xai-security-review\.md$/);
  assert.equal((await stat(outputPath)).mode & 0o777, 0o600);
  assert.equal((await stat(dir)).mode & 0o777, 0o700);
  assert.ok((await readFile(outputPath, "utf8")).includes("Looks risky."));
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
