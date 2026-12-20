import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, open, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function git(cwd, ...args) {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
  return execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trimEnd();
}

export async function script(path, body) {
  await writeFile(path, `#!${process.execPath}\n${body}`);
  await chmod(path, 0o755);
}

export async function openedFile(path) {
  const file = await open(path, "r");
  try {
    const { mode, mtimeNs } = await file.stat({ bigint: true });
    const bytes = await file.readFile();
    return { mode: Number(mode) & 0o777, mtimeNs, bytes, text: bytes.toString("utf8") };
  } finally {
    await file.close();
  }
}

export async function until(check, what) {
  const deadline = Date.now() + 10_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const T3_STUB = `
const { appendFileSync, readFileSync } = require("node:fs");
const { execFileSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");
const { dir } = JSON.parse(readFileSync(__dirname + "/where.json", "utf8"));
const state = JSON.parse(readFileSync(dir + "/t3.json", "utf8"));
const args = process.argv.slice(2);
const [group, verb] = args;
const call = { args };
const reply = (value) => process.stdout.write(JSON.stringify(value));
if (group === "thread" && verb === "start") {
  call.input = readFileSync(0, "utf8");
  call.head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: state.worktree, encoding: "utf8" }).trim();
  try { call.branch = execFileSync("git", ["symbolic-ref", "--quiet", "HEAD"], { cwd: state.worktree, encoding: "utf8" }).trim(); } catch { call.branch = null; }
}
appendFileSync(dir + "/t3-calls.jsonl", JSON.stringify(call) + "\\n");
if (state.down) { process.stderr.write("No running T3 Code server."); process.exit(1); }
if (verb === "show") {
  const id = args.at(-1);
  const shows = readFileSync(dir + "/t3-calls.jsonl", "utf8").split("\\n").filter((line) => line.includes('"show"')).length;
  const later = shows > 1 ? state.later : undefined;
  reply({ thread: id === "new-1" ? { threadId: id, status: "running", worktreePath: state.landed ?? null } : { threadId: id, title: "Fix it", worktreePath: state.worktree, ...state.show, ...later }, messages: state.messages });
} else if (verb === "list") {
  reply([{ threadId: "t1", title: "Fix it", status: "completed", pendingBackgroundTasks: [], ...state.list }]);
} else if (group === "project" && verb === "add") {
  const db = new DatabaseSync(dir + "/t3/userdata/statev2.sqlite");
  db.prepare("INSERT INTO projection_projects VALUES ('added', 'Added', ?, '2026-12-30', NULL, NULL)").run(args.at(-1));
  db.close();
} else if (verb === "start") {
  if (state.slowMs) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, state.slowMs);
  if (state.refuse) { process.stderr.write(state.refuse); process.exit(1); }
  reply({ threadId: "new-1", projectId: args.at(-2), runId: null });
}
`;

export async function t3Fixture({ branch = "feat/x", threads, ...state } = {}) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "tfh-handoff-")));
  const data = join(dir, "t3", "userdata");
  const repo = join(dir, "repo");
  const worktree = join(dir, "worktrees", "x");
  const bin = join(dir, "bin");
  for (const path of [data, repo, bin]) await mkdir(path, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.name", "Test");
  git(repo, "config", "user.email", "test@example.invalid");
  git(repo, "config", "commit.gpgsign", "false");
  await writeFile(join(repo, "a.txt"), "one\n");
  await writeFile(join(repo, ".gitignore"), "ignored.txt\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "init");
  git(repo, "worktree", "add", "-q", "-b", branch, worktree);

  const db = new DatabaseSync(join(data, "statev2.sqlite"));
  db.exec(`CREATE TABLE projection_projects (project_id TEXT PRIMARY KEY, title TEXT, workspace_root TEXT, updated_at TEXT, deleted_at TEXT, archived_at TEXT);
    CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT PRIMARY KEY, project_id TEXT, title TEXT, updated_at TEXT, archived_at TEXT, deleted_at TEXT, payload_json TEXT);
    CREATE TABLE orchestration_v2_projection_runs (run_id INTEGER PRIMARY KEY, thread_id TEXT, status TEXT)`);
  db.prepare("INSERT INTO projection_projects VALUES ('p1', 'Repo', ?, '2026-12-01', NULL, NULL)").run(repo);
  const rows = threads ?? [{ id: "t1" }];
  rows.forEach(({ id, title = "Fix it", status = "completed", path = worktree, archived = null, deleted = null, instance = "claudeAgent", ...payload }, index) => {
    const body = { worktreePath: path, branch, modelSelection: { instanceId: instance, model: "claude-opus-5-5" }, lineage: { relationshipToParent: null }, ...payload };
    db.prepare("INSERT INTO orchestration_v2_projection_threads VALUES (?, 'p1', ?, ?, ?, ?, ?)").run(id, title, `2026-12-${20 - index}`, archived, deleted, JSON.stringify(body));
    db.prepare("INSERT INTO orchestration_v2_projection_runs (thread_id, status) VALUES (?, 'completed'), (?, ?)").run(id, id, status);
  });
  db.close();

  await writeFile(join(data, "server-runtime.json"), JSON.stringify({ pid: process.pid, origin: "http://127.0.0.1:3773" }));
  await writeFile(join(data, "environment-id"), "env-1\n");
  await writeFile(join(bin, "where.json"), JSON.stringify({ dir }));
  await script(join(bin, "t3"), T3_STUB);
  const set = (next) =>
    writeFile(join(dir, "t3.json"), JSON.stringify({ worktree, messages: [{ role: "user", text: "go" }, { role: "assistant", text: "Parser half done." }], ...next, show: { status: "completed", activeRunId: null, pendingRequestCount: 0, ...next.show } }));
  await set(state);
  const env = { PATH: `${bin}:${process.env.PATH}`, T3CODE_HOME: join(dir, "t3"), TRACEFLEET_T3_BIN: join(bin, "t3"), XDG_STATE_HOME: join(dir, "state"), HOME: dir, GIT_CONFIG_GLOBAL: "/dev/null" };
  const calls = async () => (await readFile(join(dir, "t3-calls.jsonl"), "utf8").catch(() => "")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const started = async () => (await calls()).filter(({ args }) => args[1] === "start");
  return { dir, data, repo, worktree, bin, branch, context: { env, home: dir }, calls, started, set };
}
