# Morgan

Boards of notes for you and your agents. Whiteboards and taskboards on your own computer; Claude,
ChatGPT, Gemini or Cursor read and write them through MCP while you watch.

- **Local:** a SQLite file on your machine. Nothing leaves it.
- **One daemon:** `morgan daemon` owns the data and starts on its own; Morgan.app and `morgan mcp`
  talk to it, so an agent can work with the app closed and you see it live with the app open.
- **Addresses:** everything has one, `morgan://board/<id>`. Copy it from a board and hand it to an agent.

## Install

Every install builds a release: a `v*` tag on `main`. Work on `develop` reaches users only through a new
release. Morgan.app is not signed, so on macOS each way below builds it on your Mac (a few minutes).
They need Rust; on macOS also Node and pnpm (Homebrew installs them for you).

| How | Install | Update | macOS | Linux |
| --- | --- | --- | --- | --- |
| Homebrew | `brew install gustavofsantos/tap/morgan` | `brew upgrade morgan` | Morgan.app and `morgan` | `morgan` |
| mise | `mise use -g vfox:gustavofsantos/morgan` | `mise up vfox:gustavofsantos/morgan` | Morgan.app in /Applications and `morgan` | `morgan` |
| cargo | `cargo install --locked --git https://github.com/gustavofsantos/morgan --tag v0.3.1 morgan-cli` | the same with the new tag | `morgan` | `morgan` |

- **Homebrew:** the formula is in [gustavofsantos/homebrew-tap](https://github.com/gustavofsantos/homebrew-tap)
  and points at one release. The app stays in `$(brew --prefix)/opt/morgan`; `brew info morgan` shows how
  to link it into /Applications.
- **mise:** this repository is also a mise plugin (`metadata.lua`, `hooks/`), read from `main`. Its
  versions are the release tags: `mise ls-remote vfox:gustavofsantos/morgan`.
- **cargo:** only the `morgan` command (daemon and MCP), which is all an agent needs; the app needs one
  of the ways above.
- **Linux app:** the `.deb` or `.rpm` of a [release](https://github.com/gustavofsantos/morgan/releases),
  or `make app-install` from a checkout.

While the repository is private, each of these clones it with your git credentials
(`gh auth setup-git` sets them up; cargo also needs `CARGO_NET_GIT_FETCH_WITH_CLI=true`).

Then connect an agent:

```sh
claude mcp add --scope user morgan -- morgan mcp
```

A program (a runner that fetches tickets, a CI monitor) writes to a mailbox with the same tools, from
the shell:

```sh
morgan send sup-triage --key jira:SUP-123 --once jira:SUP-123@2026-12-21T14:02 \
  --subject 'SUP-123 · Boleto gerado em dobro' --body-file /tmp/SUP-123.md --json
```

`morgan --help` lists the commands.

## Try it from a checkout

Needs Rust (stable), Node 24 with pnpm, and on Linux the Tauri system libraries
(`libwebkit2gtk-4.1-dev`, `librsvg2-dev`, `libayatana-appindicator3-dev`). [mise](https://mise.jdx.dev)
installs the tool versions in `mise.toml`; the tasks are in the `Makefile` (`make help` lists them):

```sh
mise install        # Rust, Node and pnpm
make setup          # pnpm install
make app-install    # macOS: Morgan.app in /Applications and `morgan` in the PATH
                    # Linux: builds the .deb (or .rpm) and prints the install command
claude mcp add --scope user morgan -- morgan mcp
```

`make app` runs the app in development with its own data in `.morgan-dev/`. `make web` shows the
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
