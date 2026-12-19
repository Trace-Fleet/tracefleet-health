import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, readFile, realpath, stat } from "node:fs/promises";
import { delimiter, isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";

export const T3_TARGETS = {
  anthropic: { instance: "claudeAgent", model: "claude-opus-5-5" },
  openai: { instance: "codex", model: "gpt-6.3-astra" },
  google: { instance: "antigravity", model: "gemini-4-carbon" },
  xai: { instance: "cursor", model: "default" },
};

const LAUNCH_TIMEOUT_MS = 60_000;
const OUTPUT_MAX = 64 * 1024;
const DETAIL_MAX = 600;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
const CONTROL = /[\u0000-\u001f\u007f]/;
const THREAD_ID = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/;
const ENVIRONMENT_ID = /^[A-Za-z0-9-]{1,100}$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9:./_-]{0,199}$/;

export function t3DataDir(env, home) {
  return join(env.T3CODE_HOME || join(home, ".t3"), "userdata");
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return null;
  }
}

function validModel(value) {
  return typeof value === "string" && MODEL.test(value);
}

export function resolveModel({ instance, model }, { settings, manifest }) {
  const chosen = [settings?.defaultModelSelection, settings?.fallbackModelSelection].find(
    (selection) => selection?.instanceId === instance && validModel(selection.model),
  );
  if (chosen) return chosen.model;
  const listed = manifest?.manifest?.currentModels?.[instance];
  const current = Array.isArray(listed) ? listed.filter(validModel) : [];
  return current.length === 0 || current.includes(model) ? model : current[0];
}

export async function resolveTargets(dataDir) {
  const [settings, manifest] = await Promise.all([
    readJson(join(dataDir, "settings.json")),
    readJson(join(dataDir, "model-manifest.json")),
  ]);
  return Object.fromEntries(
    Object.entries(T3_TARGETS).map(([id, target]) => [
      id,
      { instance: target.instance, model: resolveModel(target, { settings, manifest }) },
    ]),
  );
}

async function isDirectory(path) {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

function validPath(path) {
  return typeof path === "string" && isAbsolute(path) && !CONTROL.test(path);
}

async function readProjects(dataDir) {
  const path = join(dataDir, "statev2.sqlite");
  try {
    await access(path, constants.F_OK);
  } catch {
    return { projects: [], problem: "noData" };
  }
  let rows;
  try {
    const db = new DatabaseSync(path, { readOnly: true, timeout: 2000 });
    try {
      rows = db
        .prepare(
          `SELECT project_id AS id, title, workspace_root AS path FROM projection_projects
           WHERE deleted_at IS NULL AND archived_at IS NULL ORDER BY updated_at DESC`,
        )
        .all();
    } finally {
      db.close();
    }
  } catch {
    return { projects: [], problem: "unreadable" };
  }
  const usable = await Promise.all(
    rows.map(async ({ id, path }) => typeof id === "string" && id !== "" && !CONTROL.test(id) && validPath(path) && (await isDirectory(path))),
  );
  const projects = rows.filter((_, index) => usable[index]).map(({ id, title, path }) => ({ id, title: title || path, path }));
  return { projects, problem: projects.length === 0 ? "noProjects" : null };
}

async function findT3(env) {
  const wanted = env.TRACEFLEET_T3_BIN || "t3";
  const candidates = wanted.includes("/")
    ? [wanted]
    : (env.PATH ?? "").split(delimiter).filter(isAbsolute).map((dir) => join(dir, wanted));
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      if ((await stat(candidate)).isFile()) return candidate;
    } catch {
      continue;
    }
  }
  return null;
}

async function runningServer(dataDir) {
  const runtime = await readJson(join(dataDir, "server-runtime.json"));
  if (!Number.isInteger(runtime?.pid) || runtime.pid <= 0) return null;
  try {
    process.kill(runtime.pid, 0);
  } catch (error) {
    if (error.code !== "EPERM") return null;
  }
  return runtime;
}

export async function t3Projects({ env, home }) {
  const dataDir = t3DataDir(env, home);
  const [binary, discovered, server, providers] = await Promise.all([
    findT3(env),
    readProjects(dataDir),
    runningServer(dataDir),
    resolveTargets(dataDir),
  ]);
  const problem = binary === null ? "noCli" : (discovered.problem ?? (server === null ? "stopped" : null));
  return { projects: discovered.projects, problem, providers };
}

export function threadUrl(origin, environmentId, threadId) {
  if (typeof environmentId !== "string" || !ENVIRONMENT_ID.test(environmentId)) return null;
  let url;
  try {
    url = new URL(origin);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(url.protocol) || !LOOPBACK.has(url.hostname)) return null;
  return `${url.origin}/${environmentId}/${encodeURIComponent(threadId)}`;
}

