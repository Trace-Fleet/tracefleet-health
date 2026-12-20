import { access, copyFile, realpath, rename, rm, stat } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { plainDetail, runCommand } from "./command.js";

const READ_ONLY = ["--no-optional-locks", "-c", "core.fsmonitor=false"];
const GIT_TIMEOUT_MS = 30_000;
const COMMIT_TIMEOUT_MS = 120_000;
const STATUS_MAX = 8 * 1024 * 1024;
const PROTECTED = new Set(["main", "master"]);
const DEFAULT_BRANCHES = ["main", "master", "trunk", "develop"];
const CONFLICT = /^(?:DD|AU|UD|UA|DU|AA|UU) /;
const CONTROL = /[\u0000-\u001f\u007f]/;
const KEPT_GIT_ENV = /^GIT_(?:AUTHOR|COMMITTER|CONFIG|SSH)/;
const FALLBACK_IDENTITY = ["-c", "user.name=tracefleet-health", "-c", "user.email=tracefleet-health@localhost"];
const IN_PROGRESS = [
  ["MERGE_HEAD", "merge"],
  ["rebase-merge", "rebase"],
  ["rebase-apply", "rebase"],
  ["CHERRY_PICK_HEAD", "cherry-pick"],
  ["REVERT_HEAD", "revert"],
  ["BISECT_LOG", "bisect"],
];

function gitEnv(env) {
  const kept = Object.entries(env).filter(([name]) => !name.startsWith("GIT_") || KEPT_GIT_ENV.test(name));
  return { ...Object.fromEntries(kept), GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };
}

async function exists(path) {
  return access(path).then(() => true, () => false);
}

export function gitIn(cwd, env) {
  const run = async (args, { timeoutMs = GIT_TIMEOUT_MS, maxBytes = STATUS_MAX } = {}) => {
    let result;
    try {
      result = await runCommand("git", args, { env: gitEnv(env), cwd, timeoutMs, maxBytes });
    } catch (error) {
      throw new Error(`git could not run (${error.code ?? "unknown error"}).`);
    }
    if (result.timedOut) throw new Error(`git ${args.find((arg) => /^[a-z]/.test(arg)) ?? ""} did not finish in time.`);
    return result;
  };
  const must = async (result) => {
    const { code, truncated, stdout, stderr } = await result;
    if (code !== 0 && !truncated) throw new Error(plainDetail(stderr) || plainDetail(stdout) || "git failed without saying why.");
    return stdout;
  };
  return {
    cwd,
    read: (args, options) => run([...READ_ONLY, ...args], options),
    text: (args, options) => must(run([...READ_ONLY, ...args], options)),
    write: (args, options) => must(run(args, options)),
  };
}

export async function openWorktree(path, env) {
  if (typeof path !== "string" || !isAbsolute(path) || CONTROL.test(path)) throw new Error("The worktree needs an absolute folder path.");
  const folder = await stat(path).catch(() => null);
  if (!folder?.isDirectory()) throw new Error(`The worktree folder ${path} no longer exists.`);
  const root = await realpath(path);
  const git = gitIn(root, env);
  const found = await git.read(["rev-parse", "--show-toplevel", "--absolute-git-dir"]);
  const [top, gitDir] = found.stdout.split("\n");
  if (found.code !== 0 || !top || !gitDir || (await realpath(top)) !== root) throw new Error(`${path} is not the top folder of a git worktree.`);
  const head = await git.read(["rev-parse", "--verify", "--quiet", "HEAD"]);
  if (head.code !== 0) throw new Error(`${path} has no commits yet.`);
  const symbolic = await git.read(["symbolic-ref", "--quiet", "HEAD"]);
  const branch = symbolic.code === 0 ? symbolic.stdout.trim().replace(/^refs\/heads\//, "") : null;
  return { path: root, git, gitDir, branch, head: head.stdout.trim() };
}

export async function statusLines({ git }) {
  const entries = (await git.text(["status", "--porcelain=v1", "-z", "--untracked-files=all"])).split("\0");
  const lines = [];
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (entry === "") continue;
    const moved = /^(?:R|C|.R|.C)/.test(entry);
    lines.push((moved ? `${entry} (from ${entries[(index += 1)]})` : entry).replace(/[\u0000-\u001f\u007f]/g, "?"));
  }
  return lines;
}

