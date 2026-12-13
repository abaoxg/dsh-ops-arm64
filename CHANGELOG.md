# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased] — 2026-12-14

### Added

- Real published npm-package text verification for `dsh-ops` 0.5.3, 0.5.4,
  0.5.5 and 0.5.7, run locally on Node v24.22.3/Linux arm64. Each passed all
  17 unique anchors, apply/reinspect, an idempotent second apply (17 skipped,
  zero writes), and 34 missing/duplicate-anchor refusal probes with unchanged
  target hashes. The verifier works on temporary copies and preserves the
  pristine source trees; [compatibility evidence](docs/COMPATIBILITY.md)
  records the scope and manifest hashes.
- Worker build options `--package`, `--build-dir`, `--jobs` (default 2) and
  `--timeout-ms` (default 15000). Builds retain existing directories, use
  isolated source snapshots and version/source-digest/target cache namespaces.
- Bounded one-shot worker smoke checks validate exact grep paths, line numbers,
  text and completion fields, kill stalled workers, and reject oversized or
  malformed output. Staged workers are checked against version/target
  provenance and binary hashes. The 0.5.7 arm64 worker was separately built
  and passed the grep smoke test.
- A separate, version-bounded Host migration entry for `dsh-ops` 0.5.7 × DSH
  0.3.0-rc.1; other upstream/Host versions are refused. A root-shared registry
  avoids cross-mode name conflicts, selects the live Agent's runtime and rejects
  inactive, ambiguous or forged calls. Official exec-host-derived definition
  origins are accepted only for the exact current offer and a unique live Agent;
  migration apply updates the copied `modern-consumer.js`. Real Cordis and arm64
  worker read/write tests cover authority, dependency reload and teardown. The
  installed profile's disable/enable cycle returned `application: applied` for
  both changes; a live session passed create/CAS edit/readback/CAS remove. Browser
  settings rendering, light/dark appearance and live client registration remain
  unverified. Android proot reported a SELinux metadata-restoration warning on edit.
- Bilingual capability-gated read-only settings and diagnostics in both source
  modules and the shipped client bundle; unsupported shell/discovery/result/
  hiding controls are withheld in modern mode.
- Independent scoped bundle preparation, archive/resource/runtime checks and an
  unpublished market draft; public npm release still requires authentication and
  completed host acceptance. See [market preparation](docs/MARKET.md).

### Fixed

- Restrict the 17-patch engine to `linux-arm64`; reject unsupported targets
  before package access.
- Return nonzero `status` for missing files as well as pending/stale/conflicting
  patches. Reject empty/unknown `--only` selections and unsupported option
  combinations before package access; selected applies back up only their files.
- Validate backup manifests against package version, target and file hashes.
  Cross-version reuse/revert, changed files, corrupt backups and legacy backups
  without manifests are refused rather than silently adopted.
- Roll back completed and partially attempted writes on ordinary synchronous
  I/O failures, including revert; report rollback failures explicitly. This
  provides neither crash safety nor isolation from concurrent package updates.
- Correct the documented order: apply the arm64 patch before building/staging,
  because upstream staging also checks the platform whitelist.

### Documentation

- Prepare workspace package copies and install the resulting bundle through
  `plugin_manager`, leaving registry-installed files unchanged. The CLI package
  alone is not a DSH bundle. Market publication requires an actual public npm
  bundle; npm publication is pending and the current npm session is not logged in.
- Replace fixed test-count badges/output with generic test instructions and
  separate text-patch, worker and Host verification claims.
- Record the 2026-12-14 full-suite result with
  `OPS_CLIENT_SMOKE_ROOT=/root/workspace/dsh-ops-compat npm test`: 65 tests passed,
  zero failures and zero skips. Without that environment variable, the optional
  client smoke is skipped (64 passed, one skipped).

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
- Preflight application: a failed patch aborts the set before source writes.
- `--dry-run`, `--only`, and `--json` for scripted and gated use.
- Backup-before-write with offline `revert`.
- `scripts/build-worker.sh`: builds the Rust worker, **executes it** before
  installing, and stages it with upstream's own tooling.
- `scripts/make-fixtures.mjs`: regenerates pristine test fixtures from a real
  installation.
- Tests covering anchor uniqueness, idempotency, dry-run, revert fidelity,
  and fail-closed behaviour.

### Notes

- Upstream ships no `linux-arm64` runtime and no third branch in
  `bashEngine()`; both gaps are documented in [docs/UPSTREAM.md](docs/UPSTREAM.md)
  for reporting.
- Patches match exact text. A newer upstream release will likely change those
  texts, and `apply` will refuse rather than guess.

[Unreleased]: https://github.com/abaoxg/dsh-ops-arm64/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/abaoxg/dsh-ops-arm64/releases/tag/v1.0.0
