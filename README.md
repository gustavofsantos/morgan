# Morgan

Boards of notes for you and your agents. Whiteboards and taskboards on your own computer; Claude,
ChatGPT, Gemini or Cursor read and write them through MCP while you watch.

- **Local:** a SQLite file on your machine. Nothing leaves it.
- **One daemon:** `morgan daemon` owns the data and starts on its own; Morgan.app and `morgan mcp`
  talk to it, so an agent can work with the app closed and you see it live with the app open.
- **Addresses:** everything has one, `morgan://board/<id>`. Copy it from a board and hand it to an agent.

## Install

Morgan.app is not signed, so on macOS every way below builds it on your Mac (a few minutes). They need
Rust; on macOS also Node and pnpm (Homebrew installs them for you).

| How | Command | macOS | Linux |
| --- | --- | --- | --- |
| Homebrew | `brew install --HEAD gustavofsantos/tap/morgan` | Morgan.app and `morgan` | `morgan` |
| mise | `mise plugins install morgan https://github.com/gustavofsantos/morgan#develop`<br>`mise use -g morgan@develop` | Morgan.app in /Applications and `morgan` | `morgan` |
| cargo | `cargo install --locked --git https://github.com/gustavofsantos/morgan --branch develop morgan-cli` | `morgan` | `morgan` |

- **Homebrew:** the formula is in [gustavofsantos/homebrew-tap](https://github.com/gustavofsantos/homebrew-tap).
  The app stays in `$(brew --prefix)/opt/morgan`; `brew info morgan` shows how to link it into /Applications.
- **mise:** this repository is also a mise plugin (`metadata.lua`, `hooks/`). Its versions are the `v*`
  tags (`mise ls-remote morgan`) and `develop`, the newest commit. Once `main` has the plugin (the next
  release), `#develop` can go: `mise use -g vfox:gustavofsantos/morgan`.
- **cargo:** only the `morgan` command (daemon and MCP), which is all an agent needs; the app needs the
  bundling above. With a released tag, use `--tag vX.Y.Z` instead of `--branch develop`.
- **Linux app:** the `.deb` or `.rpm` of a [release](https://github.com/gustavofsantos/morgan/releases),
  or `mise run app:install` from a checkout.

While the repository is private, each of these clones it with your git credentials
(`gh auth setup-git` sets them up; cargo also needs `CARGO_NET_GIT_FETCH_WITH_CLI=true`).

Then connect an agent:

```sh
claude mcp add --scope user morgan -- morgan mcp
```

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
| `tools/install-from-source.sh` | Builds and installs Morgan; Homebrew and mise run it |
| `metadata.lua`, `hooks/` | The mise plugin |

More in `AGENTS.md` and `docs/`.
