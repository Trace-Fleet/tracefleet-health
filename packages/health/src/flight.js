import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { SNAPSHOT_PATTERN } from "@tracefleet-health/collector/flight-recorder";

export async function listSnapshots(dir) {
  let names;
  try {
    names = await readdir(dir);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const files = names.filter((name) => SNAPSHOT_PATTERN.test(name)).sort();
  return Promise.all(
    files.map(async (name) => {
      const path = join(dir, name);
      const [info, body] = await Promise.all([stat(path), readFile(path, "utf8").then(JSON.parse)]);
      return {
        file: path,
        reason: body.reason,
        frozenAt: body.frozenAt,
        calls: body.calls.length,
        bytes: info.size,
        mode: (info.mode & 0o777).toString(8).padStart(3, "0"),
      };
    }),
  );
}
