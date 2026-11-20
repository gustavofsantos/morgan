# Architecture

Morgan is a local-first desktop app for infinite boards, documents and tags. This file is a short
copy of the architecture part of the engineering doc, which stays the source for decisions.

## Two processes, one core, one store

```mermaid
flowchart TD
    you([You])
    cc([Claude Code])
    subgraph app["Desktop app (Tauri 2)"]
        ui["Web UI (React)"]
        core1["Rust core (morgan-core)"]
        ui --> core1
    end
    subgraph mcp["morgan mcp"]
        tools["MCP tools"]
        core2["Rust core (same library)"]
        tools --> core2
    end
    db[("SQLite (WAL)")]
    you --> ui
    cc -- stdio --> tools
    core1 --> db
    core2 --> db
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

**Editor binding: custom.** Morgan writes its own ProseMirror binding over the `blocks` map
(spike #15). `@automerge/prosemirror` keeps the body as one rich-text object, so a block move is a
delete plus reinsert and a peer's concurrent edit lands in the neighbouring block. The custom binding
moves a block by writing only its `order` key. Rules found in the spike: `order` and `type` are
`ImmutableString` (plain strings become Text and interleave on concurrent moves); remote merges are
applied with `addToHistory=false` so undo never reverts a peer's edit; in-block text steps map to
`Automerge.splice`; ProseMirror-side block moves must be mapped to `order` changes (not done in the
spike); table columns need their own identity.

Every UI interaction (select, drag, resize, connect, edit, ⌘K) is an explicit **XState v5** machine,
unit-tested without the DOM.

## How the app sees MCP writes

There is no push channel between the two processes. Every write appends rows to `doc_changes`. The
app polls the highest `doc_changes.seq` every 250 ms; when it moved, the app loads only the rows past
its cursor, applies them to its replicas and redraws. The indexer follows the same log from
`meta.indexed_seq`. See [data-model.md](data-model.md).

## UI conventions (`ui/src/board/`)

- **Machines** hold interaction state, one per concern (`selection`, `viewport`, `connections`, `labelEditor`, `saveMachine`, `boardLoader`), named `<concern>.ts` with a `<concern>.test.ts` that runs without the DOM. Side effects are machine actions or actors, never `useEffect`.
- **Components** (`.tsx`) render and wire events to machines. Domain rules and CRDT writes live in plain `.ts` files: `commandRules.ts` (pure decisions for Enter, Delete, undo, double-click: no DOM, unit-tested), `commands.ts` (reads state, applies the decision), `gestures.ts` (pointer/DOM routing, `bindViewport`), `replicas.ts` (writes).
- **Replica is the data source.** Components derive nodes and edges from the replica snapshot (`useMemo` on `board.doc`); no second copy in React state.
- **One way to the core:** `core.ts` is the only module that calls `invoke` for board data. A new transport replaces it.
- **Hot paths stay imperative.** Pointer-move, wheel and rAF painting live in `gestures.ts` and write straight to the DOM; routing them through React or machine-per-event indirection would cost frames. Discrete commands (keys, double-click) go through the pure rules instead.
- **Re-render budget:** per-node components are `memo`ized with stable props (actors, replicas) so editing one node does not re-render the rest; set lookups instead of `includes` in render paths.

## Not built yet

- Markdown export: when built, `.md` files are written from the CRDT and never read back.
- Multi-device: the database is never replicated. Devices would exchange Automerge sync messages per
  doc, and each machine keeps its own SQLite store and rebuilds its own indexes.
