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

test("grok exports protobuf to the instance with content gates off and a private leader", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tfh-verify-"));
  const runDir = join(dir, "run");
  const bin = join(dir, "bin");
  await mkdir(join(runDir, "evidence"), { recursive: true });
  await mkdir(bin);
  await writeFile(join(runDir, "port"), "45679\n");
  await writeFile(
    join(bin, "grok"),
    `#!/bin/sh\n[ "$1" = --version ] && { echo "grok 0.0.0 (stub)"; exit 0; }\nprintf '%s\\n' "$@" > ${dir}/args\nenv > ${dir}/env\necho ok\n`,
  );
  await chmod(join(bin, "grok"), 0o755);
  await writeFile(join(bin, "sleep"), "#!/bin/sh\nexit 0\n");
  await chmod(join(bin, "sleep"), 0o755);
  const callerEnv = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: "http://127.0.0.1:4318/v1/logs",
    OTEL_EXPORTER_OTLP_METRICS_PROTOCOL: "grpc",
    OTEL_LOG_USER_PROMPTS: "1",
    OTEL_LOG_TOOL_CONTENT: "1",
  };

  const { stdout } = await run("bash", [HELPER, "grok", runDir], { env: callerEnv });

  assert.match(stdout, /grok exit 0, stdout: ok/);
  const seen = Object.fromEntries(
    (await readFile(join(dir, "env"), "utf8"))
      .trim()
      .split("\n")
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  );
  assert.deepEqual(
    Object.fromEntries(Object.keys(EXPECTED).map((key) => [key, seen[key]])),
    EXPECTED,
  );
  const args = (await readFile(join(dir, "args"), "utf8")).trim().split("\n");
  assert.equal(args[args.indexOf("--leader-socket") + 1], join(runDir, "grok-leader.sock"));
  assert.ok(args.includes("-p"));
  assert.ok(args.includes("--no-memory"));
});

const EXPECTED = {
  GROK_EXTERNAL_OTEL: "1",
  OTEL_LOGS_EXPORTER: "otlp",
  OTEL_METRICS_EXPORTER: "otlp",
  OTEL_EXPORTER_OTLP_PROTOCOL: "http/protobuf",
  OTEL_EXPORTER_OTLP_ENDPOINT: "http://127.0.0.1:45679",
  OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: "http://127.0.0.1:45679/v1/logs",
  OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: "http://127.0.0.1:45679/v1/metrics",
  OTEL_EXPORTER_OTLP_LOGS_PROTOCOL: "http/protobuf",
  OTEL_EXPORTER_OTLP_METRICS_PROTOCOL: "http/protobuf",
  OTEL_LOG_USER_PROMPTS: "0",
  OTEL_LOG_ASSISTANT_RESPONSES: "0",
  OTEL_LOG_TOOL_DETAILS: "0",
  OTEL_LOG_TOOL_CONTENT: "0",
};
