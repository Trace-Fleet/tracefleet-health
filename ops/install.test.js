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
const AGENT_INGEST = "http://127.0.0.1:4320";
const COLLECTOR_PORT = "4318";
const run = promisify(execFile);
const gitReady = await run("git", ["-C", REPO, "rev-parse", "HEAD"]).then(() => true, () => false);
const needsGit = { skip: !gitReady && "git cannot read this checkout, so no release bundle can be built here" };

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
    mise: [
      `[ "$1" = exec ] || exit 9`,
      `shift`,
      `case "$1" in -C) shift 2 ;; node@*) shift ;; *) exit 9 ;; esac`,
      `[ "$1" = -- ] || exit 9`,
      `shift`,
      `exec "$@"`,
    ].join("\n"),
    cmake: [
      `if [ "$1" = "--build" ]; then`,
      `  mkdir -p "$2"`,
      `  tmp="$2/fleet-health.new.$$"`,
      `  printf '%s\\n' '#!/bin/sh' 'exit 0' > "$tmp"`,
      `  chmod 755 "$tmp"`,
      `  mv -f "$tmp" "$2/fleet-health"`,
      `fi`,
      `exit 0`,
    ].join("\n"),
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
  const env = {
    ...process.env,
    HOME: home,
    PATH: `${bin}:${process.env.PATH}`,
    FLEET_HEALTH_BUILD_DIR: join(home, "app-build"),
  };
  delete env.XDG_STATE_HOME;
  delete env.TRACEFLEET_HEALTH_STORE;
  delete env.GROK_HOME;
  delete env.CODEX_HOME;
  const install = (...args) => run("bash", [SCRIPT, ...args], { env });
  const calls = () => readFile(log, "utf8").then((t) => t.trim().split("\n"), () => []);
  return { home, bin, env, install, calls };
}

async function parseToml(text) {
  const file = join(await mkdtemp(join(tmpdir(), "tfh-toml-")), "config.toml");
  await writeFile(file, text);
  const { stdout } = await run("python3", [
    "-I",
    "-c",
    "import json, sys, tomllib; json.dump(tomllib.load(open(sys.argv[1], 'rb')), sys.stdout)",
    file,
  ]);
  return JSON.parse(stdout);
}

async function assertCodexOtel(path, expected) {
  const text = await readFile(path, "utf8");
  const parsed = await parseToml(text);
  assert.equal(parsed.otel?.log_user_prompt, false);
  assert.deepEqual(parsed.otel?.trace_exporter, {
    "otlp-http": { endpoint: "http://127.0.0.1:4320/v1/traces", protocol: "binary" },
  });
  if (!Object.hasOwn(expected, "exporter")) {
    assert.deepEqual(parsed.otel?.exporter, {
      "otlp-http": { endpoint: "http://127.0.0.1:4320/v1/logs", protocol: "binary" },
    });
  }
  for (const [key, value] of Object.entries(expected)) {
    assert.deepEqual(parsed.otel?.[key], value);
  }
  return text;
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
  assert.equal(JSON.parse(status).state, "notReporting");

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
      OTEL_EXPORTER_OTLP_ENDPOINT: "http://127.0.0.1:4320",
      OTEL_EXPORTER_OTLP_LOGS_PROTOCOL: "http/json",
      OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: "http://127.0.0.1:4320/v1/logs",
    },
  });

  const link = join(home, ".config/omarchy/plugins/tracefleet.health");
  assert.equal(await readlink(link), `${REPO}/apps/omarchy-plugin/tracefleet.health`);

  const second = await install();
  assert.doesNotMatch(second.stdout, /updated|linked|restarted/);
  assert.equal((second.stdout.match(/^unchanged /gm) ?? []).length, 8);
  const desktop = join(home, ".local/share/applications/fleet-health.desktop");
  assert.equal(await readFile(desktop, "utf8"), await readFile(join(REPO, "apps/fleet-health/share/fleet-health.desktop"), "utf8"));
  assert.equal((await stat(join(home, ".local/bin/fleet-health"))).mode & 0o777, 0o755);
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
  assert.match(stdout, /^\+    "OTEL_EXPORTER_OTLP_ENDPOINT": "http:\/\/127\.0\.0\.1:4320"/m);
  assert.match(stdout, /would link .*tracefleet\.health/);
  assert.match(stdout, /would build .*apps\/fleet-health and install fleet-health under /);
  assert.match(stdout, /would rebuild and install .*\.local\/bin\/fleet-health/);
  assert.match(stdout, /^\+\[Desktop Entry\]/m);
  assert.match(stdout, /dry run: nothing was written$/m);
  assert.equal(await readFile(join(home, ".claude/settings.json"), "utf8"), before);
  await assert.rejects(stat(join(home, ".local/bin/tracefleet-health")));
  await assert.rejects(stat(join(home, ".local/share/applications/fleet-health.desktop")));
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
  await assert.rejects(stat(join(home, ".local/bin/tracefleet-health")));
  await assert.rejects(stat(join(home, ".local/bin/fleet-health")));
  await assert.rejects(stat(join(home, "app-build")));
});

test("a second install makes the Fleet Health binary executable again", async () => {
  const { home, install } = await sandbox();
  await install();
  const bin = join(home, ".local/bin/fleet-health");
  await chmod(bin, 0o644);
  const second = await install();
  assert.match(second.stdout, /updated .*\.local\/bin\/fleet-health/);
  assert.equal((await stat(bin)).mode & 0o777, 0o755);
});

test("dry-run does not treat a leftover build binary as unchanged", async () => {
  const { home, env, install } = await sandbox();
  await install();
  const installed = join(home, ".local/bin/fleet-health");
  const buildDir = env.FLEET_HEALTH_BUILD_DIR;
  await mkdir(buildDir, { recursive: true });
  await writeFile(join(buildDir, "fleet-health"), await readFile(installed));
  await chmod(join(buildDir, "fleet-health"), 0o755);
  const { stdout } = await install("--dry-run");
  assert.match(stdout, /would rebuild and install .*\.local\/bin\/fleet-health/);
  assert.doesNotMatch(stdout, /unchanged .*\.local\/bin\/fleet-health/);
});

test("a directory where the Fleet Health binary goes is left alone", async () => {
  const { home, install } = await sandbox();
  const bin = join(home, ".local/bin/fleet-health");
  await mkdir(bin, { recursive: true });
  await assert.rejects(install(), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /exists and is not a regular file/);
    return true;
  });
  assert.equal((await stat(bin)).isDirectory(), true);
  await assert.rejects(stat(join(bin, "fleet-health")));
  await assert.rejects(stat(join(home, ".local/bin/tracefleet-health")));
  await assert.rejects(stat(join(home, "app-build")));
});