async function readThreadUrl(dataDir, threadId) {
  const [server, environmentId] = await Promise.all([
    runningServer(dataDir),
    readFile(join(dataDir, "environment-id"), "utf8").catch(() => ""),
  ]);
  return server === null ? null : threadUrl(server.origin, environmentId.trim(), threadId);
}

async function chooseProject(value, projects) {
  const wanted = typeof value === "string" ? value : "";
  if (wanted === "" || CONTROL.test(wanted)) throw new Error("--project needs a T3 project id or an absolute folder path.");
  const known = projects.find((project) => project.id === wanted || project.path === wanted);
  if (known) return known.id;
  if (!isAbsolute(wanted)) throw new Error("--project is not a T3 project id or an absolute folder path.");
  if (!(await isDirectory(wanted))) throw new Error("--project names a folder that does not exist.");
  return realpath(wanted);
}

export function startArgs({ instance, model, project }) {
  return ["thread", "start", "--provider", instance, "--model", model, "--json", "--", project, "-"];
}

export function parseThreadId(stdout) {
  let reply;
  try {
    reply = JSON.parse(stdout);
  } catch {
    return null;
  }
  const id = [reply?.threadId, reply?.thread?.id, reply?.id].find((value) => typeof value === "string");
  return id !== undefined && THREAD_ID.test(id) ? id : null;
}

function plainDetail(text) {
  return text
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .trim()
    .slice(0, DETAIL_MAX);
}

function runT3(binary, args, { env, input, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { env, shell: false, stdio: ["pipe", "pipe", "pipe"] });
    const output = { stdout: "", stderr: "" };
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
      child.stdout.destroy();
      child.stderr.destroy();
    }, timeoutMs);
    for (const name of ["stdout", "stderr"]) {
      child[name].setEncoding("utf8");
      child[name].on("data", (chunk) => {
        output[name] = (output[name] + chunk).slice(0, OUTPUT_MAX);
      });
    }
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ ...output, code, timedOut });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

export async function startT3Task({ provider, project, prompt, dryRun = false }, { env, home, timeoutMs = LAUNCH_TIMEOUT_MS }) {
  if (!Object.hasOwn(T3_TARGETS, provider ?? "")) throw new Error(`--provider takes ${Object.keys(T3_TARGETS).join(", ")}.`);
  if (typeof prompt !== "string" || prompt.trim() === "") throw new Error("The prompt is empty.");
  const dataDir = t3DataDir(env, home);
  const [targets, discovered, binary] = await Promise.all([resolveTargets(dataDir), readProjects(dataDir), findT3(env)]);
  const target = targets[provider];
  const args = startArgs({ ...target, project: await chooseProject(project, discovered.projects) });
  if (dryRun) return { dryRun: true, provider, ...target, command: binary, args };
  if (binary === null) throw new Error("The t3 command was not found. Install T3 Code, or put t3 on PATH.");

  let result;
  try {
    result = await runT3(binary, args, { env, input: prompt, timeoutMs });
  } catch (error) {
    throw new Error(`The t3 command could not run (${error.code ?? "unknown error"}).`);
  }
  if (result.timedOut) throw new Error("T3 did not answer in time. The thread may exist, so check T3 before you try again.");
  if (result.code !== 0) {
    throw new Error(plainDetail(result.stderr) || plainDetail(result.stdout) || "T3 refused the task without saying why.");
  }
  const threadId = parseThreadId(result.stdout);
  if (threadId === null) throw new Error("T3 answered without a thread id. The thread may exist, so check T3 before you try again.");
  return { threadId, url: await readThreadUrl(dataDir, threadId), provider, ...target };
}

async function readAll(stream) {
  if (stream.isTTY) throw new Error("t3-launch reads the prompt from stdin, or takes --prompt TEXT.");
  stream.setEncoding("utf8");
  let text = "";
  for await (const chunk of stream) text += chunk;
  return text;
}

export async function runT3Projects(args, context) {
  parseArgs({ args, options: { json: { type: "boolean" } } });
  return t3Projects(context);
}

export async function runT3Launch(args, { stdin, ...context }) {
  const { values } = parseArgs({
    args,
    options: {
      provider: { type: "string" },
      project: { type: "string" },
      prompt: { type: "string" },
      "dry-run": { type: "boolean" },
      json: { type: "boolean" },
    },
  });
  const { provider, project } = values;
  const prompt = values.prompt ?? (await readAll(stdin));
  return startT3Task({ provider, project, prompt, dryRun: values["dry-run"] }, context);
}