export async function refuseUnsafeBranch(worktree) {
  if (worktree.branch === null) {
    throw new Error(`HEAD is detached in ${worktree.path}. Switch to the work's branch first, for example with git switch.`);
  }
  if (PROTECTED.has(worktree.branch)) throw new Error(`The worktree is on ${worktree.branch}. Move the work to its own branch first.`);
  for (const [marker, operation] of IN_PROGRESS) {
    if (await exists(join(worktree.gitDir, marker))) {
      throw new Error(`A ${operation} is in progress in ${worktree.path}. Finish or abort it first.`);
    }
  }
  if ((await statusLines(worktree)).some((line) => CONFLICT.test(line))) {
    throw new Error(`${worktree.path} has unresolved conflicts. Resolve them first.`);
  }
}

export async function commitAll({ path, git, gitDir }, message) {
  const index = resolve(path, (await git.text(["rev-parse", "--git-path", "index"])).trimEnd());
  const saved = join(gitDir, `tracefleet-index-${process.pid}`);
  await copyFile(index, saved);
  try {
    await git.write(["add", "--all"]);
    const staged = await git.read(["diff", "--cached", "--quiet"]);
    if (staged.code === 0) return false;
    const known = await Promise.all(["GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"].map((name) => git.read(["-c", "user.useConfigOnly=true", "var", name])));
    const identity = known.every(({ code }) => code === 0) ? [] : FALLBACK_IDENTITY;
    await git.write([...identity, "commit", "--quiet", "-m", message], { timeoutMs: COMMIT_TIMEOUT_MS });
    await rm(saved, { force: true });
    return true;
  } catch (error) {
    throw new Error(`The checkpoint commit failed, so nothing was handed off and your staged files are as before. ${error.message}`);
  } finally {
    if (await exists(saved)) await rename(saved, index);
  }
}

async function commitOf(git, ref) {
  const found = await git.read(["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`]);
  return found.code === 0 ? found.stdout.trim() : null;
}

async function otherUpstream(git, branch) {
  if (branch === null) return null;
  const found = await git.read(["for-each-ref", "--format=%(upstream:short)%00%(upstream:remoteref)", `refs/heads/${branch}`]);
  const [name, remoteRef] = found.stdout.trim().split("\0");
  return name && remoteRef !== `refs/heads/${branch}` ? name : null;
}

async function defaultRefs(git, branch) {
  const [upstream, heads] = await Promise.all([otherUpstream(git, branch), git.read(["for-each-ref", "--format=%(symref:short)", "refs/remotes/*/HEAD"])]);
  const remoteHeads = heads.stdout.split("\n").filter(Boolean);
  const originFirst = [...remoteHeads.filter((ref) => ref.startsWith("origin/")), ...remoteHeads.filter((ref) => !ref.startsWith("origin/"))];
  return [upstream, ...originFirst, ...DEFAULT_BRANCHES.flatMap((name) => [`origin/${name}`, name])].filter((ref) => ref !== null);
}

export async function baseOf({ git, branch }, wanted) {
  if (wanted !== undefined && (wanted === "" || CONTROL.test(wanted) || (await commitOf(git, wanted)) === null)) {
    throw new Error("--base does not name a commit, branch or tag in this worktree.");
  }
  const refs = wanted === undefined ? await defaultRefs(git, branch) : [wanted];
  for (const ref of refs) {
    const tip = await commitOf(git, ref);
    if (tip === null) continue;
    const base = await git.read(["merge-base", "HEAD", tip]);
    if (base.code === 0) return { ref, commit: base.stdout.trim() };
  }
  if (wanted !== undefined) throw new Error("--base shares no history with this worktree's branch.");
  return null;
}

export async function withReleasedBranch({ git, branch }, commit, action) {
  const ref = `refs/heads/${branch}`;
  await git.write(["update-ref", "--no-deref", "-m", "tracefleet: release the branch for T3", "HEAD", commit]);
  try {
    return await action();
  } finally {
    const now = (await git.text(["rev-parse", "HEAD"])).trim();
    if (now !== commit) await git.write(["update-ref", ref, now, commit]);
    await git.write(["symbolic-ref", "-m", "tracefleet: take the branch back", "HEAD", ref]);
  }
}
