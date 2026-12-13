# Building the native worker

`dsh-ops` ships a Rust worker. This guide covers the tested Linux arm64
workflow, preparing a workspace package copy for later bundle installation.
The 17-patch engine supports only `linux-arm64`.

## Requirements

| | |
|---|---|
| Rust | 1.88 or newer (the crate uses edition 2024) |
| Node | `^22.19` or `>=24` |
| Tools | Bash, Cargo, Rust compiler; npm and tar to extract a release |
| Disk | Allow room for retained source snapshots and versioned Cargo caches |

If `cargo` is missing:

```bash
curl https://sh.rustup.rs -sSf | sh -s -- -y
export PATH="$HOME/.cargo/bin:$PATH"
```

The plugin's `native/` directory contains `Cargo.lock`. The script builds with
`--locked`; a cold build still needs access to its pinned dependencies.

## Build

Run from this repository. Create an extraction directory that does not yet
exist so an existing package is not overwritten:

```bash
mkdir -p work
OPS_WORK=$(mktemp -d "$PWD/work/dsh-ops-XXXXXXXX")
npm pack dsh-ops@0.5.7 --ignore-scripts \
  --pack-destination "$OPS_WORK"
tar -xzf "$OPS_WORK/dsh-ops-0.5.7.tgz" -C "$OPS_WORK"
OPS_PACKAGE="$OPS_WORK/package"

# Apply first, before compilation or staging.
node src/cli.mjs apply --root "$OPS_PACKAGE"
node src/cli.mjs status --root "$OPS_PACKAGE"

bash scripts/build-worker.sh --package "$OPS_PACKAGE" \
  --build-dir "${XDG_CACHE_HOME:-$HOME/.cache}/dsh-ops-arm64/build" \
  --jobs 2 --timeout-ms 15000
```

The script detects the POSIX host target and requires it to be declared by the
package's runtime whitelist before compiling. It then:

1. Copies the native source into a fresh `source-*` snapshot, excluding existing
   `target/` and `.git` directories. Source symlinks are refused.
2. Selects a Cargo cache namespace using package version, full source digest and
   target; identical input can reuse the cache. Existing build directories are
   retained.
3. Runs `cargo build --release --locked --jobs 2` by default.
4. Executes the binary with the worker's one-shot JSON request protocol,
   closes stdin, and validates two exact grep matches, their paths, line
   numbers and text, plus completion/no-failure/no-truncation fields.
5. Stages through upstream's `bin/native-runtime.mjs stage --platform`, runs
   its `check --platform`, and validates the staged file's executable bit,
   version, target and SHA-256 provenance against the just-built binary.
6. Runs the protocol smoke again on the staged runtime file.

Each smoke invocation defaults to a 15000 ms timeout and kills a stalled
worker with SIGKILL. Stdout is capped at 128 KiB and captured stderr at 4 KiB;
nonzero exits, malformed JSON and incorrect results fail the build flow.
`--timeout-ms` bounds each smoke invocation, not compilation or downloads.

| Option | Meaning |
|---|---|
| `--package DIR` | Explicit package copy containing `native/` |
| `--profile NAME` | Resolve via `$DSH_HOME/profiles/NAME/node_modules/dsh-ops`; default `web` |
| `--build-dir DIR` | Parent for retained snapshots and Cargo caches |
| `--jobs N` | Positive Cargo job count; default `2` |
| `--timeout-ms N` | Positive smoke timeout in milliseconds; default `15000` |

An explicit `--package` takes precedence over `--profile` and requires no
`DSH_HOME`. Keep routine preparation in the workspace instead of changing the
profile's registry-installed package. The script installs no toolchains and
does not delete existing build directories.

## Why the patches are still required

Apply must precede build/stage: both the runtime resolver and upstream staging
check the platform whitelist. The build script fails early when the package
does not declare the detected host. Both source patches and the staged arm64
worker are necessary, and Host API compatibility is a separate requirement.

## Cross-compiling from another machine

