import { open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { SNAPSHOT_PATTERN } from "@tracefleet-health/collector/flight-recorder";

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

export async function listSnapshots(dir) {
  let names;
  try {
    names = await readdir(dir);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const files = names.filter((name) => SNAPSHOT_PATTERN.test(name)).sort();
  return Promise.all(files.map((name) => describeSnapshot(join(dir, name))));
}
