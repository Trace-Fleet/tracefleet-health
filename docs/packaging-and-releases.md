# Packaging and releases

tracefleet-health ships as a prebuilt Linux release bundle: one tarball with the Fleet Health app, the collector and CLI, and everything the installer needs. This page explains how to install a bundle, how to build the Arch package, and how a release is made.

No release tag has been cut yet. Until the first `v*` tag is published, `--from-release` and the one-line install report that no release exists, and you install from a clone instead.

## Install with one command

On an Omarchy desktop, run:

```sh
curl -fsSL https://raw.githubusercontent.com/Trace-Fleet/tracefleet-health/main/ops/install.sh | bash
```

With no clone around it, `ops/install.sh` downloads the latest release bundle and its `SHA256SUMS` from GitHub Releases, checks the SHA-256, and installs. Add options after `bash -s --`:

```sh
curl -fsSL https://raw.githubusercontent.com/Trace-Fleet/tracefleet-health/main/ops/install.sh | bash -s -- --dry-run
curl -fsSL https://raw.githubusercontent.com/Trace-Fleet/tracefleet-health/main/ops/install.sh | bash -s -- --from-release 0.1.0
```

To read the script before you run it, download it first:

```sh
curl -fsSLO https://raw.githubusercontent.com/Trace-Fleet/tracefleet-health/main/ops/install.sh
less install.sh
bash install.sh --dry-run
```

