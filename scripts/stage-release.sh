#!/bin/sh
# Lays out what a release archive carries on Linux: the morgan binary (the desktop
# app, which is also `morgan mcp`), the desktop entry and the hicolor icons.
#
#   scripts/stage-release.sh BINARY STAGE_DIR
set -eu

[ $# -eq 2 ] || { echo "usage: $0 BINARY STAGE_DIR" >&2; exit 2; }
bin=$1
stage=$2
root=$(cd "$(dirname "$0")/.." && pwd)

mkdir -p "$stage"
install -m755 "$bin" "$stage/morgan"
# No `install -D`: BSD/macOS install lacks it, so create the directories first.
mkdir -p "$stage/share/applications"
install -m644 "$root/packaging/linux/morgan.desktop" "$stage/share/applications/morgan.desktop"
for n in 16 24 32 48 64 128 256 512; do
	mkdir -p "$stage/share/icons/hicolor/${n}x${n}/apps"
	install -m644 "$root/assets/icons/png/morgan-$n.png" \
		"$stage/share/icons/hicolor/${n}x${n}/apps/morgan.png"
done
