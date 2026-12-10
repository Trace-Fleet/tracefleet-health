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

test("codex exports JSON logs to the instance through overrides, with prompts kept out", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tfh-verify-"));
  const runDir = join(dir, "run");
  const bin = join(dir, "bin");
  await mkdir(join(runDir, "evidence"), { recursive: true });
  await mkdir(bin);
  await writeFile(join(runDir, "port"), "45679\n");
  await writeFile(
    join(bin, "codex"),
    `#!/bin/sh\n[ "$1" = --version ] && { echo "codex-cli 0.0.0"; exit 0; }\nprintf '%s\\n' "$@" > ${dir}/args\necho ok\n`,
  );
  await chmod(join(bin, "codex"), 0o755);
  await writeFile(join(bin, "sleep"), "#!/bin/sh\nexit 0\n");
  await chmod(join(bin, "sleep"), 0o755);

  const { stdout } = await run("bash", [HELPER, "codex", runDir], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });

  assert.match(stdout, /codex exit 0, stdout: ok/);
  const args = (await readFile(join(dir, "args"), "utf8")).trim().split("\n");
  assert.ok(args.includes("otel.log_user_prompt=false"));
  assert.ok(args.includes('otel.exporter={ otlp-http = { endpoint = "http://127.0.0.1:45679/v1/logs", protocol = "json" } }'));
  assert.ok(args.includes("read-only"));
});