test("a failed Fleet Health build still installs the collector and Codex", async () => {
  const { home, bin, env, install } = await sandbox();
  await writeFile(join(bin, "cmake"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  await mkdir(join(home, ".codex"), { recursive: true });
  await writeFile(join(home, ".codex/config.toml"), "", { mode: 0o600 });
  const { stdout } = await install();
  assert.match(stdout, /skipped Fleet Health app: build failed/);
  await stat(join(home, ".local/bin/tracefleet-health"));
  await assertCodexOtel(join(home, ".codex/config.toml"), {});
  await assert.rejects(stat(join(home, ".local/bin/fleet-health")));
  assert.equal(env.FLEET_HEALTH_BUILD_DIR, join(home, "app-build"));
});

test("a build that writes no binary skips Fleet Health and still installs the rest", async () => {
  const { home, bin, install } = await sandbox();
  await writeFile(join(bin, "cmake"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  await mkdir(join(home, ".codex"), { recursive: true });
  await writeFile(join(home, ".codex/config.toml"), "", { mode: 0o600 });
  const { stdout } = await install();
  assert.match(stdout, /skipped Fleet Health app: missing .*fleet-health/);
  await stat(join(home, ".local/bin/tracefleet-health"));
  await assertCodexOtel(join(home, ".codex/config.toml"), {});
  await assert.rejects(stat(join(home, ".local/bin/fleet-health")));
});

test("uninstall removes what install added, keeps other settings, and a second uninstall does nothing", async () => {
  const { home, install, calls } = await sandbox();
  await install();
  const installCalls = (await calls()).length;

  const dry = await install("--uninstall", "--dry-run");
  assert.match(dry.stdout, /would run: omarchy plugin disable tracefleet\.health/);
  assert.match(dry.stdout, /would remove .*\.local\/bin\/tracefleet-health/);
  assert.match(dry.stdout, /would remove .*\.local\/bin\/fleet-health/);
  assert.match(dry.stdout, /would remove .*\.local\/share\/applications\/fleet-health\.desktop/);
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
  for (const path of [
    ".local/bin/tracefleet-health",
    ".local/bin/fleet-health",
    ".local/share/applications/fleet-health.desktop",
    ".local/share/icons/hicolor/scalable/apps/fleet-health.svg",
    ".local/share/licenses/fleet-health/LICENSE",
    ".config/systemd/user/tracefleet-health-collector.service",
    ".config/omarchy/plugins/tracefleet.health",
  ]) {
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

test("uninstall drops an env block that only held the managed keys", async () => {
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
  await mkdir(join(repo, "packages/health/src"), { recursive: true });
  await writeFile(join(repo, "packages/health/src/main.js"), "");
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
  for (const name of ["bash", "dirname", "mktemp", "rm", "jq", "cat", "cmp", "diff", "stat", "mkdir", "install", "basename", "readlink", "ln", "sh", "python3"]) {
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
  await mkdir(join(repo, "packages/health/src"), { recursive: true });
  await writeFile(join(repo, "packages/health/src/main.js"), "");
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
  'otel_endpoint = "http://127.0.0.1:4320"',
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
  assert.match(dry.stdout, /^-otel_endpoint = "http:\/\/127\.0\.0\.1:4320"$/m);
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
export ANTIGRAVITY_OTEL_TRACES_EXPORTER=otlp
export ANTIGRAVITY_OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
export ANTIGRAVITY_OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4320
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
  assert.equal(stdout, "http://127.0.0.1:4320\n");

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
  assert.match(stdout, /^\+export ANTIGRAVITY_OTEL_TRACES_EXPORTER=otlp$/m);
  await assert.rejects(stat(path));
});

test("install upgrades an existing Antigravity env from traces none to otlp", async () => {
  const { install, path } = await withAntigravity();
  const previous = AGY_ENV.replace(
    "export ANTIGRAVITY_OTEL_TRACES_EXPORTER=otlp\n",
    "export ANTIGRAVITY_OTEL_TRACES_EXPORTER=none\n",
  );
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, previous, { mode: 0o600 });

  const dry = await install("--dry-run");
  assert.match(dry.stdout, /^-export ANTIGRAVITY_OTEL_TRACES_EXPORTER=none$/m);
  assert.match(dry.stdout, /^\+export ANTIGRAVITY_OTEL_TRACES_EXPORTER=otlp$/m);
  assert.equal(await readFile(path, "utf8"), previous);

  const first = await install();
  assert.match(first.stdout, /updated .*uwsm\/env\.d\/50-tracefleet-health/);
  assert.match(first.stdout, /log out and back in/);
  assert.deepEqual(await modeAndText(path), { mode: 0o600, text: AGY_ENV });
  const { stdout } = await run("sh", [
    "-euc",
    `. "${path}"; printf '%s\\n' "$ANTIGRAVITY_OTEL_TRACES_EXPORTER" "$ANTIGRAVITY_OTEL_EXPORTER_OTLP_ENDPOINT"`,
  ]);
  assert.equal(stdout, "otlp\nhttp://127.0.0.1:4320\n");
});

test("install skips Antigravity when there is no Antigravity home", async () => {
  const { home, install } = await sandbox();
  const { stdout } = await install();
  assert.match(stdout, /skipped Antigravity telemetry: .*antigravity-cli not found/);
  await assert.rejects(stat(join(home, ".config/uwsm")));
});

const CODEX_KEYS = `exporter = { otlp-http = { endpoint = "http://127.0.0.1:4320/v1/logs", protocol = "binary" } }
log_user_prompt = false
trace_exporter = { otlp-http = { endpoint = "http://127.0.0.1:4320/v1/traces", protocol = "binary" } }`;

const CODEX_CONFIG = `model = "gpt-6.2-astra"
model_reasoning_effort = "high"
[tui]
screen_reader_detection_done = true
`;

async function withCodexConfig(text, { codexHome } = {}) {
  const box = await sandbox();
  const dir = codexHome ?? join(box.home, ".codex");
  await mkdir(dir, { recursive: true });
  const path = join(dir, "config.toml");
  if (text !== null) await writeFile(path, text, { mode: 0o600 });
  if (codexHome) box.env.CODEX_HOME = codexHome;
  return { ...box, path, dir };
}

test("install adds Codex's otel table, a second run changes nothing, and uninstall restores the file", async () => {
  const { install, path } = await withCodexConfig(CODEX_CONFIG);
  const dry = await install("--dry-run");
  assert.match(dry.stdout, /^\+\[otel\]$/m);
  assert.match(dry.stdout, /^\+exporter = \{ otlp-http = \{ endpoint = "http:\/\/127\.0\.0\.1:4320\/v1\/logs", protocol = "binary" \} \}$/m);
  assert.match(dry.stdout, /^\+trace_exporter = \{ otlp-http = \{ endpoint = "http:\/\/127\.0\.0\.1:4320\/v1\/traces", protocol = "binary" \} \}$/m);
  assert.equal(await readFile(path, "utf8"), CODEX_CONFIG);

  await install();
  assert.deepEqual(await modeAndText(path), { mode: 0o600, text: `${CODEX_CONFIG}\n[otel]\n${CODEX_KEYS}\n` });
  await assertCodexOtel(path, {});
  const second = await install();
  assert.match(second.stdout, /unchanged .*\.codex\/config\.toml/);

  await install("--uninstall");
  assert.deepEqual(await modeAndText(path), { mode: 0o600, text: CODEX_CONFIG });
});

test("install keeps the user's other otel keys, including an existing logs exporter", async () => {
  const before = `[otel]
environment = "home"
log_user_prompt = true
exporter = { otlp-http = { endpoint = "http://127.0.0.1:4318/v1/logs", protocol = "binary" } }

[tui]
x = 1
`;
  const { install, path } = await withCodexConfig(before);
  await install();
  const text = await assertCodexOtel(path, {
    environment: "home",
    exporter: { "otlp-http": { endpoint: "http://127.0.0.1:4318/v1/logs", protocol: "binary" } },
  });
  assert.match(text, /^exporter = \{ otlp-http = \{ endpoint = "http:\/\/127\.0\.0\.1:4318\/v1\/logs", protocol = "binary" \} \}$/m);
  assert.match(text, /^trace_exporter = \{ otlp-http = \{ endpoint = "http:\/\/127\.0\.0\.1:4320\/v1\/traces", protocol = "binary" \} \}$/m);
  assert.doesNotMatch(text, /log_user_prompt = true/);
  assert.doesNotMatch(text, /4320\/v1\/logs/);
  await install("--uninstall");
  assert.equal(
    await readFile(path, "utf8"),
    `[otel]
environment = "home"
exporter = { otlp-http = { endpoint = "http://127.0.0.1:4318/v1/logs", protocol = "binary" } }

[tui]
x = 1
`,
  );
});

test("uninstall leaves an existing dotted logs exporter alone", async () => {
  const before = `[otel]
environment = "home"
log_user_prompt = true

[otel.exporter.otlp-http]
endpoint = "http://127.0.0.1:4318/v1/logs"
protocol = "binary"

[tui]
x = 1
`;
  const { install, path } = await withCodexConfig(before);
  await install();
  await assertCodexOtel(path, {
    environment: "home",
    exporter: { "otlp-http": { endpoint: "http://127.0.0.1:4318/v1/logs", protocol: "binary" } },
  });
  assert.match(await readFile(path, "utf8"), /^\[otel\.exporter\.otlp-http\]$/m);
  assert.doesNotMatch(await readFile(path, "utf8"), /4320\/v1\/logs/);
  await install("--uninstall");
  assert.equal(
    await readFile(path, "utf8"),
    `[otel]
environment = "home"

[otel.exporter.otlp-http]
endpoint = "http://127.0.0.1:4318/v1/logs"
protocol = "binary"

[tui]
x = 1
`,
  );
});

test("install creates a private Codex config when there is none, and uninstall removes it again", async () => {
  const { install, path } = await withCodexConfig(null);
  await install();
  assert.deepEqual(await modeAndText(path), { mode: 0o600, text: `[otel]\n${CODEX_KEYS}\n` });
  await assertCodexOtel(path, {});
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

test("sandbox clears inherited CODEX_HOME before any override", async () => {
  const inherited = await mkdtemp(join(tmpdir(), "tfh-codex-inherited-"));
  await writeFile(join(inherited, "config.toml"), "marker = true\n", { mode: 0o600 });
  const previous = process.env.CODEX_HOME;
  process.env.CODEX_HOME = inherited;
  try {
    const { home, install, env } = await sandbox();
    assert.equal(env.CODEX_HOME, undefined);
    await mkdir(join(home, ".codex"));
    await writeFile(join(home, ".codex/config.toml"), CODEX_CONFIG, { mode: 0o600 });
    await install();
    await assertCodexOtel(join(home, ".codex/config.toml"), {});
    assert.equal(await readFile(join(inherited, "config.toml"), "utf8"), "marker = true\n");
  } finally {
    if (previous === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previous;
  }
});

test("an explicit CODEX_HOME override still works", async () => {
  const decoy = await mkdtemp(join(tmpdir(), "tfh-codex-decoy-"));
  await mkdir(join(decoy, "nested"));
  const { home, install, path, env } = await withCodexConfig(CODEX_CONFIG, {
    codexHome: join(decoy, "nested"),
  });
  assert.equal(env.CODEX_HOME, join(decoy, "nested"));
  await install();
  await assertCodexOtel(path, {});
  await assert.rejects(stat(join(home, ".codex/config.toml")));
});

test("install updates a symlinked Codex config's target and leaves the link", async () => {
  const { home, install } = await sandbox();
  const dir = join(home, ".codex");
  const shared = join(home, "shared-codex.toml");
  await mkdir(dir);
  await writeFile(shared, CODEX_CONFIG, { mode: 0o600 });
  await run("ln", ["-s", shared, join(dir, "config.toml")]);
  await install();
  assert.equal(await readlink(join(dir, "config.toml")), shared);
  assert.deepEqual(await modeAndText(shared), { mode: 0o600, text: `${CODEX_CONFIG}\n[otel]\n${CODEX_KEYS}\n` });
  await assertCodexOtel(shared, {});
  await install("--uninstall");
  assert.equal(await readlink(join(dir, "config.toml")), shared);
  assert.equal(await readFile(shared, "utf8"), CODEX_CONFIG);
});

test("uninstall of a symlinked Codex config that only held managed keys empties the target", async () => {
  const { home, install } = await sandbox();
  const dir = join(home, ".codex");
  const shared = join(home, "shared-only-otel.toml");
  await mkdir(dir);
  await writeFile(shared, "", { mode: 0o600 });
  await run("ln", ["-s", shared, join(dir, "config.toml")]);
  await install();
  await install("--uninstall");
  assert.equal(await readlink(join(dir, "config.toml")), shared);
  assert.equal(await readFile(shared, "utf8"), "");
});

test("a failed Codex strip leaves the config and launcher in place", async () => {
  const { home, bin, install, path } = await withCodexConfig(CODEX_CONFIG);
  await install();
  const before = await readFile(path, "utf8");
  const { stdout: realAwk } = await run("bash", ["-c", "command -v awk"]);
  await writeFile(
    join(bin, "awk"),
    `#!/bin/sh\ncase "$*" in *close_table*) exit 1;; esac\nexec ${realAwk.trim()} "$@"\n`,
    { mode: 0o755 },
  );
  await assert.rejects(install("--uninstall"), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /failed to strip managed keys|failed to scan/);
    return true;
  });
  assert.equal(await readFile(path, "utf8"), before);
  await stat(join(home, ".local/bin/tracefleet-health"));
  await stat(join(home, ".config/systemd/user/tracefleet-health-collector.service"));
});

test("install keeps quoted project tables and multiline instructions", async () => {
  const before = `developer_instructions = """
[otel]
trace_exporter = "none"
"""

[projects."/tmp/example"]
trust_level = "trusted"

[mcp_servers."demo"]
url = "https://example.com"
`;
  const { install, path } = await withCodexConfig(before);
  await install();
  const text = await readFile(path, "utf8");
  assert.match(text, /developer_instructions = """/);
  assert.match(text, /trace_exporter = "none"/);
  assert.match(text, /\[projects\."\/tmp\/example"\]/);
  assert.match(text, /\[mcp_servers\."demo"\]/);
  await assertCodexOtel(path, {});
  await install("--uninstall");
  assert.equal(await readFile(path, "utf8"), before);
});

test("uninstall leaves a foreign trace_exporter alone when this installer never wrote it", async () => {
  const foreign = `[otel]
log_user_prompt = true
trace_exporter = { otlp-http = { endpoint = "https://corp.example/v1/traces", protocol = "binary" } }
`;
  const { install, path } = await withCodexConfig(foreign);
  await install("--uninstall");
  assert.equal(await readFile(path, "utf8"), foreign);
});

test("a backslash in an [otel] comment does not refuse install", async () => {
  const before = `[otel]
# keep C:\\Users\\codex paths alone
environment = "home"
exporter = { otlp-http = { endpoint = "http://127.0.0.1:4318/v1/logs", protocol = "binary" } }
`;
  const { install, path } = await withCodexConfig(before);
  await install();
  await assertCodexOtel(path, {
    environment: "home",
    exporter: { "otlp-http": { endpoint: "http://127.0.0.1:4318/v1/logs", protocol: "binary" } },
  });
  assert.match(await readFile(path, "utf8"), /# keep C:\\Users\\codex paths alone/);
});

test("uninstall removes Codex managed keys when decoded values match, even if formatting differs", async () => {
  const before = `[otel]
environment = "home"
log_user_prompt = false  # trailing note
trace_exporter = { otlp-http = { endpoint = "http://127.0.0.1:4320/v1/traces", protocol = "binary" } }
exporter = { otlp-http = { endpoint = "http://127.0.0.1:4318/v1/logs", protocol = "binary" } }
`;
  const { install, path } = await withCodexConfig(before);
  await install("--uninstall");
  assert.equal(
    await readFile(path, "utf8"),
    `[otel]
environment = "home"
exporter = { otlp-http = { endpoint = "http://127.0.0.1:4318/v1/logs", protocol = "binary" } }
`,
  );
});

test("install requires python3 with tomllib before writing the launcher", async () => {
  const { home, bin, env } = await sandbox();
  await mkdir(join(home, ".codex"));
  const before = await readFile(join(home, ".claude/settings.json"), "utf8");
  const tools = join(home, "tools");
  await mkdir(tools);
  for (const name of ["bash", "dirname", "mktemp", "rm", "jq", "cat", "cmp", "diff", "stat", "mkdir", "install", "basename", "readlink", "ln", "sh", "mise"]) {
    const src = name === "mise" ? join(bin, "mise") : (await run("bash", ["-c", `command -v ${name}`])).stdout.trim();
    await run("ln", ["-s", src, join(tools, name)]);
  }
  const noPython = { ...env, PATH: tools };
  await assert.rejects(run(join(tools, "bash"), [SCRIPT], { env: noPython }), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /python3 with tomllib is required/);
    return true;
  });
  await assert.rejects(stat(join(home, ".local/bin/tracefleet-health")));
  assert.equal(await readFile(join(home, ".claude/settings.json"), "utf8"), before);
});

test("uninstall refuses unsafe Codex shapes before removing the launcher", async () => {
  const { home, install, path } = await withCodexConfig(CODEX_CONFIG);
  await install();
  const unsafe = `[otel]
environment = "home"
[otel.trace_exporter.otlp-http]
endpoint = "http://elsewhere/v1/traces"
`;
  await writeFile(path, unsafe, { mode: 0o600 });
  await assert.rejects(install("--uninstall"), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /sets otel outside a \[otel\] table/);
    return true;
  });
  assert.equal(await readFile(path, "utf8"), unsafe);
  await stat(join(home, ".local/bin/tracefleet-health"));
});

test("Grok configs may use quoted headers and multiline banners", async () => {
  const before = `banner = """
hello
"""

[mcp_servers."x"]
enabled = true

[telemetry]
trace_upload = false
`;
  const { install, path } = await withGrokConfig(before);
  await install();
  assert.match(await readFile(path, "utf8"), /\[mcp_servers\."x"\]/);
  assert.match(await readFile(path, "utf8"), /banner = """/);
  await install("--uninstall");
  assert.equal(await readFile(path, "utf8"), before);
});

test("uninstall strips non-canonical Grok keys by identity", async () => {
  const before = `[telemetry]
trace_upload = false
otel_log_user_prompts = true
otel_endpoint = "http://elsewhere:4318"
`;
  const { install, path } = await withGrokConfig(before);
  await install("--uninstall");
  assert.equal(await readFile(path, "utf8"), `[telemetry]\ntrace_upload = false\n`);
});

test("a comment mentioning triple quotes before [otel] still forces log_user_prompt false", async () => {
  const before = `# multiline strings use """
[otel]
environment = "dev"
log_user_prompt = true
exporter = { otlp-http = { endpoint = "http://127.0.0.1:4318/v1/logs", protocol = "binary" } }
`;
  const { install, path } = await withCodexConfig(before);
  await install();
  const text = await assertCodexOtel(path, {
    environment: "dev",
    exporter: { "otlp-http": { endpoint: "http://127.0.0.1:4318/v1/logs", protocol: "binary" } },
  });
  assert.equal((text.match(/^\[otel\]$/gm) ?? []).length, 1);
  assert.doesNotMatch(text, /log_user_prompt = true/);
});

test("uninstall skips a dangling Codex config symlink", async () => {
  const { home, install } = await sandbox();
  await mkdir(join(home, ".codex"));
  const shared = join(home, "shared-codex.toml");
  await writeFile(shared, CODEX_CONFIG, { mode: 0o600 });
  await run("ln", ["-s", shared, join(home, ".codex/config.toml")]);
  await install();
  await run("rm", ["-f", shared]);
  const { stdout } = await install("--uninstall");
  assert.match(stdout, /skipping dangling/);
  assert.equal(await readlink(join(home, ".codex/config.toml")), shared);
});

test("install aborts on a dangling Codex config symlink before writing other agents", async () => {
  const { home, install } = await sandbox();
  await mkdir(join(home, ".codex"));
  await run("ln", ["-s", join(home, "missing-codex.toml"), join(home, ".codex/config.toml")]);
  const before = await readFile(join(home, ".claude/settings.json"), "utf8");
  await assert.rejects(install(), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /resolves to a non-regular file/);
    return true;
  });
  assert.equal(await readFile(join(home, ".claude/settings.json"), "utf8"), before);
  await assert.rejects(stat(join(home, ".local/bin/tracefleet-health")));
  assert.equal(await readlink(join(home, ".codex/config.toml")), join(home, "missing-codex.toml"));
});

test("Codex comment punctuation on a real [otel] table does not refuse install", async () => {
  const before = `[otel] # "primary"
environment = "home"
log_user_prompt = false # keep {gates off
exporter = { otlp-http = { endpoint = "http://127.0.0.1:4318/v1/logs", protocol = "binary" } }
`;
  const { install, path } = await withCodexConfig(before);
  await install();
  const text = await assertCodexOtel(path, {
    environment: "home",
    exporter: { "otlp-http": { endpoint: "http://127.0.0.1:4318/v1/logs", protocol: "binary" } },
  });
  assert.match(text, /^exporter = \{ otlp-http = \{ endpoint = "http:\/\/127\.0\.0\.1:4318\/v1\/logs", protocol = "binary" \} \}$/m);
});

test("a Codex config whose managed values already match is left byte-identical", async () => {
  const already = `[otel]
# keep the comment
exporter = { otlp-http = { endpoint = "http://127.0.0.1:4320/v1/logs", protocol = "binary" } }
log_user_prompt = false  # trailing
trace_exporter = { otlp-http = { endpoint = "http://127.0.0.1:4320/v1/traces", protocol = "binary" } }
`;
  const { install, path } = await withCodexConfig(already);
  const { stdout } = await install();
  assert.match(stdout, /unchanged .*\.codex\/config\.toml/);
  assert.equal(await readFile(path, "utf8"), already);
});

test("install adds a logs exporter when Codex otel has none", async () => {
  const before = `[otel]
log_user_prompt = false
trace_exporter = { otlp-http = { endpoint = "http://127.0.0.1:4320/v1/traces", protocol = "binary" } }
`;
  const { install, path } = await withCodexConfig(before);
  await install();
  await assertCodexOtel(path, {});
  const text = await readFile(path, "utf8");
  assert.match(text, /^exporter = \{ otlp-http = \{ endpoint = "http:\/\/127\.0\.0\.1:4320\/v1\/logs", protocol = "binary" \} \}$/m);
});

test("install migrates Claude signal-specific OTLP endpoints onto the fanout relay", async () => {
  const { home, install } = await sandbox();
  await writeFile(
    join(home, ".claude/settings.json"),
    JSON.stringify(
      {
        theme: "auto",
        env: {
          OTEL_EXPORTER_OTLP_ENDPOINT: "http://127.0.0.1:4318",
          OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: "http://127.0.0.1:4318/v1/logs",
          OTEL_EXPORTER_OTLP_LOGS_PROTOCOL: "http/json",
        },
      },
      null,
      2,
    ) + "\n",
  );
  await install();
  const settings = JSON.parse(await readFile(join(home, ".claude/settings.json"), "utf8"));
  assert.equal(settings.env.OTEL_EXPORTER_OTLP_ENDPOINT, AGENT_INGEST);
  assert.equal(settings.env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT, `${AGENT_INGEST}/v1/logs`);
  for (const [key, value] of Object.entries(settings.env)) {
    if (/ENDPOINT/i.test(key)) assert.doesNotMatch(String(value), /:4318\b/, key);
  }
});

for (const text of [
  `otel.environment = "home"\n`,
  `otel . environment = "home"\n`,
  `otel = { environment = "home" }\n`,
  `["otel"]\nenvironment = "home"\n`,
  `[[otel]]\nenvironment = "home"\n`,
  `[otel]\nenvironment = "home"\n[otel.trace_exporter.otlp-http]\nendpoint = "http://elsewhere/v1/traces"\n`,
  `[ otel . trace_exporter . otlp-http ]\nendpoint = "http://elsewhere/v1/traces"\n`,
  `[otel]\ntrace_exporter.otlp-http.endpoint = "http://elsewhere/v1/traces"\n`,
  `[otel]\ntrace_exporter . otlp-http . endpoint = "http://elsewhere/v1/traces"\n`,
  `[otel]\ntrace_exporter = { otlp-http = {\nendpoint = "http://elsewhere/v1/traces"\nprotocol = "binary"\n} }\n`,
  `[otel]\ntrace_exporter = { endpoint = "}"\nleftover = 1\n}\n`,
  `[otel]\ntrace_exporter = """\nnone"""\n`,
  `[otel]\n"log_user_\\u0070rompt" = true\n`,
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

test("install.sh defines AGENT_INGEST once and agents use it, never the collector port", async () => {
  const src = await readFile(SCRIPT, "utf8");
  assert.match(src, /^AGENT_INGEST=/m);
  assert.equal((src.match(/^AGENT_INGEST=/gm) ?? []).length, 1);
  assert.match(src, /^COLLECTOR_PORT=4318$/m);
  assert.match(src, /^AGENT_INGEST_PORT=4320$/m);
  assert.doesNotMatch(src, /OTEL_EXPORTER_OTLP_ENDPOINT.*\$COLLECTOR_PORT|OTEL_EXPORTER_OTLP_ENDPOINT.*:4318/);
  assert.match(src, /OTEL_EXPORTER_OTLP_ENDPOINT: \$endpoint/);
  assert.match(src, /OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: \$logs/);
  assert.match(src, /otel_endpoint = \\"\$AGENT_INGEST\\"/);
  assert.match(src, /ANTIGRAVITY_OTEL_EXPORTER_OTLP_ENDPOINT=\$AGENT_INGEST/);
  assert.match(src, /endpoint = \\"\$AGENT_INGEST\/v1\/traces\\"/);
  assert.match(src, /endpoint = \\"\$AGENT_INGEST\/v1\/logs\\"/);
  assert.match(src, /TRACEFLEET_HEALTH_PORT=\$COLLECTOR_PORT/);
});

test("installer points every agent at the fanout relay, not the collector", async () => {
  const { home, install } = await sandbox();
  await mkdir(join(home, ".grok"));
  await mkdir(join(home, ".codex"));
  await mkdir(join(home, ".gemini/antigravity-cli"), { recursive: true });
  await install();

  const settings = JSON.parse(await readFile(join(home, ".claude/settings.json"), "utf8"));
  assert.equal(settings.env.OTEL_EXPORTER_OTLP_ENDPOINT, AGENT_INGEST);
  assert.equal(settings.env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT, `${AGENT_INGEST}/v1/logs`);
  for (const [key, value] of Object.entries(settings.env)) {
    if (/ENDPOINT/i.test(key)) assert.doesNotMatch(String(value), /:4318\b/, key);
  }

  const grok = await readFile(join(home, ".grok/config.toml"), "utf8");
  assert.ok(grok.split("\n").includes(`otel_endpoint = "${AGENT_INGEST}"`));
  assert.doesNotMatch(grok, /:4318\b/);

  const agy = await readFile(join(home, ".config/uwsm/env.d/50-tracefleet-health"), "utf8");
  assert.ok(agy.split("\n").includes(`export ANTIGRAVITY_OTEL_EXPORTER_OTLP_ENDPOINT=${AGENT_INGEST}`));
  assert.ok(agy.split("\n").includes("export ANTIGRAVITY_OTEL_TRACES_EXPORTER=otlp"));
  assert.doesNotMatch(agy, /:4318\b/);

  await assertCodexOtel(join(home, ".codex/config.toml"), {});
  const codex = await readFile(join(home, ".codex/config.toml"), "utf8");
  assert.doesNotMatch(codex, /trace_exporter = \{[^}]*:4318/);
  assert.doesNotMatch(codex, /log_user_prompt[^\n]*:4318/);

  const unit = await readFile(join(home, ".config/systemd/user/tracefleet-health-collector.service"), "utf8");
  assert.match(unit, new RegExp(`^Environment=TRACEFLEET_HEALTH_PORT=${COLLECTOR_PORT}$`, "m"));
});

test("install replaces Codex's documented exporter = \"none\" with the fanout logs exporter, and uninstall removes it", async () => {
  const { install, path } = await withCodexConfig(`[otel]\nenvironment = "dev"\nexporter = "none"\n`);
  await install();
  await assertCodexOtel(path, { environment: "dev" });
  assert.equal((await parseToml(await readFile(path, "utf8"))).otel.exporter["otlp-http"].endpoint, "http://127.0.0.1:4320/v1/logs");
  await install("--uninstall");
  assert.deepEqual((await parseToml(await readFile(path, "utf8"))).otel, { environment: "dev" });
});

test("install keeps a Codex logs exporter that sends to a collector of the user's own", async () => {
  const own = `[otel]\nexporter = { otlp-grpc = { endpoint = "https://otel.example.com:4317" } }\n`;
  const { install, path } = await withCodexConfig(own);
  await install();
  assert.equal((await parseToml(await readFile(path, "utf8"))).otel.exporter["otlp-grpc"].endpoint, "https://otel.example.com:4317");
});

const GEMINI_TELEMETRY = {
  enabled: true,
  target: "local",
  otlpEndpoint: AGENT_INGEST,
  otlpProtocol: "http",
  logPrompts: false,
};

async function withGeminiSettings(text) {
  const box = await sandbox();
  const dir = join(box.home, ".gemini");
  await mkdir(dir, { recursive: true });
  const path = join(dir, "settings.json");
  if (text !== null) await writeFile(path, text, { mode: 0o600 });
  return { ...box, path };
}

test("install writes Gemini CLI's telemetry block, keeps the user's settings, and uninstall removes only that block", async () => {
  const { install, path } = await withGeminiSettings(JSON.stringify({ theme: "dark", telemetry: { useCollector: false } }, null, 2));
  await install();
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), {
    theme: "dark",
    telemetry: { useCollector: false, ...GEMINI_TELEMETRY },
  });
  assert.equal((await modeAndText(path)).mode, 0o600);

  const second = await install();
  assert.match(second.stdout, /unchanged .*\.gemini\/settings\.json/);

  await install("--uninstall");
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), { theme: "dark", telemetry: { useCollector: false } });
});

test("install drops a telemetry outfile that would override the OTLP endpoint, and points target at local", async () => {
  const { install, path } = await withGeminiSettings(
    JSON.stringify({ telemetry: { enabled: true, target: "gcp", outfile: ".gemini/telemetry.log" } }),
  );
  await install();
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), { telemetry: GEMINI_TELEMETRY });
});

test("uninstall keeps a Gemini telemetry endpoint the user changed after install", async () => {
  const { install, path } = await withGeminiSettings(null);
  await install();
  const changed = { telemetry: { ...GEMINI_TELEMETRY, otlpEndpoint: "http://elsewhere:4317" } };
  await writeFile(path, JSON.stringify(changed));
  await install("--uninstall");
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), { telemetry: { otlpEndpoint: "http://elsewhere:4317" } });
});

