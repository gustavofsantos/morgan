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
 a runner ─── morgan send / request (MCP) ────┤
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
| `shells/cli` (binary `morgan`) | daemon, client, protocol | Tauri, frontend, core |
| `shells/tauri` (Morgan.app) | client, frontend/* | core, store-sqlite |
| `frontend/protocol` | nothing (types generated from `crates/protocol`) | |
| `frontend/client` | frontend/protocol | `@tauri-apps/*`, `fetch` |
| `frontend/client-tauri` | frontend/client, `@tauri-apps/api` | frontend/app |
| `frontend/app` | frontend/protocol, frontend/client | `@tauri-apps/*`, `fetch` |

Cargo enforces the Rust side: a crate sees only what it declares. The frontend side is a lint rule
(`no-restricted-imports`) that fails CI when anything but `client-tauri` imports `@tauri-apps/*`.

The types that cross a boundary are born in `crates/protocol` and generated into
`frontend/protocol/src/generated` (ts-rs, `make protocol`). If the Rust changes, the frontend does
not compile until it follows.

## The core

Every call takes a context: the workspace and who acts (`Actor::Person` or `Actor::Agent { name }`).
Locally there is one workspace and the shell fills the actor; in the cloud the shell authenticates and
fills the same context. The core never sees a password or a sign-in token.

The core opens "the store of this workspace" through the `Store` port and does not know how many exist.
Every write is one **change**: a group of ops with an author. Every change emits an event with a
sequence number; the daemon pushes the stream to whoever subscribed. Undo and Revert write a new change
that restores the fields the reverted change set, unless someone wrote them since.

**Write tokens.** An agent writes to a board only with a write token of that board (`token_acquire`,
passed as `token` on every write, given back with `token_release`). Several agents hold tokens on the
same board at once: what a token holds is notes. It holds the notes named in `token_acquire`'s `notes`
(all of them or none), the notes it creates and the notes it writes. While it is active no other agent
writes those notes, nor creates or archives a line that touches one, and the write is refused as
`Locked`, naming the holder. The board itself (its title, columns, archiving it) changes only while no
other agent holds a token on it. An agent's own tokens, on one connection, never stand in its way, so a
note sent to a taskboard stays held. The person at the app needs no token and is never blocked. Creating
a board needs no token. A token is a lease: it ends after 10 minutes without a write (each write renews
it) and when its agent's connection closes, and it works only on the connection that got it; its notes
are free again. Every change made with a token carries the token's `work` id, never the token itself,
so the app can show and undo an agent's work as one. The work's start and end reach the app as `work`
messages, and `listWorks` gives the works in progress. Tokens live in the daemon's memory: a restart
ends them all. For now every request is granted when its notes are free; an approval step can come
later in `acquire_token`.

**Diagrams.** A diagram is a frame on a board with its members (notes that name a node type) and typed
connections (lines with an edge type). The core owns membership, the notation and the revision: a
`diagram_apply` batch is refused with `REVISAO_DESATUALIZADA` when its revision is old, and otherwise applies
all of its operations in one change. The MCP server exposes `diagram_read` (ids, types, members, connections,
annotations; no coordinates) and `diagram_apply`. The app shows an agent's work as "Agente do quadro".

**Addenda and tokens.** Adding or removing an addendum (`note_add_addendum`, `note_remove_addendum`) needs
a write token of the note's board, like every agent write, but it neither holds the note nor is refused
when another agent holds it: an addendum never writes the note's fields. In `Grant::allows` an addendum
checks only the board, and `held()` is empty for it. The app hears an agent's addendum on the event
stream (`Event.addenda`) and marks it new until the person opens the stack; that mark is app state only
and is never stored.

**Comments and tokens.** A comment on a task (`task_comment`, `task_comment_update`, `task_comment_remove`)
follows the addendum's pattern: a write token of the task's board, no hold on the task, `Grant::allows`
checks only the board. The app sees an agent's comment when the board's change event makes it read the
board again.

**Opening links.** The app never imports Tauri, so `MorganClient` has `openUrl(url)` for the http(s)
links in addenda. The Tauri shell implements it with its own `open_url` command (http and https only,
handed to `open` on macOS or `xdg-open` on Linux); the web dev shell uses `window.open`.

## The daemon

One process owns the database: `morgan daemon`. The app and `morgan mcp` never open SQLite; they talk
to the daemon over a unix socket with the same commands and events the cloud will speak over HTTP.

- **One binary:** `morgan` has the subcommands `daemon` and `mcp`, and commands for programs (below). In Morgan.app it sits next to the
  app executable; the Homebrew formula and the mise plugin link it into the PATH. The app calls it by its own path.
- **On demand:** a client tries the socket and, when nobody answers, spawns `morgan daemon` and waits.
  A single-instance lock (`flock` on `daemon.lock` beside the socket) keeps one running; the OS frees
  the lock when the daemon dies, and a free lock means a stale socket that can be removed.
- **Idle shutdown:** with no client connected and no agent run queued for a few minutes, the daemon exits.
- **Agent runs:** a message to a mailbox wakes its agent. The daemon keeps one queue per mailbox and
  runs one call at a time: the core renders the agent's command template and the `$MORGAN_*` variables
  (`start_run`: `MORGAN_PROMPT`, `MORGAN_PROMPT_FULL`, `MORGAN_INSTRUCTIONS`, `MORGAN_SESSION`,
  `MORGAN_MODEL`, `MORGAN_THREAD`, `MORGAN_KEY`, `MORGAN_MAILBOX`, `MORGAN_REPOS`, `MORGAN_REPO_<n>`), the
  daemon writes the prompt to a file (`MORGAN_PROMPT_FILE`) and spawns `$SHELL -l -i -c <command>` in the
  agent's first repository with stdin closed, stdout and stderr on pipes and a 30-minute limit
  (`MORGAN_RUN_TIMEOUT_SECS`), and the core reads the answer and the session where the agent's `output`
  says and posts the answer as the agent's message (`finish_run`). A failed run posts what went wrong in the thread. While it runs, the agent shows as a
  work on its mailbox.
- **Command test:** `testAgent` (the agent settings' Test button) runs the settings as the form has them
  once, the same way, with a short fixed prompt and no thread, then asks the same login shell for its
  `PATH` and where it finds the command's first word. Nothing is written. The daemon answers it on its own
  task, so the connection keeps serving other commands while the agent thinks.
- **Approval gate:** at start the daemon writes `gates/claude.json` in the data folder if it is not there
  (never over the person's edits): Claude Code settings with a `PreToolUse` hook that runs
  `morgan request park --hook claude` for MCP tools whose name starts with a writing verb. A run gets its
  path in `MORGAN_GATE_CLAUDE` and its agent's name in `MORGAN_AGENT`; an agent opts in with
  `--settings "$MORGAN_GATE_CLAUDE"`. The hook parks the call in the run's thread and denies it; outside a
  Morgan run it lets the call through. Every tick, parked requests past their time expire.
- **Folder:** `~/.morgan/` on macOS, `$XDG_RUNTIME_DIR/morgan/` on Linux (`~/.morgan/` as fallback),
  mode 0700. `MORGAN_HOME` overrides it. The database lives in the platform data folder
  (`MORGAN_DATA_DIR` overrides it).
- **Handshake:** the first line of every connection is a hello with the protocol version, the build's
  version and the client kind (`app` or `mcp`). An older client is refused with "Atualize o Morgan"; a
  newer one gets `Outdated`, and the old daemon steps down so the client spawns its own.
- **MCP inside the daemon:** an `mcp` connection carries the MCP protocol itself. `morgan mcp` only
  spawns the daemon if needed and copies bytes between stdio and the socket. The client's
  `clientInfo.name` becomes the author of its changes.
- **Commands for programs:** `morgan send`, `morgan mailboxes`, `morgan threads` and `morgan thread`
  (and `morgan request …`) are MCP clients: each opens an `mcp` connection named after `--from` and
  calls one tool (`mailbox_send`, `mailboxes_list`, `mailbox_threads`, `read`), so a program that uses
  the CLI and an agent that uses MCP get the same fields, rules and answers. `--json` prints one line;
  the exit code is 0 (done, also a `--once` already sent), 2 (wrong use), 3 (not found) or 4 (the
  daemon didn't answer). A tool's error carries its code in `structuredContent.error`.
- **Deadlines:** every request has a timeout, so a stuck daemon shows "O Morgan não responde".

## The app

`shells/tauri` is the composition root of the app: its web entry mounts `frontend/app` with the
Tauri client, and its Rust side forwards each `invoke` to the daemon through `crates/client` and
re-emits the daemon's events as Tauri events. `pnpm web` and the UI tests mount the same app with the
in-memory client from `frontend/client`.

Addresses open the app: `morgan://board/<id>` is registered as a deep link.

Notes are drawn as Markdown in `frontend/app/src/markdown`: react-markdown with remark-gfm and one small
remark plugin of our own (each line its own line, HTML as text, `morgan://` addresses as links). KaTeX
(```math blocks) and Mermaid 11 (```mermaid blocks, `securityLevel: 'strict'`) are bundled and loaded
with a dynamic `import()` when the first note needs them; one app-level actor (`markdown/machine.ts`)
draws diagrams one at a time, keeps the last 200 drawings in memory and reads the titles of `morgan://`
links. A drawn diagram is shown as an `<img>` of its SVG, so its markup never runs in the page.

## Packaging

- macOS: Morgan.app is not signed, so it is built on the user's Mac. `tools/install-from-source.sh PREFIX`
  builds `morgan` and Morgan.app and installs them under PREFIX (on Linux, only `morgan`). Two
  installers run it: the Homebrew formula in `gustavofsantos/homebrew-tap` (`Formula/morgan.rb`) and the
  mise plugin at the root of this repository (`metadata.lua`, `hooks/`). `cargo install ... morgan-cli`
  installs only `morgan`. From a checkout, `make app-install` does the same. Opening a downloaded app
  without a warning would need Apple signing and notarization.
- Releases: `.github/workflows/release.yml` builds the .deb and .rpm on a `v*` tag.
  How versions are numbered and a release is cut: "Versions and releases" in `AGENTS.md`.
- Linux: `.deb` and `.rpm` from Tauri, each with the app and `morgan` in `/usr/bin`.
