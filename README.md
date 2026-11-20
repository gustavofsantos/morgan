# Morgan

Local-first desktop app for boards, documents and tags, with an MCP server so Claude Code can work on them.
Design: see the engineering doc linked in `AGENTS.md`.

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

Register with Claude Code: `claude mcp add morgan -- /path/to/morgan mcp`.