test("install creates Gemini CLI settings when the Gemini home exists without them, and uninstall leaves an empty object", async () => {
  const { install, path } = await withGeminiSettings(null);
  await install();
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), { telemetry: GEMINI_TELEMETRY });
  assert.equal((await modeAndText(path)).mode, 0o600);
  await install("--uninstall");
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), {});
});

test("install skips Gemini CLI when there is no Gemini home", async () => {
  const { home, install } = await sandbox();
  const { stdout } = await install();
  assert.match(stdout, /skipped Gemini CLI telemetry: .*\.gemini not found/);
  await assert.rejects(stat(join(home, ".gemini")));
  assert.match((await install("--uninstall")).stdout, /absent .*\.gemini\/settings\.json/);
});

test("invalid Gemini settings stop install before anything is written", async () => {
  const { home, install } = await withGeminiSettings("{ not json");
  await assert.rejects(install(), (error) => /settings\.json is not a JSON object/.test(error.stderr));
  await assert.rejects(lstat(join(home, ".local/bin/tracefleet-health")));
  assert.equal(await readFile(join(home, ".gemini/settings.json"), "utf8"), "{ not json");
});

test("a Gemini telemetry key that is not an object stops install", async () => {
  const { install } = await withGeminiSettings(JSON.stringify({ telemetry: "on" }));
  await assert.rejects(install(), (error) => /telemetry block/.test(error.stderr));
});

