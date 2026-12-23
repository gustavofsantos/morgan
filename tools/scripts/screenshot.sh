#!/bin/sh
# Opens Morgan Issues and saves what it draws to shots/<name>.png (default: app).
# macOS: the Kit's driver renders the window. Linux: the driver cannot yet, so the app runs in a
# virtual display that is captured (needs xvfb and imagemagick).
set -e
cd "$(dirname "$0")/../.."
name=${1:-app}
mkdir -p shots
out="$PWD/shots/$name.png"
cargo build -p morgan-issues-cli
cargo build -p morgan-issues-app --features driver
bin="${CARGO_TARGET_DIR:-target}/debug/morgan-issues"
if [ "$(uname)" = Darwin ]; then
  { sleep 3; printf 'screenshot %s\n' "$out"; sleep 2; } |
    GPUI_KIT_DRIVER=stdin GPUI_KIT_DRIVER_SIZE=1200x800 "$bin" &
  app=$!
  sleep 8
  kill "$app" 2>/dev/null || true
else
  GPUI_KIT_DRIVER_SIZE=1200x800 OUT="$out" BIN="$bin" WAYLAND_DISPLAY='' \
    xvfb-run -a -s "-screen 0 1200x800x24" sh -c '
      GPUI_KIT_DRIVER=socket:/tmp/morgan-shot.$$ "$BIN" & app=$!
      sleep 8
      import -window root "$OUT"
      kill $app'
fi
echo "$out"
