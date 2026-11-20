# Morgan

Local-first desktop app for boards, documents and tags, with an MCP server so Claude Code can work on them.
Design: see the engineering doc linked in `AGENTS.md`.

## Install the MCP server

Needs Rust (stable) and Claude Code. From a checkout:

```sh
git clone git@github.com:gustavofsantos/morgan.git
cd morgan
./install.sh
```

It builds the headless `morgan` binary (no GUI libraries needed), puts it in `~/.local/bin`, and
registers it with Claude Code for all your projects (`claude mcp add --scope user morgan -- ~/.local/bin/morgan mcp`).
Run it again to upgrade. Start a new Claude Code session and check with `claude mcp list`.

| Option | What |
| --- | --- |
| `--dir DIR` | Where to put the binary (default: `~/.local/bin`) |
| `--scope SCOPE` | Claude Code scope: `user`, `local` or `project` (default: `user`) |
| `--no-register` | Only install the binary; skip `claude mcp add` |

Remove it with `claude mcp remove --scope user morgan && rm ~/.local/bin/morgan`.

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
(or use `./install.sh`, above).
