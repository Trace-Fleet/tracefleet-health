import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const run = promisify(execFile);
const SCRIPT = fileURLToPath(new URL("./build-release-bundle.sh", import.meta.url));
const ARCH_DIR = fileURLToPath(new URL("./arch", import.meta.url));
const REPO = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const TOP = "tracefleet-health-1.2.3-linux-x86_64";
const EPOCH = 1700000000;

async function fakeFleetHealth() {
  const dir = await mkdtemp(join(tmpdir(), "tfh-pack-"));
  const bin = join(dir, "fleet-health");
  await writeFile(bin, "#!/bin/sh\necho fleet-health\n", { mode: 0o755 });
  return { dir, bin };
}

async function build(extra = [], env = {}) {
  const { dir, bin } = await fakeFleetHealth();
  const out = join(dir, "out");
  const result = await run(
    "bash",
    [SCRIPT, "--version", "1.2.3", "--arch", "x86_64", "--out-dir", out, "--fleet-health-bin", bin, ...extra],
    { env: { ...process.env, SOURCE_DATE_EPOCH: String(EPOCH), ...env } },
  );
  return { ...result, dir, out, tarball: join(out, `${TOP}.tar.gz`), sums: join(out, "SHA256SUMS") };
}

async function members(tarball) {
  const { stdout } = await run("python3", [
    "-I",
    "-c",
    "import json, sys, tarfile\nwith tarfile.open(sys.argv[1]) as t: json.dump([[m.name, m.type.decode(), m.mode, m.uid, m.gid, m.uname, m.gname, m.mtime] for m in t.getmembers()], sys.stdout)",
    tarball,
  ]);
  return JSON.parse(stdout).map(([name, type, mode, uid, gid, uname, gname, mtime]) => ({ name, type, mode, uid, gid, uname, gname, mtime }));
}

async function extract(tarball) {
  const dir = await mkdtemp(join(tmpdir(), "tfh-pack-x-"));
  await run("tar", ["-xzf", tarball, "-C", dir]);
  return join(dir, TOP);
}

const gitReady = await run("git", ["-C", REPO, "rev-parse", "HEAD"]).then(() => true, () => false);
const needsGit = { skip: !gitReady && "git cannot read this checkout, so no bundle can be built here" };
const bundle = gitReady ? build() : Promise.reject(new Error("git cannot read this checkout"));
bundle.catch(() => {});

