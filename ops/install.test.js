import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { chmod, lstat, mkdir, mkdtemp, open, readFile, readlink, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./install.sh", import.meta.url));
const REPO = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const run = promisify(execFile);

async function modeAndText(path) {
  const handle = await open(path, "r");
  try {
    return { mode: (await handle.stat()).mode & 0o777, text: await handle.readFile("utf8") };
  } finally {
    await handle.close();
  }
}

async function sandbox() {
  const home = await mkdtemp(join(tmpdir(), "tfh-install-"));
  const bin = join(home, "stub-bin");
  const log = join(home, "calls.log");
  await mkdir(bin);
  const stubs = {
    systemctl: `echo "systemctl $*" >> ${log}`,
    omarchy: [
      `if [ "$*" = "plugin list --json" ]; then`,
      `  if [ -f ${home}/enabled ]; then echo '[{"id":"tracefleet.health","enabled":true}]'; else echo '[]'; fi`,
      `  exit 0`,
      `fi`,
      `echo "omarchy $*" >> ${log}`,
      `[ "$1 $2" = "bar put" ] && touch ${home}/enabled`,
      `[ "$1 $2" = "plugin disable" ] && rm -f ${home}/enabled`,
      `exit 0`,
    ].join("\n"),
    mise: `[ "$1" = exec ] && [ "$2" = -C ] && [ "$4" = -- ] || exit 9\nshift 4\nexec "$@"`,
  };
  for (const [name, body] of Object.entries(stubs)) {
    await writeFile(join(bin, name), `#!/bin/sh\n${body}\n`);
    await chmod(join(bin, name), 0o755);
  }
  await mkdir(join(home, ".claude"));
  await writeFile(
    join(home, ".claude", "settings.json"),
    JSON.stringify({ theme: "auto", env: { KEEP_ME: "yes", OTEL_LOGS_EXPORTER: "none" } }, null, 2) + "\n",
    { mode: 0o644 },
  );
  const env = { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}` };
  delete env.XDG_STATE_HOME;
  delete env.TRACEFLEET_HEALTH_STORE;
  delete env.GROK_HOME;
  delete env.CODEX_HOME;
  const install = (...args) => run("bash", [SCRIPT, ...args], { env });
  const calls = () => readFile(log, "utf8").then((t) => t.trim().split("\n"), () => []);
  return { home, bin, env, install, calls };
}

test("install writes launcher, unit, env and plugin link, then a second run changes nothing", async () => {
  const { home, bin, env, install, calls } = await sandbox();

  const first = await install();
  assert.match(first.stdout, /updated .*\.local\/bin\/tracefleet-health/);
  assert.match(first.stdout, /restarted tracefleet-health-collector\.service/);
  assert.deepEqual(await calls(), [
    "systemctl --user daemon-reload",
    "systemctl --user enable tracefleet-health-collector.service",
    "systemctl --user restart tracefleet-health-collector.service",
    "omarchy bar put tracefleet.health --section right",
  ]);

  const unit = await readFile(join(home, ".config/systemd/user/tracefleet-health-collector.service"), "utf8");
  assert.match(unit, new RegExp(`^WorkingDirectory=${REPO}$`, "m"));
  assert.ok(unit.split("\n").includes(`ExecStart="${bin}/mise" exec -C "${REPO}" -- node "${REPO}/packages/collector/src/main.js"`));
  assert.match(unit, /^Environment=TRACEFLEET_HEALTH_PORT=4318$/m);
  assert.doesNotMatch(unit, /^After=/m);

  const launcher = join(home, ".local/bin/tracefleet-health");
  assert.deepEqual(await modeAndText(launcher), {
    mode: 0o755,
    text: `#!/bin/sh\nexec ${bin}/mise exec -C ${REPO} -- node ${REPO}/packages/health/src/main.js "$@"\n`,
  });
  const { stdout: status } = await run(launcher, ["status"], { env });
  assert.equal(JSON.parse(status).state, "idle");

  const settingsPath = join(home, ".claude/settings.json");
  const settings = await modeAndText(settingsPath);
  assert.equal(settings.mode, 0o644);
  assert.deepEqual(JSON.parse(settings.text), {
    theme: "auto",
    env: {
      KEEP_ME: "yes",
      OTEL_LOGS_EXPORTER: "otlp",
      CLAUDE_CODE_ENABLE_TELEMETRY: "1",
      OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
      OTEL_EXPORTER_OTLP_ENDPOINT: "http://127.0.0.1:4318",
    },
  });

  const link = join(home, ".config/omarchy/plugins/tracefleet.health");
  assert.equal(await readlink(link), `${REPO}/apps/omarchy-plugin/tracefleet.health`);

  const second = await install();
  assert.doesNotMatch(second.stdout, /updated|linked|restarted/);
  assert.equal((second.stdout.match(/^unchanged /gm) ?? []).length, 4);
  assert.deepEqual((await calls()).slice(4), [
    "systemctl --user enable --now tracefleet-health-collector.service",
    "omarchy bar put tracefleet.health --section right",
  ]);
});

