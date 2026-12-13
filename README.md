<div align="center">

# dsh-ops-arm64

**Patch [dsh-ops](https://github.com/T-Auto/dsh-ops) for Linux arm64 and build its native worker.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%5E22.19%20%7C%7C%20%3E%3D24-339933.svg)](https://nodejs.org)
[![Tests](https://img.shields.io/badge/tests-node%20--test-brightgreen.svg)](test/)
[![Upstream](https://img.shields.io/badge/upstream-dsh--ops%200.5.7-lightgrey.svg)](https://github.com/T-Auto/dsh-ops)

[English](README.md) · [简体中文](README.zh-CN.md)

</div>

---

## The problem

`dsh-ops` ships prebuilt native workers for four platforms:

```
win32-x64    linux-x64    darwin-arm64    darwin-x64
```

Linux arm64 is not among them. On a compatible DSH host the plugin loads, reads its
configuration, and then quietly degrades: `resolveWorker()` throws
`RUNTIME_UNAVAILABLE` before it ever looks for a binary, so **none of the
`ops_*` tools are registered** — while the prompt sections the plugin injects
are still there, consuming context for tools that do not exist.

The setting page has a second, independent failure mode. `dsh-ops` carries a
separate architecture gate for its `install`/`status` commands, and that one
lists Linux as `x64` only. On arm64 `status` throws `unsupported host`, and the
settings page — which reads that report — fails to render at all. The plugin
still works; the page just disappears.

This project fixes both, plus the Windows-only label that misreports a POSIX
system shell as "Git Bash (MSYS)".

## What it does

Seventeen small, declared-text patches against a `dsh-ops` package copy,
in three groups:

| Group | Count | What it changes |
|---|---:|---|
| `runtime` | 2 | Declare `linux-arm64` in the native whitelist and the plugin manifest |
| `install` | 1 | Widen the profile-install architecture gate to include arm64 |
| `ui` | 14 | Report a POSIX host shell as *Host Bash* instead of *Git Bash (MSYS)* |

Every patch is data, not code — file, exact matcher, replacement, marker — so
the whole set can be listed, dry-run, verified, and reverted. A matcher that no
longer matches, matches twice, or conflicts with an existing replacement aborts
the selected set before source writes. **Only `linux-arm64` is supported**;
`--target` does not enable other platforms.

Ordinary synchronous I/O failures trigger rollback of attempted writes,
including the file whose write failed. Rollback failures name the affected
files. This does not provide crash safety or isolation from concurrent package
updates.

## Quick start

Work on an extracted upstream package in your workspace. Keep the registry
installation unchanged; install the prepared bundle through DSH's
`plugin_manager` after checking its host compatibility. Run the following
from this repository, with `OPS_PACKAGE` pointing to that copy:

```bash
OPS_PACKAGE="$PWD/work/dsh-ops/package"

# 1. Apply first: upstream's staging command also checks its platform whitelist.
node src/cli.mjs apply --root "$OPS_PACKAGE"
node src/cli.mjs status --root "$OPS_PACKAGE"

# 2. Build, smoke-test and stage the worker into the same copy.
bash scripts/build-worker.sh --package "$OPS_PACKAGE" \
  --build-dir "${XDG_CACHE_HOME:-$HOME/.cache}/dsh-ops-arm64/build" \
  --jobs 2 --timeout-ms 15000
```

See [the build guide](docs/BUILDING.md) for package acquisition and verification.
`status` reporting all 17 patches applied confirms text state only. It does
not prove that the bundle loads or its tools work on the selected DSH release.

For **`dsh-ops` 0.5.7 × DSH 0.3.0-rc.1 only**, a separate migration entry is
available: `node src/host-compat.mjs "$OPS_PACKAGE" 0.3.0-rc.1` previews changes;
adding `--apply` writes them to the copy. Other upstream/host versions are
rejected. Isolated real Cordis tests pass with two modes, 15 unique file tools
and actual arm64 worker reads/writes. On 2026-12-14, the installed Web profile's
disable/enable cycle returned `application: applied` for both changes, and the
running session passed file creation, CAS editing, readback and CAS removal.
Android proot reported a SELinux metadata-restoration warning during editing;
browser settings rendering, light/dark appearance and live client registration
remain unverified. See [host evidence](docs/HOST-COMPATIBILITY.md).

Once the exact host/package pair is ready, use `plugin_manager` to list bundles
and `install_bundle` with the absolute workspace package path as `target`.
Inspect its returned application state and verify tool calls and the settings
page. Installing this repository's CLI is not installing a DSH bundle. Market
submission requires an actual publicly available npm bundle, including the
runtime and bundle manifest; npm publication remains pending (the current npm
session is not logged in).

## Commands

```
dsh-ops-arm64 <command> [options]

  status     Report which patches are applied, pending, or stale.  (default)
  apply      Back up the originals, then apply every pending patch.
  revert     Restore the files saved by the last apply.
  list       Print the full patch set with titles and reasons.

Options
  --profile <name>   Resolve the package via $DSH_HOME/profiles/<name>.
  --root <dir>       Point at a package directory (or a profile directory).
  --target <t>       Override the detected target, e.g. linux-arm64.
  --dry-run          With apply: report what would change, write nothing.
  --only <ids>       Known patch ids for apply, status or list (not revert).
  --json             Machine-readable output on stdout.
```

### Exit codes

| Code | Meaning |
|---:|---|
| 0 | Success, or every patch applied |
| 1 | `status` found pending, stale, conflicting, or missing-file patches |
| 2 | Usage error |
| 3 | Unsupported target, package not found, failed apply preflight, or unsafe backup |
| 4 | Other internal/I/O error, including a reported rollback failure |

`--only` must contain at least one known patch ID; empty or unknown selections
exit 2 before package access. `--dry-run` is valid only with `apply` and creates
no backups. Backups under `.dsh-ops-arm64/linux-arm64/` contain a manifest
binding the package version, target and file hashes. Reuse/revert refuses
cross-version backups, modified files and corrupt copies. Old backups without
a manifest are not automatically adopted; preserve them separately and start
with a pristine package copy rather than using them to overwrite an upgrade.

## How the patches are verified

Upstream source is not vendored here. Instead, `test/fixtures/pristine.mjs`
holds the exact upstream fragments each patch matches — generated from a real
installation by `scripts/make-fixtures.mjs`. The test suite then proves, without
needing the plugin installed:

- every matcher matches its pristine fragment exactly once;
- `apply` → `status` reports every patch as applied;
- `apply` is idempotent;
- `--dry-run` writes nothing;
- backup → revert restores byte-identical originals;
- stale or duplicated anchors, and a replacement coexisting with its own
  unpatched anchor, abort the selected set;
- missing files produce an unhealthy, nonzero `status`;
- invalid selections, backup version/hash checks and ordinary I/O rollback
  behave as described above;
- worker smoke checks reject malformed results, hangs and oversized output,
  and staging verifies provenance and binary hashes.

```bash
npm test
```

The real npm packages were also checked on 2026-12-14 with Node v24.22.3 on
Linux arm64. Each row passed all 17 anchors, apply/reinspect, a second apply
with 17 skipped and zero writes, and 17 missing-anchor plus 17 duplicate-anchor
refusal probes; pristine source hashes were preserved:

| npm release | Text patch cycle | Refusal probes |
|---|---|---|
| 0.5.3 | passed | passed |
| 0.5.4 | passed | passed |
| 0.5.5 | passed | passed |
| 0.5.7 | passed | passed |

See [the compatibility evidence](docs/COMPATIBILITY.md) for hashes and
reproduction with `scripts/verify-releases.mjs`. These are text checks, not
Host or worker validation for all four releases. The 0.5.7 arm64 worker was
separately built and passed a grep protocol smoke test. Run `npm test` and
the real-release verifier when updating upstream support.

## Why not patch upstream instead?

Both root causes are genuine upstream gaps, and both are worth reporting:

1. **No `linux-arm64` native build.** The Rust core is platform-neutral — it
   builds on the tested arm64 host — so a release artifact is
   the real fix.
2. **POSIX shells labelled MSYS.** `bashEngine()` has two branches and no third
   for a host-distribution shell, so every non-Windows deployment sees a
   Windows-only label.

Until those land, preparing a workspace package copy is the pragmatic answer. This
repository keeps that patch set small, declarative, testable, and reversible.

## Compatibility

| | |
|---|---|
| Text patch matrix | `dsh-ops` 0.5.3, 0.5.4, 0.5.5, 0.5.7 |
| Patch target | `linux-arm64` only |
| Host migration entry | 0.5.7 × DSH 0.3.0-rc.1 only; isolated worker I/O and live file cycle passed; browser acceptance pending |
| Node | `^22.19` or `>=24` |
| Rust (to build the worker) | 1.88+ (edition 2024) |
| Verified on | Xiaomi 22127RK46C · Android 13 · Ubuntu 24.04 proot · aarch64 |

Patches are matched as exact text. A newer upstream release will likely change
those texts, and `apply` will refuse rather than guess. That is intentional.

## Documentation

| Document | Contents |
|---|---|
| [docs/PATCHES.md](docs/PATCHES.md) | Every patch, what it changes, and why |
| [docs/BUILDING.md](docs/BUILDING.md) | Building the arm64 worker from upstream source |
| [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) | Real npm text-patch matrix and its validation boundaries |
| [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) | Symptoms, causes, and checks |
| [docs/UPSTREAM.md](docs/UPSTREAM.md) | Attribution and the two upstream issues |

## Contributing

Issues and pull requests are welcome. Before opening a PR:

```bash
npm test
```

If you are adding a patch, add its test alongside it. See
[CONTRIBUTING.md](CONTRIBUTING.md).

## License and attribution

MIT — see [LICENSE](LICENSE).

This project is **not affiliated with, endorsed by, or sponsored by** the
`dsh-ops` maintainers or DeepSeek. It patches a local package copy; it does not
redistribute upstream source. See [NOTICE](NOTICE) for full attribution.

Upstream: [T-Auto/dsh-ops](https://github.com/T-Auto/dsh-ops) · MIT ·
Copyright © 2026 T-Auto and the dsh-ops contributors.
