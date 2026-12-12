# Architecture

Morgan is one Rust core with several shells around it (ports and adapters; functional core,
imperative shell). The first delivery is local: a native Tauri app and a `morgan` binary, data in one
SQLite file on the person's disk. A cloud product later swaps the shell, not the core.

```
            ┌──────────── shells/tauri (Morgan.app) ───────────┐
            │  frontend/app (React)  ──  frontend/client-tauri │
            │            │ Tauri IPC                            │
            │      crates/client ─────────────┐                │
            └─────────────────────────────────┼────────────────┘
                                              │ unix socket, JSON lines
 Claude Code ── stdio ── morgan mcp ──────────┤ (crates/client)
                                              ▼
                              morgan daemon (crates/daemon)
                              ├── crates/mcp   (MCP tools, rmcp)
                              ├── crates/core  (boards, notes, lines, changes, events)
                              └── crates/store-sqlite (the only code that opens the file)
```

## Packages

| Package | May depend on | Never depends on |
| --- | --- | --- |
| `crates/protocol` | serde | anything of Morgan |
| `crates/core` | protocol, the `Store` port it defines | Tauri, sockets, SQLite |
| `crates/store-sqlite` | core (implements its port), rusqlite | Tauri |
| `crates/mcp` | core, protocol, rmcp | transport, Tauri |
| `crates/daemon` | core, store-sqlite, mcp, protocol | Tauri, frontend |
| `crates/client` | protocol | core, store-sqlite |
| `shells/cli` (binary `morgan`) | daemon, client | Tauri, frontend |
| `shells/tauri` (Morgan.app) | client, frontend/* | core, store-sqlite |
| `frontend/protocol` | nothing (types generated from `crates/protocol`) | |
| `frontend/client` | frontend/protocol | `@tauri-apps/*`, `fetch` |
| `frontend/client-tauri` | frontend/client, `@tauri-apps/api` | frontend/app |
| `frontend/app` | frontend/protocol, frontend/client | `@tauri-apps/*`, `fetch` |

Cargo enforces the Rust side: a crate sees only what it declares. The frontend side is a lint rule
(`no-restricted-imports`) that fails CI when anything but `client-tauri` imports `@tauri-apps/*`.

The types that cross a boundary are born in `crates/protocol` and generated into
`frontend/protocol/src/generated` (ts-rs, `mise run protocol`). If the Rust changes, the frontend does
not compile until it follows.

## The core

Every call takes a context: the workspace and who acts (`Actor::Person` or `Actor::Agent { name }`).
Locally there is one workspace and the shell fills the actor; in the cloud the shell authenticates and
fills the same context. The core never sees a password or a sign-in token.

The core opens "the store of this workspace" through the `Store` port and does not know how many exist.
Every write is one **change**: a group of ops with an author. Every change emits an event with a
sequence number; the daemon pushes the stream to whoever subscribed. Undo and Revert write a new change
that restores the fields the reverted change set, unless someone wrote them since.

**Write tokens.** An agent writes to a board only with that board's write token (`token_acquire`,
passed as `token` on every write, given back with `token_release`). While a token is active no other
agent gets one for the board; the person at the app needs none and is never blocked. Creating a board
needs no token. A token is a lease: it ends after 10 minutes without a write (each write renews it) and
when its agent's connection closes, and it works only on the connection that got it. Every change made
with a token carries the token's `work` id, never the token itself, so the app can show and undo an
agent's work as one. The work's start and end reach the app as `work` messages, and `listWorks` gives
the works in progress. Tokens live in the daemon's memory: a restart ends them all. For now every request
is granted when the board is free; an approval step can come later in `acquire_token`.

## The daemon

One process owns the database: `morgan daemon`. The app and `morgan mcp` never open SQLite; they talk
to the daemon over a unix socket with the same commands and events the cloud will speak over HTTP.

- **One binary:** `morgan` has the subcommands `daemon` and `mcp`. In Morgan.app it sits next to the
  app executable; the Homebrew cask links it into the PATH. The app calls it by its own path.
- **On demand:** a client tries the socket and, when nobody answers, spawns `morgan daemon` and waits.
  A single-instance lock (`flock` on `daemon.lock` beside the socket) keeps one running; the OS frees
  the lock when the daemon dies, and a free lock means a stale socket that can be removed.
- **Idle shutdown:** with no client connected for a few minutes, the daemon exits.
- **Folder:** `~/.morgan/` on macOS, `$XDG_RUNTIME_DIR/morgan/` on Linux (`~/.morgan/` as fallback),
  mode 0700. `MORGAN_HOME` overrides it. The database lives in the platform data folder
  (`MORGAN_DATA_DIR` overrides it).
- **Handshake:** the first line of every connection is a hello with the protocol version and the
  client kind (`app` or `mcp`). A different version is refused with "Atualize o Morgan".
- **MCP inside the daemon:** an `mcp` connection carries the MCP protocol itself. `morgan mcp` only
  spawns the daemon if needed and copies bytes between stdio and the socket. The client's
  `clientInfo.name` becomes the author of its changes.
- **Deadlines:** every request has a timeout, so a stuck daemon shows "O Morgan não responde".

## The app

`shells/tauri` is the composition root of the app: its web entry mounts `frontend/app` with the
Tauri client, and its Rust side forwards each `invoke` to the daemon through `crates/client` and
re-emits the daemon's events as Tauri events. `pnpm web` and the UI tests mount the same app with the
in-memory client from `frontend/client`.

Addresses open the app: `morgan://board/<id>` is registered as a deep link.

## Packaging

- macOS: `Casks/morgan.rb` (this repository is the tap) installs Morgan.app from the latest release and
  links the `morgan` inside it. It needs downloadable releases; until then `mise run app:install` builds
  and installs from a checkout. Opening without a warning needs Apple signing and notarization.
- Releases: `.github/workflows/release.yml` builds the dmg, .deb and .rpm on a `v*` tag.
- Linux: `.deb` and `.rpm` from Tauri, each with the app and `morgan` in `/usr/bin`.
