#!/bin/sh
# Claude Code runs this after editing a file: format it and lint the crate it belongs to, so a
# problem shows up right away. Exit 2 sends the output back to the model.
file=$(sed -n 's/.*"file_path" *: *"\([^"]*\)".*/\1/p' | head -n 1)
case "$file" in *.rs) ;; *) exit 0 ;; esac
dir=$(dirname "$file")
while [ "$dir" != / ] && [ ! -f "$dir/Cargo.toml" ]; do dir=$(dirname "$dir"); done
[ -f "$dir/Cargo.toml" ] || exit 0
rustfmt --edition 2024 "$file" || exit 2
cargo clippy --quiet --manifest-path "$dir/Cargo.toml" --all-targets -- -D warnings >&2 || exit 2
