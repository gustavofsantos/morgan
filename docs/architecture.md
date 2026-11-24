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
- **`morgan-tools`** (`crates/morgan-tools`) is the tool registry: each tool is a name, a description,
  input and output JSON schemas and a handler over the core's `Store`. `morgan mcp` is a thin `rmcp`
  adapter over it (list tools, call a tool, map errors) and owns the store and its lock. A call takes
  a `Caller`: the actor, used for attribution (`doc.patch` records it as author unless the call names
  one), and an optional allowlist of tool names. To add a tool, write its handler in the module that
  fits and register it there; every transport sees it.
  Board items (#150): `board.items.create`, `board.items.update` and `board.items.archive` write many
  items as one attributed batch (one Revert-turn unit) through `Store::create_items` and friends, and
  `board.read` takes a `region` or `frame_id`. A new item type extends `board_log/validate.rs` (field
  rules) and the tool description; the original `node.*`, `postit.*` and `connection.create` tools
  run over the same handlers on op-log boards.
  Board history (#154): `board.history` lists a board's batches with writer and summary,
  `board.read` with `at_seq` reads a past version, and `board.restore` writes one batch back to a
  version (`board_log/history.rs`, `restore.rs`); the app's History panel calls the same functions.
  Document links (#191): `morgan://doc/<id>` is what the app's Copy link writes. Every doc tool
  takes a link wherever it takes a document ID (`doc_link::resolve_doc_ref` in the core, applied when
  the arguments are read), and `doc.read` returns the doc's `link`. Links resolve only against the
  local store; the OS does not open them (no URL-scheme registration).
  Markdown (#192): `doc.read` with `format: "markdown"` returns `markdown` (compiled by
  `doc_markdown.rs` in the core) instead of `blocks`; the default `blocks` is unchanged. The title is
  the one `#` heading and doc headings sit one level below it; tables get a `Column N` header row;
  callouts are `> [!NOTE]`, questions and decisions bold labels, agent notes quotes with the author.
  It is read-only: patch against `blocks`.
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
its cursor, applies them (board ops to the scene store, content doc changes to the content replicas) and
redraws. The indexer follows the same log from `meta.indexed_seq`. See [data-model.md](data-model.md).
Whiteboards (Home) has no open board: while
it is open it polls only the highest seq (`latest_change_seq`) and reloads its list when the seq moves.

**Board ops (#146).** A board's records are an op log in the same store: `board_ops` rows take their
`seq` from the same sequence as `doc_changes`, so one cursor covers both. Every write, from the app, `morgan mcp`
or an agent, goes through `Store::write_board_ops`, which is one transaction that attributes the batch
from the caller's scope. The app's poll returns the board's `ops` after its cursor next to the doc changes,
and `open_board_records` loads records as of any seq. Nothing is pushed: the same 250 ms poll sees both.
The UI board reads and writes only through the op log (#178).

**Which board is on screen is the person's choice.** Agents work on any board by passing `board_id` to
board tools, and their edits show up live, but there is no MCP tool that opens or switches the app's
board. This is a deliberate exception to parity (owner decision, #100). Opening a board in the UI sets
`meta.default_board`, which board tools use when `board_id` is omitted.

## UI conventions (`ui/src/board/`)

- **Machines** hold interaction state, one per concern (`selection`, `viewport`, `connections`, `labelEditor`, `saveMachine`, `boardLoader`, `boardSwitcher`), named `<concern>.ts` with a `<concern>.test.ts` that runs without the DOM. Side effects are machine actions or actors, never `useEffect`.
- **Components** (`.tsx`) render and wire events to machines. Domain rules and writes live in plain `.ts` files: `commandRules.ts` (pure decisions for Enter, Delete, undo, double-click: no DOM, unit-tested), `commands.ts` (reads state, applies the decision), `gestures.ts` (view painting, wheel and keys, `bindViewport`), `boardEdits.ts` and `boardPatches.ts` (board edits as scene store batches), `replicas.ts` (content doc writes).
- **The scene store is the board's data source.** An open board (`openBoard.ts`) holds the scene store (records), the content replicas (Automerge docs and post-its) and a view (`boardView.ts`) that derives nodes and edges from the records through `adapter.ts`. Components read the view with `useSyncExternalStore`; no second copy in React state.
- **One batch per gesture.** A drag or resize moves the DOM imperatively and writes one `applyLocal` batch on release; a create is one batch for its records. A batch is one undo step: ⌘Z and ⇧⌘Z replay the scene store's history.
- **One way to the core:** `core.ts` is the only module that calls `invoke` for board data. A new transport replaces it. One save queue (`saveQueue.ts`) sends content saves and board batches in order, content first, so the core has a post-it's content before the node that places it.
- **Hot paths stay imperative.** Pointer-move, wheel and rAF painting live in `gestures.ts` and write straight to the DOM; routing them through React or machine-per-event indirection would cost frames. Discrete commands (keys, double-click) go through the pure rules instead.
- **Scene store (`ui/src/board/scene/`).** Plain TypeScript, no React: the board's records by id, a grid spatial index for hit-testing and culling, local batches applied on the same frame and then sent through `core.ts` (`write_board_ops`), poll ops applied per field by seq, and undo/redo that replays our own batches and skips fields a foreign write changed (undoing a create archives the record). `boardScene.ts` opens a board and polls it under the scene store's cursor; `adapter.ts` derives `BoardNode[]` and `BoardConnection[]` from it.
- **Tools (`ui/src/board/interaction/`, #152).** Every board tool is an XState machine on one contract (`contract.ts`: `tool.down`, `tool.move`, `tool.up`, `tool.key`, `tool.cancel`, carrying screen and board points, the hit and the modifier keys): Pointer drives the selection machine, Hand pans the viewport, placement places a document, post-it or session on a click, Connection drives the connections machine (`tools.ts`). The router (`router.ts`) is the only DOM pointer code: it hit-tests once per press (`hitAt`: transform handle, topmost item, connection within 6 px, canvas, with a filter for locked items and frames), asks the pure `route.ts` which tool takes it (the middle button and a held Space always pan), captures the pointer and feeds that tool the move and release. The selection's frame and handles and the resize rules (Shift keeps the ratio, Alt from the centre, per-kind minimums) are pure too (`handles.ts`, `transform.ts`). While a drag or a resize is in progress the scene store's preview (`scene/preview.ts`, kept in step by `interaction/preview.ts`) holds the moved boxes every frame: never written, never in history, not heard by record listeners or `board.view`, read by the canvas, the selection frame and the label chips. The release commits one batch (one undo step) and clears it. A new feature adds a tool or a handle, not gesture code.
- **Renderer (`ui/src/board/render/`).** Plain TypeScript over the scene store (#151, spike #138), driven once per animation frame and only when the view, selection, connections or scene changed (`boardRenderer.ts`). Two canvases: the lower one, under the DOM world, draws every connection at every zoom and a preview of every component in view that is not mounted (`paintScene.ts`); the upper one, over it, draws the selection frame and its handles, the marquee, the placement preview and the hovered connection (`paintChrome.ts`). Both render at device pixel ratio 1 while the view moves and sharp once it settles. Live components are DOM in the overlay (`overlay.ts`): one React root per mounted component (`OverlayNode.tsx`), mounted a few per frame and kept in drawing order, reading the board-level watchers in `boardServices.ts` (tag index, sessions, active writers), so board renders never reach them and panning never re-renders the board. Below 50% zoom (`lod.ts`) none are mounted; above it, only the ones near the viewport plus the one being edited (`visibleNodes.ts`). Pointer hits fall back to the spatial index and connection geometry when no element is under the pointer (`hit.ts`, `pointer.ts`, `boardMouse.ts`). `BoardIndex.tsx` lists every component and connection, visually hidden, with accessible names and world geometry, since the canvas has none; connections are focusable buttons there.
- **Re-render budget:** per-node components are `memo`ized with stable props (actors, replicas), and the view keeps the node object of every record that did not change, so editing or moving one node does not re-render the rest; set lookups instead of `includes` in render paths.

## Adding a component kind

A component is a content-backed item a `node` record places on a board: a document, a post-it, a
session, a terminal and a todo list today; files, links and tables later. Each kind is declared once on each side
of the contract (#153), and a kind that a build does not know is still safe: the board draws a
neutral placeholder with the kind's name (no handles, no menu, nothing to edit), and the core and
the tools skip it (no placement, no index row, left out of `board.read`).

1. **Core** (`crates/morgan-core/src/components.rs`). Add a `NodeKind` variant and its
   `ComponentSpec` to `COMPONENTS`:
   - `content`: where the content lives. `Automerge { text_field }` (a doc in `docs`), `Blob` (a
     content-addressed file, #145), `DataSource` (a small Automerge doc holding a
     Source → Transform → Frame pipeline, see [ideas/embeds.md](ideas/embeds.md); frames are
     derived, not stored), or `None` (`content_id` points elsewhere, as a session's or a
     terminal's does).
   - `minimized`, `expanded`, `minimum`: default and minimum sizes.
   - `indexing`: whether it gets `library` (Home), `search` and tag rows.
   - `creates`: the MIME types, file extensions and URL patterns whose drop or paste creates it.
   - `copy`: `Shared` (a copy points at the same content, like a doc) or `Duplicate` (the content
     belongs to its one node: a copy duplicates it and removing the node archives it, like a post-it).
   - `agent_creatable`: whether `board.items.create` and `node.create` may create it.
   - `content` for Automerge content carries its `Schema`: the text field and the maps and lists
     every new content doc starts with.
   Placements, indexing, tagging, placing existing content, board duplication and removal ask these
   specs. Behaviour that belongs to one kind stays with it: promoting a post-it, a document's blocks
   and threads, its `library` body text (`library.rs`), and the board's Enter, F2 and focus rules
   (`commandRules.ts`). A new kind adds its own rules there when it needs them.
   `components_tests.rs` checks the derived lists.
2. **Tools** (`crates/morgan-tools/src/components.rs`). Add its `ComponentTools` entry: the typed
   MCP tools that act on its content (register them in `Registry::standard` as usual) and its
   `summary`, the `text` a node of this kind shows in `board.read`. `board.read` lists each kind's
   tools under `kind_tools`. A test fails while a core kind has no entry or an entry names a tool
   that is not registered.
3. **UI spec** (`ui/src/board/components/registry.ts`). Add its `ComponentSpec` to `COMPONENTS`
   with the same sizes, schema, indexing, creates and copy as the core, plus what only the board needs:
   `label`, `resizable` (transform handles), `canvas` (its batched preview below 50% zoom: a `card`
   with theme colours and optional skeleton bars, or an `orb`), `menu` (its right-click items) and
   `name` (its accessible name, from its content).
4. **UI view** (`ui/src/board/components/views.tsx`). Add its view, a component taking
   `ComponentViewProps` (node, selection and edit state, replicas, tags, session, writer and the
   positioned `style`); it renders both modes. `NodeView.tsx` holds the one memo boundary and picks
   the view by kind. A heavy renderer is lazy-loaded behind an XState actor (no `useEffect`).
5. **Tests and stories.** A story per state next to the view, and the kind added to the registry
   tests on both sides.

## Settings

User settings live in one TOML file, `~/.config/morgan/config.toml` (`$XDG_CONFIG_HOME/morgan/` when
set, `$MORGAN_CONFIG` to point anywhere; same path on Linux and macOS). It is **not** in SQLite and not
a CRDT, on purpose: people edit it by hand, and the app and `morgan mcp` read the same file.

- `morgan-core::settings` owns it: load (missing file means defaults, an invalid file means defaults
  plus an error and **no saving**), update through `toml_edit` (comments, order and unknown keys
  survive; temp file then rename), and the data-folder order `MORGAN_DATA_DIR`, then `data_dir`, then
  the platform default. `data_dir()` follows it, so the store and telemetry move together.
- Agents use `settings.read` and `settings.update` (`morgan mcp`); the UI uses `read_settings`,
  `update_settings` and `poll_settings`. The app polls the file's revision (mtime and size) once a
  second, so hand edits and MCP writes show up live, like `doc_changes`.
- Settings changes are **not undoable** like document edits; the file is the record. This is a
  deliberate deviation from "transparent and reversible" for configuration.
- A `data_dir` change applies at next start and never moves data; the UI and `settings.read` say so
  and whether a store already exists at the target.
- Tests and the dev server never touch the real file: harnesses set `MORGAN_CONFIG` (the dev server
  uses `<data dir>/config.toml`).

## Agent sessions (M3, planned)

Agents are users: a session is a node on the board, and its agent edits boards and docs through the
same tools as `morgan mcp`. Issues: milestones M3.0 to M3.6 on GitHub. Decisions:

- **Where the loop runs.** In Rust, in a new `morgan-agent` crate hosted by the app process. The
  webview renders events and never holds credentials. Sessions run only while the app is open: a
  quit mid-run marks the session *Interrupted* and it never resumes by itself (resuming spends the
  user's plan). Closing the window while a run is active asks first; confirming stops the runs
  (open tool calls are closed as in a stop) and marks them `interrupted`. A session found `running`
  at launch (a crash) is marked the same way. The node offers **Resume**, which starts a new run on
  the saved history. `morgan mcp` exposes no session tools: an agent that uses it is external to
  Morgan and manages its own subagents; only Morgan's own agents drive other Morgan agents. It never
  reads credentials and never refreshes tokens.
- **Provider seam: two axes.** A provider is a **wire protocol** (`openai-responses` first; later
  `chat-completions`, `anthropic-messages`, `gemini`) plus a **credential** (`chatgpt-oauth`, `api-key`,
  later cloud credentials). OpenRouter and opencode are `chat-completions` with a base URL; Vertex is
  a protocol with cloud credentials. The transcript is provider-neutral (user message, assistant
  text, reasoning, tool call, tool result, notice, compaction marker) and every request sends it
  whole through the request view, which also fits the stateless ChatGPT route: Morgan owns history
  size (see the loop's building blocks). The loop emits `AgentEvent`s; the UI renders from them and from
  model capabilities (context window, reasoning efforts, image input) and never branches on a
  provider name. Adapters share a conformance suite.
- **First connector: Sign in with ChatGPT.** OAuth with a loopback listener and PKCE, then
  `POST /v1/responses` with `store:false` and `stream:true`, function tools only, history in `input`
  (no `previous_response_id`, no hosted tools). Implemented in Rust from OpenAI's published contract
  (https://developers.openai.com/siwc/token-sharing-open-source), not from the noncommercial devkit,
  behind a `Credential` trait. Plan usage is for open-source and local personal projects: publish
  Morgan with a licence before distributing it. Follow OpenAI's UI rules (Continue with ChatGPT, a
  one-time plan notice, "Using ChatGPT plan · Manage usage", a usage-limit state).
- **Credentials.** Behind a `CredentialStore` trait. First backend: one `0600` file per account in a
  `credentials/` folder (`0700`) apart from the SQLite store. An OS-keychain backend comes before
  distribution. Tokens never reach the UI, logs or telemetry. Sign-in is UI-only: a deliberate
  exception to MCP parity, because an agent must not manage credentials or consent.
- **Tools.** One registry (`morgan-tools`) shared by `morgan mcp` and in-app agents, so a tool added
  once reaches both. In-app agents call it with their own `Caller` (actor and allowlist). In-app agents get board and doc tools, not `session.*`. M3 agents have no shell, file or
  network tools (M5), so every agent write is a reversible board or doc edit.
- **Storage.** The transcript is an append-only SQLite table (`sessions`, `session_items`), not a CRDT:
  it has one writer. The session node lives on the board with `content_id` = session id; readers
  skip unknown node kinds. Streaming deltas are in memory and reach the UI over a Tauri channel, not
  the 250 ms poll; items persist when they complete.
- **Run events.** The run loop publishes to an in-process hub (`morgan-agent::events::RunHub`). A UI
  joins a session by registering for live events first and then reading the stored transcript, so
  the snapshot (items plus text still streaming) and the live events meet with no gap and no repeat
  (items below the snapshot length are dropped). Subscribers get one ordered queue each; the webview
  never sees provider continuation bytes. The desktop app delivers them over a Tauri channel
  (`subscribe_session`); the dev bridge serves the same events as server-sent events. The UI applies
  each frame's events together and keeps one update per frame.
- **The loop's building blocks** (`morgan-agent`). `run::Run` is built from a provider, tools and
  settings, plus optional control (Stop, queued follow-ups), persistence (each item stored before it
  is shown) and a request view (what each request sends). It keeps the same
  invariants however a run ends: Running first and the final state last, every tool call answered,
  text that was streaming when a run stopped or its stream failed stored as a `cut_off` assistant
  item (the transcript captions it "Cut off"; the next request sends it), tools run only after the provider confirms the response. A tool never fails a run: unknown tools,
  non-object arguments and panics become error results the model reads. A run spends at most its
  session's budget (`agent::Budget`: requests and tokens, defaults 300 and 20M), then **pauses**
  with every call answered; a plan usage limit pauses too. Continue (a run with no prompt) or a new
  message goes on, and the run manager holds the queued follow-ups of a paused run for the next
  one. A request refused as retryable before streaming is asked again after `run::RETRY_DELAYS`
  (2, 5, 10 s), then fails. Each session keeps its token totals (`session_usage`).
- **Compaction** (`morgan-agent::compaction`, `run/compact.rs`). With the model's context window
  (from the model list), a request estimated past 80 % of it compacts first: tool results over 400
  characters before the cut are left out of requests (the call stays), and only if that is not
  enough the session's model summarizes everything before the cut. Each step is a stored
  `compaction` item (`through`, optional `summary`); the items before it are never touched. The
  default request view reads the markers: the latest summary as a user message, user messages with
  attachments, then the kept items. The cut is a turn start: recent turns up to 30 % of the window,
  and always the current one. The estimate is the last request's reported input and output plus
  about four characters a token for items since. Markers are stored, so the request prefix stays
  stable for prompt caching. A failed summary fails the run (`RunError::Compaction`) with the
  transcript unchanged; a usage limit while summarizing pauses. A run without a prompt
  continues the stored transcript (Retry); a message that never reached a run (signed out, offline
  before the request) is still stored. `tools::ToolSet` builds tools from closures and
  `scripted::Reply` scripts a response for tests and the dev fake model.
- **Agent tools** (`morgan-agent::registry_tools::RegistryTools`). In-app runs call the shared registry
  with the session as the actor (edits carry the session's title as author) and the default set
  `morgan_tools::AGENT_TOOLS`: board, doc and knowledge tools, with no `settings.*`, `health` or
  `session.*`. Each run's executor opens its own store connection, so a run never waits on the app's
  lock; its writes reach the app through `doc_changes` like MCP writes do. A call that fails comes back
  as an error result the model can read: bad arguments name the tool and point at its schema, an unknown
  or disallowed tool is "tool not found". A `doc.patch` is a CRDT merge, so a person's concurrent edit
  never fails it; but when an op named a block archived since `base_heads`, the result lists it under
  `conflicts` with what to do (`doc.read`, then patch at the new heads). A run stopped mid-write lets
  that one atomic write finish, records the call as interrupted, and the model re-reads before retrying.
- **Attribution and undo.** Agent writes are CRDT changes tagged with session and turn, with doc
  heads recorded before and after each turn. That feeds the Changes tab and **Revert turn** (approach
  chosen by spike #43).

## Terminals (M6)

A terminal is a component kind on the board that runs the person's shell (#181 to #187; findings in
[spikes/terminal-component.md](spikes/terminal-component.md)).

- **Who hosts them.** The crate `morgan-terminal`, linked by the desktop app only. `morgan mcp` never
  hosts or links a terminal. Each terminal is a PTY (`portable-pty`) running `$SHELL -l -i` (else
  `/bin/bash`, else `/bin/sh`) in a folder, with `TERM=xterm-256color`, `COLORTERM=truecolor`, a UTF-8
  `LANG` when none is set, and no `MORGAN_*` variables. The webview never chooses the program, its
  arguments or its environment.
- **The screen model.** Each terminal keeps a `vt100` model (10,000 lines of scrollback) fed every
  chunk as it arrives. A resize changes the PTY and the model together, under the lock the reader
  feeds the model with, so later output is parsed at the new size (raw bytes cannot be replayed across
  a resize). A view attaches with `state_formatted()` and then gets every later chunk, with no gap and
  no repeat. The process keeps running while no view is attached. When the shell exits, the core
  records the exit code and keeps the last screen. `foreground()` (`tcgetpgrp`) tells whether a
  program other than the shell runs, and its name.
- **The stop rule.** No terminal outlives the app. Stopping sends SIGHUP to the shell and the
  foreground group, waits a grace period (500 ms) for programs such as Claude Code to save, then sends
  SIGKILL to every process still in the terminal's session (Linux: `/proc/*/stat`; macOS: `libproc`
  and `getsid`), `nohup` jobs included. Processes that started their own session (daemons) are not
  touched. Closing the PTY master is not used: the reader holds a clone of it. On `RunEvent::Exit` the
  app stops every terminal at once, so a quit waits one grace period.
- **The node and its row (#182).** A `terminal` component kind (content `None`, copy `Duplicate`,
  not agent-creatable, not indexed) points at a machine-local `terminals` row
  ([data-model.md](data-model.md)). "New terminal" (the toolbar's Terminal tool, or the board's
  right-click menu) asks for the folder (default: the last terminal's, else home), creates the row
  (`create_terminal`) and writes the node like any board record; starting the process is the view's
  job (#183, #184).
- **The transport (#183).** The webview calls `terminal_start`, `terminal_input` (text, or a binary
  string for mouse reports), `terminal_resize`, `terminal_stop`, `terminal_info`, `terminal_preview`,
  `terminal_screen`, `terminal_programs`, `terminal_open_link`, `terminal_ack` and `terminal_detach`,
  and streams with `terminal_attach`. It
  names a terminal row and a grid, never a program, arguments or environment: the core starts the
  person's shell in the row's folder. `terminal_attach` is a Tauri channel of raw bytes
  (`InvokeResponseBody::Raw`, an `ArrayBuffer` in the webview); the dev bridge serves the same frames
  as base64 in server-sent events (`/__morgan_dev/streams/terminal_attach`) and the same commands, so
  `pnpm dev` and browser e2e tests drive real terminals. A frame is one tag byte then the payload:
  `0` snapshot (`state_formatted()`), `1` output (up to about 16 KB), `2` resized (cols, rows),
  `3` exited (code, signal). Several views may attach to one terminal.
- **Flow control.** The view acknowledges output chunks from xterm.js's write callback
  (`terminal_ack`). While any attached view has 16 chunks (about 256 KB) unacknowledged the core stops
  reading that PTY, so a flood never freezes the board; the slowest view sets the pace, and a view that
  detaches releases it. Keys and resizes go out through one ordered queue per terminal
  (`ui/src/terminal/commandQueue.ts`), because separate requests can overtake each other.
- **Commands for the main window only.** `build.rs` declares every app command as the app's manifest
  (the names come from the `app_commands!` table in `src/app.rs`, plus the handlers registered next to
  it), so each is a permission (`allow-terminal-start`, `allow-open-default-board`, …). It writes
  `capabilities/default.json`, which grants them to the `main` window only. A manifest turns the ACL on
  for *all* app commands: one missing from it fails with "Command … not allowed by ACL".
- **The row follows the process (#186).** `terminal_start` marks the row `running` and clears the
  saved screen (a restart replaces it). While terminals exist, a `terminal-tend` thread in the app (and the browser dev bridge)
  wakes every 5 s and, for each terminal: records an ending the process reached on its own (exit code,
  last screen); saves the screen (`state_formatted()`) to `last_screen` when output arrived since the
  last save (an output counter read with the screen); and stops a running terminal whose row is
  archived, so a node removed by any writer (an agent included) leaves no hidden process. An ending is
  also recorded the next time the row is read. A quit marks rows `stopped_by_quit` with their last
  screen; a row still `running` at startup (a crash or a kill) is marked `stopped_by_quit` and keeps
  the screen saved last (`terminal_screen` returns it; none when the crash came before a save).
- **Removing and quitting (#186).** `terminal_programs(ids)` lists the terminals running a program
  other than their shell (`foreground()`), with its name. Removing a terminal node asks first only
  for those (`ui/src/terminal/removeTerminal.ts`), then archives the node like any removal (undoable)
  and calls `terminal_stop`; undo brings the node back exited, never the process. A quit is held back
  while a run is active or a terminal runs a program: `quit-while-running` carries
  `{ runs, terminals }`, and confirming (`quit_app`) exits, which stops every terminal on
  `RunEvent::Exit`. Terminals at a prompt never hold a quit.
- **After a crash.** A crash cannot run the stop sequence. On Linux the kernel hangs up the PTY when
  the app's process dies (it holds the only master), so the shell and its jobs get SIGHUP as if the
  window closed; `nohup` jobs, programs that ignore SIGHUP and daemons keep running, and nothing sweeps
  the session. On macOS the same hangup applies (not yet checked on a real Mac). The next launch
  marks the row `stopped_by_quit`; it does not look for survivors.
- **The view (#184, #185).** xterm.js is lazy-loaded behind an XState machine
  (`ui/src/terminal/viewMachine.ts`) in the DOM overlay: it starts a terminal that never ran, attaches
  (snapshot, then live bytes) and detaches when the overlay unmounts the node; the process keeps
  running. Zoom changes the font size, never the grid, and a small leftover scale fits the snapped
  cells to the node (`ui/src/terminal/fit.ts`); see [design.md](design.md#nodes) for the
  component's anatomy and keys. An ended terminal shows its last screen (live, or the row's
  `last_screen`) and Restart, which calls `terminal_start` again. WebGL contexts are capped (eight
  terminals at once, `ui/src/terminal/glBudget.ts`); the rest, and any terminal whose context is lost,
  use xterm.js's DOM renderer (#187).
- **No agent access (#180).** No `terminal.*` tools; `board.read` shows a terminal node's kind,
  position and size only. Agents run commands through the shell tool (#122), which reuses this crate.
- **Telemetry** records sizes, counts and durations only (`terminal.open`, `terminal.stop`,
  `terminal.stop_all`), never output, input or commands.

## Not built yet

- Markdown export: when built, `.md` files are written from the CRDT and never read back.
- Multi-device: the database is never replicated. Devices would exchange Automerge sync messages per
  doc, and each machine keeps its own SQLite store and rebuilds its own indexes.
