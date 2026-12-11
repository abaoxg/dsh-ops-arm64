<div align="center">

# dsh-ops-arm64

**Run [dsh-ops](https://github.com/T-Auto/dsh-ops) on Linux arm64 — and anywhere upstream ships no native runtime.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%5E22.19%20%7C%7C%20%3E%3D24-339933.svg)](https://nodejs.org)
[![Tests](https://img.shields.io/badge/tests-18%20passing-brightgreen.svg)](test/)
[![Upstream](https://img.shields.io/badge/upstream-dsh--ops%200.5.7-lightgrey.svg)](https://github.com/T-Auto/dsh-ops)

[English](README.md) · [简体中文](README.zh-CN.md)

</div>

---

## The problem

`dsh-ops` ships prebuilt native workers for four platforms:

```
win32-x64    linux-x64    darwin-arm64    darwin-x64
```

Linux arm64 is not among them. On such a host the plugin loads, reads its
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

Seventeen small, declared-text patches against an installed `dsh-ops` package,
in three groups:

| Group | Count | What it changes |
|---|---:|---|
| `runtime` | 2 | Declare `linux-arm64` in the native whitelist and the plugin manifest |
| `install` | 1 | Widen the profile-install architecture gate to include arm64 |
| `ui` | 14 | Report a POSIX host shell as *Host Bash* instead of *Git Bash (MSYS)* |

Every patch is data, not code — file, exact matcher, replacement, marker — so
the whole set can be listed, dry-run, verified, and reverted. A matcher that no
longer matches aborts the run and **nothing is written**.

## Quick start

```bash
# 1. Build the native worker for your host (see docs/BUILDING.md)
bash scripts/build-worker.sh

# 2. Apply the source patches
node src/cli.mjs apply --profile web

# 3. Restart DSH, then confirm
node src/cli.mjs status --profile web
```

Expected output:

```
  package  /root/.dsh/profiles/web/node_modules/dsh-ops
  target   linux-arm64

  [applied ] runtime-platforms        lib/execution/runtime.js
  [applied ] manifest-targets         dsh-plugin.json
  ...
  All 17 patches are applied.
```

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
  --only <ids>       Comma-separated patch ids to restrict the run.
  --json             Machine-readable output on stdout.
```

### Exit codes

| Code | Meaning |
|---:|---|
| 0 | Success, or every patch applied |
| 1 | Patches are pending (`status` only) |
| 2 | Usage error |
| 3 | Unsupported host, or the package was not found |
| 4 | Internal error while writing |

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
- a stale anchor aborts the set and leaves every file untouched.

```bash
npm test
# ℹ tests 18
# ℹ pass 18
# ℹ fail 0
```

Run `npm test` after bumping the supported upstream version. A failing fixture
is the early warning that an anchor moved.

## Why not patch upstream instead?

Both root causes are genuine upstream gaps, and both are worth reporting:

1. **No `linux-arm64` native build.** The Rust core is platform-neutral — it
   cross-compiles cleanly with no x86-specific code — so a release artifact is
   the real fix.
2. **POSIX shells labelled MSYS.** `bashEngine()` has two branches and no third
   for a host-distribution shell, so every non-Windows deployment sees a
   Windows-only label.

Until those land, patching an installed copy is the pragmatic answer. This
repository keeps that patch set small, declarative, testable, and reversible.

## Compatibility

| | |
|---|---|
| Upstream | `dsh-ops` 0.5.7 |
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
`dsh-ops` maintainers or DeepSeek. It patches an installed copy; it does not
redistribute upstream source. See [NOTICE](NOTICE) for full attribution.

Upstream: [T-Auto/dsh-ops](https://github.com/T-Auto/dsh-ops) · MIT ·
Copyright © 2026 T-Auto and the dsh-ops contributors.
