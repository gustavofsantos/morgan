# Morgan

Boards of notes for you and your agents. Whiteboards and taskboards on your own computer; Claude,
ChatGPT, Gemini or Cursor read and write them through MCP while you watch.

- **Local:** a SQLite file on your machine. Nothing leaves it.
- **One daemon:** `morgan daemon` owns the data and starts on its own; Morgan.app and `morgan mcp`
  talk to it, so an agent can work with the app closed and you see it live with the app open.
- **Addresses:** everything has one, `morgan://board/<id>`. Copy it from a board and hand it to an agent.

## Try it from a checkout

Needs Rust (stable), Node 24 with pnpm, and on Linux the Tauri system libraries
(`libwebkit2gtk-4.1-dev`, `librsvg2-dev`, `libayatana-appindicator3-dev`). With [mise](https://mise.jdx.dev):

```sh
mise run setup          # pnpm install
mise run app:install    # macOS: Morgan.app in /Applications and `morgan` in the PATH
                        # Linux: builds the .deb (or .rpm) and prints the install command
claude mcp add --scope user morgan -- morgan mcp
```

`mise run app` runs the app in development with its own data in `.morgan-dev/`. `mise run web` shows the
interface in a browser with an in-memory Morgan.

## Layout

| Path | What |
| --- | --- |
| `crates/protocol` | Types, addresses and the wire protocol (TypeScript generated with ts-rs) |
| `crates/core` | Rules: boards, notes, lines, changes and Undo |
| `crates/store-sqlite` | The SQLite store |
| `crates/mcp` | The MCP tools |
| `crates/daemon`, `crates/client` | The daemon and the client that reaches or starts it |
| `shells/cli` | The `morgan` binary (`daemon`, `mcp`) |
| `shells/tauri` | Morgan.app |
| `frontend/*` | The interface, its client port, the in-memory and Tauri clients |

More in `AGENTS.md` and `docs/`.