test("the bundle holds the app, runtime, unit, desktop files, plugin, installer and manifest under one folder", needsGit, async () => {
  const { tarball, stdout } = await bundle;
  assert.match(stdout, new RegExp(`^built .*/${TOP}\\.tar\\.gz$`, "m"));
  const names = (await members(tarball)).map((m) => m.name);
  for (const path of [
    "bin/fleet-health",
    "LICENSE",
    "manifest.json",
    "ops/install.sh",
    "lib/packages/health/package.json",
    "lib/packages/health/src/main.js",
    "lib/node_modules/@tracefleet-health/collector/package.json",
    "lib/node_modules/@tracefleet-health/collector/src/main.js",
    "share/systemd/user/tracefleet-health-collector.service",
    "share/applications/fleet-health.desktop",
    "share/icons/hicolor/scalable/apps/fleet-health.svg",
    "share/licenses/fleet-health/LICENSE",
    "share/omarchy-plugin/tracefleet.health/manifest.json",
    "share/omarchy-plugin/tracefleet.health/BarWidget.qml",
  ]) {
    assert.ok(names.includes(`${TOP}/${path}`), path);
  }
  assert.ok(names.every((name) => name === TOP || name.startsWith(`${TOP}/`)));
  assert.equal(names.some((name) => /\/test\//.test(name) || name.endsWith(".test.js")), false);
  for (const [from, to] of [
    ["packages/health/src", "lib/packages/health/src"],
    ["packages/collector/src", "lib/node_modules/@tracefleet-health/collector/src"],
    ["apps/omarchy-plugin/tracefleet.health", "share/omarchy-plugin/tracefleet.health"],
  ]) {
    const { stdout: tracked } = await run("git", ["-C", join(REPO, from), "ls-files"]);
    for (const path of tracked.trim().split("\n")) assert.ok(names.includes(`${TOP}/${to}/${path}`), `${from}/${path}`);
  }
});

test("entries are plain files and folders owned by root, dated SOURCE_DATE_EPOCH, executable only where meant", needsGit, async () => {
  const list = await members((await bundle).tarball);
  const executable = new Set([`${TOP}/bin/fleet-health`, `${TOP}/ops/install.sh`]);
  for (const m of list) {
    assert.ok(m.type === "0" || m.type === "5", `${m.name} type ${m.type}`);
    assert.deepEqual([m.uid, m.gid, m.uname, m.gname, m.mtime], [0, 0, "", "", EPOCH], m.name);
    const want = m.type === "5" || executable.has(m.name) ? 0o755 : 0o644;
    assert.equal(m.mode, want, m.name);
  }
});

test("the manifest names the version, arch, pinned node, commit and build date", needsGit, async () => {
  const root = await extract((await bundle).tarball);
  const manifest = JSON.parse(await readFile(join(root, "manifest.json"), "utf8"));
  const node = (await readFile(join(REPO, "mise.toml"), "utf8")).match(/^node = "([\d.]+)"$/m)[1];
  const { stdout: commit } = await run("git", ["-C", REPO, "rev-parse", "HEAD"]);
  assert.deepEqual(manifest, { name: "tracefleet-health", version: "1.2.3", arch: "x86_64", node, commit: commit.trim(), sourceDateEpoch: EPOCH });
});

test("SHA256SUMS has one line for the tarball and sha256sum --check accepts it", needsGit, async () => {
  const { out, sums, tarball } = await bundle;
  const text = await readFile(sums, "utf8");
  const { stdout: digest } = await run("sha256sum", [tarball]);
  assert.equal(text, `${digest.split(" ")[0]}  ${TOP}.tar.gz\n`);
  const { stdout } = await run("sha256sum", ["--check", "--strict", "SHA256SUMS"], { cwd: out });
  assert.equal(stdout, `${TOP}.tar.gz: OK\n`);
});

test("two builds of the same commit are byte-identical, and the date changes the bytes", needsGit, async () => {
  const first = await bundle;
  const second = await build();
  assert.deepEqual(await readFile(second.tarball), await readFile(first.tarball));
  const later = await build([], { SOURCE_DATE_EPOCH: String(EPOCH + 1) });
  assert.notDeepEqual(await readFile(later.tarball), await readFile(first.tarball));
});

test("the CLI and collector in an extracted bundle load without a checkout or pnpm install", needsGit, async () => {
  const root = await extract((await bundle).tarball);
  const home = await mkdtemp(join(tmpdir(), "tfh-pack-home-"));
  const env = { ...process.env, HOME: home, XDG_STATE_HOME: join(home, "state") };
  const { stdout } = await run("node", [join(root, "lib/packages/health/src/main.js"), "status"], { env, cwd: home });
  assert.equal(JSON.parse(stdout).state, "notReporting");
  await run("node", ["--input-type=module", "-e", `await import(${JSON.stringify(join(root, "lib/node_modules/@tracefleet-health/collector/src/server.js"))})`], { cwd: home });
  const unit = await readFile(join(root, "share/systemd/user/tracefleet-health-collector.service"), "utf8");
  const execStart = unit.match(/^ExecStart=\/usr\/bin\/node \/usr\/lib\/tracefleet-health\/(\S+)$/m);
  assert.ok(execStart, unit);
  await readFile(join(root, "lib", execStart[1]));
});

test("bad arguments and a missing binary stop the build before anything is written", needsGit, async () => {
  const { dir } = await fakeFleetHealth();
  const out = join(dir, "out");
  const cases = [
    [[], /--version must look like 1\.2\.3/, 1],
    [["--version", "1.2"], /--version must look like 1\.2\.3/, 1],
    [["--version", "1.2.3", "--arch", "x86 64"], /--arch must be a machine name/, 1],
    [["--version", "1.2.3", "--fleet-health-bin", join(dir, "nope")], /missing fleet-health binary at .*nope/, 1],
    [["--version", "1.2.3", "--skip-qt-build"], /missing fleet-health binary at .*empty-build\/fleet-health/, 1],
    [["--version", "1.2.3", "--skip-qt-build", "--fleet-health-bin", join(dir, "fleet-health")], /cannot be combined/, 1],
    [["--version"], /^usage: /, 2],
    [["--wat"], /^usage: /, 2],
  ];
  for (const [args, message, code] of cases) {
    await assert.rejects(
      run("bash", [SCRIPT, "--out-dir", out, ...args], { env: { ...process.env, FLEET_HEALTH_BUILD_DIR: join(dir, "empty-build") } }),
      (error) => {
        assert.equal(error.code, code, args.join(" "));
        assert.match(error.stderr, message, args.join(" "));
        return true;
      },
    );
  }
  await assert.rejects(readFile(join(out, "SHA256SUMS")));
});

test("dist/ is ignored by Git so release output is never committed", needsGit, async () => {
  const { stdout } = await run("git", ["-C", REPO, "check-ignore", "dist/x.tar.gz", "dist/SHA256SUMS"]);
  assert.equal(stdout, "dist/x.tar.gz\ndist/SHA256SUMS\n");
});

test("the PKGBUILD parses, pulls the release tarball and its SHA256SUMS, and installs to the Arch paths", async () => {
  const pkgbuild = await readFile(join(ARCH_DIR, "PKGBUILD"), "utf8");
  await run("bash", ["-n", join(ARCH_DIR, "PKGBUILD")]);
  const { stdout } = await run("bash", [
    "-c",
    'CARCH=x86_64; source "$1"; printf "%s\\n" "$pkgname" "$pkgver" "${source[0]}" "${source[1]}" "${noextract[0]}" "${depends[*]}" "$install"',
    "_",
    join(ARCH_DIR, "PKGBUILD"),
  ]);
  const [pkgname, pkgver, tarball, sums, noextract, depends, install] = stdout.trim().split("\n");
  assert.equal(pkgname, "tracefleet-health-bin");
  assert.equal(tarball, `https://github.com/Trace-Fleet/tracefleet-health/releases/download/v${pkgver}/tracefleet-health-${pkgver}-linux-x86_64.tar.gz`);
  assert.equal(sums, `SHA256SUMS-${pkgver}::https://github.com/Trace-Fleet/tracefleet-health/releases/download/v${pkgver}/SHA256SUMS`);
  assert.equal(noextract, `tracefleet-health-${pkgver}-linux-x86_64.tar.gz`);
  const { engines } = JSON.parse(await readFile(join(REPO, "package.json"), "utf8"));
  assert.match(engines.node, /^>=\d+\.\d+\.\d+$/);
  assert.deepEqual(depends.split(" "), [`nodejs${engines.node}`, "qt6-base", "qt6-declarative", "qt6-svg"]);
  await readFile(join(ARCH_DIR, install));
  for (const path of [
    '"$pkgdir/usr/lib/$_name/"',
    '"$pkgdir/usr/bin/$_name"',
    '"$pkgdir/usr/bin/fleet-health"',
    '"$pkgdir/usr/lib/systemd/user/"',
    '"$pkgdir/usr/share/applications/"',
    '"$pkgdir/usr/share/icons/hicolor/scalable/apps/"',
    '"$pkgdir/usr/share/$_name/omarchy-plugin/"',
    '"$pkgdir/usr/share/licenses/$pkgname/LICENSE"',
  ]) {
    assert.ok(pkgbuild.includes(path), path);
  }
});

const makepkgMissing = await run("sh", ["-c", "command -v makepkg"]).then(
  () => (process.getuid?.() === 0 ? "makepkg refuses to run as root" : false),
  () => "makepkg is not installed",
);

test("the checked-in .SRCINFO matches makepkg --printsrcinfo", { skip: makepkgMissing }, async () => {
  const { stdout } = await run("makepkg", ["--printsrcinfo"], { cwd: ARCH_DIR });
  assert.equal(await readFile(join(ARCH_DIR, ".SRCINFO"), "utf8"), stdout);
});

async function makepkgFrom(tarball, sums, version) {
  const dir = await mkdtemp(join(tmpdir(), "tfh-makepkg-"));
  const pkgbuild = (await readFile(join(ARCH_DIR, "PKGBUILD"), "utf8")).replace(/^pkgver=.*$/m, `pkgver=${version}`);
  await writeFile(join(dir, "PKGBUILD"), pkgbuild);
  await copyFile(join(ARCH_DIR, "tracefleet-health-bin.install"), join(dir, "tracefleet-health-bin.install"));
  await copyFile(tarball, join(dir, `tracefleet-health-${version}-linux-x86_64.tar.gz`));
  await writeFile(join(dir, `SHA256SUMS-${version}`), sums);
  const env = { ...process.env, PKGEXT: ".pkg.tar", SRCDEST: dir, PKGDEST: dir, BUILDDIR: join(dir, "build"), CARCH: "x86_64" };
  return { dir, env, build: () => run("makepkg", ["-f", "--nodeps", "--noconfirm"], { cwd: dir, env }) };
}

test("makepkg builds the package from a bundle and lays it out at the Arch paths", { skip: makepkgMissing || needsGit.skip }, async () => {
  const { tarball, sums } = await bundle;
  const { dir, build } = await makepkgFrom(tarball, await readFile(sums, "utf8"), "1.2.3");
  await build();
  const pkg = join(dir, "tracefleet-health-bin-1.2.3-1-x86_64.pkg.tar");
  const { stdout } = await run("bsdtar", ["-tf", pkg]);
  const files = stdout.trim().split("\n");
  for (const path of [
    "usr/bin/fleet-health",
    "usr/bin/tracefleet-health",
    "usr/lib/tracefleet-health/packages/health/src/main.js",
    "usr/lib/tracefleet-health/node_modules/@tracefleet-health/collector/src/main.js",
    "usr/lib/systemd/user/tracefleet-health-collector.service",
    "usr/share/applications/fleet-health.desktop",
    "usr/share/icons/hicolor/scalable/apps/fleet-health.svg",
    "usr/share/tracefleet-health/omarchy-plugin/tracefleet.health/BarWidget.qml",
    "usr/share/licenses/tracefleet-health-bin/LICENSE",
    "usr/share/licenses/tracefleet-health-bin/LICENSE.fleet-health",
  ]) {
    assert.ok(files.includes(path), path);
  }
  const { stdout: launcher } = await run("bsdtar", ["-xOf", pkg, "usr/bin/tracefleet-health"]);
  assert.equal(launcher, '#!/bin/sh\nexec /usr/bin/node /usr/lib/tracefleet-health/packages/health/src/main.js "$@"\n');
  const root = join(dir, "root");
  await mkdir(root);
  await run("bsdtar", ["-xf", pkg, "-C", root]);
  const { stdout: status } = await run("node", [join(root, "usr/lib/tracefleet-health/packages/health/src/main.js"), "status"], {
    env: { ...process.env, HOME: dir, XDG_STATE_HOME: join(dir, "state") },
  });
  assert.equal(JSON.parse(status).state, "notReporting");
});

test("makepkg refuses a bundle whose SHA256SUMS does not match", { skip: makepkgMissing || needsGit.skip }, async () => {
  const { tarball } = await bundle;
  const { dir, build } = await makepkgFrom(tarball, `${"0".repeat(64)}  ${TOP}.tar.gz\n`, "1.2.3");
  await assert.rejects(build());
  await assert.rejects(readFile(join(dir, "tracefleet-health-bin-1.2.3-1-x86_64.pkg.tar")));
});

test("the pacman message creates the Omarchy plugins folder before it links the widget", async () => {
  const { stdout } = await run("bash", ["-c", 'source "$1"; post_install', "_", join(ARCH_DIR, "tracefleet-health-bin.install")]);
  const lines = stdout.split("\n").map((line) => line.trim());
  const mkdirAt = lines.indexOf("mkdir -p ~/.config/omarchy/plugins");
  const lnAt = lines.findIndex((line) => line.startsWith("ln -sfn /usr/share/tracefleet-health/omarchy-plugin/tracefleet.health ~/.config/omarchy/plugins/"));
  assert.ok(mkdirAt >= 0 && lnAt > mkdirAt, stdout);
});

test("the pacman upgrade message tells the user to reload and restart the running collector, and runs nothing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tfh-upgrade-"));
  await writeFile(join(dir, "systemctl"), `#!/bin/sh\ntouch ${dir}/systemctl-ran\n`, { mode: 0o755 });
  const { stdout } = await run("bash", ["-c", 'source "$1"; post_upgrade', "_", join(ARCH_DIR, "tracefleet-health-bin.install")], {
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
  });
  const lines = stdout.split("\n").map((line) => line.trim());
  const reload = lines.indexOf("systemctl --user daemon-reload");
  const restart = lines.indexOf("systemctl --user try-restart tracefleet-health-collector.service");
  assert.ok(reload >= 0 && restart > reload, stdout);
  assert.doesNotMatch(stdout, /enable --now/);
  await assert.rejects(readFile(join(dir, "systemctl-ran")));
});

