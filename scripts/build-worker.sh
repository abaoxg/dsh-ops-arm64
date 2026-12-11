#!/usr/bin/env bash
# Build the dsh-ops native worker for this host and stage it into the package.
#
# Usage: scripts/build-worker.sh [--profile web|desktop|tui] [--package <dir>]
#
# Requires a Rust toolchain (1.88+ for edition 2024). Install rustup if absent:
#   curl https://sh.rustup.rs -sSf | sh -s -- -y
set -euo pipefail

PROFILE=web
PACKAGE=""
while [ $# -gt 0 ]; do
  case "$1" in
    --profile) PROFILE="$2"; shift 2 ;;
    --package) PACKAGE="$2"; shift 2 ;;
    -h|--help) sed -n '2,9p' "$0"; exit 0 ;;
    *) printf 'Unknown argument: %s\n' "$1" >&2; exit 2 ;;
  esac
done

say()  { printf '\n\033[1m== %s ==\033[0m\n' "$*"; }
ok()   { printf '\033[32m   ok  %s\033[0m\n' "$*"; }
die()  { printf '\033[31m  error: %s\033[0m\n' "$*" >&2; exit 1; }

export PATH="$HOME/.cargo/bin:$PATH"

case "$(uname -s)" in
  Linux)  OS=linux ;;
  Darwin) OS=darwin ;;
  *) die "Unsupported system: $(uname -s)" ;;
esac
case "$(uname -m)" in
  x86_64|amd64)  ARCH=x64 ;;
  aarch64|arm64) ARCH=arm64 ;;
  *) die "Unsupported architecture: $(uname -m)" ;;
esac
TARGET="$OS-$ARCH"

if [ -z "$PACKAGE" ]; then
  [ -n "${DSH_HOME:-}" ] || die "Set DSH_HOME, or pass --package <dsh-ops dir>"
  PACKAGE="$DSH_HOME/profiles/$PROFILE/node_modules/dsh-ops"
fi
[ -d "$PACKAGE" ] || die "Package not found: $PACKAGE"
[ -d "$PACKAGE/native" ] || die "Package has no native/ source; cannot build locally"

say "Host $TARGET, package $PACKAGE"

for supported in win32-x64 linux-x64 darwin-arm64 darwin-x64; do
  if [ "$supported" = "$TARGET" ]; then
    ok "$TARGET is officially supported upstream; no local build needed"
    exit 0
  fi
done

command -v cargo >/dev/null || die "cargo not found. Install rustup: curl https://sh.rustup.rs -sSf | sh -s -- -y"
ok "$(rustc --version)"

BUILD_DIR="${HOME}/build/dsh-ops-native"
KEEP="${BUILD_DIR}.target-keep"

say "Syncing source to $BUILD_DIR"
rm -rf "$KEEP"
if [ -d "$BUILD_DIR/target" ]; then
  mv "$BUILD_DIR/target" "$KEEP"
  ok "kept previous build cache"
fi
rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR"
cp -a "$PACKAGE/native/." "$BUILD_DIR/"
if [ -d "$KEEP" ]; then mv "$KEEP" "$BUILD_DIR/target"; fi

say "Compiling (release)"
( cd "$BUILD_DIR" && cargo build --release --locked ) || die "Build failed"
BIN="$BUILD_DIR/target/release/dsh-ops-worker"
[ -f "$BIN" ] || die "No binary at $BIN"
ok "$(du -h "$BIN" | cut -f1)"

say "Verifying the binary runs on this host"
TMPDIR_TEST=$(mktemp -d)
printf 'alpha beta\nalpha again\n' > "$TMPDIR_TEST/a.txt"
if printf '{"root":"%s","root_identity":"selftest","scope":"workspace","tool":"grep","args":{"pattern":"alpha","path":"%s"},"read_only":true}' \
     "$TMPDIR_TEST" "$TMPDIR_TEST" | "$BIN" 2>/dev/null | grep -q completed; then
  ok "worker answered a grep request"
else
  rm -rf "$TMPDIR_TEST"
  die "worker did not answer; refusing to install a binary that cannot run"
fi
rm -rf "$TMPDIR_TEST"

say "Staging into the package"
STAGE="$BUILD_DIR/stage"
rm -rf "$STAGE"; mkdir -p "$STAGE"
cp "$BIN" "$STAGE/dsh-ops-worker"
# With --platform, upstream reads the binary from the input directory root.
# The <input>/<target>/ layout only applies when --platform is omitted.
node "$PACKAGE/bin/native-runtime.mjs" stage --platform "$TARGET" --input "$STAGE"
node "$PACKAGE/bin/native-runtime.mjs" check --staged | tail -6

say "Done"
printf 'Restart DSH for the plugin to pick up the new runtime.\n'
