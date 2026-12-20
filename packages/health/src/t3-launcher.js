import { constants } from "node:fs";
import { access, readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import { findBinary, plainDetail, readAll, runCommand } from "./command.js";

export const T3_TARGETS = {
  anthropic: { instance: "claudeAgent", model: "claude-opus-5-5" },
  openai: { instance: "codex", model: "gpt-6.3-astra" },
  google: { instance: "antigravity", model: "gemini-4-carbon" },
  xai: { instance: "cursor", model: "default" },
};

const LAUNCH_TIMEOUT_MS = 60_000;
const T3_OUTPUT_MAX = 16 * 1024 * 1024;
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

export async function isDirectory(path) {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

export function validPath(path) {
  return typeof path === "string" && isAbsolute(path) && !CONTROL.test(path);
}

export async function queryT3(dataDir, sql) {
  const path = join(dataDir, "statev2.sqlite");
  try {
    await access(path, constants.F_OK);
  } catch {
    return { rows: [], problem: "noData" };
  }
  try {
    const db = new DatabaseSync(path, { readOnly: true, timeout: 2000 });
    try {
      return { rows: db.prepare(sql).all(), problem: null };
    } finally {
      db.close();
    }
  } catch {
    return { rows: [], problem: "unreadable" };
  }
}

export async function readProjects(dataDir) {
  const { rows, problem } = await queryT3(
    dataDir,
    `SELECT project_id AS id, title, workspace_root AS path FROM projection_projects
     WHERE deleted_at IS NULL AND archived_at IS NULL ORDER BY updated_at DESC`,
  );
  if (problem !== null) return { projects: [], problem };
  const usable = await Promise.all(
    rows.map(async ({ id, path }) => typeof id === "string" && id !== "" && !CONTROL.test(id) && validPath(path) && (await isDirectory(path))),
  );
  const projects = rows.filter((_, index) => usable[index]).map(({ id, title, path }) => ({ id, title: title || path, path }));
  return { projects, problem: projects.length === 0 ? "noProjects" : null };
}

export function findT3(env) {
  return findBinary(env.TRACEFLEET_T3_BIN || "t3", env);
}

export async function runningServer(dataDir) {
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

export function startArgs({ instance, model, project, title }) {
  const named = title === undefined ? [] : [`--title=${title}`];
  return ["thread", "start", "--provider", instance, "--model", model, ...named, "--json", "--", project, "-"];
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

export async function runT3(binary, args, { env, input, timeoutMs = LAUNCH_TIMEOUT_MS, silent, late }) {
  if (binary === null) throw new Error("The t3 command was not found. Install T3 Code, or put t3 on PATH.");
  let result;
  try {
    result = await runCommand(binary, args, { env, input, timeoutMs, maxBytes: T3_OUTPUT_MAX });
  } catch (error) {
    throw new Error(`The t3 command could not run (${error.code ?? "unknown error"}).`);
  }
  if (result.timedOut) throw new Error(`T3 did not answer in time. ${late}`);
  if (result.code !== 0) throw new Error(plainDetail(result.stderr) || plainDetail(result.stdout) || silent);
  return result.stdout;
}

export async function launchThread(binary, args, { env, dataDir, prompt, timeoutMs }) {
  const late = "The thread may exist, so check T3 before you try again.";
  const stdout = await runT3(binary, args, { env, input: prompt, timeoutMs, late, silent: "T3 refused the task without saying why." });
  const threadId = parseThreadId(stdout);
  if (threadId === null) throw new Error(`T3 answered without a thread id. ${late}`);
  return { threadId, url: await readThreadUrl(dataDir, threadId) };
}

export async function startT3Task({ provider, project, prompt, dryRun = false }, { env, home, timeoutMs }) {
  if (!Object.hasOwn(T3_TARGETS, provider ?? "")) throw new Error(`--provider takes ${Object.keys(T3_TARGETS).join(", ")}.`);
  if (typeof prompt !== "string" || prompt.trim() === "") throw new Error("The prompt is empty.");
  const dataDir = t3DataDir(env, home);
  const [targets, discovered, binary] = await Promise.all([resolveTargets(dataDir), readProjects(dataDir), findT3(env)]);
  const target = targets[provider];
  const args = startArgs({ ...target, project: await chooseProject(project, discovered.projects) });
  if (dryRun) return { dryRun: true, provider, ...target, command: binary, args };
  return { ...(await launchThread(binary, args, { env, dataDir, prompt, timeoutMs })), provider, ...target };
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
  const prompt = values.prompt ?? (await readAll(stdin, "t3-launch reads the prompt from stdin, or takes --prompt TEXT."));
  return startT3Task({ provider, project, prompt, dryRun: values["dry-run"] }, context);
}
