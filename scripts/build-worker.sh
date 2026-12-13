#!/usr/bin/env bash
# Build a host worker from a source snapshot; keep all existing build directories.
set -euo pipefail

usage() {
  printf '%s\n' \
    'Usage: scripts/build-worker.sh [options]' \
    '  --package DIR    dsh-ops package containing native/ source' \
    '  --profile NAME   DSH profile used to locate the package (default: web)' \
    '  --build-dir DIR Parent for isolated source snapshots and versioned caches' \
    '                  (default: $XDG_CACHE_HOME/dsh-ops-arm64/build, or ~/.cache/...)' \
    '  --jobs N        Cargo parallel jobs (default: 2)' \
    '  --timeout-ms N  Worker smoke-test timeout (default: 15000)' \
    '  -h, --help      Show this help' \
    'Requires Node.js and Rust 1.88+; does not install tools or delete build files.' \
    'Apply the arm64 runtime patch first when upstream does not declare this host.'
}
say() { printf '\n== %s ==\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

PROFILE=web
PACKAGE=''
BUILD_BASE=''
JOBS=2
TIMEOUT_MS=15000
while [ "$#" -gt 0 ]; do
  case "$1" in
    --profile|--package|--build-dir|--jobs|--timeout-ms)
      [ "$#" -ge 2 ] && [ -n "$2" ] || die "$1 requires a value"
      case "$1" in
        --profile) PROFILE="$2" ;;
        --package) PACKAGE="$2" ;;
        --build-dir) BUILD_BASE="$2" ;;
        --jobs) JOBS="$2" ;;
        --timeout-ms) TIMEOUT_MS="$2" ;;
      esac
      shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) die "Unknown argument: $1" ;;
  esac
done
[[ "$JOBS" =~ ^[1-9][0-9]*$ ]] || die '--jobs must be a positive integer'
[[ "$TIMEOUT_MS" =~ ^[1-9][0-9]*$ ]] || die '--timeout-ms must be a positive integer'
command -v node >/dev/null || die 'node not found'
node -e 'const n=Number(process.argv[1]); if(!Number.isSafeInteger(n)||n>2147483647) process.exit(1)' "$TIMEOUT_MS" \
  || die '--timeout-ms must be at most 2147483647'

export PATH="${HOME:?HOME must be set}/.cargo/bin:$PATH"
case "$(uname -s)" in
  Linux) OS=linux ;;
  Darwin) OS=darwin ;;
  *) die "Unsupported system: $(uname -s)" ;;
esac
case "$(uname -m)" in
  x86_64|amd64) ARCH=x64 ;;
  aarch64|arm64) ARCH=arm64 ;;
  *) die "Unsupported architecture: $(uname -m)" ;;
esac
TARGET="$OS-$ARCH"
if [ -z "$PACKAGE" ]; then
  [ -n "${DSH_HOME:-}" ] || die 'Set DSH_HOME, or pass --package DIR'
  PACKAGE="$DSH_HOME/profiles/$PROFILE/node_modules/dsh-ops"
fi
PACKAGE=$(node -e 'console.log(require("node:fs").realpathSync(process.argv[1]))' "$PACKAGE")
[ -d "$PACKAGE/native" ] || die "Package has no native/ source: $PACKAGE"
[ -f "$PACKAGE/native/Cargo.lock" ] || die 'Package has no native/Cargo.lock'
[ -f "$PACKAGE/bin/native-runtime.mjs" ] || die 'Package has no native-runtime staging script'
# Fail before compilation when this package has not yet been patched for arm64.
node --input-type=module - "$PACKAGE" "$TARGET" <<'NODE'
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const [root, target] = process.argv.slice(2);
const { PLATFORMS } = await import(pathToFileURL(path.join(root, 'lib/execution/runtime.js')));
if (!PLATFORMS.includes(target)) throw Error(`Package does not declare ${target}; apply the runtime patch before building`);
NODE
command -v cargo >/dev/null || die 'cargo not found; install Rust 1.88+ before building'
command -v rustc >/dev/null || die 'rustc not found; install Rust 1.88+ before building'
say "Host $TARGET, package $PACKAGE, jobs $JOBS"
rustc --version

