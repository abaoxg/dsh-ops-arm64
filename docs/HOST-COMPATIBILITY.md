# DSH host compatibility

The host migration is separate from CPU/runtime patching. It accepts only
`dsh-ops@0.5.7` and the explicitly examined `DSH 0.3.0-rc.1`. It never installs
a profile or grants a version exemption.

```sh
node src/host-compat.mjs /absolute/copied/package 0.3.0-rc.1
node src/host-compat.mjs /absolute/copied/package 0.3.0-rc.1 --apply
node --test test/host-compat.test.mjs
DSH_INSTALL_DIR=/opt/dsh/node_modules/@deepseek-ai/dsh \
  node scripts/smoke-host-compat.mjs
```

The first command only reports changed files. Apply preflights every anchor and
restores attempted writes after ordinary I/O failure. It is not crash-safe;
work on a copied package and keep the pristine release. Apply also updates the
copied `modern-consumer.js`, so an already migrated copy receives consumer fixes.

## What changed in DSH

The installed upgrade guides identify a real break, rather than a stale version
declaration. `v0.2.3-alpha.2/tool-registry-roots` removes `register({ when })`,
`definitions`, `schemas`, `executable`, and `resolve`. `ctx.tools.getAll(agent)`
now lists root entries; a PTC root lists only `run_code`. The host captures a
`ToolStep` before prompt assembly and passes each execution its `definition`.
Upstream OPS uses all those removed methods across publication, discovery,
replacement, status, and result storage.

A transparent async-condition facade is unsuitable: root queries are synchronous,
while the old conditions asynchronously assemble the prompt. The modern consumer
therefore shares one `AgentToolRegistry` per application root, explicitly sets
each matching live Agent's fixed 15-tool file set, and checks `exec.definition`
and unique live scope membership before execution. Each call selects its mode's
runtime; overlapping gates fail closed. Official exec-host-derived definition
origins are accepted only when the definition matches the exact current offer
and belongs to a unique live Agent. The host root determines native versus PTC
presentation; retained PTC program execution has not been accepted locally.

## Deliberately limited modern mode

The modern path provides file operations. OPS shell, progressive discovery,
external providers, result-reference retrieval and automatic official-tool hiding
are unavailable. Existing host shell and file tools remain registered. The
system prompt and `ops_status` report compatibility mode. The client uses a
host-reported capability marker to replace legacy controls and diagnostics with
a bilingual read-only compatibility card. The candidate count does not assert
that a session has active tools or a healthy worker. Missing capability reports
withhold controls. Both the source modules and shipped browser bundle are
patched; the old host's successful capability report retains its legacy view.

The migration preserves the old consumer and preset fragment. It writes a
separate modern fragment with `tool-registry-ptc`, chooses it only for a modern
host, and preserves the old DSH requirement plus exactly `0.3.0-rc.1`.

## Other examined guides and dependencies

- `session-state-map`: upstream has no `evaluateState`, removed checkpoint/cache
  API, or own state registration requiring a migration. Its preset identity has
  optional projection/header fallbacks.
- `session-panel-activities-api`: no `sessionActivities/registerSource` use in
  OPS. Its panel is a standalone capture viewer, not that client activity service.
- `exec-host-rename`: no affected execution-environment import or service; no
  persisted host-selection data is rewritten.
- `ptc-bootstrap-protocol`: OPS uses the host Node PTC runtime and configures no
  custom `bootstrapPath`. The native OPS worker protocol is separate and must
  not be relabelled as Node PTC protocol 6.
- `client-packages-dynamic-plugins`: the installed guide explicitly preserves
  built browser `require('@deepseek-ai/dsh-client-ui-primitives')` compatibility.
  No blind `/client` string rewrite is required. The real Web composition still
  needs its built-in primitive row.
- Host imports remain lazily resolved from the running installation. The modern
  consumer resolves `AgentToolRegistry` from `dsh-tools/pipeline`, not its root.
  The existing `host-floor` check is retained; no broad dependency or engine
  range is introduced.

