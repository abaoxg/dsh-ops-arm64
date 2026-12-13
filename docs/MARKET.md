# Independent Linux arm64 market candidate

The patch CLI `dsh-ops-arm64` is **not** a DSH bundle. Its manifest stays unchanged.
The preparation script creates a separate, runtime-bearing derivative of an
already adapted `dsh-ops@0.5.7` tree. The candidate identity is
`@abaoxg/dsh-ops-arm64@0.5.7-arm64.1` (an exact SemVer prerelease).
This workflow does not install a profile, authenticate, publish npm packages,
submit a market entry, or build a native worker.

## Prepare an isolated snapshot

Use Node.js satisfying the upstream engine (`^22.19 || >=24`), npm and a complete
adapted source bundle. The example source is read-only. The output's parent must
already exist, and the output directory must not exist. Choose a fresh output
path for every run, including the final run after host acceptance:

```sh
node scripts/prepare-market-bundle.mjs \
  --source /root/workspace/dsh-ops-compat \
  --output /root/workspace/dsh-ops-market-staging
```

`--no-pack` can create only a staging tree for inspection. It is **not** a tarball
validation result. The default runs `npm pack --ignore-scripts --json`, with
scripts also disabled in npm's environment. It never runs upstream build or
prepack hooks. The source `files` allowlist is copied without `node_modules`,
development dependencies or caches; unrecognized globs fail for manual review.
Symlinks and non-regular inputs are rejected. Output overlap with the source or
this patch repository is rejected, including redirection through a parent symlink.
An existing output directory is never overwritten or removed.

The output holds `bundle/`, the npm `.tgz`, and `report.json`. Staging belongs
outside this repository; do not commit native binaries or tarballs. A failed run
can leave a partial directory for diagnosis; choose another fresh path after
fixing the cause. Input files are fingerprinted and rechecked after packing, so
concurrent source changes fail the run. This detects changed selected files; it
does not replace coordination with the source owner or establish a build commit.

## Candidate transformations and guarantees

- Requires MIT `dsh-ops@0.5.7` and a staged executable
  `runtime/linux-arm64/dsh-ops-worker` with matching provenance and SHA-256.
  Verifies ELF64, little endian and AArch64 machine type. It does not build,
  download, substitute or execute a missing worker.
- Renames the copied package and bundle row, client loader identity, remote
  package/type identities, config ownership, companion self lookup, imports and
  profile install/status/remove self references. Existing data/cache paths,
  `ops_*` tool names, upstream protocol identifiers and event names remain stable.
  The copied operator bin is named `dsh-ops-arm64-bundle` to distinguish it from
  this repository's patch CLI.
- Limits `os`/`cpu`, the worker resolver, profile command platform gate and
  component targets to `linux-arm64`. Copies only that target's runtime; no
  Windows shell payload or macOS/x64 worker is shipped. Native source/license
  material listed by upstream remains available, without its build output.
- Declares **only** DSH `0.3.0-rc.1` in `engines.dsh` and the optional DSH peer,
  plus Cordis `4.2.0` in its peer. DSH's engine gate supersedes DSH peer checks,
  but npm peer metadata must also be truthful. Older upstream ranges are not
  retained as an untested support claim; newer releases are not claimed.
- Retains the upstream MIT `LICENSE`, complete original `NOTICE` and listed
  third-party license/provenance material. Appends derivative attribution rather
  than replacing the upstream notice. `MARKET-PROVENANCE.json` records upstream
  identity and the bytes/SHA-256 of every selected input. The worker receipt uses
  the candidate package version (required by upstream's runtime verifier), with
  `upstreamVersion: "0.5.7"`; the worker binary and digest remain unchanged.
- Removes copied npm lifecycle/build scripts and development dependencies. The
  bundle is prebuilt; upstream release/build utilities retained under `bin/`
  are not this derivative's release gate. Use this preparation script instead.
- Verifies every exports target (including pattern matches), main, bin, icon,
  bundle patch and locale detail document against both staging and packed bytes.
  Every staged input must appear unchanged in the actual tarball.
- Independently parses gzip/tar (including PAX paths), checks header checksums,
  rejects links, traversal and case-colliding entries, and sums actual regular
  file bytes. Both compressed and expanded payloads must be **≤ 52,428,800 bytes**
  (50 MiB). npm's reported `unpackedSize` is not the size authority.

Run the focused tests from this repository:

```sh
node --test test/prepare-market-bundle.test.mjs
```

They exercise a real npm pack from a disposable fixture, identity rewriting,
copyright retention, a disabled failing lifecycle hook, source immutability,
missing/foreign/corrupt workers, overlapping paths, symlinks, missing exported
resources/details, and hostile or oversized tar content.

## Release and market gates still required

Passing preparation establishes package shape, resource closure, runtime
architecture/integrity and size. It does not establish modern DSH API behavior,
actual preset/tool availability, rendered Web details, Android native UI support,
or successful activation. On the modern host the compatibility consumer provides
15 fixed file tools and preserves the host shell. OPS shell, dynamic discovery,
external providers, result references and automatic official-tool hiding are
unavailable; PTC host registration has not been exercised. Live profile acceptance
now includes a successful disable/enable cycle (`application: applied` for both
changes) and running-session create/CAS edit/readback/CAS remove on DSH
`0.3.0-rc.1`. Editing reported a SELinux metadata-restoration warning on Android
proot; see [host evidence](HOST-COMPATIBILITY.md). Browser settings rendering,
light/dark appearance and live client registration remain unverified, so host
acceptance is still incomplete. Finish those checks, then prepare a **fresh**
snapshot and rerun the relevant extracted-package smoke checks before considering
a release. Do not infer HarmonyOS, Windows, macOS, x64, other DSH releases or a
DSH Go native panel from this candidate.

The [market rules](https://github.com/ccch1mneyyy/dsh-go-market) require an
**already public** npm package under the exact version, an OSI license, an actual
`dsh.bundle.patch`, and a single `plugins/*.json` submission. A scoped name uses
the filename `@abaoxg__dsh-ops-arm64.json`. The local
`market/plugins/@abaoxg__dsh-ops-arm64.json` is only an unpublished draft: it
contains no `tier`, `risk`, `integrity`, `dshGo`, `platforms` or reviewer claims.
Only that one JSON belongs in a future market PR; do not submit this repository's
scripts, docs, native artifacts or unpublished draft to the market.

On 2026-12-14, `npm whoami` still returned `ENEEDAUTH`; the npm session is not
authenticated. The user has authorized publication/submission when applicable,
but public npm release and browser host acceptance remain unmet gates. This
preparation task performs neither login nor publication/submission. After a
public release with those gates satisfied, the operator must verify the exact package with
`npm view @abaoxg/dsh-ops-arm64@0.5.7-arm64.1 dist.integrity --registry=https://registry.npmjs.org`,
then run the market's single-file check using trusted market code and submit
only the corresponding JSON. Until those gates pass, report it as an unpublished
candidate, not an available market plugin.

Once the remaining checks and npm authentication are complete, publish the
verified tarball itself, preserving its accepted bytes. This prerelease requires
an explicit distribution tag with current npm; use `arm64`:

```sh
npm publish /absolute/path/abaoxg-dsh-ops-arm64-0.5.7-arm64.1.tgz \
  --ignore-scripts --access public --tag arm64 \
  --registry=https://registry.npmjs.org
```

Adding `--dry-run` checks the local publication command without publishing. A
successful dry run does not establish authentication or a public registry release.