test("--dry-run shows the Gemini CLI settings diff and writes nothing", async () => {
  const before = JSON.stringify({ theme: "dark" });
  const { install, path } = await withGeminiSettings(before);
  const dry = await install("--dry-run");
  assert.match(dry.stdout, /^\+    "otlpEndpoint": "http:\/\/127\.0\.0\.1:4320"/m);
  assert.equal(await readFile(path, "utf8"), before);
});

test("a Codex config already on the fanout relay is left unchanged", async () => {
  const already = `[otel]
environment = "dev"
log_user_prompt = false
exporter = { otlp-http = { endpoint = "http://127.0.0.1:4320/v1/logs", protocol = "binary" } }
trace_exporter = { otlp-http = { endpoint = "http://127.0.0.1:4320/v1/traces", protocol = "binary" } }
`;
  const { install, path } = await withCodexConfig(already);
  const { stdout } = await install();
  assert.match(stdout, /unchanged .*\.codex\/config\.toml/);
  assert.equal(await readFile(path, "utf8"), already);
  await assertCodexOtel(path, {
    environment: "dev",
    exporter: { "otlp-http": { endpoint: "http://127.0.0.1:4320/v1/logs", protocol: "binary" } },
  });
});

const BUILD_BUNDLE = join(REPO, "packaging/build-release-bundle.sh");
const BUNDLE_NAME = "tracefleet-health-0.1.0-linux-x86_64";
let bundleBuild;

