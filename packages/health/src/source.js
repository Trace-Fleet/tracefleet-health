import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { storePathFrom } from "@tracefleet-health/collector/config";

export function feedsDir(env, home) {
  return join(dirname(storePathFrom(env, home)), "feeds");
}

export function demoPaths(env, home) {
  const stateDir = dirname(storePathFrom(env, home));
  return { marker: join(stateDir, "demo.json"), store: join(stateDir, "demo", "calls.jsonl") };
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

export async function activeSource(env, home) {
  const real = { storePath: storePathFrom(env, home), demo: false };
  let marker;
  try {
    marker = JSON.parse(await readFile(demoPaths(env, home).marker, "utf8"));
  } catch {
    return real;
  }
  if (!Number.isInteger(marker?.pid) || marker.pid <= 0 || typeof marker.store !== "string") return real;
  if (!isAlive(marker.pid)) return real;
  return { storePath: marker.store, demo: true };
}