const WORKFLOW = fileURLToPath(new URL("../.github/workflows/release.yml", import.meta.url));

function workflowStep(text, name) {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.trim() === `- name: ${name}`);
  const runAt = lines.findIndex((line, i) => i > start && line.trim() === "run: |");
  const indent = lines[runAt + 1].match(/^ */)[0].length;
  const body = [];
  for (const line of lines.slice(runAt + 1)) {
    if (line.trim() && line.match(/^ */)[0].length < indent) break;
    body.push(line.slice(indent));
  }
  return body.join("\n");
}

test("a manual release run normalizes v0.1.0 and publishes against the normalized tag", async () => {
  const text = await readFile(WORKFLOW, "utf8");
  const script = workflowStep(text, "Resolve the version");
  const dir = await mkdtemp(join(tmpdir(), "tfh-release-"));
  for (const [event, env, want] of [
    ["workflow_dispatch", { INPUT_VERSION: "v0.1.0" }, "0.1.0"],
    ["workflow_dispatch", { INPUT_VERSION: "0.1.0" }, "0.1.0"],
    ["push", { REF_NAME: "v2.3.4" }, "2.3.4"],
  ]) {
    const output = join(dir, `${event}-${want}-${Object.values(env)[0]}`);
    await writeFile(output, "");
    await run("bash", ["-c", script], { env: { ...process.env, EVENT_NAME: event, GITHUB_OUTPUT: output, ...env } });
    assert.equal(await readFile(output, "utf8"), `version=${want}\n`);
  }
  await assert.rejects(run("bash", ["-c", script], { env: { ...process.env, EVENT_NAME: "workflow_dispatch", INPUT_VERSION: "main", GITHUB_OUTPUT: join(dir, "bad") } }));
  const publishIf = text.split("\n").find((line) => /^ {4}if: /.test(line));
  assert.equal(publishIf, "    if: github.event_name == 'push' || (!inputs.dry_run && github.ref == format('refs/tags/v{0}', needs.bundle.outputs.version))");
});

