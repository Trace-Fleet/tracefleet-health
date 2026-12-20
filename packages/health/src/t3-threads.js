import { realpath } from "node:fs/promises";
import { parseArgs } from "node:util";
import { findT3, isDirectory, queryT3, resolveTargets, runningServer, runT3, T3_TARGETS, t3DataDir, validPath } from "./t3-launcher.js";
import { openWorktree, refuseUnsafeBranch } from "./worktree.js";

const RESTING = new Set(["idle", "completed", "failed", "cancelled", "interrupted", "rolled_back"]);
const LISTED_MAX = 60;
const THREADS_SQL = `
  SELECT t.thread_id AS id, t.project_id AS projectId, t.title AS title, p.title AS projectTitle,
         COALESCE(t.payload_json ->> '$.worktreePath', p.workspace_root) AS path,
         t.payload_json ->> '$.branch' AS branch,
         t.payload_json ->> '$.modelSelection.instanceId' AS instance,
         t.payload_json ->> '$.modelSelection.model' AS model,
         t.payload_json ->> '$.limitRecovery.autoResume' AS resumes,
         t.payload_json ->> '$.lineage.relationshipToParent' AS relation,
         t.archived_at AS archivedAt,
         EXISTS (SELECT 1 FROM orchestration_v2_projection_runs r WHERE r.thread_id = t.thread_id
                 AND r.status NOT IN ('completed', 'failed', 'cancelled', 'interrupted', 'rolled_back')) AS busy
  FROM orchestration_v2_projection_threads t JOIN projection_projects p ON p.project_id = t.project_id
  WHERE t.deleted_at IS NULL ORDER BY t.updated_at DESC`;

export const STOP_FIRST = "Let it finish, or stop it in T3 Code, then try again.";

export function providerOf(instance) {
  return Object.keys(T3_TARGETS).find((id) => T3_TARGETS[id].instance === instance) ?? null;
}

export async function readThreads(dataDir) {
  const { rows, problem } = await queryT3(dataDir, THREADS_SQL);
  const threads = rows
    .filter(({ id, path }) => typeof id === "string" && id !== "" && validPath(path))
    .map((row) => ({ ...row, title: row.title || row.id, busy: row.busy === 1, resumes: row.resumes === 1, provider: providerOf(row.instance) }));
  return { threads, problem };
}

export function isListed({ relation, archivedAt }) {
  return relation !== "subagent" && archivedAt === null;
}

async function samePath(path, root) {
  return (await realpath(path).catch(() => path)) === root;
}

export async function refuseSharedWorktree(dataDir, root) {
  const { threads, problem } = await readThreads(dataDir);
  if (problem !== null) throw new Error("T3 Code's threads could not be read, so the worktree cannot be proven free.");
  for (const thread of threads.filter(({ busy, resumes }) => busy || resumes)) {
    if (!(await samePath(thread.path, root))) continue;
    const reason = thread.busy ? "is still running in this worktree" : "resumes by itself in this worktree when its usage limit resets";
    throw new Error(`"${thread.title}" ${reason}. ${STOP_FIRST}`);
  }
}

export function refuseActive(thread) {
  if (!RESTING.has(thread.status) || (thread.activeRunId ?? null) !== null) {
    throw new Error(`"${thread.title}" is still ${RESTING.has(thread.status) ? "running" : String(thread.status).replaceAll("_", " ")}. ${STOP_FIRST}`);
  }
  if (thread.pendingRequestCount > 0 || thread.waitingForInput === true) throw new Error(`"${thread.title}" is waiting for an answer. ${STOP_FIRST}`);
  if (thread.blockedOnThreadWait === true || (thread.pendingBackgroundTasks ?? []).length > 0) {
    throw new Error(`"${thread.title}" still has background work. ${STOP_FIRST}`);
  }
}

function parseReply(stdout, pick) {
  try {
    const found = pick(JSON.parse(stdout));
    if (found) return found;
  } catch {
    throw new Error("T3 sent a reply this version cannot read, so nothing was changed.");
  }
  throw new Error("T3 did not describe the thread, so nothing was changed.");
}

const ASK = { late: "Nothing was changed.", silent: "T3 could not show the thread." };

export async function showThread(binary, id, { env, messages = 0 }) {
  const stdout = await runT3(binary, ["thread", "show", "--messages", String(messages), "--json", "--", id], { env, ...ASK });
  return parseReply(stdout, (reply) => (typeof reply.thread?.status === "string" ? { ...reply.thread, messages: reply.messages ?? [] } : null));
}

export async function listThread(binary, { id, projectId }, { env }) {
  const stdout = await runT3(binary, ["thread", "list", "--project", projectId, "--json"], { env, ...ASK });
  return parseReply(stdout, (reply) => reply.find((thread) => thread.threadId === id && typeof thread.status === "string"));
}

async function blockedBy(thread, env) {
  if (thread.busy) return "running";
  if (thread.resumes) return "resumes";
  if (!(await isDirectory(thread.path))) return "missing";
  try {
    const worktree = await openWorktree(thread.path, env);
    await refuseUnsafeBranch(worktree);
    return null;
  } catch {
    return "git";
  }
}

export async function t3Threads({ env, home }) {
  const dataDir = t3DataDir(env, home);
  const [binary, found, server, providers] = await Promise.all([findT3(env), readThreads(dataDir), runningServer(dataDir), resolveTargets(dataDir)]);
  const occupied = new Set(found.threads.filter(({ busy, resumes }) => busy || resumes).map(({ path }) => path));
  const threads = await Promise.all(
    found.threads.filter(isListed).slice(0, LISTED_MAX).map(async (thread) => {
      const blocked = (await blockedBy(thread, env)) ?? (occupied.has(thread.path) ? "shared" : null);
      const { id, title, projectTitle, path, branch, provider, instance, model } = thread;
      return { threadId: id, title, project: projectTitle, path, branch, provider, instance, model, eligible: blocked === null, blocked };
    }),
  );
  const problem = binary === null ? "noCli" : (found.problem ?? (server === null ? "stopped" : threads.length === 0 ? "noThreads" : null));
  return { threads, problem, providers };
}

export async function runT3Threads(args, context) {
  parseArgs({ args, options: { json: { type: "boolean" } } });
  return t3Threads(context);
}