function releaseBundle() {
  bundleBuild ??= (async () => {
    const dir = await mkdtemp(join(tmpdir(), "tfh-bundle-"));
    const fleet = join(dir, "fleet-health");
    await writeFile(fleet, "#!/bin/sh\necho bundled fleet-health\n", { mode: 0o755 });
    const out = join(dir, "out");
    await run("bash", [BUILD_BUNDLE, "--version", "0.1.0", "--arch", "x86_64", "--out-dir", out, "--fleet-health-bin", fleet]);
    return { out, tarball: join(out, `${BUNDLE_NAME}.tar.gz`), sums: join(out, "SHA256SUMS"), fleet };
  })();
  return bundleBuild;
}

async function bundleCopy() {
  const { tarball, sums } = await releaseBundle();
  const dir = await mkdtemp(join(tmpdir(), "tfh-bundle-copy-"));
  await writeFile(join(dir, `${BUNDLE_NAME}.tar.gz`), await readFile(tarball));
  await writeFile(join(dir, "SHA256SUMS"), await readFile(sums));
  return { dir, tarball: join(dir, `${BUNDLE_NAME}.tar.gz`), sums: join(dir, "SHA256SUMS") };
}

async function exists(path) {
  return lstat(path).then(() => true, () => false);
}

async function nothingInstalled(home) {
  for (const path of [".local", ".config/systemd", ".config/omarchy"]) {
    assert.equal(await exists(join(home, path)), false, path);
  }
}

test("install from a verified release bundle runs from ~/.local/share without the checkout, and a second run changes nothing", needsGit, async () => {
  const { home, bin, env, install, calls } = await sandbox();
  const { tarball, sums } = await releaseBundle();
  const runtime = join(home, ".local/share/tracefleet-health");

  const first = await install("--bundle", tarball, "--checksums", sums);
  assert.match(first.stdout, new RegExp(`^verified SHA-256 of ${BUNDLE_NAME}\\.tar\\.gz$`, "m"));
  assert.match(first.stdout, new RegExp(`^installed bundle 0\\.1\\.0 to ${runtime}$`, "m"));
  assert.equal(JSON.parse(await readFile(join(runtime, "manifest.json"), "utf8")).version, "0.1.0");

  const launcher = join(home, ".local/bin/tracefleet-health");
  assert.deepEqual(await modeAndText(launcher), {
    mode: 0o755,
    text: `#!/bin/sh\nexec ${bin}/mise exec node@26.15.0 -- node ${runtime}/lib/packages/health/src/main.js "$@"\n`,
  });
  const { stdout: status } = await run(launcher, ["status"], { env });
  assert.equal(JSON.parse(status).state, "notReporting");

  const unit = await readFile(join(home, ".config/systemd/user/tracefleet-health-collector.service"), "utf8");
  assert.equal(unit.includes(REPO), false);
  assert.ok(unit.split("\n").includes(`WorkingDirectory=${runtime}/lib`));
  assert.ok(
    unit
      .split("\n")
      .includes(`ExecStart="${bin}/mise" exec "node@26.15.0" -- node "${runtime}/lib/node_modules/@tracefleet-health/collector/src/main.js"`),
  );
  assert.equal(await readlink(join(home, ".config/omarchy/plugins/tracefleet.health")), `${runtime}/share/omarchy-plugin/tracefleet.health`);
  assert.equal(await exists(join(runtime, "share/omarchy-plugin/tracefleet.health/BarWidget.qml")), true);
  assert.deepEqual(await modeAndText(join(home, ".local/bin/fleet-health")), {
    mode: 0o755,
    text: "#!/bin/sh\necho bundled fleet-health\n",
  });
  for (const [installed, source] of [
    [".local/share/applications/fleet-health.desktop", "apps/fleet-health/share/fleet-health.desktop"],
    [".local/share/icons/hicolor/scalable/apps/fleet-health.svg", "apps/fleet-health/share/fleet-health.svg"],
    [".local/share/licenses/fleet-health/LICENSE", "apps/fleet-health/LICENSE"],
  ]) {
    assert.equal(await readFile(join(home, installed), "utf8"), await readFile(join(REPO, source), "utf8"), installed);
  }
  assert.ok((await calls()).includes("systemctl --user restart tracefleet-health-collector.service"));

  const second = await install("--bundle", tarball, "--checksums", sums);
  assert.doesNotMatch(second.stdout, /^(updated|linked|restarted|installed bundle) /m);
  assert.match(second.stdout, new RegExp(`^unchanged ${runtime}$`, "m"));

  const fromRuntime = await run("bash", [join(runtime, "ops/install.sh")], { env, cwd: home });
  assert.doesNotMatch(fromRuntime.stdout, /^(updated|linked|restarted|installed bundle) /m);
});

test("--bundle defaults to the SHA256SUMS next to the tarball", needsGit, async () => {
  const { home, install } = await sandbox();
  const { tarball } = await bundleCopy();
  const { stdout } = await install("--bundle", tarball);
  assert.match(stdout, /^verified SHA-256 of /m);
  assert.equal(await exists(join(home, ".local/share/tracefleet-health/manifest.json")), true);
});

test("--dry-run with a bundle verifies it, shows the plan and writes nothing", needsGit, async () => {
  const { home, install, calls } = await sandbox();
  const { tarball, sums } = await releaseBundle();
  const { stdout } = await install("--dry-run", "--bundle", tarball, "--checksums", sums);
  assert.match(stdout, /^verified SHA-256 of /m);
  assert.match(stdout, /^would install bundle 0\.1\.0 to .*\.local\/share\/tracefleet-health \(now: absent\)$/m);
  assert.match(stdout, /^\+ExecStart=.*node@26\.15\.0/m);
  assert.match(stdout, /would link .*tracefleet\.health -> .*\.local\/share\/tracefleet-health\/share\/omarchy-plugin\/tracefleet\.health/);
  assert.match(stdout, /dry run: nothing was written$/m);
  await nothingInstalled(home);
  assert.deepEqual(await calls(), []);
});

test("uninstall removes everything a bundle install added, and --dry-run uninstall lists it first", needsGit, async () => {
  const { home, install, calls } = await sandbox();
  const { tarball, sums } = await releaseBundle();
  await install("--bundle", tarball, "--checksums", sums);
  const runtime = join(home, ".local/share/tracefleet-health");
  const paths = [
    runtime,
    ".local/bin/tracefleet-health",
    ".local/bin/fleet-health",
    ".local/share/applications/fleet-health.desktop",
    ".local/share/icons/hicolor/scalable/apps/fleet-health.svg",
    ".local/share/licenses/fleet-health/LICENSE",
    ".config/omarchy/plugins/tracefleet.health",
  ].map((path) => (path.startsWith("/") ? path : join(home, path)));

  const preview = await install("--uninstall", "--dry-run");
  for (const path of paths) assert.match(preview.stdout, new RegExp(`^would remove ${path}$`, "m"));
  for (const path of paths) assert.equal(await exists(path), true, path);

  const callsBefore = (await calls()).length;
  const { stdout } = await install("--uninstall");
  for (const path of paths) {
    assert.match(stdout, new RegExp(`^removed ${path}$`, "m"));
    assert.equal(await exists(path), false, path);
  }
  assert.equal(await exists(join(home, ".config/systemd/user/tracefleet-health-collector.service")), false);
  assert.ok((await calls()).slice(callsBefore).includes("systemctl --user disable --now tracefleet-health-collector.service"));

  const again = await install("--uninstall");
  assert.match(again.stdout, new RegExp(`^absent ${runtime}$`, "m"));
});

test("a tampered bundle or checksum is refused before anything is written", needsGit, async () => {
  const { home, install } = await sandbox();
  const wrongHash = await bundleCopy();
  await writeFile(wrongHash.sums, `${"0".repeat(64)}  ${BUNDLE_NAME}.tar.gz\n`);
  const changedBytes = await bundleCopy();
  await writeFile(changedBytes.tarball, Buffer.concat([await readFile(changedBytes.tarball), Buffer.from([0])]));
  for (const { tarball, sums } of [wrongHash, changedBytes]) {
    await assert.rejects(install("--bundle", tarball, "--checksums", sums), (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, new RegExp(`^SHA-256 mismatch for ${BUNDLE_NAME}\\.tar\\.gz: expected [0-9a-f]{64}, got [0-9a-f]{64}; nothing was installed$`, "m"));
      return true;
    });
  }
  await nothingInstalled(home);
});

test("a checksums file without exactly one entry for the bundle is refused", needsGit, async () => {
  const { home, install } = await sandbox();
  const copy = await bundleCopy();
  const line = (await readFile(copy.sums, "utf8")).trim();
  for (const text of ["", `${line}\n${line}\n`, line.replace(BUNDLE_NAME, "something-else")]) {
    await writeFile(copy.sums, text);
    await assert.rejects(install("--bundle", copy.tarball, "--checksums", copy.sums), (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /has no single entry for .*; nothing was installed/);
      return true;
    });
  }
  await nothingInstalled(home);
});

async function craftedBundle(entries) {
  const dir = await mkdtemp(join(tmpdir(), "tfh-crafted-"));
  const tarball = join(dir, "tracefleet-health-9.9.9-linux-x86_64.tar.gz");
  await run("python3", [
    "-I",
    "-c",
    `
import io, json, sys, tarfile
entries = json.loads(sys.argv[2])
with tarfile.open(sys.argv[1], "w:gz") as tar:
    for entry in entries:
        info = tarfile.TarInfo(entry["name"])
        if entry.get("link"):
            info.type = tarfile.SYMTYPE if entry["type"] == "symlink" else tarfile.LNKTYPE
            info.linkname = entry["link"]
            tar.addfile(info)
        else:
            data = entry.get("text", "x").encode()
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
`,
    tarball,
    JSON.stringify(entries),
  ]);
  const { stdout } = await run("sha256sum", [tarball]);
  const sums = join(dir, "SHA256SUMS");
  await writeFile(sums, `${stdout.split(" ")[0]}  tracefleet-health-9.9.9-linux-x86_64.tar.gz\n`);
  return { dir, tarball, sums };
}

