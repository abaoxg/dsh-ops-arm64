# Patch reference

Seventeen patches in three groups. Generated ids are stable; they are what
`--only` accepts and what `status` prints.

Every patch is declared in [`src/patch-source.mjs`](../src/patch-source.mjs) as
`{ id, group, file, find, replace, marker, title, why }`. `find` must match the
pristine file exactly once; if it does not, the patch is reported `stale` or
`conflict` and the run aborts without writing.

---

## Group `runtime` — make the plugin admit the platform exists

### `runtime-platforms`
**File** `lib/execution/runtime.js`

`PLATFORMS` is consulted before any binary lookup:

```js
export const PLATFORMS = Object.freeze(['win32-x64', 'linux-x64', 'darwin-arm64', 'darwin-x64']);
```

A host absent from that array makes `resolveWorker()` throw
`RUNTIME_UNAVAILABLE`. The plugin then mounts **degraded**: its prompt sections
are injected, but no `ops_*` tool is registered. You pay context for tools that
do not exist.

The patch adds `'linux-arm64'` to the array.

### `manifest-targets`
**File** `dsh-plugin.json`

The manifest declares its own `contributes.x-components[0].targets` list. The
host reads it separately from `PLATFORMS`; if the two disagree the component
refuses to mount. The patch keeps them in step.

---

## Group `install` — the second, hidden gate

### `install-arch-gate`
**File** `lib/profile-install.js`

```js
const SUPPORTED_TARGETS = Object.freeze({ win32: ['x64'], linux: ['x64'], darwin: ['arm64', 'x64'] });
```

This table is independent of `PLATFORMS`. It guards `dsh-ops install`,
`status`, and `uninstall` — commands that only drive the official CLI and a
package manager, which is why upstream gave them their own gate.

On arm64 the gate throws:

```
Error: Supported targets: win32-x64, linux-x64, linux-arm64, darwin-arm64, darwin-x64;
       unsupported host linux-arm64.
```

Note the contradiction: the message lists `linux-arm64` as supported by one
table while the other refuses it.

**Why this matters more than it looks.** The settings page reads this status
report. When it throws, the whole page fails to render — the plugin keeps
working, but the UI entry vanishes. This is the symptom that sends people
hunting through browser code for a bug that is really a shell-command guard.

The patch adds `'arm64'` to the Linux list.

---

## Group `ui` — stop calling a Linux shell Windows software

### `engine-host-branch` / `engine-selection-branch`
**File** `lib/shells/manager.js`

```js
export function bashEngine(file) {
    if (file === undefined) return 'none';
    return isNiubashExecutable(file) ? 'niubash' : 'msys';
}
```

Two branches, no third. Every non-Niubash shell is labelled `msys` — so
`/usr/bin/bash` on Linux becomes "Git Bash (MSYS)", a Windows-only label on a
GNU bash binary.

The patch makes the third branch explicit and platform-aware:

```js
export function bashEngine(file, platform = process.platform) {
    if (file === undefined) return 'none';
    if (isNiubashExecutable(file)) return 'niubash';
    return platform === 'win32' ? 'msys' : 'host';
}
```

Windows behaviour is unchanged. `selectBashRuntime()` computes the same label
and needs the same rule, hence the second patch.

### `client-label-branch` / `client-summary-branch`
**File** `lib/client/detail.js`

The label and summary functions map an engine value to a locale key. Without a
`host` branch they fall through to "none" / "missing shell" — reporting a
perfectly good shell as absent.

### `bundle-label-branch` / `bundle-summary-branch`
**File** `lib/client.js`

The browser loads the **prebuilt bundle**, not `detail.js`. Patching only the
source module changes nothing on screen. These two apply the same mapping to the
copy that actually runs.

### The eight string patches

Locale tables are flat key/value objects, duplicated across four places:

| Table | File | Patch ids |
|---|---|---|
| `en` | `lib/client/locales.js` | `locale-engine-en`, `locale-summary-en` |
| `zh` | `lib/client/locales.js` | `locale-engine-zh`, `locale-summary-zh` |
| `en` | `lib/client.js` (bundle) | `bundle-strings-en`, `bundle-summary-en` |
| `zh` | `lib/client.js` (bundle) | `bundle-strings-zh`, `bundle-summary-zh` |

Each adds `engineHost` plus the two summary keys. A missing key renders its own
name in the UI, so all four tables need them.

---

## Why the patches are data

Declaring patches as data buys four things that matter when you are editing a
dependency you do not control:

1. **Fail closed.** A patch either matches once or the run aborts. No fuzzy
   matching, no partial edit.
2. **Whole-set preflight and I/O rollback.** A missing or ambiguous anchor
   aborts before writes. Ordinary synchronous write failures trigger restoration
   of every attempted file; restoration failures are reported explicitly.
   This does not provide crash safety or isolation from concurrent updates.
3. **Reversibility.** Originals are saved before the first write, so `revert`
   needs neither network nor a reinstall.
4. **Testability without the dependency.** The fixtures are the pristine
   fragments, so CI can prove every anchor still matches a real release without
   installing it.
