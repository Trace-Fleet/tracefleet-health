# Release bundle and Arch package

- `packaging/build-release-bundle.sh` writes `dist/tracefleet-health-<v>-linux-<arch>.tar.gz` and `dist/SHA256SUMS`. Git ignores `dist`. Builds are byte-identical per commit: `--sort=name`, owner `0:0`, `--mtime=@SOURCE_DATE_EPOCH` (default: commit time), `--mode=u=rwX,go=rX`, `gzip -n`.
- The collector is shipped as `lib/node_modules/@tracefleet-health/collector/` so Node resolves the workspace import without `pnpm install`. A bundle has no symlinks, which keeps the installer's archive rule simple: plain files and folders only.
- `ops/install.sh` treats its own folder as a bundle when `manifest.json` is there, as a clone otherwise, and as no tree when piped from `curl` (`BASH_SOURCE` is empty). With no tree it defaults to `--from-release latest`.
- `--bundle` and `--from-release` verify the SHA-256 and check the archive with Python `tarfile`, extract it to `$WORK`, then run the bundle's own `ops/install.sh`. That copy installs itself to `~/.local/share/tracefleet-health` and points the launcher, the unit, and the plugin link there. The launcher uses `mise exec node@<manifest.node>`, so no `mise.toml` trust prompt appears.
- GitHub's `/releases/latest` redirects to `/releases` (not `/releases/tag/v…`) while no release exists. The installer reads that as "no published release".
- `release.yml` builds in an `archlinux:base-devel` container (digest-pinned) on `ubuntu-latest`. Ubuntu 24.04 has Qt 6.4 and fails at `QFont` feature tags (`tnum`, Qt 6.7+) in `fleet-health_tests.cpp`, seen in a local `ubuntu:24.04` build on 2026-12-22. In the container, run `git config --global --add safe.directory "$GITHUB_WORKSPACE"` before the bundle script calls `git ls-files`.
- `setup-node` v7 turns on the pnpm cache by itself when `package.json` has `packageManager`. zizmor flags that as cache poisoning in a tag-triggered workflow. If `release.yml` ever adds `setup-node`, set `package-manager-cache: false`.
- Arch `nodejs` was 26.13.1 on 2026-12-22, so the PKGBUILD depends on `nodejs>=26`, not the 26.15.0 dev pin. The app links `qt6-base` and `qt6-declarative` libraries only.
- The PKGBUILD sources the release `SHA256SUMS` and marks the tarball `noextract`. `prepare()` verifies the tarball and only then runs `bsdtar -x`. Its `sha256sums` are `SKIP`, because no release exists to pin.
- The tests in `packaging/build-release-bundle.test.js` run `makepkg` for real when it is installed. They skip it on Ubuntu CI.
- Docs: `docs/packaging-and-releases.md`. Related: [[codebase/omarchy-plugin]], [[codebase/ci]].