test("archive entries that escape the bundle, are links, or sit outside its folder are refused", async () => {
  const top = "tracefleet-health-9.9.9-linux-x86_64";
  const manifest = { name: `${top}/manifest.json`, text: '{"name":"tracefleet-health"}' };
  const cases = [
    { name: `${top}/../escaped`, text: "pwned" },
    { name: "/tmp/tfh-absolute-escape", text: "pwned" },
    { name: `${top}/ops/install.sh`, type: "symlink", link: "/bin/sh" },
    { name: `${top}/lib/hard`, type: "hardlink", link: "/etc/passwd" },
    { name: "elsewhere/file", text: "x" },
  ];
  for (const entry of cases) {
    const { home, install } = await sandbox();
    const { dir, tarball, sums } = await craftedBundle([manifest, entry]);
    await assert.rejects(install("--bundle", tarball, "--checksums", sums), (error) => {
      assert.equal(error.code, 1, entry.name);
      assert.match(error.stderr, /^refusing unsafe archive entry .*; nothing was installed$/m, entry.name);
      return true;
    });
    assert.equal(await exists(join(dir, "escaped")), false);
    assert.equal(await exists("/tmp/tfh-absolute-escape"), false);
    await nothingInstalled(home);
  }
});

test("a verified archive that is not a tracefleet-health bundle is refused", async () => {
  const { home, install } = await sandbox();
  const { tarball, sums } = await craftedBundle([{ name: "tracefleet-health-9.9.9-linux-x86_64/README", text: "hi" }]);
  await assert.rejects(install("--bundle", tarball, "--checksums", sums), /is not a tracefleet-health release bundle/);
  await nothingInstalled(home);
});

test("--from-release downloads the tarball and SHA256SUMS for that version and installs it", needsGit, async () => {
  const { home, env } = await sandbox();
  const { tarball, sums } = await releaseBundle();
  const releases = await mkdtemp(join(tmpdir(), "tfh-releases-"));
  const arch = (await run("uname", ["-m"])).stdout.trim();
  const name = `tracefleet-health-0.1.0-linux-${arch}.tar.gz`;
  await mkdir(join(releases, "download/v0.1.0"), { recursive: true });
  await writeFile(join(releases, "download/v0.1.0", name), await readFile(tarball));
  await writeFile(join(releases, "download/v0.1.0/SHA256SUMS"), (await readFile(sums, "utf8")).replace(`${BUNDLE_NAME}.tar.gz`, name));
  const withReleases = { ...env, TRACEFLEET_HEALTH_RELEASES_URL: `file://${releases}` };
  const { stdout } = await run("bash", [SCRIPT, "--from-release", "v0.1.0"], { env: withReleases });
  assert.match(stdout, new RegExp(`^downloading file://${releases}/download/v0\\.1\\.0/${name}$`, "m"));
  assert.match(stdout, /^verified SHA-256 of /m);
  assert.equal(await exists(join(home, ".local/share/tracefleet-health/manifest.json")), true);

  await assert.rejects(run("bash", [SCRIPT, "--from-release", "0.2.0"], { env: withReleases }), (error) => {
    assert.match(error.stderr, /^cannot download release v0\.2\.0 for /m);
    return true;
  });
  await assert.rejects(run("bash", [SCRIPT, "--from-release", "main;rm"], { env: withReleases }), /release version must look like 1\.2\.3 or latest/);
});

test("piped into bash with no checkout, the installer fetches the latest release and says so when none is published", async () => {
  const { home, bin, env } = await sandbox();
  await writeFile(
    join(bin, "curl"),
    `#!/bin/sh\necho "curl $*" >> ${home}/curl.log\nprintf '%s' '200 https://github.com/Trace-Fleet/tracefleet-health/releases'\n`,
    { mode: 0o755 },
  );
  const piped = new Promise((resolve) => {
    const child = execFile("bash", [], { env, cwd: home }, (error, stdout, stderr) => resolve({ error, stdout, stderr }));
    readFile(SCRIPT).then((script) => child.stdin.end(script));
  });
  const { error, stderr } = await piped;
  assert.equal(error?.code, 1);
  assert.match(stderr, /^no published release found at https:\/\/github\.com\/Trace-Fleet\/tracefleet-health\/releases\/latest; clone the repository/m);
  assert.match(await readFile(join(home, "curl.log"), "utf8"), /releases\/latest$/m);
  await nothingInstalled(home);
});

test("bundle flags that do not go together are a usage error", async () => {
  const { install } = await sandbox();
  for (const args of [
    ["--uninstall", "--bundle", "x.tar.gz"],
    ["--uninstall", "--from-release"],
    ["--bundle", "x.tar.gz", "--from-release", "1.0.0"],
    ["--checksums", "SHA256SUMS"],
    ["--bundle"],
    ["--bundle", ""],
  ]) {
    await assert.rejects(install(...args), (error) => {
      assert.equal(error.code, 2, args.join(" "));
      assert.match(error.stderr, /^usage: ops\/install\.sh /);
      return true;
    });
  }
});

test("a bundle install leaves a foreign ~/.local/share/tracefleet-health alone and writes nothing", needsGit, async () => {
  const { home, install } = await sandbox();
  const { tarball, sums } = await releaseBundle();
  const runtime = join(home, ".local/share/tracefleet-health");
  await mkdir(runtime, { recursive: true });
  await writeFile(join(runtime, "notes.txt"), "mine");
  await assert.rejects(install("--bundle", tarball, "--checksums", sums), /is not an installed tracefleet-health bundle; move it away/);
  assert.equal(await readFile(join(runtime, "notes.txt"), "utf8"), "mine");
  assert.equal(await exists(join(home, ".local/bin/tracefleet-health")), false);
  const { stdout } = await install("--uninstall");
  assert.match(stdout, /^skipped .*tracefleet-health: not an installed tracefleet-health bundle$/m);
  assert.equal(await readFile(join(runtime, "notes.txt"), "utf8"), "mine");
});

test("installing a newer bundle replaces the runtime and restarts the collector even when the unit is unchanged", needsGit, async () => {
  const { home, install, calls } = await sandbox();
  const { tarball, sums, fleet } = await releaseBundle();
  await install("--bundle", tarball, "--checksums", sums);
  const out = await mkdtemp(join(tmpdir(), "tfh-bundle-next-"));
  await run("bash", [BUILD_BUNDLE, "--version", "0.1.1", "--arch", "x86_64", "--out-dir", out, "--fleet-health-bin", fleet]);
  const before = (await calls()).length;
  const { stdout } = await install("--bundle", join(out, "tracefleet-health-0.1.1-linux-x86_64.tar.gz"), "--checksums", join(out, "SHA256SUMS"));
  assert.match(stdout, /^installed bundle 0\.1\.1 to /m);
  assert.match(stdout, /^unchanged .*tracefleet-health-collector\.service$/m);
  assert.ok((await calls()).slice(before).includes("systemctl --user restart tracefleet-health-collector.service"));
  assert.equal(JSON.parse(await readFile(join(home, ".local/share/tracefleet-health/manifest.json"), "utf8")).version, "0.1.1");
});

test("a downloaded install.sh outside a checkout goes to the release path instead of a broken clone install", async () => {
  const { home, bin, env } = await sandbox();
  await writeFile(join(bin, "curl"), "#!/bin/sh\nprintf '%s' '200 https://github.com/Trace-Fleet/tracefleet-health/releases'\n", { mode: 0o755 });
  const downloads = join(home, "Downloads");
  await mkdir(downloads);
  await writeFile(join(downloads, "install.sh"), await readFile(SCRIPT));
  await assert.rejects(run("bash", [join(downloads, "install.sh"), "--dry-run"], { env, cwd: downloads }), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /^no published release found at /m);
    assert.doesNotMatch(error.stdout, /packages\/health/);
    return true;
  });
  await nothingInstalled(home);
});

async function bundleInstalled(home) {
  return exists(join(home, ".local/bin/tracefleet-health"));
}

test("a runtime folder whose manifest is not ours, or is a symlink, is never replaced or removed", needsGit, async () => {
  const { tarball, sums } = await releaseBundle();
  const ours = await mkdtemp(join(tmpdir(), "tfh-real-manifest-"));
  await writeFile(join(ours, "manifest.json"), '{"name":"tracefleet-health","version":"0.0.9"}');
  const shapes = {
    "another app's manifest": async (runtime) => writeFile(join(runtime, "manifest.json"), '{"name":"some-other-app"}'),
    "a manifest that is not JSON": async (runtime) => writeFile(join(runtime, "manifest.json"), "not json"),
    "a symlinked manifest": async (runtime) => run("ln", ["-s", join(ours, "manifest.json"), join(runtime, "manifest.json")]),
  };
  for (const [shape, plant] of Object.entries(shapes)) {
    const { home, install } = await sandbox();
    const runtime = join(home, ".local/share/tracefleet-health");
    await mkdir(runtime, { recursive: true });
    await writeFile(join(runtime, "notes.txt"), "mine");
    await plant(runtime);
    await assert.rejects(install("--bundle", tarball, "--checksums", sums), (error) => {
      assert.equal(error.code, 1, shape);
      assert.match(error.stderr, /is not an installed tracefleet-health bundle; move it away/, shape);
      return true;
    });
    assert.equal(await bundleInstalled(home), false, shape);
    const { stdout } = await install("--uninstall");
    assert.match(stdout, /^skipped .*tracefleet-health: not an installed tracefleet-health bundle$/m, shape);
    assert.equal(await readFile(join(runtime, "notes.txt"), "utf8"), "mine", shape);
  }
});

