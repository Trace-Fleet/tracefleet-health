import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { delimiter, isAbsolute, join } from "node:path";

const OUTPUT_MAX = 1024 * 1024;
const KILL_GRACE_MS = 2000;
const DETAIL_MAX = 600;
const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];
const active = new Set();
let holds = 0;
let stoppedBy = null;

export async function findBinary(wanted, env) {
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

function wholeText(buffer) {
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(buffer, { stream: true });
}

function stopChildren(signal) {
  if (holds > 0) return;
  stoppedBy = signal;
  for (const stop of active) stop(signal);
}

function listen(method) {
  for (const signal of STOP_SIGNALS) process[method](signal, stopChildren);
}

export async function holdSignals(action) {
  const ignore = () => {};
  holds += 1;
  for (const signal of STOP_SIGNALS) process.on(signal, ignore);
  try {
    return await action();
  } finally {
    holds -= 1;
    for (const signal of STOP_SIGNALS) process.off(signal, ignore);
  }
}

function stoppedError() {
  return Object.assign(new Error(`Stopped by ${stoppedBy}.`), { code: `stopped by ${stoppedBy}` });
}

export function runCommand(binary, args, { env, cwd, input = "", timeoutMs, maxBytes = OUTPUT_MAX }) {
  if (stoppedBy !== null) return Promise.reject(stoppedError());
  return new Promise((resolve, reject) => {
    let forceKill;
    let stopped = false;
    const stop = (signal) => {
      stopped = true;
      child.kill(signal);
      clearTimeout(forceKill);
      forceKill = setTimeout(() => child.kill("SIGKILL"), KILL_GRACE_MS);
    };
    const child = execFile(
      binary,
      args,
      { env, cwd, shell: false, encoding: "buffer", timeout: timeoutMs, maxBuffer: maxBytes },
      (error, stdout, stderr) => {
        clearTimeout(forceKill);
        active.delete(stop);
        if (active.size === 0) listen("off");
        if (stopped) {
          reject(stoppedError());
          return;
        }
        const truncated = error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
        if (error && !truncated && typeof error.code === "string") {
          reject(error);
          return;
        }
        resolve({
          stdout: wholeText(stdout),
          stderr: wholeText(stderr),
          code: error === null ? 0 : truncated ? null : error.code,
          timedOut: Boolean(error?.killed) && !truncated,
          truncated,
        });
      },
    );
    forceKill = setTimeout(() => child.kill("SIGKILL"), timeoutMs + KILL_GRACE_MS);
    if (active.size === 0) listen("on");
    active.add(stop);
    child.stdin?.on("error", () => {});
    child.stdin?.end(input);
  });
}

export function plainDetail(text, max = DETAIL_MAX) {
  return text
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .trim()
    .slice(0, max);
}

export async function readAll(stream, hint) {
  if (stream.isTTY) throw new Error(hint);
  stream.setEncoding("utf8");
  let text = "";
  for await (const chunk of stream) text += chunk;
  return text;
}
