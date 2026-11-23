#!/bin/sh
# Lays out what a release archive (and `make install-app`) carries for this OS.
#
#   scripts/stage-release.sh BINARY STAGE_DIR [VERSION]
#
# Linux: morgan, share/applications/morgan.desktop and the hicolor icons.
# macOS: morgan and Morgan.app (ad-hoc signed), which is what Spotlight finds.
# VERSION, such as v1.2.0, is written into the app's Info.plist.
set -eu

[ $# -ge 2 ] || { echo "usage: $0 BINARY STAGE_DIR [VERSION]" >&2; exit 2; }
bin=$1
stage=$2
version=${3:-0.0.0}
version=${version#v}
root=$(cd "$(dirname "$0")/.." && pwd)

mkdir -p "$stage"
install -m755 "$bin" "$stage/morgan"

case "$(uname -s)" in
Linux)
	# No `install -D`: BSD install lacks it, so create the directories first.
	mkdir -p "$stage/share/applications"
	install -m644 "$root/packaging/linux/morgan.desktop" "$stage/share/applications/morgan.desktop"
	for n in 16 24 32 48 64 128 256 512; do
		mkdir -p "$stage/share/icons/hicolor/${n}x${n}/apps"
		install -m644 "$root/assets/icons/png/morgan-$n.png" \
			"$stage/share/icons/hicolor/${n}x${n}/apps/morgan.png"
	done
	;;
Darwin)
	app="$stage/Morgan.app"
	rm -rf "$app"
	mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
	sed "s|<string>0.0.0</string>|<string>$version</string>|" "$root/packaging/macos/Info.plist" >"$app/Contents/Info.plist"
	cp "$root/crates/morgan/icons/icon.icns" "$app/Contents/Resources/Morgan.icns"
	install -m755 "$bin" "$app/Contents/MacOS/morgan"
	# Ad-hoc: stops the "damaged" prompt on Apple silicon, not Gatekeeper's
	# "unidentified developer" one.
	codesign --force --sign - "$app"
	;;
*)
	echo "stage-release.sh: unsupported OS $(uname -s)" >&2
	exit 1
	;;
esac
