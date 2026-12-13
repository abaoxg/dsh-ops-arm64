# Upstream release compatibility

The 17 exact-text patches were verified against the published `dsh-ops`
0.5.3, 0.5.4, 0.5.5 and 0.5.7 npm packages on 2026-12-14. Each package passed
the complete patch cycle and refusal checks below. This establishes patch
applicability; it does not establish that the plugin loads in every DSH host.

## Observed matrix

Local verification used Node **v24.22.3**, Linux arm64 in the Android Ubuntu
environment. Packages were acquired with `npm pack --ignore-scripts --silent`
and extracted with `tar`; package installation scripts were not executed.

| npm release | Initial unique anchors | Apply / reinspect | Second apply | Missing-anchor refusal | Duplicate-anchor refusal | Pristine tree preserved |
| --- | --- | --- | --- | --- | --- | --- |
| 0.5.3 | 17/17 | 17 applied | 17 skipped, 0 writes | 17/17 | 17/17 | yes |
| 0.5.4 | 17/17 | 17 applied | 17 skipped, 0 writes | 17/17 | 17/17 | yes |
| 0.5.5 | 17/17 | 17 applied | 17 skipped, 0 writes | 17/17 | 17/17 | yes |
| 0.5.7 | 17/17 | 17 applied | 17 skipped, 0 writes | 17/17 | 17/17 | yes |

Every patch ID listed below passed in every release in the table, including
both independent negative probes. For a missing anchor, inspection reported
`stale`; for a duplicated anchor, it reported `conflict`. In both cases the
engine refused the complete batch, reported zero applied patches and zero
writes, and all patch-target files retained their pre-attempt SHA-256 hashes.

| Patch ID | Package-relative file |
| --- | --- |
| `runtime-platforms` | `lib/execution/runtime.js` |
| `manifest-targets` | `dsh-plugin.json` |
| `install-arch-gate` | `lib/profile-install.js` |
| `engine-host-branch` | `lib/shells/manager.js` |
| `engine-selection-branch` | `lib/shells/manager.js` |
| `client-label-branch` | `lib/client/detail.js` |
| `client-summary-branch` | `lib/client/detail.js` |
| `bundle-label-branch` | `lib/client.js` |
| `bundle-summary-branch` | `lib/client.js` |
| `locale-engine-en` | `lib/client/locales.js` |
| `locale-engine-zh` | `lib/client/locales.js` |
| `locale-summary-en` | `lib/client/locales.js` |
| `locale-summary-zh` | `lib/client/locales.js` |
| `bundle-strings-en` | `lib/client.js` |
| `bundle-strings-zh` | `lib/client.js` |
| `bundle-summary-en` | `lib/client.js` |
| `bundle-summary-zh` | `lib/client.js` |

The pristine `dsh-plugin.json` SHA-256 values identify the manifests observed
in this run. They are hashes of the exact extracted bytes, not npm tarball
integrity values or proof of publisher identity.

| Release | Manifest SHA-256 |
| --- | --- |
| 0.5.3 | `bbf8f6a50cbf03e9a9d0f3f02ff35e14af25db670d84ee3213fc864b879fddcb` |
| 0.5.4 | `acdc1461da744b076d102961effec1eb205aad9180b02a6a35d435a0b3f5ee46` |
| 0.5.5 | `83b6b980f2b08b6dcde93734b657dc33d948b0dd0f217d921cd3437fa5adae4f` |
| 0.5.7 | `bf5c232ca19da335147fd11c3ca0c7a3760ac17fc97b54fe92bbbcb2514fffdc` |

## Reproduce

Download an upstream release into an empty directory:

```sh
mkdir -p /tmp/dsh-ops-release
npm pack dsh-ops@0.5.7 --ignore-scripts --silent \
  --pack-destination /tmp/dsh-ops-release
tar -xzf /tmp/dsh-ops-release/dsh-ops-0.5.7.tgz \
  -C /tmp/dsh-ops-release
node scripts/verify-releases.mjs \
  --root /tmp/dsh-ops-release/package --json
```

Multiple `--root` flags and positional roots are accepted. An extraction
directory containing `package/`, or a parent containing directories such as
`0.5.3/package/` and `0.5.7/package/`, is also accepted:

```sh
node scripts/verify-releases.mjs --root /releases/0.5.3/package \
  --root /releases/0.5.7/package --json
node scripts/verify-releases.mjs /releases --json
```

The script reads the version from both real package manifests and requires
them to agree. It records SHA-256 for both manifests, copies each complete
package to a newly created temporary directory, then runs the actual
`inspectPatches` → `applyPatches` → `inspectPatches` functions. It checks a
second apply for both its return values and unchanged target-file bytes.
For each individual anchor it resets the temporary target files to pristine
bytes, removes or duplicates that anchor, and attempts the full batch again.
It hashes the source tree before and after the run and removes the temporary
directory in `finally`, including on verification failures. No upstream code
or native worker is imported or executed. The script exits 0 for success,
1 for a failed verification and 2 for invalid arguments or root discovery.

The JSON report includes each patch's initial state, occurrence count, final
state and refusal results. The verifier tests also check upstream drift,
source preservation, cleanup and CLI exit codes with synthetic fixtures;
those tests are separate from the real-release evidence above.

CI adds eight real npm-package combinations: four pinned upstream versions
on Node 22 and Node 24. Each job uploads its JSON report, including on a
verification failure. These jobs validate the patch engine on Ubuntu x64;
they do not run an arm64 worker. The initial local result above covers Node
24 only; Node 22 and hosted CI results must be read from their actual job runs.

## Host and runtime boundaries

- **DSH 0.3.0-rc.1 migration remains in progress.** This matrix does not claim
  successful plugin loading, contract registration, settings UI or tool calls
  on that release. The downloaded packages' declared `engines.dsh` ranges
  cover `>=0.2.2-rc.1 <0.2.3-0`; 0.5.7 additionally permits `0.2.3-alpha.2`.
  None declares support for DSH 0.3.0-rc.1. Matching text anchors does not
  remove that version gate or demonstrate API compatibility.
- No installation, native-worker build, protocol smoke test, Bash execution,
  profile reload or browser rendering is part of this verifier. Worker and
  host checks need their own evidence for the exact package/runtime pair.
- Other npm releases, targets besides `linux-arm64`, modified installations
  and future upstream updates are unverified. The script deliberately fails
  when a pristine anchor is absent, duplicated or already patched.
- The refusal probes cover synchronous preflight failures. They do not prove
  crash safety or isolation from another process updating the package during
  an apply. Engine rollback and backup tests remain separate checks.
