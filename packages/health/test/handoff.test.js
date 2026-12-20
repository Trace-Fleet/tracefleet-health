import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { handOff, handoffsDir } from "../src/handoff.js";
import { t3Threads } from "../src/t3-threads.js";
import { PROVIDERS } from "../src/providers.js";
import { git, openedFile, t3Fixture, until } from "./t3-fixture.js";

const MAIN = fileURLToPath(new URL("../src/main.js", import.meta.url));
const GOOD = { thread: "t1", provider: "openai" };

function snapshot({ worktree, repo }) {
  return [git(worktree, "rev-parse", "HEAD"), git(worktree, "status", "--porcelain=v1", "--branch"), git(worktree, "diff", "--cached"), git(repo, "worktree", "list")];
}

async function refuses(fixture, pattern, options = GOOD) {
  const before = snapshot(fixture);
  await assert.rejects(handOff(options, fixture.context), pattern);
  assert.deepEqual(snapshot(fixture), before);
  assert.deepEqual(await fixture.started(), []);
  await assert.rejects(stat(handoffsDir(fixture.context.env, fixture.context.home)), { code: "ENOENT" });
}

async function dirty({ worktree }) {
  await writeFile(join(worktree, "a.txt"), "one\ntwo\n");
  await writeFile(join(worktree, "new file.txt"), "new\n");
  await writeFile(join(worktree, "ignored.txt"), "secret\n");
}

test("a handoff commits the unfinished work and starts one thread in the same worktree", async () => {
  const fixture = await t3Fixture();
  const { worktree, repo, context } = fixture;
  await dirty(fixture);
  const before = git(worktree, "rev-parse", "HEAD");
  const result = await handOff({ ...GOOD, notes: "Tests are red.", next: "Finish $(whoami) `parser`.\nThen ship." }, context);

  assert.equal(git(worktree, "log", "-1", "--format=%s%n%P"), `wip(handoff): checkpoint from anthropic to openai\n${before}`);
  assert.deepEqual(git(worktree, "show", "--format=", "--name-only", "HEAD").split("\n").sort(), ["a.txt", "new file.txt"]);
  assert.equal(git(worktree, "status", "--porcelain=v1", "--branch"), "## feat/x");
  assert.equal(git(repo, "worktree", "list").split("\n").length, 2);
  assert.deepEqual(result, {
    sourceThreadId: "t1",
    provider: "openai",
    instance: "codex",
    model: "gpt-6.3-astra",
    branch: "feat/x",
    worktreePath: worktree,
    threadId: "new-1",
    link: "http://127.0.0.1:3773/env-1/new-1",
    commitSha: git(worktree, "rev-parse", "HEAD"),
    createdCommit: true,
    handoffPath: result.handoffPath,
  });

  const [start, ...more] = await fixture.started();
  assert.deepEqual(more, []);
  assert.deepEqual(start.args, ["thread", "start", "--provider", "codex", "--model", "gpt-6.3-astra", "--title=Handoff: Fix it", "--json", "--", "added", "-"]);
  assert.equal(start.branch, null, "T3 only reuses the folder while its HEAD is detached");
  assert.equal(start.head, result.commitSha);

  const { mode, text: note } = await openedFile(result.handoffPath);
  assert.equal(start.input, note);
  for (const part of ["`t1`", "Fix it", "`claudeAgent`", "`claude-opus-5-5`", `\`${worktree}\``, "`feat/x`", "`main` at", result.commitSha, "?? new file.txt", "a.txt", "Best fit: implementation & tests", "Tests are red.", "Finish $(whoami) `parser`.\nThen ship.", "> Parser half done."]) {
    assert.ok(note.includes(part), `the note misses ${part}`);
  }
  assert.ok(!note.includes("ignored.txt"));
  const dir = handoffsDir(context.env, context.home);
  assert.equal(mode, 0o600);
  assert.equal((await stat(dir)).mode & 0o777, 0o700);
  assert.deepEqual(await readdir(dir), [result.handoffPath.slice(dir.length + 1)]);
  assert.match(result.handoffPath, /\/\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-fix-it\.md$/);
});

