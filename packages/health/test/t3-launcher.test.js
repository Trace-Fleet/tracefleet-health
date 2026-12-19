import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { parseThreadId, startT3Task, t3Projects, threadUrl, T3_TARGETS } from "../src/t3-launcher.js";
import { PROVIDER_IDS } from "../src/preferred-provider.js";

const MAIN = fileURLToPath(new URL("../src/main.js", import.meta.url));
const ENVIRONMENT = "180d5980-0000-4000-8000-35f4492c54f8";
const ORIGIN = "http://127.0.0.1:3773";

async function fixture({ rows, reply = '{"threadId":"thread-1","projectId":"p1","runId":null}', stderr = "", code = 0, hang = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "tfh-t3-"));
  const t3Home = join(dir, "t3");
  const data = join(t3Home, "userdata");
  const repo = join(dir, "repo");
  const bin = join(dir, "bin");
  const log = join(dir, "t3-calls.jsonl");
  await Promise.all([data, repo, bin].map((path) => mkdir(path, { recursive: true })));
  const stub = join(bin, "t3");
  await writeFile(
    stub,
    `#!${process.execPath}
const { appendFileSync, readFileSync } = require("node:fs");
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), input: readFileSync(0, "utf8") }) + "\\n");
process.stderr.write(${JSON.stringify(stderr)});
process.stdout.write(${JSON.stringify(reply)});
process.exitCode = ${code};
if (${hang}) setInterval(() => {}, 1000);
`,
  );
  await chmod(stub, 0o755);
  if (rows !== null) {
    const db = new DatabaseSync(join(data, "statev2.sqlite"));
    db.exec(`CREATE TABLE projection_projects (project_id TEXT PRIMARY KEY, title TEXT NOT NULL, workspace_root TEXT NOT NULL,
      updated_at TEXT NOT NULL, deleted_at TEXT, archived_at TEXT, default_model_selection_json TEXT)`);
    const insert = db.prepare("INSERT INTO projection_projects VALUES (?, ?, ?, ?, ?, ?, NULL)");
    for (const row of rows ?? [["p1", "Repo", repo, "2026-12-01", null, null]]) insert.run(...row.map((v) => (v === "REPO" ? repo : v)));
    db.close();
  }
  await writeFile(join(data, "server-runtime.json"), JSON.stringify({ pid: process.pid, origin: ORIGIN }));
  await writeFile(join(data, "environment-id"), `${ENVIRONMENT}\n`);
  const context = { env: { ...process.env, T3CODE_HOME: t3Home, TRACEFLEET_T3_BIN: stub }, home: dir };
  const calls = async () => {
    const text = await readFile(log, "utf8").catch(() => "");
    return text.split("\n").filter(Boolean).map((line) => JSON.parse(line));
  };
  return { dir, data, repo, bin, context, calls };
}

function cli(args, { env, input = "" }) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [MAIN, ...args], { env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(input);
  });
}

test("every provider card maps to one T3 provider instance", () => {
  assert.deepEqual(Object.keys(T3_TARGETS).sort(), [...PROVIDER_IDS].sort());
  assert.deepEqual(
    Object.fromEntries(Object.entries(T3_TARGETS).map(([id, target]) => [id, target.instance])),
    { anthropic: "claudeAgent", openai: "codex", google: "antigravity", xai: "cursor" },
  );
});

test("the model comes from T3's settings, then its manifest, then the built-in default", async () => {
  const { data, context } = await fixture();
  const models = async () =>
    Object.fromEntries(Object.entries((await t3Projects(context)).providers).map(([id, target]) => [id, target.model]));
  const builtIn = { anthropic: "claude-opus-5-5", openai: "gpt-6.3-astra", google: "gemini-4-carbon", xai: "default" };
  assert.deepEqual(await models(), builtIn);

  const manifest = (currentModels) => writeFile(join(data, "model-manifest.json"), JSON.stringify({ manifest: { currentModels } }));
  await manifest({ claudeAgent: ["claude-fable-5-2", "claude-opus-5-5"], codex: ["gpt-7", "gpt-7-mini"], antigravity: ["--bad flag"] });
  assert.deepEqual(await models(), { ...builtIn, openai: "gpt-7" });

  await writeFile(
    join(data, "settings.json"),
    JSON.stringify({
      defaultModelSelection: { instanceId: "cursor", model: "grok-5" },
      fallbackModelSelection: { instanceId: "claudeAgent", model: "claude-sonnet-5-5" },
    }),
  );
  assert.deepEqual(await models(), { ...builtIn, openai: "gpt-7", anthropic: "claude-sonnet-5-5", xai: "grok-5" });

  await writeFile(join(data, "settings.json"), '{"defaultModelSelection":{"instanceId":"cursor","model":"--wait"}}');
  await writeFile(join(data, "model-manifest.json"), "{");
  assert.deepEqual(await models(), builtIn);
});

