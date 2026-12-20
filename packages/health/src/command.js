import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { delimiter, isAbsolute, join } from "node:path";

const OUTPUT_MAX = 1024 * 1024;
const KILL_GRACE_MS = 1000;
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

function signalTo(child, ownGroup) {
  return (signal) => {
    try {
      if (ownGroup && child.pid !== undefined) process.kill(-child.pid, signal);
      else child.kill(signal);
    } catch {
      child.kill(signal);
    }
  };
}

export function runCommand(binary, args, { env, cwd, input = "", timeoutMs, maxBytes = OUTPUT_MAX, ownGroup = false }) {
  if (stoppedBy !== null) return Promise.reject(stoppedError());
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { env, cwd, shell: false, detached: ownGroup, stdio: "pipe" });
    const send = signalTo(child, ownGroup);
    const output = { stdout: [], stderr: [] };
    let endedBy = null;
    let forceKill;
    const end = (reason, signal = "SIGTERM") => {
      if (endedBy === null) forceKill = setTimeout(() => send("SIGKILL"), KILL_GRACE_MS);
      if (endedBy === null || reason === "stopped") endedBy = reason;
      send(signal);
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const stop = (signal) => end("stopped", signal);
    const deadline = setTimeout(() => end("timedOut"), timeoutMs);
    const settle = (finish) => {
      clearTimeout(deadline);
      clearTimeout(forceKill);
      if (!active.delete(stop)) return;
      if (active.size === 0) listen("off");
      finish();
    };
    if (active.size === 0) listen("on");
    active.add(stop);
    for (const name of ["stdout", "stderr"]) {
      let left = maxBytes;
      child[name].on("data", (chunk) => {
        output[name].push(chunk.subarray(0, Math.max(left, 0)));
        left -= chunk.length;
        if (left < 0) end("truncated");
      });
    }
    child.on("error", (error) => {
      if (child.pid === undefined) settle(() => reject(error));
    });
    child.on("close", (code) => {
      if (ownGroup && endedBy !== null) send("SIGKILL");
      settle(() => {
        if (endedBy === "stopped") {
          reject(stoppedError());
          return;
        }
        const [stdout, stderr] = [output.stdout, output.stderr].map((chunks) => wholeText(Buffer.concat(chunks)));
        resolve({ stdout, stderr, code: endedBy === null ? code : null, timedOut: endedBy === "timedOut", truncated: endedBy === "truncated" });
      });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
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