test("a git that cannot list tracked files stops the build instead of shipping an empty bundle", needsGit, async () => {
  const { dir, bin } = await fakeFleetHealth();
  const stubs = join(dir, "stubs");
  await mkdir(stubs);
  const git = (await run("sh", ["-c", "command -v git"])).stdout.trim();
  await writeFile(join(stubs, "git"), `#!/bin/sh\ncase "$*" in *ls-files*) echo "fatal: detected dubious ownership" >&2; exit 128 ;; esac\nexec ${git} "$@"\n`, { mode: 0o755 });
  const out = join(dir, "out");
  await assert.rejects(
    run("bash", [SCRIPT, "--version", "1.2.3", "--out-dir", out, "--fleet-health-bin", bin], { env: { ...process.env, PATH: `${stubs}:${process.env.PATH}` } }),
    (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /^cannot list the tracked files in packages\/health; run this from a git checkout git can read$/m);
      return true;
    },
  );
  await assert.rejects(readFile(join(out, "SHA256SUMS")));
});

test("the pacman install message points at --telemetry-only, never at a full user-local install", async () => {
  const { stdout } = await run("bash", ["-c", 'source "$1"; post_install', "_", join(ARCH_DIR, "tracefleet-health-bin.install")]);
  const commands = stdout.split("\n").map((line) => line.trim()).filter((line) => line.includes("ops/install.sh"));
  assert.deepEqual(commands, ["curl -fsSL https://raw.githubusercontent.com/Trace-Fleet/tracefleet-health/main/ops/install.sh | bash -s -- --telemetry-only"]);
  const docs = await readFile(join(REPO, "docs/packaging-and-releases.md"), "utf8");
  const arch = docs.slice(docs.indexOf("## Arch package"), docs.indexOf("## The release workflow"));
  assert.match(arch, /bash -s -- --telemetry-only/);
  assert.doesNotMatch(arch, /run `ops\/install\.sh` from a clone or a bundle/);
});