**Not covered by this workflow.** The script detects the current host, has no
cross-target option, and executes the resulting worker locally before and
after staging. Build on the target host so the protocol smoke checks exercise
the architecture that will run the worker.

If you must, build on the target while it is reachable over SSH, or copy the
whole `native/` tree over and build there.

## Cache management

The default parent is `${XDG_CACHE_HOME:-$HOME/.cache}/dsh-ops-arm64/build`.
Each version/source-digest/target namespace contains retained `source-*`
snapshots and a shared `target/` cache. The script prints the snapshot and
cache paths at completion. Versions and source changes get separate caches;
reruns preserve earlier directories. To reclaim space, review those printed
paths and remove only caches/snapshots that no running build needs. A later
build will recreate its cache.

## Verifying the result

```bash
# Text state (does not execute the worker)
node src/cli.mjs status --root "$OPS_PACKAGE"

# Recheck staged provenance and the actual worker protocol
node scripts/worker-smoke.mjs \
  --binary "$OPS_PACKAGE/runtime/linux-arm64/dsh-ops-worker" \
  --package "$OPS_PACKAGE" --target linux-arm64 --timeout-ms 15000

# Upstream's own runtime diagnostic
(cd "$OPS_PACKAGE" && node bin/dsh-ops.mjs ladder --json)
```

A healthy upstream runtime report shows a resolved worker path and
`"source": "packaged runtime"`. On 2026-12-14, the 0.5.7 arm64 worker was
built and passed the grep protocol smoke on the Android Ubuntu host. This
does not establish Bash execution, settings-page rendering, tool registration
or all plugin features on a newer DSH release.

## Host compatibility and installation

The [real npm matrix](COMPATIBILITY.md) covers exact-text patches in 0.5.3,
0.5.4, 0.5.5 and 0.5.7. Host compatibility is not established by that matrix.
For the exact **0.5.7 × DSH 0.3.0-rc.1** pair there is a separate migration
entry:

```bash
# Preview only; append --apply to write to the workspace copy.
node src/host-compat.mjs "$OPS_PACKAGE" 0.3.0-rc.1
```

Other upstream/Host versions are refused. Apply also updates the copied
`modern-consumer.js`. Isolated real Cordis/arm64 worker read/write tests pass.
On 2026-12-14, Runtime reported DSH `0.3.0-rc.1`; disabling and enabling the
installed Web profile plugin both returned `application: applied`, and the
running session passed create/CAS edit/readback/CAS remove. Editing reported
`security.selinux was not restored (Permission denied (os error 13))` in
`metadataWarnings` on Android proot. Browser settings rendering, light/dark
appearance and live client registration remain unverified. See
[host evidence](HOST-COMPATIBILITY.md) before release.
After the precise pair has been verified, use DSH's `plugin_manager` to list
bundles and `install_bundle` with the absolute workspace package path as
`target`. Follow the returned application/next-step state, then exercise tool
calls and inspect the settings page. Do not replace registry-installed files
with shell copy operations.

The `dsh-ops-arm64` npm CLI is a patch/build tool, not a DSH bundle. Market
submission needs a real publicly available npm bundle with its manifest,
runtime and packed assets. Publication remains pending; the current npm
session is not logged in.

## After an upstream upgrade

Prepare a fresh workspace copy of the new release, then re-run the text matrix
and inspect its Host requirements. Do not restore a previous release's backup
over the new package: backup manifests bind the package version and reject
cross-version reuse/revert. Legacy backups without manifests are also refused.

After setting `OPS_PACKAGE` to the fresh copy, run in this order:

```bash
node scripts/verify-releases.mjs --root "$OPS_PACKAGE" --json
node src/cli.mjs apply --root "$OPS_PACKAGE"
bash scripts/build-worker.sh --package "$OPS_PACKAGE" --jobs 2
```

Check `status`, the staged smoke and the exact Host/package pair before using
`plugin_manager` to install the prepared bundle. Patch writes can roll back
ordinary synchronous I/O failures; they are not crash-safe transactions and
must not race package updates.
