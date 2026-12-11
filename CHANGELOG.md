# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] — 2026-12-12

First release. Verified against `dsh-ops` 0.5.7 on
Linux arm64 (Android 13, Ubuntu 24.04 proot, aarch64).

### Added

- Seventeen declared-text patches in three groups:
  - `runtime` (2): declare `linux-arm64` in the native whitelist and the plugin
    manifest, so the plugin stops mounting degraded with no `ops_*` tools.
  - `install` (1): widen the profile-install architecture gate. Without it,
    `dsh-ops status` throws `unsupported host` on arm64 and the settings page
    fails to render entirely.
  - `ui` (14): report a POSIX host shell as *Host Bash* instead of
    *Git Bash (MSYS)*, across both locale tables and both copies of the browser
    bundle.
- `dsh-ops-arm64` CLI with `status`, `apply`, `revert`, and `list`.
- Atomic application: a single failed patch aborts the set and writes nothing.
- `--dry-run`, `--only`, and `--json` for scripted and gated use.
- Backup-before-write with offline `revert`.
- `scripts/build-worker.sh`: builds the Rust worker, **executes it** before
  installing, and stages it with upstream's own tooling.
- `scripts/make-fixtures.mjs`: regenerates pristine test fixtures from a real
  installation.
- 18 tests covering anchor uniqueness, idempotency, dry-run, revert fidelity,
  and fail-closed behaviour.

### Notes

- Upstream ships no `linux-arm64` runtime and no third branch in
  `bashEngine()`; both gaps are documented in [docs/UPSTREAM.md](docs/UPSTREAM.md)
  for reporting.
- Patches match exact text. A newer upstream release will likely change those
  texts, and `apply` will refuse rather than guess.

[1.0.0]: https://github.com/abaoxg/dsh-ops-arm64/releases/tag/v1.0.0