You still need [mise](https://mise.jdx.dev/), `jq`, `curl`, and Python 3.11 or later. The installed command runs on the Node version named in the bundle's `manifest.json`, through `mise exec node@<version>`. A bundle install needs no `cmake`, Qt build tools, or `pnpm`.

### Install a bundle you already have

```sh
./ops/install.sh --bundle tracefleet-health-0.1.0-linux-x86_64.tar.gz --checksums SHA256SUMS
```

Without `--checksums`, the installer looks for `SHA256SUMS` next to the tarball. Both `--bundle` and `--from-release` take `--dry-run`.

### What the installer checks before it writes anything

1. `SHA256SUMS` has exactly one line for the tarball's file name.
2. The tarball's SHA-256 matches that line. On a mismatch the installer prints `SHA-256 mismatch for <file>: expected <hash>, got <hash>; nothing was installed` and stops.
3. Every archive entry is a plain file or folder inside `tracefleet-health-<version>-linux-<arch>/`. An absolute path, a `..` part, a symlink, a hard link, or a device stops the install with `refusing unsafe archive entry`.
4. The bundle has a `manifest.json` named `tracefleet-health` and its own `ops/install.sh`.
5. The machine name in the file name and the `arch` in `manifest.json` both match `uname -m`. A bundle for another machine stops with `is built for <arch>, not this <machine> machine`.

Before it replaces an installed bundle, the bundle's installer also checks that `mise exec node@<version> -- node --version` works for the Node version in `manifest.json`. mise downloads that Node if it is missing, and its progress shows. If mise cannot run it, the installer stops with `mise cannot run node@<version>` and leaves the installed version as it was.

The bundle is unpacked into a temporary folder that is deleted when the installer exits. Then the bundle's own `ops/install.sh` runs, so the installer always matches the bundle.

`SHA256SUMS` comes from the same GitHub Release as the tarball. The check catches a broken or changed download. It does not prove who built the release.

### Where a bundle install puts files

A bundle install makes the same changes as a clone install, listed in [Getting started](getting-started.md#what-the-installer-changes), with these differences:

| Path | Change |
| --- | --- |
| `~/.local/share/tracefleet-health/` | A copy of the bundle. The command, the service, and the bar widget run from here, so you can delete the tarball. |
| `~/.local/bin/tracefleet-health` | Runs `mise exec node@<version> -- node ~/.local/share/tracefleet-health/lib/packages/health/src/main.js`. |
| `~/.config/systemd/user/tracefleet-health-collector.service` | Starts the collector from `~/.local/share/tracefleet-health/lib/`. |
| `~/.config/omarchy/plugins/tracefleet.health` | Links to `~/.local/share/tracefleet-health/share/omarchy-plugin/tracefleet.health`. |
| `~/.local/bin/fleet-health` | The prebuilt Fleet Health app from the bundle. Nothing is compiled. |

Installing a newer bundle replaces `~/.local/share/tracefleet-health/`. Restart the shell with `omarchy-restart-shell` after an upgrade, because the shell does not see changes behind the plugin link.

### A clone install still works

Run `./ops/install.sh` from a clone to install from source, as before. The installer treats a folder with `packages/health/src/main.js` as a clone: it builds the Fleet Health app with `cmake` and points the command, the service, and the bar widget at the clone.

### Uninstall

Run the uninstall from a clone, from the installed bundle, or through `curl`:

```sh
~/.local/share/tracefleet-health/ops/install.sh --uninstall
curl -fsSL https://raw.githubusercontent.com/Trace-Fleet/tracefleet-health/main/ops/install.sh | bash -s -- --uninstall
```

The uninstall removes everything in [Getting started](getting-started.md#remove-it) and also `~/.local/share/tracefleet-health/`. The installer treats that folder as its own only when the folder is a real directory, and its `manifest.json` is a regular file, not a symlink, with `"name": "tracefleet-health"`. Any other folder at that path may hold someone else's files. For such a folder, an install stops before it writes anything, and an uninstall reports `skipped` and leaves the folder alone. A new bundle is copied into a fresh `tracefleet-health.new.XXXXXX` folder first, so an existing `tracefleet-health.new` is never touched. Add `--dry-run` to see each `would remove` line first.

## The bundle

`packaging/build-release-bundle.sh` builds `dist/tracefleet-health-<version>-linux-<arch>.tar.gz` and `dist/SHA256SUMS`. Git ignores `dist/`.

```sh
packaging/build-release-bundle.sh --version 0.1.0
packaging/build-release-bundle.sh --version 0.1.0 --skip-qt-build
packaging/build-release-bundle.sh --version 0.1.0 --fleet-health-bin /path/to/fleet-health --out-dir /tmp/out
```

| Option | Meaning |
| --- | --- |
| `--version <X.Y.Z>` | Required. A leading `v` is dropped. |
| `--arch <arch>` | The machine name in the file name. Default: `uname -m`. |
| `--out-dir <dir>` | Default: `dist/`. |
| `--fleet-health-bin <path>` | Use this binary instead of building one. The tests use a stub here. |
| `--skip-qt-build` | Use the binary already in `apps/fleet-health/build/` (or `$FLEET_HEALTH_BUILD_DIR`). Stops with `missing fleet-health binary` if there is none. |

Without either binary option, the script runs `apps/fleet-health/bin/build` first.

The bundle has this layout:

```text
tracefleet-health-<version>-linux-<arch>/
  manifest.json                     name, version, arch, node, commit, sourceDateEpoch
  LICENSE
  bin/fleet-health                  the Qt app
  lib/packages/health/              the tracefleet-health CLI
  lib/node_modules/@tracefleet-health/collector/
  ops/install.sh
  share/applications/fleet-health.desktop
  share/icons/hicolor/scalable/apps/fleet-health.svg
  share/licenses/fleet-health/LICENSE
  share/omarchy-plugin/tracefleet.health/
  share/systemd/user/tracefleet-health-collector.service
```

The collector sits in `lib/node_modules/` so that Node finds `@tracefleet-health/collector` without `pnpm install`. Only files that Git tracks are copied, and tests are left out.

Two builds of one commit give the same bytes. The script sorts entries by name, sets every owner to `0:0`, dates every entry at `SOURCE_DATE_EPOCH` (by default the commit time), sets modes to `755` or `644`, and runs `gzip -n`.

## Arch package

`packaging/arch/PKGBUILD` builds `tracefleet-health-bin` from a release tarball. It installs:

| Path | Content |
| --- | --- |
| `/usr/bin/fleet-health` | The Qt app. |
| `/usr/bin/tracefleet-health` | Runs `/usr/bin/node /usr/lib/tracefleet-health/packages/health/src/main.js`. |
| `/usr/lib/tracefleet-health/` | The CLI and collector. |
| `/usr/lib/systemd/user/tracefleet-health-collector.service` | The collector user service. |
| `/usr/share/applications/fleet-health.desktop` | The launcher entry. |
| `/usr/share/icons/hicolor/scalable/apps/fleet-health.svg` | The icon. |
| `/usr/share/tracefleet-health/omarchy-plugin/tracefleet.health/` | The bar widget. |
| `/usr/share/licenses/tracefleet-health-bin/` | `LICENSE` and `LICENSE.fleet-health`. |

The package depends on `nodejs>=26.15.0` (the `engines` minimum in `package.json`, because the launcher and the unit run `/usr/bin/node`), `qt6-base`, `qt6-declarative`, and `qt6-svg`. The app loads its window icon and the provider icons from SVG files, and Qt needs the `qt6-svg` plugins to read them. No release exists yet, so makepkg cannot download a source. To build from a bundle you made yourself, put the bundle and its checksums next to the `PKGBUILD`:

```sh
cp packaging/arch/PKGBUILD packaging/arch/tracefleet-health-bin.install /tmp/pkg/
cp dist/tracefleet-health-0.1.0-linux-x86_64.tar.gz /tmp/pkg/
cp dist/SHA256SUMS /tmp/pkg/SHA256SUMS-0.1.0
cd /tmp/pkg && makepkg -si
```

The `sha256sums` entries are `SKIP` because no release exists to pin. Before you publish the package to the AUR, run `updpkgsums` so that makepkg pins the real hashes. `makepkg` does not unpack the tarball by itself. `prepare()` first checks it against the release's `SHA256SUMS`, and then unpacks it. A mismatch stops the build.

The package is system-wide, so it does not change any per-user setting. After install, pacman prints the commands to enable the collector and put the widget on the bar. After an upgrade, it prints `systemctl --user daemon-reload` and `systemctl --user try-restart tracefleet-health-collector.service`, because a running collector keeps the old code until it restarts.

Do not run the full `ops/install.sh` on a machine with the package. It would install a second copy of the command, the service, the app, and the widget under your home folder. That copy would hide the files from pacman, and pacman upgrades would not reach it. To point your agents at the collector, run the installer with `--telemetry-only` instead:

```sh
curl -fsSL https://raw.githubusercontent.com/Trace-Fleet/tracefleet-health/main/ops/install.sh | bash -s -- --telemetry-only
```

`--telemetry-only` changes only the agent files listed in [Getting started](getting-started.md#what-the-installer-changes): `~/.claude/settings.json`, `~/.grok/config.toml`, `~/.codex/config.toml`, `~/.gemini/settings.json`, and `~/.config/uwsm/env.d/50-tracefleet-health`. It writes no command, unit, app, or plugin link, it needs no clone or bundle, and it does not download a release. Add `--dry-run` to preview it. To remove those settings again, run it with `--uninstall --telemetry-only`.

After you edit `PKGBUILD`, regenerate `.SRCINFO`:

```sh
cd packaging/arch && makepkg --printsrcinfo > .SRCINFO
```

A test fails when `.SRCINFO` and `makepkg --printsrcinfo` differ.

## The release workflow

`.github/workflows/release.yml` runs on a pushed `v*` tag and on a manual run.

1. The `bundle` job runs on `ubuntu-latest` inside an `archlinux:base-devel` container pinned by digest. It installs Qt 6, CMake, Ninja, and Node with `pacman`, checks out the code, and runs `packaging/build-release-bundle.sh`. The app is built on Arch so that it links the same Qt that Omarchy and the Arch package use. Ubuntu 24.04 has Qt 6.4, which cannot build the app.
2. The same job checks `SHA256SUMS`, checks the manifest version, checks that the app finds every library it needs, and runs `tracefleet-health status` from the unpacked bundle.
3. The `publish` job downloads the tarball and `SHA256SUMS`, checks them again, and runs `gh release create v<version> --verify-tag`. This job alone has `contents: write`.

A manual run asks for `version` and `dry_run`. `dry_run` is on by default, and a dry run stops after the `bundle` job, with the files kept as a workflow artifact for 7 days. A manual run publishes only when `dry_run` is off and the run was started on the tag `v<version>` itself, so the assets always match the tag. `--verify-tag` also makes `gh` fail if that tag does not exist, so a manual run never creates a tag.

To cut a release, push a tag such as `v0.1.0` from `main`. Nobody has done that yet.