test("--dry-run prints diffs and writes nothing", async () => {
  const { home, install, calls } = await sandbox();
  const before = await readFile(join(home, ".claude/settings.json"), "utf8");
  const { stdout } = await install("--dry-run");
  assert.match(stdout, /^\+ExecStart=/m);
  assert.match(stdout, /^\+    "OTEL_EXPORTER_OTLP_ENDPOINT": "http:\/\/127\.0\.0\.1:4318"/m);
  assert.match(stdout, /would link .*tracefleet\.health/);
  assert.match(stdout, /dry run: nothing was written$/m);
  assert.equal(await readFile(join(home, ".claude/settings.json"), "utf8"), before);
  await assert.rejects(stat(join(home, ".local/bin/tracefleet-health")));
  assert.deepEqual(await calls(), []);
});

test("a real directory where the plugin link goes is left alone", async () => {
  const { home, install } = await sandbox();
  await mkdir(join(home, ".config/omarchy/plugins/tracefleet.health"), { recursive: true });
  await assert.rejects(install(), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /exists and is not a link/);
    return true;
  });
});

test("uninstall removes what install added, keeps other settings, and a second uninstall does nothing", async () => {
  const { home, install, calls } = await sandbox();
  await install();
  const installCalls = (await calls()).length;

  const dry = await install("--uninstall", "--dry-run");
  assert.match(dry.stdout, /would run: omarchy plugin disable tracefleet\.health/);
  assert.match(dry.stdout, /would remove .*\.local\/bin\/tracefleet-health/);
  assert.match(dry.stdout, /^-    "OTEL_EXPORTER_OTLP_ENDPOINT"/m);
  assert.match(dry.stdout, /^\+\+\+ .*settings\.json \(after uninstall\)$/m);
  assert.equal((await calls()).length, installCalls);
  await stat(join(home, ".local/bin/tracefleet-health"));

  await install("--uninstall");
  assert.deepEqual((await calls()).slice(installCalls), [
    "omarchy plugin disable tracefleet.health",
    "systemctl --user disable --now tracefleet-health-collector.service",
    "systemctl --user daemon-reload",
  ]);
  for (const path of [".local/bin/tracefleet-health", ".config/systemd/user/tracefleet-health-collector.service", ".config/omarchy/plugins/tracefleet.health"]) {
    await assert.rejects(lstat(join(home, path)), path);
  }
  assert.deepEqual(JSON.parse(await readFile(join(home, ".claude/settings.json"), "utf8")), {
    theme: "auto",
    env: { KEEP_ME: "yes" },
  });

  const again = await install("--uninstall");
  assert.doesNotMatch(again.stdout, /removed|updated|stopped/);
  assert.equal((await calls()).length, installCalls + 3);

  await install();
  assert.equal(await readlink(join(home, ".config/omarchy/plugins/tracefleet.health")), `${REPO}/apps/omarchy-plugin/tracefleet.health`);
});

test("uninstall drops an env block that only held the four keys", async () => {
  const { home, install } = await sandbox();
  await writeFile(join(home, ".claude/settings.json"), JSON.stringify({ theme: "auto" }) + "\n");
  await install();
  await install("--uninstall");
  assert.deepEqual(JSON.parse(await readFile(join(home, ".claude/settings.json"), "utf8")), { theme: "auto" });
});