test("a symlink at the runtime path is never followed or removed", needsGit, async () => {
  const { home, install } = await sandbox();
  const { tarball, sums } = await releaseBundle();
  const elsewhere = await mkdtemp(join(tmpdir(), "tfh-elsewhere-"));
  await writeFile(join(elsewhere, "manifest.json"), '{"name":"tracefleet-health"}');
  await mkdir(join(home, ".local/share"), { recursive: true });
  await run("ln", ["-s", elsewhere, join(home, ".local/share/tracefleet-health")]);
  await assert.rejects(install("--bundle", tarball, "--checksums", sums), /is not an installed tracefleet-health bundle/);
  await install("--uninstall");
  assert.equal(await readlink(join(home, ".local/share/tracefleet-health")), elsewhere);
  assert.equal(await exists(join(elsewhere, "manifest.json")), true);
});

test("install stages in a fresh folder and never touches a tracefleet-health.new that is already there", needsGit, async () => {
  const { home, install } = await sandbox();
  const { tarball, sums } = await releaseBundle();
  const share = join(home, ".local/share");
  const stray = join(share, "tracefleet-health.new");
  await mkdir(stray, { recursive: true });
  await writeFile(join(stray, "keep.txt"), "mine");
  await install("--bundle", tarball, "--checksums", sums);
  await install("--uninstall");
  assert.equal(await readFile(join(stray, "keep.txt"), "utf8"), "mine");
  const { stdout } = await run("ls", ["-A", share]);
  assert.deepEqual(stdout.trim().split("\n").filter((name) => name.startsWith("tracefleet-health")), ["tracefleet-health.new"]);
});

test("a bundle built for another machine is refused by its file name or its manifest before anything is written", needsGit, async () => {
  const { home, install } = await sandbox();
  const { fleet } = await releaseBundle();
  const machine = (await run("uname", ["-m"])).stdout.trim();
  const other = machine === "aarch64" ? "x86_64" : "aarch64";
  const out = await mkdtemp(join(tmpdir(), "tfh-bundle-arch-"));
  await run("bash", [BUILD_BUNDLE, "--version", "0.1.0", "--arch", other, "--out-dir", out, "--fleet-health-bin", fleet]);
  await assert.rejects(install("--bundle", join(out, `tracefleet-health-0.1.0-linux-${other}.tar.gz`), "--checksums", join(out, "SHA256SUMS")), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, new RegExp(`is built for ${other}, not this ${machine} machine; nothing was installed`));
    return true;
  });
  const top = `tracefleet-health-9.9.9-linux-${machine}`;
  const crafted = await craftedBundle([
    { name: `${top}/manifest.json`, text: JSON.stringify({ name: "tracefleet-health", version: "9.9.9", arch: other, node: "26.15.0" }) },
    { name: `${top}/ops/install.sh`, text: "touch \"$HOME/embedded-installer-ran\"" },
  ]);
  const renamed = join(crafted.dir, `${top}.tar.gz`);
  if (renamed !== crafted.tarball) await run("mv", [crafted.tarball, renamed]);
  await writeFile(crafted.sums, (await readFile(crafted.sums, "utf8")).replace("tracefleet-health-9.9.9-linux-x86_64.tar.gz", `${top}.tar.gz`));
  await assert.rejects(install("--bundle", renamed, "--checksums", crafted.sums), new RegExp(`has a manifest for ${other}, not this ${machine} machine; nothing was installed`));
  assert.equal(await exists(join(home, "embedded-installer-ran")), false);
  await nothingInstalled(home);
});

test("a bundle install without jq says jq is required", needsGit, async () => {
  const { home, bin, env } = await sandbox();
  const { tarball, sums } = await releaseBundle();
  const tools = join(home, "tools-no-jq");
  await mkdir(tools);
  for (const name of ["bash", "dirname", "mktemp", "rm", "python3", "cat", "cp", "mkdir", "basename"]) {
    await run("ln", ["-s", (await run("sh", ["-c", `command -v ${name}`])).stdout.trim(), join(tools, name)]);
  }
  await assert.rejects(run(join(tools, "bash"), [SCRIPT, "--bundle", tarball, "--checksums", sums], { env: { ...env, PATH: `${bin}:${tools}` } }), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /^jq is required to install a release bundle; install it and run again$/m);
    return true;
  });
  await nothingInstalled(home);
});

test("the latest-release lookup tells a missing release apart from a network failure", async () => {
  const cases = [
    ["404 https://github.com/Trace-Fleet/tracefleet-health/releases/latest", 0, /^no published release found at /m],
    ["503 https://github.com/Trace-Fleet/tracefleet-health/releases/latest", 0, /^cannot check .*\/releases\/latest: HTTP 503$/m],
    ["", 6, /^cannot reach .*\/releases\/latest: curl: \(6\) Could not resolve host: github\.com/m],
    ["", 60, /^cannot reach .*\/releases\/latest: curl: \(60\) SSL certificate problem/m],
  ];
  const errors = { 6: "curl: (6) Could not resolve host: github.com", 60: "curl: (60) SSL certificate problem: unable to get local issuer certificate" };
  for (const [printed, exit, message] of cases) {
    const { home, bin, env } = await sandbox();
    await writeFile(
      join(bin, "curl"),
      `#!/bin/sh\nprintf '%s' '${printed}'\n${exit ? `echo '${errors[exit]}' >&2\nexit ${exit}\n` : ""}`,
      { mode: 0o755 },
    );
    await assert.rejects(run("bash", [SCRIPT, "--from-release"], { env }), (error) => {
      assert.equal(error.code, 1, printed || String(exit));
      assert.match(error.stderr, message);
      if (exit || printed.startsWith("503")) assert.doesNotMatch(error.stderr, /no published release/);
      return true;
    });
    await nothingInstalled(home);
  }
});

const RESTART_MARKER = ".local/state/tracefleet-health/collector-restart-pending";

test("an upgrade that fails after replacing the runtime restarts the collector on the next successful run", needsGit, async () => {
  const { home, install, calls } = await sandbox();
  const { tarball, sums, fleet } = await releaseBundle();
  await install("--bundle", tarball, "--checksums", sums);
  assert.equal(await exists(join(home, RESTART_MARKER)), false);
  const out = await mkdtemp(join(tmpdir(), "tfh-bundle-retry-"));
  await run("bash", [BUILD_BUNDLE, "--version", "0.1.1", "--arch", "x86_64", "--out-dir", out, "--fleet-health-bin", fleet]);
  const next = ["--bundle", join(out, "tracefleet-health-0.1.1-linux-x86_64.tar.gz"), "--checksums", join(out, "SHA256SUMS")];
  const settings = join(home, ".claude/settings.json");
  const good = await readFile(settings, "utf8");
  await writeFile(settings, "{ not json");
  const before = (await calls()).length;
  await assert.rejects(install(...next));
  assert.equal(JSON.parse(await readFile(join(home, ".local/share/tracefleet-health/manifest.json"), "utf8")).version, "0.1.1");
  assert.equal(await exists(join(home, RESTART_MARKER)), true);
  assert.deepEqual((await calls()).slice(before), []);

  await writeFile(settings, good);
  const preview = await install("--dry-run", ...next);
  assert.match(preview.stdout, /^would restart tracefleet-health-collector\.service: an earlier install replaced it and has not restarted it yet$/m);
  assert.equal(await exists(join(home, RESTART_MARKER)), true);
  assert.equal(await readFile(settings, "utf8"), good);
  assert.deepEqual((await calls()).slice(before), []);

  const retry = await install(...next);
  assert.match(retry.stdout, /^unchanged .*\.local\/share\/tracefleet-health$/m);
  assert.match(retry.stdout, /^restarted tracefleet-health-collector\.service$/m);
  assert.deepEqual((await calls()).slice(before, before + 3), [
    "systemctl --user daemon-reload",
    "systemctl --user enable tracefleet-health-collector.service",
    "systemctl --user restart tracefleet-health-collector.service",
  ]);
  assert.equal(await exists(join(home, RESTART_MARKER)), false);

  const settled = (await calls()).length;
  const again = await install(...next);
  assert.doesNotMatch(again.stdout, /restarted/);
  assert.deepEqual((await calls()).slice(settled), [
    "systemctl --user enable --now tracefleet-health-collector.service",
    "omarchy bar put tracefleet.health --section right",
  ]);
});

