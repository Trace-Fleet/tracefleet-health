import { randomUUID } from "node:crypto";
import { chmod, link, mkdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

const FILE_MODE = 0o600;
const DIR_MODE = 0o700;

export function tracefleetStateDir(env, home) {
  return join(env.XDG_STATE_HOME || join(home, ".local", "state"), "tracefleet");
}

export function fileSlug(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 48).replace(/^-+|-+$/g, "") || "untitled";
}

export function fileStamp(nowMs) {
  return new Date(nowMs).toISOString().replace(/[:.]/g, "-");
}

export async function ensurePrivateDir(dir) {
  await mkdir(dir, { recursive: true, mode: DIR_MODE });
  await chmod(dir, DIR_MODE);
}

export async function writePrivateFile(dir, name, text) {
  await ensurePrivateDir(dir);
  const path = join(dir, name);
  const temp = join(dir, `.${randomUUID()}.tmp`);
  try {
    await writeFile(temp, text, { flag: "wx", mode: FILE_MODE });
    await chmod(temp, FILE_MODE);
    await link(temp, path);
  } finally {
    await unlink(temp).catch(() => {});
  }
  return path;
}