test("projects are the active ones whose folder exists, newest first", async () => {
  const { repo, context } = await fixture({
    rows: [
      ["old", "Old", "REPO", "2026-01-01", null, null],
      ["new", "New", "REPO", "2026-12-01", null, null],
      ["deleted", "Deleted", "REPO", "2026-12-02", "2026-12-03", null],
      ["archived", "Archived", "REPO", "2026-12-02", null, "2026-12-03"],
      ["gone", "Gone", "/no/such/folder", "2026-12-02", null, null],
      ["relative", "Relative", ".", "2026-12-02", null, null],
    ],
  });
  const { projects, problem } = await t3Projects(context);
  assert.deepEqual(projects, [
    { id: "new", title: "New", path: repo },
    { id: "old", title: "Old", path: repo },
  ]);
  assert.equal(problem, null);
});

test("each way T3 can be unavailable has its own problem", async () => {
  const problemOf = async ({ context }) => (await t3Projects(context)).problem;
  assert.equal(await problemOf(await fixture({ rows: null })), "noData");
  assert.equal(await problemOf(await fixture({ rows: [] })), "noProjects");

  const broken = await fixture({ rows: null });
  await writeFile(join(broken.data, "statev2.sqlite"), "not a database, only text that is long enough to look like a file");
  assert.equal(await problemOf(broken), "unreadable");

  const missing = await fixture();
  missing.context.env.TRACEFLEET_T3_BIN = join(missing.dir, "nowhere");
  assert.equal(await problemOf(missing), "noCli");

  const stopped = await fixture();
  await writeFile(join(stopped.data, "server-runtime.json"), '{"pid":0}');
  const listed = await t3Projects(stopped.context);
  assert.equal(listed.problem, "stopped");
  assert.equal(listed.projects.length, 1);
});

test("a launch runs only t3 thread start and passes the prompt verbatim on stdin", async () => {
  const { dir, context, calls } = await fixture();
  const canary = join(dir, "canary");
  const prompts = [
    `$(touch ${canary}) \`touch ${canary}\` ; touch ${canary} | "double" 'single' \\ $HOME && %PATH%`,
    "--wait --title=x",
    "-",
    "first line\nsecond line\n\n\ttabbed æøå 🥔\n",
  ];
  for (const [index, provider] of Object.keys(T3_TARGETS).entries()) {
    const started = await startT3Task({ provider, project: "p1", prompt: prompts[index] }, context);
    const { instance, model } = T3_TARGETS[provider];
    assert.deepEqual(started, { threadId: "thread-1", url: `${ORIGIN}/${ENVIRONMENT}/thread-1`, provider, instance, model });
  }
  const seen = await calls();
  assert.deepEqual(seen.map((call) => call.input), prompts);
  for (const [index, { instance, model }] of Object.values(T3_TARGETS).entries()) {
    assert.deepEqual(seen[index].args, ["thread", "start", "--provider", instance, "--model", model, "--json", "--", "p1", "-"]);
  }
  await assert.rejects(readFile(canary), { code: "ENOENT" });
});

test("the CLI reads the prompt from stdin or --prompt and prints the thread", async () => {
  const { context, repo, calls } = await fixture();
  const launch = (extra, input) => cli(["t3-launch", "--provider", "xai", "--project", repo, "--json", ...extra], { env: context.env, input });
  const piped = await launch([], "-n $(whoami)\nline two");
  assert.equal(piped.stderr, "");
  assert.equal(JSON.parse(piped.stdout).threadId, "thread-1");
  assert.equal((await launch(["--prompt", "from the flag"])).code, 0);
  assert.deepEqual((await calls()).map((call) => [call.input, call.args.at(-2)]), [["-n $(whoami)\nline two", "p1"], ["from the flag", "p1"]]);

  const projects = await cli(["t3-projects", "--json"], { env: context.env });
  assert.equal(JSON.parse(projects.stdout).projects[0].title, "Repo");
});

