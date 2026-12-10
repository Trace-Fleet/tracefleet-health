import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { chmod, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const HELPER = fileURLToPath(new URL("../bin/verify-collector", import.meta.url));
const run = promisify(execFile);

test("agy exports protobuf logs to the instance even when the caller's env points elsewhere", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tfh-verify-"));
  const runDir = join(dir, "run");
  const bin = join(dir, "bin");
  await mkdir(join(runDir, "evidence"), { recursive: true });
  await mkdir(bin);
  await writeFile(join(runDir, "port"), "45679\n");
  await writeFile(
    join(bin, "agy"),
    `#!/bin/sh\n[ "$1" = --version ] && { echo "0.0.0"; exit 0; }\nprintf '%s\\n' "$@" > ${dir}/args\nenv > ${dir}/env\necho ok\n`,
  );
  await chmod(join(bin, "agy"), 0o755);
  await writeFile(join(bin, "sleep"), "#!/bin/sh\nexit 0\n");
  await chmod(join(bin, "sleep"), 0o755);
  const callerEnv = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    ANTIGRAVITY_OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: "http://127.0.0.1:4318/v1/logs",
    ANTIGRAVITY_OTEL_EXPORTER_OTLP_LOGS_PROTOCOL: "http/json",
    ANTIGRAVITY_OTEL_TRACES_EXPORTER: "otlp",
  };

  const { stdout } = await run("bash", [HELPER, "antigravity", runDir], { env: callerEnv });

  assert.match(stdout, /agy exit 0, stdout: ok/);
  const lines = (await readFile(join(dir, "env"), "utf8")).split("\n");
  for (const [key, value] of Object.entries(EXPECTED)) assert.ok(lines.includes(`${key}=${value}`), key);
  assert.deepEqual((await readFile(join(dir, "args"), "utf8")).trim().split("\n").slice(0, 3), ["--model", "gemini-4-neon-low", "-p"]);
});

const EXPECTED = {
  ANTIGRAVITY_OTEL_ENABLED: "1",
  ANTIGRAVITY_OTEL_LOGS_EXPORTER: "otlp",
  ANTIGRAVITY_OTEL_TRACES_EXPORTER: "none",
  ANTIGRAVITY_OTEL_EXPORTER_OTLP_PROTOCOL: "http/protobuf",
  ANTIGRAVITY_OTEL_EXPORTER_OTLP_ENDPOINT: "http://127.0.0.1:45679",
  ANTIGRAVITY_OTEL_EXPORTER_OTLP_LOGS_PROTOCOL: "http/protobuf",
  ANTIGRAVITY_OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: "http://127.0.0.1:45679/v1/logs",
};
