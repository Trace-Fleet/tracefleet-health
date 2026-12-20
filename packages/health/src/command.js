import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { delimiter, isAbsolute, join } from "node:path";

const OUTPUT_MAX = 1024 * 1024;
const KILL_GRACE_MS = 2000;
const DETAIL_MAX = 600;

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

export function runCommand(binary, args, { env, cwd, input = "", timeoutMs, maxBytes = OUTPUT_MAX }) {
  return new Promise((resolve, reject) => {
    let forceKill;
    const child = execFile(
      binary,
      args,
      { env, cwd, shell: false, encoding: "buffer", timeout: timeoutMs, maxBuffer: maxBytes },
      (error, stdout, stderr) => {
        clearTimeout(forceKill);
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