if [ -z "$BUILD_BASE" ]; then
  BUILD_BASE="${XDG_CACHE_HOME:-$HOME/.cache}/dsh-ops-arm64/build"
fi
SCRIPT_DIR=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
# Every invocation gets a fresh source snapshot. Only Cargo's target cache is
# shared, within a package-version + full-source-digest + host namespace.
# No rm/mv of an existing path, including a caller's --build-dir, is necessary.
BUILD_DIR=$(node --input-type=module - "$PACKAGE" "$BUILD_BASE" "$TARGET" <<'NODE'
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
const [root, base, target] = process.argv.slice(2);
if ([root, base].some(p => /[\r\n]/.test(p))) throw Error('Paths must not contain newlines');
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
if (typeof version !== 'string' || !version) throw Error('Package version is missing');
const source = path.join(root, 'native');
const files = [];
function visit(relative = '') {
  for (const entry of fs.readdirSync(path.join(source, relative), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    if (entry.name === 'target' || entry.name === '.git') continue;
    const name = path.join(relative, entry.name);
    if (entry.isSymbolicLink()) throw Error(`Source symlink is not supported: ${name}`);
    if (entry.isDirectory()) visit(name);
    else if (entry.isFile()) files.push(name);
    else throw Error(`Source is not a regular file: ${name}`);
  }
}
visit();
// Read once: the digest covers the exact bytes copied into this snapshot.
const contents = files.map(name => [name, fs.readFileSync(path.join(source, name))]);
const hash = createHash('sha256').update(JSON.stringify({ version, target }));
for (const [name, bytes] of contents) hash.update(JSON.stringify([name, bytes.length])).update(bytes);
const namespace = path.resolve(base, `${version.replace(/[^a-zA-Z0-9._-]/g, '_')}-${target}-${hash.digest('hex')}`);
fs.mkdirSync(namespace, { recursive: true });
const build = fs.mkdtempSync(path.join(namespace, 'source-'));
for (const [name, bytes] of contents) {
  const destination = path.join(build, name);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, bytes, { mode: fs.statSync(path.join(source, name)).mode & 0o777 });
}
console.log(build);
NODE
)
CACHE_DIR="$(dirname -- "$BUILD_DIR")/target"
say "Compiling snapshot $BUILD_DIR"
(cd -- "$BUILD_DIR" && CARGO_TARGET_DIR="$CACHE_DIR" cargo build --release --locked --jobs "$JOBS")
BIN="$CACHE_DIR/release/dsh-ops-worker"
[ -f "$BIN" ] && [ -x "$BIN" ] || die "No executable binary at $BIN"

say 'Verifying worker protocol and grep results'
node "$SCRIPT_DIR/worker-smoke.mjs" --binary "$BIN" --timeout-ms "$TIMEOUT_MS"

say 'Staging into the package'
# A unique staging input prevents stale files from earlier builds being reused.
STAGE=$(mktemp -d "$BUILD_DIR/stage-XXXXXXXX")
cp -- "$BIN" "$STAGE/dsh-ops-worker"
node "$PACKAGE/bin/native-runtime.mjs" stage --platform "$TARGET" --input "$STAGE"
node "$PACKAGE/bin/native-runtime.mjs" check --platform "$TARGET"
node "$SCRIPT_DIR/worker-smoke.mjs" --binary "$PACKAGE/runtime/$TARGET/dsh-ops-worker" \
  --package "$PACKAGE" --target "$TARGET" --expected-binary "$STAGE/dsh-ops-worker" --timeout-ms "$TIMEOUT_MS"

say 'Done'
printf 'Source snapshot: %s\nCargo cache: %s\nRestart DSH to pick up the runtime.\n' "$BUILD_DIR" "$CACHE_DIR"