## Verification boundary

Independent tests verify exact-version refusal, dry-run, idempotency, preserved
legacy fragment/requirements, anchor drift, and symlink escape rejection. The
optional smoke script uses real installed Cordis, Tools, SystemPrompt, scopes,
AgentToolRegistry, ToolStep, the host subprocess implementation and the staged
arm64 worker. It verifies a unique 15-tool catalog across two modes, existing
Agent refresh, real reads/writes with separate directories, workspace and
read-only refusals, ambiguous gates, per-mode runtime configuration, revoked and
forged calls, disposal and dependency reload. Policy/directory services and
Session/projection fixtures are controlled test inputs. This establishes real
worker I/O in an isolated Cordis root, not full running-profile acceptance.

On 2026-12-14, `Runtime.getVersion` reported `0.3.0-rc.1` on Node
v24.22.3/Linux arm64. The complete local suite passed 65 tests with zero failures
and zero skips using:

```sh
OPS_CLIENT_SMOKE_ROOT=/root/workspace/dsh-ops-compat npm test
```

Without `OPS_CLIENT_SMOKE_ROOT`, the default suite passed 64 tests and skipped the
optional client smoke. The isolated Cordis/worker smoke passed separately.
Migration apply/reinspect is idempotent, and the consumer has no temporary
diagnostic instrumentation.

The workspace link was already installed in the Web profile. With
`plugin_manager`, setting `include:dsh-ops` to `false` and then `true` returned
`changed: true`, `application: applied` and `warnings: []` for both changes.
The running session then exercised the real OPS file tools: `write_file` with
revision `absent` created 36 bytes of Chinese text; `edit_file` with CAS produced
48 bytes; `read_files` returned the expected content`; and `remove` with CAS
succeeded. A final `ops_stat` confirmed `exists: false` and `revision: absent`.
This establishes activation and that live file-operation cycle; it does not
establish that every file tool or all plugin features have been exercised live.

The edit returned this `metadataWarnings` entry:

```text
security.selinux was not restored (Permission denied (os error 13))
```

File content changes succeeded, but this Android proot environment could not
restore the SELinux metadata. The successful cycle is not evidence of complete
metadata preservation on this host.

Earlier reload attempts returned `HMR transactions cannot be nested`; that error
disappeared after a Host restart. A later same-value `enabled: true` attempt
retained an older consumer closure, while the disable/enable cycle loaded the
working consumer. The specific cache or closure-retention root cause is not
proven; inherited asynchronous context was only a hypothesis for the earlier
error. Neither observation establishes a general HMR fix.

## Independent packaged candidate evidence

The separately prepared `@abaoxg/dsh-ops-arm64@0.5.7-arm64.1` candidate snapshot
labelled `final4` passed actual tarball validation on 2026-12-14. All 974 packed
files were verified byte for byte; compressed size was 6,183,297 bytes and
expanded regular-file size was 13,817,736 bytes. The tarball SHA-256 was:

```text
6f1f052f4086ee9fdcc3fe4864b968c90bb33745eb692097f1cf29eb5003b148
```

The extracted package passed all 11 checks with `OPS_SMOKE_PACKAGED=1`, including
15 unique tools and eight directory-service calls. Its packaged consumer SHA-256
was:

```text
eb6197142d594f3b37b117203cbd264251021959998724e1134b8e2db5b2da43
```

The packaged worker grep smoke returned two matches and zero failures, with
matching provenance and source digest. These checks exercise the independent
candidate's extracted bytes; they do not establish that this renamed candidate
was installed or accepted in the running Web profile. The live file-operation
cycle above used that profile's source bundle and is separate evidence.

## Remaining release gates

No browser was connected, so settings rendering, light/dark appearance and live
client registration remain unverified. These browser checks and public npm
publication remain release gates; `npm whoami` still returns `ENEEDAUTH`. Do not
publish this candidate as fully accepted until the remaining checks pass.
