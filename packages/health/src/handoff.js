import { createHash } from "node:crypto";
import { readFile, realpath, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { holdSignals, readAll } from "./command.js";
import { ensurePrivateDir, fileSlug, fileStamp, tracefleetStateDir, writePrivateFile } from "./private-file.js";
import { PROVIDERS } from "./providers.js";
import { findT3, launchThread, readProjects, resolveTargets, runT3, startArgs, T3_TARGETS, t3DataDir } from "./t3-launcher.js";
import { listThread, readThreads, refuseActive, refuseSharedWorktree, showThread } from "./t3-threads.js";
import { baseOf, commitAll, openWorktree, refuseUnsafeBranch, statusLines, withReleasedBranch } from "./worktree.js";

const TEXT_MAX = 20_000;
const MESSAGE_MAX = 6_000;
const LISTING_MAX = 12_000;
const TITLE_MAX = 120;

const CHECKPOINTS = {
  committed: (sha) => `\`${sha}\` (a WIP commit of everything that was uncommitted)`,
  clean: (sha) => `\`${sha}\` (the worktree was already clean)`,
  uncommittable: (sha) => `\`${sha}\` (git had nothing it could commit, so the changes below are still in the worktree)`,
  planned: (sha, count) => `not made yet. A real handoff first commits the ${count} uncommitted ${count === 1 ? "file" : "files"} below on top of \`${sha}\``,
};

export function handoffsDir(env, home) {
  return join(tracefleetStateDir(env, home), "handoffs");
}

function oneLine(text, max = TITLE_MAX) {
  return String(text).replace(/[\u0000-\u001f\u007f]+/g, " ").replaceAll("`", "'").trim().slice(0, max);
}

function clip(text, max) {
  return text.length > max ? `${text.slice(0, max)}\n[cut: ${text.length - max} more characters]` : text;
}

function block(text, empty) {
  const body = clip(text.trimEnd(), LISTING_MAX);
  return body.trim() === "" ? empty : body.split("\n").map((line) => `    ${line}`).join("\n");
}

function quote(text) {
  return clip(text.trim(), MESSAGE_MAX).split("\n").map((line) => `> ${line}`).join("\n");
}

export function handoffNote({ source, worktree, base, commitSha, checkpoint, changed, diffStat, target, notes, next, lastMessage, at }) {
  const { name, role } = PROVIDERS.find(({ id }) => id === target.provider);
  const branch = oneLine(worktree.branch, 250);
  return `# Handoff: ${oneLine(source.title)}

You are taking over this work from another agent. It has stopped, and you are the only agent in this worktree.

1. Work in \`${worktree.path}\` on the existing branch \`${branch}\`. Do not create another branch or worktree for it.
2. Run \`git status -sb\` first. If HEAD is detached, run \`git switch ${branch}\`.
3. Read the changes below, then carry on with the next steps.

## Source

- Thread: \`${source.id}\`
- Title: ${oneLine(source.title)}
- Provider: ${source.provider ?? "unknown"} (\`${oneLine(source.instance)}\`)
- Model: \`${oneLine(source.model)}\`

## Git

- Worktree: \`${worktree.path}\`
- Branch: \`${branch}\`
- Base: ${base === null ? "not determined" : `\`${oneLine(base.ref)}\` at \`${base.commit}\``}
- Checkpoint commit: ${CHECKPOINTS[checkpoint](commitSha, changed.length)}

## Target

- Provider: ${name} (\`${target.provider}\`, T3 \`${target.instance}\`)
- Model: \`${target.model}\`
- Best fit: ${role}

## Changed files

Uncommitted at the handoff:

${block(changed.join("\n"), "None.")}

Branch against its base:

${block(diffStat, "No difference, or no base to compare with.")}

## Status

${notes.trim() === "" ? "No status was given." : clip(notes.trim(), TEXT_MAX)}

${lastMessage === "" ? "The source thread left no reply." : `Last reply in the source thread:\n\n${quote(lastMessage)}`}

## Next steps

${next.trim() === "" ? "None were given. Work them out from the status, the branch log and the diff." : clip(next.trim(), TEXT_MAX)}

_Written by tracefleet-health at ${at}._
`;
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

async function lockWorktree(dir, path) {
  await ensurePrivateDir(dir);
  const lock = join(dir, `.${createHash("sha256").update(path).digest("hex").slice(0, 16)}.lock`);
  for (const lastTry of [false, true]) {
    try {
      await writeFile(lock, String(process.pid), { flag: "wx", mode: 0o600 });
      return () => unlink(lock).catch(() => {});
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const owner = Number(await readFile(lock, "utf8").catch(() => ""));
      if (lastTry || !Number.isInteger(owner) || owner <= 0 || alive(owner)) throw new Error(`Another handoff of ${path} is under way. If none is, delete ${lock}.`);
      await unlink(lock).catch(() => {});
    }
  }
}

async function projectAt(dataDir, root) {
  const { projects } = await readProjects(dataDir);
  for (const project of projects) if ((await realpath(project.path).catch(() => null)) === root) return project.id;
  return null;
}

async function ensureProject(binary, { dataDir, env, worktree, title }) {
  const known = await projectAt(dataDir, worktree.path);
  if (known !== null) return known;
  await runT3(binary, ["project", "add", `--title=${title}`, "--", worktree.path], {
    env,
    late: "The worktree may be a T3 project now.",
    silent: "T3 could not add the worktree as a project.",
  });
  const added = await projectAt(dataDir, worktree.path);
  if (added === null) throw new Error("T3 did not list the worktree as a project.");
  return added;
}

async function landedElsewhere(binary, threadId, { env, worktree }) {
  const thread = await showThread(binary, threadId, { env }).catch(() => null);
  if (thread === null || (thread.worktreePath ?? null) === null) return null;
  return (await realpath(thread.worktreePath).catch(() => thread.worktreePath)) === worktree.path ? null : thread.worktreePath;
}

function lastReply(messages) {
  const reply = messages.findLast((message) => message.role === "assistant" && typeof message.text === "string");
  return reply === undefined ? "" : reply.text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
}

export async function handOff({ thread: threadId, provider, notes = "", next = "", dryRun = false }, { env, home, timeoutMs, nowMs = Date.now() }) {
  if (!Object.hasOwn(T3_TARGETS, provider ?? "")) throw new Error(`--provider takes ${Object.keys(T3_TARGETS).join(", ")}.`);
  const dataDir = t3DataDir(env, home);
  const [{ threads, problem }, targets, binary] = await Promise.all([readThreads(dataDir), resolveTargets(dataDir), findT3(env)]);
  if (problem !== null) throw new Error("T3 Code's threads could not be read. Open T3 Code, then try again.");
  const source = threads.find(({ id }) => id === threadId);
  if (source === undefined) throw new Error("--thread is not a thread T3 Code lists. Run tracefleet-health t3-threads to see them.");

  const requireFree = async () => {
    const [shown, listed] = await Promise.all([showThread(binary, source.id, { env, messages: 10 }), listThread(binary, source, { env })]);
    refuseActive(shown);
    refuseActive(listed);
    return shown;
  };
  const shown = await requireFree();
  const worktree = await openWorktree(shown.worktreePath ?? source.path, env);
  await refuseSharedWorktree(dataDir, worktree.path);
  await refuseUnsafeBranch(worktree);

  const target = { provider, ...targets[provider] };
  const from = source.provider ?? (oneLine(source.instance ?? "", 40) || "unknown");
  const [base, changed] = await Promise.all([baseOf(worktree), statusLines(worktree)]);
  const at = new Date(nowMs).toISOString();
  const describe = async (commitSha, checkpoint) => {
    const diffStat = base === null ? "" : await worktree.git.text(["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--stat=120", base.commit]);
    return handoffNote({ source, worktree, base, commitSha, checkpoint, changed, diffStat, target, notes, next, lastMessage: lastReply(shown.messages), at });
  };
  const title = `Handoff: ${oneLine(source.title.replace(/^(?:Handoff: )+/, ""), 70)}`;
  const common = { sourceThreadId: source.id, provider, instance: target.instance, model: target.model, branch: worktree.branch, worktreePath: worktree.path };
  if (dryRun) {
    const project = (await projectAt(dataDir, worktree.path)) ?? worktree.path;
    return { dryRun: true, ...common, commitSha: worktree.head, wouldCommit: changed, command: binary, args: startArgs({ ...target, project, title }), note: await describe(worktree.head, changed.length > 0 ? "planned" : "clean") };
  }

  const dir = handoffsDir(env, home);
  const unlock = await lockWorktree(dir, worktree.path);
  try {
    return await holdSignals(async () => {
      const createdCommit = changed.length > 0 && (await commitAll(worktree, `wip(handoff): checkpoint from ${from} to ${provider}`));
      const commitSha = (await worktree.git.text(["rev-parse", "HEAD"])).trim();
      const note = await describe(commitSha, createdCommit ? "committed" : changed.length > 0 ? "uncommittable" : "clean");
      const handoffPath = await writePrivateFile(dir, `${fileStamp(nowMs)}-${fileSlug(source.title)}.md`, note);
      try {
        const project = await ensureProject(binary, { dataDir, env, worktree, title: `${oneLine(source.projectTitle, 60)} · ${oneLine(worktree.branch, 60)}` });
        await requireFree();
        await refuseSharedWorktree(dataDir, worktree.path);
        const args = startArgs({ ...target, project, title });
        const started = await withReleasedBranch(worktree, commitSha, () => launchThread(binary, args, { env, dataDir, prompt: note, timeoutMs }));
        const elsewhere = await landedElsewhere(binary, started.threadId, { env, worktree });
        if (elsewhere !== null) throw new Error(`T3 started ${started.threadId} in ${elsewhere} instead of this worktree. Stop that thread in T3 Code.`);
        return { ...common, threadId: started.threadId, link: started.url, commitSha, createdCommit, handoffPath };
      } catch (error) {
        throw new Error(`${error.message} The work is safe at ${commitSha.slice(0, 12)} on ${worktree.branch}, and the note is ${handoffPath}.`);
      }
    });
  } finally {
    await unlock();
  }
}

export async function runT3Handoff(args, { stdin, ...context }) {
  const { values } = parseArgs({
    args,
    options: {
      thread: { type: "string" },
      provider: { type: "string" },
      notes: { type: "string" },
      next: { type: "string" },
      "dry-run": { type: "boolean" },
      json: { type: "boolean" },
    },
  });
  if (values.notes === "-" && values.next === "-") throw new Error("Only one of --notes and --next can read stdin.");
  const read = (value) => (value === "-" ? readAll(stdin, "A value of - reads stdin.") : value);
  const { thread, provider } = values;
  return handOff({ thread, provider, notes: await read(values.notes), next: await read(values.next), dryRun: values["dry-run"] }, context);
}
