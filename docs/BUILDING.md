# Building the native worker

`dsh-ops` ships a Rust worker. Upstream publishes four platform builds; this
guide covers building it yourself for a host that has none.

## Requirements

| | |
|---|---|
| Rust | 1.88 or newer (the crate uses edition 2024) |
| Node | `^22.19` or `>=24` (for the staging script) |
| Disk | ~250 MB for the build cache |
| Time | ~90 seconds on 8 cores, cold; seconds when cached |

If `cargo` is missing:

```bash
curl https://sh.rustup.rs -sSf | sh -s -- -y
export PATH="$HOME/.cargo/bin:$PATH"
```

The plugin's `native/` directory already contains `Cargo.lock`, so every
dependency resolves to a pinned version. No registry surprises.

## Build

```bash
bash scripts/build-worker.sh --profile web
```

The script:

1. Detects the host target and exits early if upstream already supports it.
2. Copies the plugin's `native/` source to `~/build/dsh-ops-native`,
   preserving any previous `target/` cache.
3. Runs `cargo build --release --locked`.
4. **Runs the resulting binary** against a two-line grep request. A binary that
   will not execute — the classic symptom of an x86 build on arm, or the
   reverse — is rejected here rather than installed.
5. Stages it with upstream's own `bin/native-runtime.mjs stage` and validates
   with `check --staged`.

Step 4 is the one that earns its keep. A binary can exist, be executable, and
still be the wrong architecture:

```
$ ./dsh-ops-worker
bash: ./dsh-ops-worker: cannot execute binary file: Exec format error
```

Checking `file` or the ELF header tells you what the binary *is*; running it
tells you whether it *works*. The gate should test the thing you actually need.

## Why the patches are still required

Building the worker is necessary but not sufficient. The plugin checks its
platform whitelist **before** looking for a binary, so a perfectly good arm64
worker sits ignored until `runtime-platforms` is applied:

```bash
node src/cli.mjs apply --profile web
```

Order matters conceptually — the whitelist gate runs first — but both steps must
be done before the plugin will register its tools.

## Cross-compiling from another machine

	extbf{Not recommended.} The staging step keys off `process.platform` and
`process.arch` of the machine running it, and the receipt records that host.
Cross-built artifacts invite confusion about what was actually produced.

If you must, build on the target while it is reachable over SSH, or copy the
whole `native/` tree over and build there.

## Cache management

The build cache lives in `~/build/dsh-ops-native/target` and grows to roughly
210 MB. Deleting it is safe; the next build takes about 90 seconds longer.

```bash
rm -rf ~/build/dsh-ops-native/target
```

## Verifying the result

```bash
# 1. The worker answers
node src/cli.mjs status --profile web

# 2. Upstream's own report agrees
cd "$DSH_HOME/profiles/web/node_modules/dsh-ops"
node bin/dsh-ops.mjs ladder --json | grep -A3 '"worker"'
```

A healthy report shows a resolved path and `"source": "packaged runtime"`.

## After an upstream upgrade

An upgrade replaces both the whitelist and the binary. Re-run:

```bash
bash scripts/build-worker.sh --profile web   # rebuild
node src/cli.mjs apply --profile web         # re-apply patches
```

`status` will tell you if anything was left behind.
