#!/usr/bin/env bash
# Installs Morgan Issues and the mi command for this user, or removes them. The data is never touched.
#
#   install.sh install|uninstall
#
# PROFILE=debug builds faster. APP_DIR (macOS), BIN_DIR and DATA_DIR (Linux) change where things go.
set -euo pipefail

cd "$(dirname "$0")/../.."

PROFILE=${PROFILE:-release}
TARGET=${CARGO_TARGET_DIR:-target}/$PROFILE
ASSETS=issues/app/assets
NAME="Morgan Issues"

if [ "$(uname)" = Darwin ]; then
  APP_DIR=${APP_DIR:-/Applications}
  if [ -z "${BIN_DIR:-}" ]; then
    BIN_DIR=/opt/homebrew/bin
    [ -w "$BIN_DIR" ] || BIN_DIR=$HOME/.local/bin
  fi
else
  BIN_DIR=${BIN_DIR:-$HOME/.local/bin}
  DATA_DIR=${DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}}
fi

# Another program may be called mi: only ours is replaced or removed.
ours() {
  [ ! -e "$1" ] || grep -q "$NAME" "$1"
}

build() {
  local flags=(--locked -p morgan-issues-cli -p morgan-issues-app)
  [ "$PROFILE" = debug ] || flags+=(--release)
  cargo build "${flags[@]}"
}

# A running daemon is the old program: it stops, and the next command starts the new one.
stop_daemon() {
  [ ! -x "$1" ] || "$1" daemon stop >/dev/null
}

install_macos() {
  local app="$APP_DIR/$NAME.app" version
  version=$(cargo pkgid -p morgan-issues-app | sed 's/.*[#@]//')
  # An open window is the old program too: opening the app again would only bring it forward.
  local reopen=
  if pkill -f "^$app/Contents/MacOS/morgan-issues" 2>/dev/null; then reopen=1; fi
  stop_daemon "$app/Contents/MacOS/mi"
  rm -rf "$app"
  mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" "$BIN_DIR"
  cp "$TARGET/morgan-issues" "$TARGET/mi" "$app/Contents/MacOS/"
  cp "$ASSETS/icon.icns" "$app/Contents/Resources/"
  cat >"$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>$NAME</string>
  <key>CFBundleDisplayName</key><string>$NAME</string>
  <key>CFBundleIdentifier</key><string>dev.gsantos.morgan-issues</string>
  <key>CFBundleExecutable</key><string>morgan-issues</string>
  <key>CFBundleIconFile</key><string>icon.icns</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$version</string>
  <key>CFBundleVersion</key><string>$version</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST
  codesign --force --deep --sign - "$app"
  ln -sfn "$app/Contents/MacOS/mi" "$BIN_DIR/mi"
  [ -z "$reopen" ] || open "$app"
  echo "$NAME installed at $app"
}

install_linux() {
  local size
  stop_daemon "$BIN_DIR/mi"
  mkdir -p "$BIN_DIR" "$DATA_DIR/applications"
  install -m 755 "$TARGET/morgan-issues" "$TARGET/mi" "$BIN_DIR/"
  for size in 32 128 256 512; do
    mkdir -p "$DATA_DIR/icons/hicolor/${size}x$size/apps"
    install -m 644 "$ASSETS/icon-$size.png" "$DATA_DIR/icons/hicolor/${size}x$size/apps/morgan-issues.png"
  done
  cat >"$DATA_DIR/applications/morgan-issues.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=$NAME
Comment=Issues for you and your agents
Exec="$BIN_DIR/morgan-issues"
Icon=morgan-issues
Categories=Office;ProjectManagement;
Terminal=false
StartupWMClass=morgan-issues
DESKTOP
  echo "If it is open, close it and open it again to get this version"
  echo "$NAME installed: open it from your applications, or run $BIN_DIR/morgan-issues"
}

install_app() {
  if ! ours "$BIN_DIR/mi"; then
    echo "$BIN_DIR/mi is another program: move it, or choose another folder with BIN_DIR=" >&2
    exit 1
  fi
  build
  if [ "$(uname)" = Darwin ]; then install_macos; else install_linux; fi
  echo "The mi command is at $BIN_DIR/mi"
  case ":$PATH:" in
    *":$BIN_DIR:"*) ;;
    *) echo "Add $BIN_DIR to your PATH so agents can run mi" ;;
  esac
}

uninstall_app() {
  if [ "$(uname)" = Darwin ]; then
    stop_daemon "$APP_DIR/$NAME.app/Contents/MacOS/mi"
    # The link first: once the app is gone it points nowhere.
    if [ -L "$BIN_DIR/mi" ] && ours "$BIN_DIR/mi"; then rm "$BIN_DIR/mi"; fi
    rm -rf "$APP_DIR/$NAME.app"
  else
    if ours "$BIN_DIR/mi"; then
      stop_daemon "$BIN_DIR/mi"
      rm -f "$BIN_DIR/mi"
    fi
    rm -f "$BIN_DIR/morgan-issues" "$DATA_DIR/applications/morgan-issues.desktop"
    rm -f "$DATA_DIR"/icons/hicolor/*/apps/morgan-issues.png
  fi
  echo "$NAME removed. Your issues stay where they were."
}

case "${1:-}" in
  install) install_app ;;
  uninstall) uninstall_app ;;
  *)
    echo "usage: install.sh install|uninstall" >&2
    exit 2
    ;;
esac