test("the unit quotes paths with spaces so systemd keeps each argument whole", async () => {
  const { home, bin, env } = await sandbox();
  const repo = join(home, "repo with space");
  await mkdir(join(repo, "ops"), { recursive: true });
  await mkdir(join(repo, "apps/omarchy-plugin/tracefleet.health"), { recursive: true });
  await writeFile(join(repo, "ops/install.sh"), await readFile(SCRIPT, "utf8"));
  await run("bash", [join(repo, "ops/install.sh")], { env });
  const unit = await readFile(join(home, ".config/systemd/user/tracefleet-health-collector.service"), "utf8");
  assert.match(unit, new RegExp(`^WorkingDirectory=${repo}$`, "m"));
  const execStart = unit.split("\n").find((line) => line.startsWith("ExecStart="));
  assert.equal(execStart, `ExecStart="${bin}/mise" exec -C "${repo}" -- node "${repo}/packages/collector/src/main.js"`);
});

test("uninstall works without mise on PATH", async () => {
  const { home, bin, env, install } = await sandbox();
  await install();
  const tools = join(home, "tools");
  await mkdir(tools);
  for (const name of ["bash", "dirname", "mktemp", "rm", "jq", "cat", "cmp", "diff", "stat", "mkdir", "install", "basename", "readlink", "ln", "sh"]) {
    const { stdout } = await run("bash", ["-c", `command -v ${name}`]);
    await run("ln", ["-s", stdout.trim(), join(tools, name)]);
  }
  await run("rm", [join(bin, "mise")]);
  const noMise = { ...env, PATH: `${bin}:${tools}` };
  const { stdout } = await run(join(tools, "bash"), [SCRIPT, "--uninstall"], { env: noMise });
  assert.match(stdout, /removed .*\.local\/bin\/tracefleet-health/);
  await assert.rejects(lstat(join(home, ".local/bin/tracefleet-health")));
});

test("ExecStart doubles dollar signs so systemd does not expand them, and WorkingDirectory keeps them", async () => {
  const { home, bin, env } = await sandbox();
  const repo = join(home, "repo $HOME ${USER}");
  await mkdir(join(repo, "ops"), { recursive: true });
  await mkdir(join(repo, "apps/omarchy-plugin/tracefleet.health"), { recursive: true });
  await writeFile(join(repo, "ops/install.sh"), await readFile(SCRIPT, "utf8"));
  await run("bash", [join(repo, "ops/install.sh")], { env });
  const unit = await readFile(join(home, ".config/systemd/user/tracefleet-health-collector.service"), "utf8");
  const escaped = repo.split("$").join("$$");
  assert.ok(unit.split("\n").includes(`WorkingDirectory=${repo}`));
  const execStart = unit.split("\n").find((line) => line.startsWith("ExecStart="));
  assert.equal(execStart, `ExecStart="${bin}/mise" exec -C "${escaped}" -- node "${escaped}/packages/collector/src/main.js"`);
});

const GROK_KEYS = [
  "otel_enabled = true",
  'otel_logs_exporter = "otlp"',
  'otel_metrics_exporter = "none"',
  'otel_endpoint = "http://127.0.0.1:4318"',
  'otel_protocol = "http/protobuf"',
  "otel_log_user_prompts = false",
  "otel_log_assistant_responses = false",
  "otel_log_tool_details = false",
  "otel_log_tool_content = false",
].join("\n");

const GROK_CONFIG = `[marketplace]
default_skills_installs_purged = true

[[marketplace.sources]]
name = "xAI Official"
git = "https://github.com/xai-org/plugin-marketplace.git"
`;

async function withGrokConfig(text) {
  const box = await sandbox();
  await mkdir(join(box.home, ".grok"));
  const path = join(box.home, ".grok/config.toml");
  if (text !== null) await writeFile(path, text, { mode: 0o644 });
  return { ...box, path };
}

test("install adds Grok's telemetry table, a second run changes nothing, and uninstall restores the file", async () => {
  const { install, path } = await withGrokConfig(GROK_CONFIG);
  const first = await install();
  assert.match(first.stdout, /updated .*\.grok\/config\.toml/);
  assert.deepEqual(await modeAndText(path), { mode: 0o644, text: `${GROK_CONFIG}\n[telemetry]\n${GROK_KEYS}\n` });

  const second = await install();
  assert.match(second.stdout, /unchanged .*\.grok\/config\.toml/);

  const dry = await install("--uninstall", "--dry-run");
  assert.match(dry.stdout, /^-otel_endpoint = "http:\/\/127\.0\.0\.1:4318"$/m);
  await install("--uninstall");
  assert.equal(await readFile(path, "utf8"), GROK_CONFIG);
});