test("a folder T3 does not list is passed on as a real path, even with shell characters in it", async () => {
  const { dir, context, calls } = await fixture();
  const odd = join(dir, "$(whoami) 'odd'; folder");
  await mkdir(odd);
  await startT3Task({ provider: "openai", project: odd, prompt: "hi" }, context);
  assert.equal((await calls())[0].args.at(-2), odd);
});

test("a bad provider, project or prompt is refused before t3 runs", async () => {
  const { dir, context, calls } = await fixture();
  const file = join(dir, "file");
  await writeFile(file, "");
  const good = { provider: "openai", project: "p1", prompt: "hi" };
  for (const provider of [undefined, "", "codex", "claudeAgent", "mistral", "__proto__", "constructor"]) {
    await assert.rejects(startT3Task({ ...good, provider }, context), /--provider takes anthropic, openai, google, xai/);
  }
  for (const project of [undefined, "", ".", "repo", "../repo", "--wait", "p2", `${dir}\n`, `${dir}\u0000`, join(dir, "missing"), file]) {
    await assert.rejects(startT3Task({ ...good, project }, context), /--project/);
  }
  for (const prompt of [undefined, "", " \n\t "]) {
    await assert.rejects(startT3Task({ ...good, prompt }, context), /The prompt is empty/);
  }
  const unknown = await cli(["t3-launch", "--provider", "openai", "--project", "p1", "--thread", "t1"], { env: context.env, input: "hi" });
  assert.equal(unknown.code, 1);
  assert.deepEqual(await calls(), []);
});

test("a dry run prints the command and starts nothing", async () => {
  const { context, calls } = await fixture();
  const planned = await startT3Task({ provider: "google", project: "p1", prompt: "hi", dryRun: true }, context);
  assert.deepEqual(planned.args.slice(0, 2), ["thread", "start"]);
  assert.equal(planned.command, context.env.TRACEFLEET_T3_BIN);
  assert.deepEqual(await calls(), []);
});

test("a launch that fails says what to do next", async () => {
  const launch = async (options, extra = {}) => {
    const { context } = await fixture(options);
    return startT3Task({ provider: "openai", project: "p1", prompt: "hi" }, { ...context, ...extra });
  };
  await assert.rejects(launch({ code: 1, reply: "", stderr: "\u001b[31mNo running T3 Code server.\u001b[0m\nStart T3 Code, then retry.\n" }), {
    message: "No running T3 Code server. Start T3 Code, then retry.",
  });
  await assert.rejects(launch({ code: 3, reply: "" }), /without saying why/);
  for (const reply of ["", "not json", "null", "{}", '{"threadId":7}', '{"threadId":"a b"}', '{"threadId":"../x"}']) {
    await assert.rejects(launch({ reply }), /without a thread id. The thread may exist/);
  }
  await assert.rejects(launch({ hang: true }, { timeoutMs: 400 }), /did not answer in time. The thread may exist/);

  const { dir, context } = await fixture();
  context.env.TRACEFLEET_T3_BIN = join(dir, "nowhere");
  await assert.rejects(startT3Task({ provider: "openai", project: "p1", prompt: "hi" }, context), /The t3 command was not found/);
});

test("the thread id is read from each shape T3 may print", () => {
  assert.equal(parseThreadId('{"threadId":"a-1"}'), "a-1");
  assert.equal(parseThreadId('{"thread":{"id":"a-2"}}'), "a-2");
  assert.equal(parseThreadId('{"id":"thread:a-3"}'), "thread:a-3");
});

test("a thread link is only ever a web link to this machine", () => {
  assert.equal(threadUrl("http://localhost:3773/path?x=1", ENVIRONMENT, "t:1"), `http://localhost:3773/${ENVIRONMENT}/t%3A1`);
  assert.equal(threadUrl("https://[::1]:3773", ENVIRONMENT, "t1"), `https://[::1]:3773/${ENVIRONMENT}/t1`);
  for (const origin of ["file:///etc/passwd", "javascript:alert(1)", "http://example.com", "http://127.0.0.1.example.com", "http://127.0.0.1@example.com", "", undefined]) {
    assert.equal(threadUrl(origin, ENVIRONMENT, "t1"), null);
  }
  assert.equal(threadUrl(ORIGIN, "../x", "t1"), null);
});