test("a clean worktree gets no commit, and its T3 project is reused", async () => {
  const fixture = await t3Fixture();
  const head = git(fixture.worktree, "rev-parse", "HEAD");
  const first = await handOff(GOOD, fixture.context);
  assert.deepEqual([first.createdCommit, first.commitSha], [false, head]);
  const second = await handOff({ ...GOOD, provider: "xai" }, fixture.context);
  assert.deepEqual([second.createdCommit, second.commitSha, second.instance], [false, head, "cursor"]);
  assert.equal((await fixture.calls()).filter(({ args }) => args[0] === "project").length, 1);
  assert.equal(git(fixture.worktree, "symbolic-ref", "HEAD"), "refs/heads/feat/x");
});

test("handing a thread on again does not stack its title prefix", async () => {
  const { context } = await t3Fixture({ threads: [{ id: "t1", title: "Handoff: Fix it" }] });
  assert.ok((await handOff({ ...GOOD, dryRun: true }, context)).args.includes("--title=Handoff: Fix it"));
});

test("a handoff never sends to, configures or stops a thread", async () => {
  const fixture = await t3Fixture();
  await handOff(GOOD, fixture.context);
  const verbs = new Set((await fixture.calls()).map(({ args }) => args.slice(0, 2).join(" ")));
  assert.deepEqual([...verbs].sort(), ["project add", "thread list", "thread show", "thread start"]);
});

test("a source thread that is not at rest is refused before git or T3 changes anything", async () => {
  for (const show of [{ status: "running" }, { status: "waiting" }, { status: "queued" }, { status: "preparing" }, { status: "some_new_state" }, { activeRunId: "r1" }, { pendingRequestCount: 1 }]) {
    const fixture = await t3Fixture({ show });
    await dirty(fixture);
    await refuses(fixture, /Let it finish, or stop it in T3 Code/);
  }
  for (const list of [{ status: "running" }, { waitingForInput: true }, { blockedOnThreadWait: true }, { pendingBackgroundTasks: [{}] }]) {
    await refuses(await t3Fixture({ list }), /Let it finish, or stop it in T3 Code/);
  }
});

test("any other thread at work in the same worktree blocks the handoff", async () => {
  const other = (extra) => t3Fixture({ threads: [{ id: "t1" }, { id: "t2", title: "Other", ...extra }] });
  for (const extra of [{ status: "running" }, { status: "queued" }, { status: "running", archived: "2026-12-01" }, { status: "running", lineage: { relationshipToParent: "subagent" } }]) {
    await refuses(await other(extra), /"Other" is still running in this worktree/);
  }
  await refuses(await other({ limitRecovery: { autoResume: true } }), /"Other" resumes by itself/);
  const elsewhere = await t3Fixture({ threads: [{ id: "t1" }, { id: "t2", status: "running", path: "/somewhere/else" }] });
  assert.equal((await handOff(GOOD, elsewhere.context)).threadId, "new-1");
});

