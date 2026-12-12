#!/bin/sh
# Builds Morgan from this checkout and installs it under PREFIX:
#   macOS: PREFIX/Morgan.app, and PREFIX/bin/morgan linked to the `morgan` inside the app
#   Linux: PREFIX/bin/morgan (the app itself comes from the .deb or .rpm of a release)
# Morgan.app is not signed: Apple only trusts an unsigned app that was built on the same Mac, so on
# macOS it is always built here. The Homebrew formula (gustavofsantos/tap/morgan) and the mise
# plugin (metadata.lua, hooks/) run this script. Needs cargo; on macOS also node and pnpm.
set -eu

prefix=${1:?"uso: tools/install-from-source.sh PREFIX"}
cd "$(dirname "$0")/.."
export CARGO_TARGET_DIR="$PWD/target"

cargo build --release --locked -p morgan-cli
mkdir -p "$prefix/bin"

if [ "$(uname)" = Darwin ]; then
  triple=$(rustc -vV | sed -n 's/^host: //p')
  cp target/release/morgan "shells/tauri/binaries/morgan-$triple"
  pnpm install --frozen-lockfile
  pnpm --filter @morgan/shell-tauri tauri build --bundles app
  rm -rf "$prefix/Morgan.app"
  cp -R target/release/bundle/macos/Morgan.app "$prefix/"
  ln -sf ../Morgan.app/Contents/MacOS/morgan "$prefix/bin/morgan"
else
  cp target/release/morgan "$prefix/bin/morgan"
fi
