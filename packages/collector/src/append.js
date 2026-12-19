import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

export async function appendCalls(storePath, calls) {
  if (calls.length === 0) return;
  await mkdir(dirname(storePath), { recursive: true, mode: 0o700 });
  const lines = calls.map((call) => JSON.stringify(call) + "\n").join("");
  await appendFile(storePath, lines, { mode: 0o600 });
}