test("install merges into an existing telemetry table and uninstall leaves the user's keys", async () => {
  const before = `[telemetry]\ntrace_upload = false\notel_enabled = false\n"otel_endpoint" = "http://elsewhere:4318"\n\n[cli]\nauto_update = true\n`;
  const { install, path } = await withGrokConfig(before);
  await install();
  const [enabled, ...rest] = GROK_KEYS.split("\n");
  const endpoint = rest.find((line) => line.startsWith("otel_endpoint"));
  const others = rest.filter((line) => line !== endpoint).join("\n");
  assert.equal(
    await readFile(path, "utf8"),
    `[telemetry]\ntrace_upload = false\n${enabled}\n${endpoint}\n${others}\n\n[cli]\nauto_update = true\n`,
  );
  await install("--uninstall");
  assert.equal(await readFile(path, "utf8"), `[telemetry]\ntrace_upload = false\n\n[cli]\nauto_update = true\n`);
});

test("install creates config.toml when Grok's home has none, and uninstall removes it again", async () => {
  const { install, path } = await withGrokConfig(null);
  await install();
  assert.deepEqual(await modeAndText(path), { mode: 0o644, text: `[telemetry]\n${GROK_KEYS}\n` });
  await install("--uninstall");
  await assert.rejects(stat(path));
});

test("install skips Grok when there is no Grok home", async () => {
  const { home, install } = await sandbox();
  const { stdout } = await install();
  assert.match(stdout, /skipped Grok telemetry: .*\.grok not found/);
  await assert.rejects(stat(join(home, ".grok")));
  const removed = await install("--uninstall");
  assert.match(removed.stdout, /absent .*\.grok\/config\.toml/);
});

test("a root-level telemetry key stops install before anything is written", async () => {
  const { home, install, path } = await withGrokConfig(`telemetry.trace_upload = false\n`);
  await assert.rejects(install(), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /config\.toml sets telemetry outside a \[telemetry\] table/);
    return true;
  });
  assert.equal(await readFile(path, "utf8"), `telemetry.trace_upload = false\n`);
  await assert.rejects(stat(join(home, ".local/bin/tracefleet-health")));
});

test("--dry-run shows the Grok config diff and writes nothing", async () => {
  const { install, path } = await withGrokConfig(GROK_CONFIG);
  const { stdout } = await install("--dry-run");
  assert.match(stdout, /^\+\[telemetry\]$/m);
  assert.match(stdout, /^\+otel_protocol = "http\/protobuf"$/m);
  assert.equal(await readFile(path, "utf8"), GROK_CONFIG);
});

const AGY_ENV = `export ANTIGRAVITY_OTEL_ENABLED=1
export ANTIGRAVITY_OTEL_LOGS_EXPORTER=otlp
export ANTIGRAVITY_OTEL_TRACES_EXPORTER=none
export ANTIGRAVITY_OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
export ANTIGRAVITY_OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318
`;

async function withAntigravity() {
  const box = await sandbox();
  await mkdir(join(box.home, ".gemini/antigravity-cli"), { recursive: true });
  return { ...box, path: join(box.home, ".config/uwsm/env.d/50-tracefleet-health") };
}

test("install writes Antigravity's session variables, a second run changes nothing, and uninstall removes the file", async () => {
  const { home, install, path } = await withAntigravity();
  const neighbour = join(home, ".config/uwsm/env.d/20-mine");
  await mkdir(join(home, ".config/uwsm/env.d"), { recursive: true });
  await writeFile(neighbour, "export MINE=1\n");

  const first = await install();
  assert.match(first.stdout, /updated .*uwsm\/env\.d\/50-tracefleet-health/);
  assert.match(first.stdout, /log out and back in/);
  assert.deepEqual(await modeAndText(path), { mode: 0o644, text: AGY_ENV });
  const { stdout } = await run("sh", ["-euc", `. "${path}"; echo $ANTIGRAVITY_OTEL_EXPORTER_OTLP_ENDPOINT`]);
  assert.equal(stdout, "http://127.0.0.1:4318\n");

  const second = await install();
  assert.match(second.stdout, /unchanged .*50-tracefleet-health/);

  await install("--uninstall");
  await assert.rejects(stat(path));
  assert.equal(await readFile(neighbour, "utf8"), "export MINE=1\n");
  const again = await install("--uninstall");
  assert.match(again.stdout, /absent .*50-tracefleet-health/);
});

