# Attribution and upstream

## This project is a patch set, not a fork

Nothing from `dsh-ops` is vendored here. The repository contains:

- patch *definitions* (file names and text fragments);
- short pristine excerpts in `test/fixtures/`, used only to verify that an
  anchor still matches a real release;
- tooling to apply, verify, and revert those patches against a copy you have
  already installed.

The patched source files belong to their original authors.

```
Upstream project : dsh-ops
Upstream source  : https://github.com/T-Auto/dsh-ops
Upstream author  : T-Auto and the dsh-ops contributors
Upstream license : MIT
Upstream version verified here : 0.5.7
```

Because `dsh-ops` is MIT-licensed, a patched tree you redistribute must keep the
upstream copyright notice and license text. Both ship inside the package.

## No affiliation

This project is not affiliated with, endorsed by, or sponsored by the `dsh-ops`
maintainers or DeepSeek. Names are used descriptively.

## Two upstream issues worth reporting

Both root causes here are genuine gaps rather than misconfiguration. If you have
the time, reporting them upstream is worth more than maintaining a patch set
forever.

### 1. No `linux-arm64` native build

The Rust core is platform-neutral. Reviewing `native/` shows no
architecture-specific code paths, no `#[cfg(target_arch)]` branches that would
block a build, and no unix-socket address assumptions that differ by width. It
cross-compiles cleanly, which suggests publishing an arm64 artifact is a matter
of adding a release target rather than porting anything.

Relevant code: `lib/execution/runtime.js` — the `PLATFORMS` array, and the
conditional in `resolveWorker()` that throws before attempting a lookup.

### 2. POSIX host shells labelled as MSYS

`bashEngine()` in `lib/shells/manager.js`:

```js
return isNiubashExecutable(file) ? 'niubash' : 'msys';
```

The binary logic is right; the label is not. A third `'host'` value — exactly
what this project applies — would be the natural fix.

Two related cosmetic leaks, also present: the "Git Bash candidates" scan runs
on POSIX where it can never find anything, and the `dsh-win-pwsh7` install row
is offered on Linux. Neither breaks anything; both are Windows assumptions
visible in a Linux UI.

### 3. The second architecture gate

Worth mentioning separately because it produces the least obvious failure.
`lib/profile-install.js` keeps its own `SUPPORTED_TARGETS` table, separate from
`PLATFORMS`, and its error message lists the `PLATFORMS` value while enforcing
its own:

```
Supported targets: win32-x64, linux-x64, linux-arm64, darwin-arm64, darwin-x64;
unsupported host linux-arm64
```

Reporting `linux-arm64` as supported in the same sentence that rejects it makes
the error harder to read than it needs to be.

## Keeping this project honest

If upstream adds arm64 support, this repository becomes unnecessary and should
be archived, not extended. The `status` command is the check: once
`PLATFORMS` ships with `linux-arm64`, `runtime-platforms` reports
`applied` trivially and the build script exits early with a message saying so.