test("a thread that wakes up after the checkpoint stops the launch and keeps the work", async () => {
  const fixture = await t3Fixture({ later: { status: "running" } });
  await dirty(fixture);
  await assert.rejects(handOff(GOOD, fixture.context), /still running.*The work is safe at [0-9a-f]{12} on feat\/x, and the note is \//);
  assert.deepEqual(await fixture.started(), []);
  assert.equal(git(fixture.worktree, "status", "--porcelain=v1", "--branch"), "## feat/x");
});

test("main, master and a detached HEAD are refused", async () => {
  const onMain = await t3Fixture({ show: { worktreePath: null }, threads: [{ id: "t1", path: null }] });
  await refuses({ ...onMain, worktree: onMain.repo }, /The worktree is on main/);
  await refuses(await t3Fixture({ branch: "master" }), /The worktree is on master/);
  const detached = await t3Fixture();
  git(detached.worktree, "checkout", "-q", "--detach");
  await refuses(detached, /HEAD is detached/);
});

test("a half-done git operation is refused", async () => {
  const conflicting = async () => {
    const fixture = await t3Fixture();
    const { worktree } = fixture;
    for (const [branch, text] of [["feat/x", "x\n"], ["side", "side\n"]]) {
      if (branch === "side") git(worktree, "checkout", "-q", "-b", "side", "main");
      await writeFile(join(worktree, "a.txt"), text);
      git(worktree, "commit", "-qam", branch);
    }
    git(worktree, "checkout", "-q", "feat/x");
    return fixture;
  };
  const stopsOn = (cwd, ...args) => assert.throws(() => git(cwd, ...args));
  for (const [args, pattern] of [
    [["merge", "side"], /A merge is in progress/],
    [["cherry-pick", "side"], /A cherry-pick is in progress/],
    [["revert", "--no-edit", "HEAD~1"], /A revert is in progress/],
    [["rebase", "side"], /HEAD is detached|A rebase is in progress/],
  ]) {
    const fixture = await conflicting();
    if (args[0] === "revert") {
      await writeFile(join(fixture.worktree, "a.txt"), "again\n");
      git(fixture.worktree, "commit", "-qam", "again");
    }
    stopsOn(fixture.worktree, ...args);
    await refuses(fixture, pattern);
  }
  const bisecting = await t3Fixture();
  git(bisecting.worktree, "bisect", "start");
  await refuses(bisecting, /A bisect is in progress/);

  for (const marker of ["rebase-merge", "rebase-apply"]) {
    const fixture = await t3Fixture();
    await mkdir(join(git(fixture.worktree, "rev-parse", "--absolute-git-dir"), marker));
    await refuses(fixture, /A rebase is in progress/);
  }

  const unmerged = await conflicting();
  stopsOn(unmerged.worktree, "merge", "side");
  await rm(join(git(unmerged.worktree, "rev-parse", "--absolute-git-dir"), "MERGE_HEAD"));
  await refuses(unmerged, /unresolved conflicts/);
});

test("a missing folder, a plain folder and a folder inside a repository are refused", async () => {
  const gone = await t3Fixture({ show: { worktreePath: "/no/such/worktree" } });
  await refuses(gone, /no longer exists/);
  const plain = await t3Fixture();
  await mkdir(join(plain.dir, "plain"));
  await plain.set({ show: { worktreePath: join(plain.dir, "plain") } });
  await refuses(plain, /not the top folder of a git worktree/);
  const inside = await t3Fixture();
  await mkdir(join(inside.worktree, "sub"));
  await inside.set({ show: { worktreePath: join(inside.worktree, "sub") } });
  await refuses(inside, /not the top folder of a git worktree/);
});

test("a failed checkpoint commit leaves the staged and unstaged work as it was", async () => {
  const fixture = await t3Fixture();
  await writeFile(join(fixture.repo, ".git", "hooks", "pre-commit"), "#!/bin/sh\necho 'lint says no' >&2\nexit 1\n", { mode: 0o755 });
  await dirty(fixture);
  git(fixture.worktree, "add", "a.txt");
  const before = snapshot(fixture);
  await assert.rejects(handOff(GOOD, fixture.context), /checkpoint commit failed.*lint says no/);
  assert.deepEqual(snapshot(fixture), before);
  assert.deepEqual(await fixture.started(), []);
});

test("a checkpoint keeps the configured author, and works on a machine without one", async () => {
  const fixture = await t3Fixture();
  const author = () => git(fixture.worktree, "log", "-1", "--format=%an <%ae>");
  await dirty(fixture);
  await handOff(GOOD, fixture.context);
  assert.equal(author(), "Test <test@example.invalid>");
  git(fixture.repo, "config", "--unset", "user.name");
  git(fixture.repo, "config", "--unset", "user.email");
  await writeFile(join(fixture.worktree, "a.txt"), "more\n");
  assert.equal((await handOff(GOOD, fixture.context)).createdCommit, true);
  assert.equal(author(), "tracefleet-health <tracefleet-health@localhost>");
});

test("a launch T3 refuses puts the branch back and says where the work is", async () => {
  const fixture = await t3Fixture({ refuse: "Provider is signed out." });
  await dirty(fixture);
  await assert.rejects(handOff(GOOD, fixture.context), /Provider is signed out\. The work is safe at/);
  assert.equal(git(fixture.worktree, "symbolic-ref", "HEAD"), "refs/heads/feat/x");
  await fixture.set({});
  const retried = await handOff(GOOD, fixture.context);
  assert.deepEqual([retried.threadId, retried.createdCommit], ["new-1", false]);
});

test("a thread T3 starts in another worktree is reported, not celebrated", async () => {
  const fixture = await t3Fixture({ landed: "/somewhere/new" });
  await assert.rejects(handOff(GOOD, fixture.context), /T3 started new-1 in \/somewhere\/new instead of this worktree\. Stop that thread/);
});

test("a dry run checks and shows everything, and changes nothing", async () => {
  const fixture = await t3Fixture();
  await dirty(fixture);
  const before = snapshot(fixture);
  const planned = await handOff({ ...GOOD, next: "Ship it.", dryRun: true }, fixture.context);
  assert.deepEqual(planned.wouldCommit, [" M a.txt", "?? new file.txt"]);
  assert.deepEqual(planned.args.slice(0, 2), ["thread", "start"]);
  assert.ok(planned.note.includes("Ship it."));
  assert.deepEqual(snapshot(fixture), before);
  assert.ok((await fixture.calls()).every(({ args }) => ["show", "list"].includes(args[1])));
  await assert.rejects(stat(handoffsDir(fixture.context.env, fixture.context.home)), { code: "ENOENT" });
  await refuses(await t3Fixture({ show: { status: "running" } }), /still running/, { ...GOOD, dryRun: true });
});

test("a dry run's note tells a pending checkpoint from a clean worktree", async () => {
  const fixture = await t3Fixture();
  const { context, worktree } = fixture;
  const noteOf = async () => (await handOff({ ...GOOD, dryRun: true }, context)).note;
  assert.match(await noteOf(), /the worktree was already clean/);
  await dirty(fixture);
  const head = git(worktree, "rev-parse", "HEAD");
  const note = await noteOf();
  assert.ok(!note.includes("already clean"));
  assert.ok(note.includes(`- Checkpoint commit: not made yet. A real handoff first commits the 2 uncommitted files below on top of \`${head}\``), note);
});

test("a stop signal during the launch lets the handoff finish and put the branch back", async () => {
  const { context, worktree, started } = await t3Fixture({ slowMs: 600 });
  const child = spawn(process.execPath, [MAIN, "t3-handoff", "--thread", "t1", "--provider", "xai", "--json"], { env: context.env });
  let stdout = "";
  child.stdout.on("data", (chunk) => (stdout += chunk));
  const closed = new Promise((resolve) => child.on("close", resolve));
  await until(async () => (await started()).length === 1, "the launch");
  child.kill("SIGTERM");
  assert.equal(await closed, 0);
  assert.equal(JSON.parse(stdout).threadId, "new-1");
  assert.equal(git(worktree, "symbolic-ref", "HEAD"), "refs/heads/feat/x");
});

test("only known providers and listed threads are accepted", async () => {
  const fixture = await t3Fixture({ threads: [{ id: "t1" }, { id: "gone", deleted: "2026-12-01" }] });
  for (const provider of [undefined, "", "codex", "__proto__", "mistral"]) await refuses(fixture, /--provider takes anthropic, openai, google, xai/, { ...GOOD, provider });
  for (const thread of [undefined, "", "--json", "nope", "gone"]) await refuses(fixture, /--thread is not a thread/, { ...GOOD, thread });
  assert.deepEqual(await fixture.calls(), []);
});

test("without a T3 server or command, nothing is touched", async () => {
  await refuses(await t3Fixture({ down: true }), /No running T3 Code server/);
  const missing = await t3Fixture();
  missing.context.env.TRACEFLEET_T3_BIN = join(missing.dir, "nowhere");
  await refuses(missing, /The t3 command was not found/);
});

test("a second handoff of the same worktree waits its turn, and a dead one's lock is cleared", async () => {
  const fixture = await t3Fixture();
  const results = await Promise.allSettled([handOff(GOOD, fixture.context), handOff({ ...GOOD, provider: "xai" }, fixture.context)]);
  assert.deepEqual(results.map(({ status }) => status).sort(), ["fulfilled", "rejected"]);
  assert.match(results.find(({ status }) => status === "rejected").reason.message, /Another handoff of/);
  assert.equal((await fixture.started()).length, 1);

  const dir = handoffsDir(fixture.context.env, fixture.context.home);
  const { createHash } = await import("node:crypto");
  const dead = spawnSync(process.execPath, ["-e", ""]).pid;
  await writeFile(join(dir, `.${createHash("sha256").update(fixture.worktree).digest("hex").slice(0, 16)}.lock`), String(dead));
  assert.equal((await handOff(GOOD, fixture.context)).threadId, "new-1");
});

test("the CLI reads the next steps from stdin and prints the handoff", async () => {
  const { context, started } = await t3Fixture();
  const run = (args, input) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [MAIN, ...args], { env: context.env });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => (stdout += chunk));
      child.stderr.on("data", (chunk) => (stderr += chunk));
      child.on("close", (code) => resolve({ code, stdout, stderr }));
      child.stdin.end(input);
    });
  const done = await run(["t3-handoff", "--thread", "t1", "--provider", "google", "--next=-", "--json"], "--next $(id)\n");
  assert.equal(done.stderr, "");
  assert.equal(JSON.parse(done.stdout).threadId, "new-1");
  assert.ok((await started())[0].input.includes("## Next steps\n\n--next $(id)\n"));
  const listed = await run(["t3-threads", "--json"], "");
  assert.equal(JSON.parse(listed.stdout).threads[0].threadId, "t1");
  assert.equal((await run(["t3-handoff", "--thread", "t1", "--provider", "xai", "--notes=-", "--next=-"], "x")).code, 1);
});

