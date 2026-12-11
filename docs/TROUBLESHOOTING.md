# Troubleshooting

Symptoms reported in practice, what causes them, and how to confirm a fix.

---

## The `ops_*` tools are missing, but the plugin says it is enabled

**Cause.** `resolveWorker()` threw `RUNTIME_UNAVAILABLE`. The host is not in
`PLATFORMS`, so the plugin loaded in a *degraded* state: prompt sections
injected, tools never registered.

**Tell-tale.** The system prompt contains the OPS batching instructions — proof
the preset mounted — yet `tools.ops_grep` is undefined.

**Confirm.**

```bash
cd "$DSH_HOME/profiles/web/node_modules/dsh-ops"
node -e "import('./lib/execution/runtime.js').then(m =>
  console.log(m.PLATFORMS, '| host:', process.platform + '-' + process.arch))"
```

If the host is absent from the printed list, this is your problem.

**Fix.** `node src/cli.mjs apply --profile web`, then restart DSH.

---

## The plugin settings page is empty or gone

**Cause.** Not a UI bug. The settings page reads `dsh-ops status`, and that
command is guarded by a *second* architecture table that lists Linux as x64
only. On arm64 it throws `unsupported host`, the read fails, and the page
renders nothing.

**Confirm.**

```bash
cd "$DSH_HOME/profiles/web/node_modules/dsh-ops"
node bin/dsh-ops.mjs status --profile web
```

If it prints `unsupported host linux-arm64`, that is the whole story.

**Why it confuses people.** The plugin itself keeps working — `ops_*` tools are
fine, the worker is fine. Only one page is broken, which points attention at the
browser half and away from a CLI guard. Several hours can go into re-reading
client bundle code for a defect that lives in an argument check.

**Fix.** The `install-arch-gate` patch.

---

## The panel says "Git Bash (MSYS)" on Linux

**Cause.** `bashEngine()` has two branches and no third for a host shell.

**Confirm.**

```bash
bash --version | head -1
ls /usr/bin/msys-2.0.dll 2>/dev/null || echo "no MSYS runtime present"
```

A GNU bash with no MSYS DLL is not MSYS software. The label is simply wrong.

**Fix.** The `ui` patch group, then restart. The row reads *Host Bash*.

---

## `cannot execute binary file: Exec format error`

**Cause.** An x86-64 binary on an arm64 host, or vice versa. Common after
copying a package tree between machines.

**Confirm.**

```bash
cd "$DSH_HOME/profiles/web/node_modules/dsh-ops"
node -e "const b=require('fs').readFileSync('runtime/linux-arm64/dsh-ops-worker');
console.log('ELF machine:', b.readUInt16LE(18))"   # 183 = aarch64, 62 = x86-64
```

**Fix.** Rebuild with `scripts/build-worker.sh`.

---

## `apply` refuses: "Nothing was written: a failed patch aborts the whole set"

**Cause.** An anchor no longer matches. Upstream changed the text — usually a
version bump.

**Confirm.**

```bash
node src/cli.mjs status --profile web
```

Rows marked `STALE` or `CONFLICT` are the culprits.

**Fix.** Update that patch's `find` and `replace` in
`src/patch-source.mjs` to the new upstream text, regenerate fixtures with
`node scripts/make-fixtures.mjs <package dir>`, and run `npm test`.

The set stops rather than guessing on purpose: a partial edit to a dependency
you do not control is harder to diagnose than a clean refusal.

---

## Patches look applied but the page is unchanged

**Cause.** The browser loaded a cached bundle.

**Fix.** Fully close the app process — not just the session — and reopen. The
host serves `lib/client.js` at boot; a page refresh alone may reuse the module.

---

## Checking everything at once

```bash
node src/cli.mjs status --profile web
cd "$DSH_HOME/profiles/web/node_modules/dsh-ops" && node bin/dsh-ops.mjs ladder --json | head -20
```

Between them these cover: patches applied, worker resolved, shell detected, and
which capabilities are enabled.
