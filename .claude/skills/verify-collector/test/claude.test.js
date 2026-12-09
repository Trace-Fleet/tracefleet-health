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

test("claude passes the instance endpoint through --settings, which beats ~/.claude/settings.json env", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tfh-verify-"));
  const runDir = join(dir, "run");
  const bin = join(dir, "bin");
  await mkdir(join(runDir, "evidence"), { recursive: true });
  await mkdir(bin);
  await writeFile(join(runDir, "port"), "45678\n");
  await writeFile(
    join(bin, "claude"),
    `#!/bin/sh\n[ "$1" = --version ] && { echo "0.0.0 (stub)"; exit 0; }\nprintf '%s\\n' "$@" > ${dir}/args\necho ok\n`,
  );
  await chmod(join(bin, "claude"), 0o755);
  await writeFile(join(bin, "sleep"), "#!/bin/sh\nexit 0\n");
  await chmod(join(bin, "sleep"), 0o755);

  await run("bash", [HELPER, "claude", runDir], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });

  const args = (await readFile(join(dir, "args"), "utf8")).trim().split("\n");
  const at = args.indexOf("--settings");
  assert.notEqual(at, -1, `claude was called without --settings: ${args.join(" ")}`);
  const settings = JSON.parse(await readFile(args[at + 1], "utf8"));
  assert.equal(settings.env.OTEL_EXPORTER_OTLP_ENDPOINT, "http://127.0.0.1:45678");
  assert.equal(settings.env.OTEL_EXPORTER_OTLP_PROTOCOL, "http/json");
  assert.equal(settings.env.CLAUDE_CODE_ENABLE_TELEMETRY, "1");
});

test("signal-specific OTLP endpoints from the caller or settings files cannot pull telemetry away", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tfh-verify-"));
  const runDir = join(dir, "run");
  const bin = join(dir, "bin");
  await mkdir(join(runDir, "evidence"), { recursive: true });
  await mkdir(bin);
  await writeFile(join(runDir, "port"), "45678\n");
  await writeFile(
    join(bin, "claude"),
    `#!/bin/sh\n[ "$1" = --version ] && { echo "0.0.0 (stub)"; exit 0; }\nprintf '%s\\n' "$@" > ${dir}/args\nenv > ${dir}/env\necho ok\n`,
  );
  await chmod(join(bin, "claude"), 0o755);
  await writeFile(join(bin, "sleep"), "#!/bin/sh\nexit 0\n");
  await chmod(join(bin, "sleep"), 0o755);
  const elsewhere = "http://127.0.0.1:4318";
  const callerEnv = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: `${elsewhere}/v1/logs`,
    OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: `${elsewhere}/v1/metrics`,
    OTEL_EXPORTER_OTLP_METRICS_PROTOCOL: "grpc",
  };

  await run("bash", [HELPER, "claude", runDir], { env: callerEnv });

  const want = {
    OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: "http://127.0.0.1:45678/v1/logs",
    OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: "http://127.0.0.1:45678/v1/metrics",
    OTEL_EXPORTER_OTLP_LOGS_PROTOCOL: "http/json",
    OTEL_EXPORTER_OTLP_METRICS_PROTOCOL: "http/json",
  };
  const seen = Object.fromEntries(
    (await readFile(join(dir, "env"), "utf8")).trim().split("\n").map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  );
  const args = (await readFile(join(dir, "args"), "utf8")).trim().split("\n");
  const settings = JSON.parse(await readFile(args[args.indexOf("--settings") + 1], "utf8"));
  for (const [key, value] of Object.entries(want)) {
    assert.equal(seen[key], value, `process env ${key}`);
    assert.equal(settings.env[key], value, `--settings env ${key}`);
  }
});