test("the thread list says which threads can be handed off and why others cannot", async () => {
  const fixture = await t3Fixture({
    threads: [
      { id: "t1" },
      { id: "busy", status: "running", path: "/busy" },
      { id: "limited", path: "/limited", limitRecovery: { autoResume: true } },
      { id: "gone", path: "/no/such/folder" },
      { id: "root", path: null },
      { id: "odd", instance: "opencode" },
      { id: "archived", archived: "2026-12-01" },
      { id: "child", lineage: { relationshipToParent: "subagent" } },
    ],
  });
  const { threads, problem, providers } = await t3Threads(fixture.context);
  assert.equal(problem, null);
  assert.equal(providers.xai.instance, "cursor");
  assert.deepEqual(threads.map(({ threadId, blocked, eligible }) => [threadId, blocked, eligible]), [
    ["t1", null, true],
    ["busy", "running", false],
    ["limited", "resumes", false],
    ["gone", "missing", false],
    ["root", "git", false],
    ["odd", null, true],
  ]);
  assert.deepEqual([threads[0].provider, threads[5].provider], ["anthropic", null]);

  const shared = await t3Fixture({ threads: [{ id: "t1" }, { id: "t2", status: "running" }] });
  assert.equal((await t3Threads(shared.context)).threads[0].blocked, "shared");
  const none = await t3Fixture({ threads: [] });
  assert.equal((await t3Threads(none.context)).problem, "noThreads");
});

test("every provider can be handed work, with its role in the note", async () => {
  for (const { id, name, role } of PROVIDERS) {
    const { context } = await t3Fixture();
    const { note } = await handOff({ ...GOOD, provider: id, dryRun: true }, context);
    assert.ok(note.includes(`- Provider: ${name} (\`${id}\``) && note.includes(`- Best fit: ${role}`), id);
  }
});