test("a restart that fails keeps the pending marker so the next run tries again", needsGit, async () => {
  const { home, bin, install } = await sandbox();
  const { tarball, sums } = await releaseBundle();
  await writeFile(join(bin, "systemctl"), `#!/bin/sh\n[ "$2" = restart ] && exit 1\nexit 0\n`, { mode: 0o755 });
  await assert.rejects(install("--bundle", tarball, "--checksums", sums));
  assert.equal(await exists(join(home, RESTART_MARKER)), true);
  await writeFile(join(bin, "systemctl"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const { stdout } = await install("--bundle", tarball, "--checksums", sums);
  assert.match(stdout, /^restarted tracefleet-health-collector\.service$/m);
  assert.equal(await exists(join(home, RESTART_MARKER)), false);
});

test("uninstall clears a pending restart marker", async () => {
  const { home, install } = await sandbox();
  await mkdir(join(home, ".local/state/tracefleet-health"), { recursive: true });
  await writeFile(join(home, RESTART_MARKER), "");
  await install("--uninstall", "--dry-run");
  assert.equal(await exists(join(home, RESTART_MARKER)), true);
  await install("--uninstall");
  assert.equal(await exists(join(home, RESTART_MARKER)), false);
});

test("--telemetry-only writes the agent settings and nothing else, even piped with no checkout", async () => {
  const { home, bin, env, calls } = await sandbox();
  await mkdir(join(home, ".codex"));
  await writeFile(join(bin, "curl"), `#!/bin/sh\necho "curl $*" >> ${home}/curl.log\nexit 7\n`, { mode: 0o755 });
  await run("rm", [join(bin, "mise")]);
  const piped = await new Promise((resolve, reject) => {
    const child = execFile("bash", ["-s", "--", "--telemetry-only"], { env, cwd: home }, (error, stdout, stderr) =>
      error ? reject(Object.assign(error, { stdout, stderr })) : resolve({ stdout, stderr }),
    );
    readFile(SCRIPT).then((script) => child.stdin.end(script));
  });
  assert.match(piped.stdout, /^installed agent telemetry settings only; /m);
  const settings = JSON.parse(await readFile(join(home, ".claude/settings.json"), "utf8"));
  assert.equal(settings.env.OTEL_EXPORTER_OTLP_ENDPOINT, AGENT_INGEST);
  await assertCodexOtel(join(home, ".codex/config.toml"), {});
  for (const path of [
    ".local/bin/tracefleet-health",
    ".local/bin/fleet-health",
    ".local/share/tracefleet-health",
    ".local/share/applications/fleet-health.desktop",
    ".config/systemd/user/tracefleet-health-collector.service",
    ".config/omarchy/plugins/tracefleet.health",
    RESTART_MARKER,
  ]) {
    assert.equal(await exists(join(home, path)), false, path);
  }
  assert.deepEqual(await calls(), []);
  assert.equal(await exists(join(home, "curl.log")), false);
});

test("--uninstall --telemetry-only removes the agent settings and keeps the installed app, unit and widget", async () => {
  const { home, install, calls } = await sandbox();
  await mkdir(join(home, ".codex"));
  await install();
  const before = (await calls()).length;
  const preview = await install("--uninstall", "--telemetry-only", "--dry-run");
  assert.match(preview.stdout, /dry run: nothing was written$/m);
  assert.equal(JSON.parse(await readFile(join(home, ".claude/settings.json"), "utf8")).env.OTEL_LOGS_EXPORTER, "otlp");
  await install("--uninstall", "--telemetry-only");
  const settings = JSON.parse(await readFile(join(home, ".claude/settings.json"), "utf8"));
  assert.deepEqual(settings.env, { KEEP_ME: "yes" });
  assert.equal(await exists(join(home, ".codex/config.toml")), false);
  for (const path of [".local/bin/tracefleet-health", ".config/systemd/user/tracefleet-health-collector.service", ".config/omarchy/plugins/tracefleet.health"]) {
    assert.equal(await exists(join(home, path)), true, path);
  }
  assert.deepEqual((await calls()).slice(before), []);
});

test("--telemetry-only does not combine with a bundle or a release", async () => {
  const { install } = await sandbox();
  for (const args of [["--telemetry-only", "--bundle", "x.tar.gz"], ["--telemetry-only", "--from-release"]]) {
    await assert.rejects(install(...args), (error) => {
      assert.equal(error.code, 2, args.join(" "));
      return true;
    });
  }
});

async function nextBundle(fleet, version) {
  const out = await mkdtemp(join(tmpdir(), `tfh-bundle-${version}-`));
  await run("bash", [BUILD_BUNDLE, "--version", version, "--arch", "x86_64", "--out-dir", out, "--fleet-health-bin", fleet]);
  return ["--bundle", join(out, `tracefleet-health-${version}-linux-x86_64.tar.gz`), "--checksums", join(out, "SHA256SUMS")];
}

test("a bundle whose pinned Node mise cannot run is refused before the installed version is touched", needsGit, async () => {
  const { home, bin, install, calls } = await sandbox();
  const { tarball, sums, fleet } = await releaseBundle();
  await install("--bundle", tarball, "--checksums", sums);
  const launcher = await readFile(join(home, ".local/bin/tracefleet-health"), "utf8");
  const next = await nextBundle(fleet, "0.1.1");
  const mise = await readFile(join(bin, "mise"), "utf8");
  await writeFile(join(bin, "mise"), `#!/bin/sh\nif [ "$1" = exec ] && [ "$4" = node ] && [ "$5" = --version ]; then echo "mise ERROR failed to install $2" >&2; exit 1; fi\n${mise.replace(/^#!\/bin\/sh\n/, "")}`, { mode: 0o755 });
  const before = (await calls()).length;
  await assert.rejects(install(...next), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /^mise cannot run node@26\.15\.0, which this bundle needs; the tracefleet-health install was not changed\. Run 'mise install node@26\.15\.0' and try again$/m);
    return true;
  });
  assert.equal(JSON.parse(await readFile(join(home, ".local/share/tracefleet-health/manifest.json"), "utf8")).version, "0.1.0");
  assert.equal(await readFile(join(home, ".local/bin/tracefleet-health"), "utf8"), launcher);
  assert.equal(await exists(join(home, RESTART_MARKER)), false);
  assert.deepEqual((await calls()).slice(before), []);
  const preview = await install("--dry-run", ...next);
  assert.match(preview.stdout, /^would install bundle 0\.1\.1 /m);
});

test("a dry run predicts the same restart decision as the real install", needsGit, async () => {
  const { home, install, calls } = await sandbox();
  const { tarball, sums, fleet } = await releaseBundle();
  const fresh = await install("--dry-run", "--bundle", tarball, "--checksums", sums);
  assert.match(fresh.stdout, /^would run: systemctl --user daemon-reload, systemctl --user enable tracefleet-health-collector\.service, systemctl --user restart tracefleet-health-collector\.service$/m);
  await install("--bundle", tarball, "--checksums", sums);

  const same = await install("--dry-run", "--bundle", tarball, "--checksums", sums);
  assert.match(same.stdout, /^would run: systemctl --user enable --now tracefleet-health-collector\.service$/m);
  assert.doesNotMatch(same.stdout, /restart/);

  const next = await nextBundle(fleet, "0.1.1");
  const upgrade = await install("--dry-run", ...next);
  assert.match(upgrade.stdout, /^unchanged .*tracefleet-health-collector\.service$/m);
  assert.match(upgrade.stdout, /^would run: systemctl --user daemon-reload, systemctl --user enable tracefleet-health-collector\.service, systemctl --user restart tracefleet-health-collector\.service$/m);
  assert.doesNotMatch(upgrade.stdout, /enable --now/);
  assert.equal(await exists(join(home, RESTART_MARKER)), false);

  const before = (await calls()).length;
  const real = await install(...next);
  assert.match(real.stdout, /^restarted tracefleet-health-collector\.service$/m);
  assert.ok((await calls()).slice(before).includes("systemctl --user restart tracefleet-health-collector.service"));
});

test("the collector state folder is created private, and an existing one of ours is tightened without touching its files", needsGit, async () => {
  const { tarball, sums } = await releaseBundle();
  const fresh = await sandbox();
  await fresh.install("--bundle", tarball, "--checksums", sums);
  assert.equal((await stat(join(fresh.home, ".local/state/tracefleet-health"))).mode & 0o777, 0o700);

  const open = await sandbox();
  const state = join(open.home, ".local/state/tracefleet-health");
  await mkdir(state, { recursive: true, mode: 0o755 });
  await run("chmod", ["755", state]);
  await writeFile(join(state, "calls.jsonl"), "{}\n", { mode: 0o644 });
  await open.install("--bundle", tarball, "--checksums", sums);
  assert.equal((await stat(state)).mode & 0o777, 0o700);
  assert.equal((await stat(join(state, "calls.jsonl"))).mode & 0o777, 0o644);
  assert.equal(await readFile(join(state, "calls.jsonl"), "utf8"), "{}\n");

  const linked = await sandbox();
  const target = await mkdtemp(join(tmpdir(), "tfh-state-target-"));
  await run("chmod", ["755", target]);
  await mkdir(join(linked.home, ".local/state"), { recursive: true });
  await run("ln", ["-s", target, join(linked.home, ".local/state/tracefleet-health")]);
  await linked.install("--bundle", tarball, "--checksums", sums);
  assert.equal((await stat(target)).mode & 0o777, 0o755);
});

test("--telemetry-only prints the Antigravity logout note when it writes the Antigravity settings", async () => {
  const { home, install } = await sandbox();
  await mkdir(join(home, ".gemini/antigravity-cli"), { recursive: true });
  const first = await install("--telemetry-only");
  assert.match(first.stdout, /^log out and back in for Antigravity to pick up its settings$/m);
  const second = await install("--telemetry-only");
  assert.doesNotMatch(second.stdout, /log out and back in/);
});

test("a test skips without git exactly when it builds a release bundle", async () => {
  const source = await readFile(fileURLToPath(import.meta.url), "utf8");
  const blocks = source.split(/\n(?=test\(|const |let |async function |function )/).filter((block) => block.startsWith("test("));
  assert.ok(blocks.length > 50);
  for (const block of blocks) {
    const name = block.match(/^test\("([^"]+)"/)[1];
    if (name === "a test skips without git exactly when it builds a release bundle") continue;
    const builds = /\b(releaseBundle|bundleCopy|nextBundle)\(|BUILD_BUNDLE/.test(block);
    assert.equal(/^test\("[^"]+", needsGit, async/.test(block), builds, name);
  }
});

test("a state path that is not a folder stops the install before anything is written", async () => {
  for (const plant of [
    (path) => writeFile(path, "not a folder"),
    (path) => run("ln", ["-s", join(tmpdir(), "tfh-missing-state-target"), path]),
  ]) {
    const { home, install, calls } = await sandbox();
    const state = join(home, ".local/state/tracefleet-health");
    await mkdir(join(home, ".local/state"), { recursive: true });
    await plant(state);
    await assert.rejects(install(), (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /tracefleet-health exists and is not a folder; move it away and run again$/m);
      return true;
    });
    assert.equal(await exists(join(home, ".local/bin/tracefleet-health")), false);
    assert.deepEqual(await calls(), []);
  }
});

test("a Node download that times out says so instead of blaming mise", needsGit, async () => {
  const { home, bin, install } = await sandbox();
  const { tarball, sums } = await releaseBundle();
  const mise = await readFile(join(bin, "mise"), "utf8");
  await writeFile(join(bin, "mise"), `#!/bin/sh\nif [ "$1" = exec ] && [ "$4" = node ] && [ "$5" = --version ]; then exit 124; fi\n${mise.replace(/^#!\/bin\/sh\n/, "")}`, { mode: 0o755 });
  await assert.rejects(install("--bundle", tarball, "--checksums", sums), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /^mise did not finish getting node@26\.15\.0 within 10 minutes; the tracefleet-health install was not changed\./m);
    return true;
  });
  await nothingInstalled(home);
});
