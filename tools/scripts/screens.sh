#!/bin/sh
# Saves the screens used to judge the interface to shots/<folder>/ (default: screens): the board,
# the list, an issue and an empty board, narrow and wide, always over the same data.
# Linux only: needs xvfb and imagemagick.
set -e
cd "$(dirname "$0")/../.."
out="$PWD/shots/${1:-screens}"
mkdir -p "$out"
cargo build -q -p morgan-issues-cli
cargo build -q -p morgan-issues-app --features driver --bin morgan-issues --example seed
target="${CARGO_TARGET_DIR:-target}/debug"
target=$(cd "$target" && pwd)
home=$(mktemp -d)
trap 'MORGAN_ISSUES_HOME="$home" "$target/mi" daemon stop >/dev/null 2>&1; rm -rf "$home"' EXIT
MORGAN_ISSUES_HOME="$home" MI="$target/mi" "$target/examples/seed"
for size in 1200x800 1920x1080; do
  width=${size%x*}
  # Each size starts from a first run, not from where the last one left the window.
  rm -f "$home/interface.json"
  MORGAN_ISSUES_HOME="$home" SIZE="$size" WIDTH="$width" OUT="$out" BIN="$target/morgan-issues" \
    WAYLAND_DISPLAY='' xvfb-run -a -s "-screen 0 ${size}x24" sh -c '
      pipe=$(mktemp -u); mkfifo "$pipe"
      GPUI_KIT_DRIVER=stdin GPUI_KIT_DRIVER_SIZE="$SIZE" "$BIN" <"$pipe" >"$OUT/driver-$WIDTH.log" & app=$!
      exec 3>"$pipe"
      do_() { echo "$*" >&3; sleep 1.5; }
      # The virtual display has no window manager, so two columns of it show beside the window.
      shot() { import -window root -crop +2+0 "$OUT/$1-$WIDTH.png"; }
      sleep 6
      shot board
      do_ click id:more; do_ "click label:\"View as list\""; shot list
      do_ click id:row-MOR-1; shot issue
      do_ click id:board-delivery; do_ click id:more; do_ "click label:\"View as board\""
      do_ click id:board-discovery; shot empty
      kill $app; rm "$pipe"'
done
echo "$out"
