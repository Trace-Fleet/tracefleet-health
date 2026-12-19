import { open, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { SNAPSHOT_PATTERN } from "@tracefleet-health/collector/flight-recorder";
import { parseCallRecord } from "./store.js";

async function describeSnapshot(path) {
  const handle = await open(path, "r");
  try {
    const info = await handle.stat();
    const body = JSON.parse(await handle.readFile({ encoding: "utf8" }));
    return {
      file: path,
      reason: body.reason,
      frozenAt: body.frozenAt,
      calls: body.calls.length,
      bytes: info.size,
      mode: (info.mode & 0o777).toString(8).padStart(3, "0"),
    };
  } finally {
    await handle.close();
  }
}

async function snapshotNames(dir) {
  try {
    return (await readdir(dir)).filter((name) => SNAPSHOT_PATTERN.test(name)).sort();
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

export async function listSnapshots(dir) {
  const names = await snapshotNames(dir);
  return Promise.all(names.map((name) => describeSnapshot(join(dir, name))));
}

async function readSnapshot(name, path) {
  let body;
  try {
    body = JSON.parse(await readFile(path, "utf8"));
  } catch {
    return null;
  }
  if (!Array.isArray(body?.calls) || typeof body.frozenAt !== "string" || Number.isNaN(Date.parse(body.frozenAt))) {
    return null;
  }
  const calls = body.calls.map(parseCallRecord).filter((call) => call !== null);
  return { name, reason: String(body.reason ?? ""), frozenAt: body.frozenAt, calls };
}

export async function readSnapshots(dir) {
  const names = await snapshotNames(dir);
  const read = await Promise.all(names.map((name) => readSnapshot(name, join(dir, name))));
  return read.filter((snapshot) => snapshot !== null);
}
