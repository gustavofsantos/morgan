# tools

What keeps the repository in order. None of it ships.

- `checks`: repository rules as tests: crate edges, file size, tests outside production files,
  colours and filled buttons only from `morgan-ui`, and `CLAUDE.md` files that are short, name real
  paths and map every crate. A new crate goes in `EDGES` and in the map of the root `CLAUDE.md`.
- `scripts`: what `make` runs for installing, screenshots and unused public functions.
- `hooks/check-edited.sh`: Claude Code runs it after each edit of a Rust file: it formats the file
  and lints its crate. What it prints must be fixed, not silenced.
- `judge/BRIEFING.md`: for an agent that compares two versions of the interface without knowing
  which is newer. `make screens NAME=<folder>` draws the screens it looks at (Linux only).