test("--dry-run shows the Antigravity variables and writes nothing", async () => {
  const { install, path } = await withAntigravity();
  const { stdout } = await install("--dry-run");
  assert.match(stdout, /^\+export ANTIGRAVITY_OTEL_ENABLED=1$/m);
  await assert.rejects(stat(path));
});

test("install skips Antigravity when there is no Antigravity home", async () => {
  const { home, install } = await sandbox();
  const { stdout } = await install();
  assert.match(stdout, /skipped Antigravity telemetry: .*antigravity-cli not found/);
  await assert.rejects(stat(join(home, ".config/uwsm")));
});

const CODEX_KEYS = `log_user_prompt = false
exporter = { otlp-http = { endpoint = "http://127.0.0.1:4318/v1/logs", protocol = "json" } }`;

const CODEX_CONFIG = `model = "gpt-6.2-astra"
model_reasoning_effort = "high"
[tui]
screen_reader_detection_done = true
`;

async function withCodexConfig(text) {
  const box = await sandbox();
  await mkdir(join(box.home, ".codex"));
  const path = join(box.home, ".codex/config.toml");
  if (text !== null) await writeFile(path, text, { mode: 0o600 });
  return { ...box, path };
}

test("install adds Codex's otel table, a second run changes nothing, and uninstall restores the file", async () => {
  const { install, path } = await withCodexConfig(CODEX_CONFIG);
  const dry = await install("--dry-run");
  assert.match(dry.stdout, /^\+\[otel\]$/m);
  assert.equal(await readFile(path, "utf8"), CODEX_CONFIG);

  await install();
  assert.deepEqual(await modeAndText(path), { mode: 0o600, text: `${CODEX_CONFIG}\n[otel]\n${CODEX_KEYS}\n` });
  const second = await install();
  assert.match(second.stdout, /unchanged .*\.codex\/config\.toml/);

  await install("--uninstall");
  assert.deepEqual(await modeAndText(path), { mode: 0o600, text: CODEX_CONFIG });
});

test("install keeps the user's other otel keys, and so does uninstall", async () => {
  const { install, path } = await withCodexConfig(`[otel]\nenvironment = "home"\nlog_user_prompt = true\n\n[tui]\nx = 1\n`);
  await install();
  const [prompt, exporter] = CODEX_KEYS.split("\n");
  assert.equal(await readFile(path, "utf8"), `[otel]\nenvironment = "home"\n${prompt}\n${exporter}\n\n[tui]\nx = 1\n`);
  await install("--uninstall");
  assert.equal(await readFile(path, "utf8"), `[otel]\nenvironment = "home"\n\n[tui]\nx = 1\n`);
});

test("install creates a private Codex config when there is none, and uninstall removes it again", async () => {
  const { install, path } = await withCodexConfig(null);
  await install();
  assert.deepEqual(await modeAndText(path), { mode: 0o600, text: `[otel]\n${CODEX_KEYS}\n` });
  await install("--uninstall");
  await assert.rejects(stat(path));
});

test("install skips Codex when there is no Codex home", async () => {
  const { home, install } = await sandbox();
  const { stdout } = await install();
  assert.match(stdout, /skipped Codex telemetry: .*\.codex not found/);
  await assert.rejects(stat(join(home, ".codex")));
  assert.match((await install("--uninstall")).stdout, /absent .*\.codex\/config\.toml/);
});

for (const text of [
  `otel.environment = "home"\n`,
  `otel = { environment = "home" }\n`,
  `[otel]\nenvironment = "home"\n[otel.exporter."otlp-http"]\nendpoint = "http://elsewhere/v1/logs"\n`,
  `[ otel . exporter . otlp-http ]\nendpoint = "http://elsewhere/v1/logs"\n`,
  `[otel]\nexporter.otlp-http.endpoint = "http://elsewhere/v1/logs"\n`,
]) {
  test(`a Codex exporter set another way stops install before anything is written: ${text.split("\n").at(-2)} (${text.length})`, async () => {
    const { home, install, path } = await withCodexConfig(text);
    await assert.rejects(install(), (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /\.codex\/config\.toml sets otel outside a \[otel\] table/);
      return true;
    });
    assert.equal(await readFile(path, "utf8"), text);
    await assert.rejects(stat(join(home, ".local/bin/tracefleet-health")));
  });
}
