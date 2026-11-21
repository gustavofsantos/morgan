# Morgan

Local-first, AI-native desktop app for boards, documents and tags.
Design: see the engineering doc linked in `AGENTS.md`.

## AI-native

Morgan treats AI agents as first-class users, not as an add-on feature. Agents and people work on the
same data, through the same store:

- **Shared state:** agent writes land in the same SQLite store and show up live in the app; there is no
  separate "AI copy" of your boards and documents.
- **Machine-readable surface:** the capabilities are explicit, typed MCP tools (`board_read`, `node_create`,
  `connection_create`, ...) that an agent can discover and compose.
- **Transparent and controllable:** you see what an agent changed, and can undo or correct it like any
  other edit.
- **Local-first:** your data stays on your machine; agents reach it through your own Claude Code session.

## Install the desktop app

On Linux (x86_64 or arm64), install the latest release, with its icon and desktop entry:

```sh
curl -fsSL https://raw.githubusercontent.com/gustavofsantos/morgan/main/install.sh | sh
```

It checks the download against the release checksums, puts `morgan` in `~/.local/bin` and the icons
and `morgan.desktop` under `~/.local/share`. Needs WebKitGTK (`libwebkit2gtk-4.1-0` on Debian or Ubuntu).
Run it again to upgrade; `--version v0.1.0` and `--dir DIR` pick a release and a folder. The same binary
is the MCP server: `claude mcp add --scope user morgan -- ~/.local/bin/morgan mcp`.

From a checkout, `make install-app` builds the app and installs the same layout (plus the Claude Code
registration) under `APP_PREFIX` (default `~/.local`); it needs Rust, pnpm and the Tauri system libraries.
`make uninstall-app` removes it.

Releases are built by `.github/workflows/release.yml` when a `v*` tag is pushed. The app icon sources
are in `assets/icons/svg/`.

## Install the MCP server

Needs Rust (stable) and Claude Code. From a checkout:

```sh
git clone git@github.com:gustavofsantos/morgan.git
cd morgan
make install
```

It builds the headless `morgan` binary (no GUI libraries needed), installs it to `~/.cargo/bin`, and
registers it with Claude Code for all your projects (`claude mcp add --scope user morgan -- ~/.cargo/bin/morgan mcp`).
Run it again to upgrade. Start a new Claude Code session and check with `claude mcp list`.

| Variable | What |
| --- | --- |
| `PREFIX` | Install root; the binary goes in `PREFIX/bin` (default: `$CARGO_INSTALL_ROOT`, else `~/.cargo`) |
| `SCOPE` | Claude Code scope: `user`, `local` or `project` (default: `user`) |

For example, `make install PREFIX=~/.local`. Remove it with `make uninstall` (same `PREFIX` and `SCOPE`).

## Layout

| Path | What |
| --- | --- |
| `crates/morgan-core` | Rust core shared by the app and the MCP server: data folder, SQLite store (WAL), migrations |
| `crates/morgan` | The `morgan` binary: Tauri desktop app, and `morgan mcp` (stdio MCP server) |
| `ui` | Web UI (Vite + React + TypeScript) shown inside the Tauri window |

Data lives in the platform data folder (`~/.local/share/morgan`, `~/Library/Application Support/morgan`),
never in a repository. Set `MORGAN_DATA_DIR` to use another folder.

## Prerequisites

- Rust (stable), Node 22+, pnpm
- Linux only: Tauri's system libraries
  (`sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev`)

## Commands

```sh
pnpm install                 # UI and Tauri CLI
pnpm dev                     # run the desktop app with hot reload
pnpm build                   # release bundle
cargo test --workspace       # Rust tests
cargo run -p morgan -- mcp   # MCP server on stdio
cargo build -p morgan --no-default-features   # headless build: MCP server only, no GUI libraries
```

Register a development build with Claude Code: `claude mcp add morgan -- /path/to/morgan mcp`
(or use `make install`, above).
