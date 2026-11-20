# Architecture

Morgan is a local-first desktop app for infinite boards, documents and tags. This file is a short
copy of the architecture part of the engineering doc, which stays the source for decisions.

## Two processes, one core, one store

```
          You                            Claude Code
           │                                  │ stdio
           ▼                                  ▼
┌─ Desktop app (Tauri 2) ──┐      ┌─ morgan mcp ─────────────┐
│ Web UI (React)           │      │ MCP tools                │
│ Rust core (morgan-core)  │      │ Rust core (same library) │
└────────────┬─────────────┘      └────────────┬─────────────┘
             └──────────► SQLite (WAL) ◄───────┘
```

- **The app** (`crates/morgan`, Tauri 2) hosts the React UI (`packages/ui`) and the Rust core.
- **`morgan mcp`** is a subcommand of the same binary. Claude Code spawns it over stdio. It links the
  same core and writes straight to SQLite, so it works while the app is closed.
- **`morgan-core`** (`crates/morgan-core`) holds the commands, CRDT handling, tags and search. Because
  both processes run it, a tool call and a click change data the same way.
- Neither process is a daemon. They share one SQLite file in WAL mode, in the app's own data folder,
  never inside a work repository.

## UI and core are CRDT peers

Boards, docs and post-its are **Automerge** documents. The UI and the core are not client and server:
each holds a replica (Automerge compiled to WASM on the UI side). The MCP server, and later agents,
are further peers. The bridge speaks the CRDT sync protocol, so the limits of the UI are the limits
of the CRDT schema.

| Message     | Direction | Carries                                                       |
|-------------|-----------|---------------------------------------------------------------|
| `sync`      | both ways | Automerge changes (binary deltas) per doc                     |
| `awareness` | both ways | cursors, selections, presence of you and agents               |
| `query`     | UI → core | reads of derived indexes: search, tags, library, placements   |

The editor (ProseMirror) is a view bound to the doc structure; it never owns the data. Concurrent
edits from the UI and another peer converge without locks.

Every UI interaction (select, drag, resize, connect, edit, ⌘K) is an explicit **XState v5** machine,
unit-tested without the DOM.

## How the app sees MCP writes

There is no push channel between the two processes. Every write appends rows to `doc_changes`. The
app polls the highest `doc_changes.seq` every 250 ms; when it moved, the app loads only the rows past
its cursor, applies them to its replicas and redraws. The indexer follows the same log from
`meta.indexed_seq`. See [data-model.md](data-model.md).

## Not built yet

- Markdown export: when built, `.md` files are written from the CRDT and never read back.
- Multi-device: the database is never replicated. Devices would exchange Automerge sync messages per
  doc, and each machine keeps its own SQLite store and rebuilds its own indexes.
