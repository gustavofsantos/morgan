# Plan: whiteboard (M1.5)

Status: **planned**. Every decision for M1.5 is made (below). The work is in milestone **M1.5 Whiteboard
and board engine**: the engine foundation first, then the features in any order. New component kinds
(todo list, tables, browser window) are in **M6 Custom components**, built on this milestone's component
contract.

Examples use the sample shop: Maya maps the **Summer sale launch** on a board, with a flow of shapes and
connectors, text, a frame around the discount rules, the **Launch checklist** doc, and a dropped product
photo and price sheet.

## Goal

A whiteboard as good as FigJam or Miro **for one person thinking**, with agents as peers on the board.
The bar is how those tools feel when you use them alone: creation without friction, connectors that just
work, keyboard first, never lost on the board, every gesture on the next frame.

**In:** diagrams (shapes with text, connectors), text with formatting, select, move, group, arrange,
copy and paste, dropping images, files, links and docs on the board, and the component contract that
new component kinds plug into (they come in M6 Custom components).

**Out for now:** freehand drawing, stamps, stickers, timers, voting, music, multiplayer cursors and
facilitation tools. Transclusion is dropped (owner, #142).

## Decisions (owner, planning discussion)

| Decision | Why |
|----------|-----|
| **No third-party whiteboard engine.** tldraw is out (production needs a paid license key; the hobby tier keeps a watermark). Excalidraw and React Flow don't fit (own scene model, weak rich components, or no whiteboard features). | A library with its own store would compete with Morgan's store as the source of truth, and its license is outside our control. |
| **No WebAssembly engine.** The engine stays TypeScript, drawing imperatively outside React. | Our cost is React and DOM per node, not JavaScript compute. Text shaping and input stay in the browser anyway. Rust or WASM only for measured hotspots, or for geometry the core and UI must share. |
| **The board leaves Automerge for an op log.** Board records (placements, shapes, text, connectors, frames, groups) live in SQLite as an append-only log of ops with last-writer-wins per field. | A drag or paste stops paying for Automerge changes per element. The log is also the history. |
| **Ops are kept forever.** Snapshots only speed up loading; they never fold ops away. | The owner wants historical versions of boards. |
| **Content stays in Automerge.** Docs, post-its and todo lists keep their CRDT docs. | Text a person and an agent edit at once needs the CRDT; changing it now isn't needed. |
| **Two families on the board:** board items (light, many, board-local, in the op log) and components (content-backed, placed by a node, with a typed contract). Post-it stays a component. | Board items must be cheap; components carry their own life (tags, search, Knowledge, reuse). |
| **Evolve the engine, don't rewrite it.** Store, renderer and interaction core change underneath; features land on top. | The current board works; the risk is in its foundations, not its features. |
| **Op log details (#137).** One change sequence shared with `doc_changes`; one row per record patch with the new and previous values as JSON; a snapshot every 500 ops per board; board metadata (title, pin, archive, tags) in the same log; the exact record schema is written by #146. | One log and one cursor for the app, the indexer and agents; fewer rows per drag or paste with an exact inverse; history and attribution cover everything about a board. |
| **New component kinds go to their own milestone, M6 Custom components.** Todo list, tables (static and live) and the browser window move there; M1.5 keeps the component contract and the drops (images, files, links, docs). | M1.5 stays about the whiteboard itself. |
| **Todo list (#141): a list on a board, built to grow.** Items have stable ids, `checked_at`, optional `due` and `assignee`; a cross-board view and handing todos to agents come later without a migration. | Ships fast and keeps the bigger version open. |
| **No transclusion (#142).** | Not wanted. |
| **Agent parity per feature.** A feature is done when an agent can do it through `morgan-tools`, attributed and undoable. | Catching up at the end costs more than building it alongside. |

## Board op log

```mermaid
flowchart LR
    ui["UI scene store"] -- ops --> core["morgan-core"]
    mcp["morgan mcp / agents"] -- ops --> core
    core --> log[("board ops (shared change seq)<br/>seq · board · record · new values · previous values · batch · actor · message")]
    log --> snap[("snapshot every 500 ops<br/>(load speed only)")]
    log -- "poll max seq (250 ms)" --> ui
    log --> idx["indexer: placements"]
```

- **Records.** A board is a set of records by id. An item has a `type` (`node` for a component
  placement, `shape`, `text`, `connector`, `frame`, `group`) and fields (`x`, `y`, `w`, `h`, `rotation`,
  `z`, `parent`, `style`, `text`, `from`, `to`, `archived_at`, ...). The board's own metadata (title, pin,
  archive, tags) is a record in the same log. #146 writes the exact schema into
  [data-model.md](../data-model.md).
- **Ops.** One row per record patch: the fields it sets as JSON, and the values they replaced as JSON, so
  each op carries its own **inverse**. Ops written together (one drag, one paste, one tool call) share a
  `batch` id. Each batch records its actor and message (`session:<id> turn:<n>`, `mcp:claude-code`, or the
  person), as Automerge changes do today.
- **Ordering.** Board ops take their `seq` from the same change sequence as `doc_changes`, so the app,
  the indexer and agents follow one log with one cursor. One writer at a time in SQLite, so `seq` is a
  total order and last-writer-wins needs no clock. Multi-device sync later needs a hybrid logical clock
  per op (noted, not built).
- **Snapshots.** Every 500 ops per board, for load speed only; ops are never deleted or folded.
- **Reading.** The app polls the highest seq, as it does `doc_changes`, and applies only new ops. A board
  loads from its newest snapshot plus later ops. **A board at any past seq** loads the same way, which
  gives history and restore.
- **Undo.** The UI keeps a stack of its own batches and applies their inverses, skipping fields that a
  later op from someone else changed (so undo never reverts a peer). Revert turn does the same for an
  agent turn's batches; a skipped field is reported as a conflict, as blocks are today.
- **Migration.** Each existing board's Automerge doc is converted once into records and an `import`
  batch. The Automerge bytes stay (no hard deletes).

## Engine

- **Scene store (UI).** Records in memory, a spatial index for hit-testing and culling, op application
  and the undo stack. React doesn't own board state.
- **Renderer.** Canvas2D draws board items, connectors, selection, guides and component previews.
  The DOM is used only for live components (an expanded doc editor, a todo list, a session) and for text
  while it's being edited. At low zoom, components draw as canvas previews (level of detail).
- **Interaction core.** Tools, hit-testing, selection, transform handles, snapping: XState machines over
  the scene store. Pointer and wheel hot paths stay imperative (as `gestures.ts` does today).
- **Text.** Board text draws on the canvas from styled runs; editing mounts a ProseMirror editor in place,
  with the same marks as docs. A spike checks layout fidelity between the two.
- **React boundary.** The owner is open to leaving React where performance matters, so the line is a rule:
  the scene store, renderer, hit-testing, snapping, guides, selection handles, the overlay that positions
  live components, and on-board text editing (ProseMirror mounted directly) are plain TypeScript, with
  XState actors used through `actor.subscribe` rather than `@xstate/react`. React stays for the contents of
  a live component (one isolated root per mounted component, so its renders never reach the board) and for
  chrome: toolbars, menus, panels, dialogs. No second UI framework. Canvas stories wrap a
  `mount(element, scene)` function, so the board still runs in Storybook against the fake core.
- **Shared geometry.** What agents and the UI must agree on (bounds, frame containment, connector
  anchors) is a small set of rules with tests on both sides. If they drift, it moves into one Rust
  crate compiled natively and to WASM.

## Component contract

Every component kind (doc, post-it, session, file, link; in M6 todo list, table, browser; ...) declares:

- its content source and schema (CRDT doc, blob, data source, or none);
- minimized and expanded views, a canvas preview for low zoom, default and minimum sizes;
- what it adds to `library`, `search` and tags;
- which drops and pastes create it (MIME types, file extensions, URLs);
- how it copies (shared content, like docs, or duplicated, like post-its);
- its typed MCP tools, and a summary for `board.read`.

Doc, post-it and session move onto the contract first, so it is proven on what exists before the first
new component. [embeds.md](embeds.md) (Source → Transform → Frame → Renderer) is the model for data-backed
components such as tables and files.

## Performance budget

Measured in the Tauri webview (WebKitGTK on Linux; WKWebView pending), not only in Chromium. Today, pan
at 10% zoom on the 500-node fixture is 35 ms p95 (see [telemetry.md](../telemetry.md)).

- Stress fixture raised to **2,000 board items** (1,200 shapes and text, 600 connectors) plus the current
  docs and blocks.
- **16 ms p95** frame interval for pan, zoom (also at 10%) and dragging a 200-item selection.
- A new shape is on screen on the **next frame** after the click; typing keeps the current 16 ms p95.
- Pasting 500 items in **under 100 ms**; a board opens in **under 200 ms**.

## Work

**Engine foundation** (in dependency order; no feature work starts before the store and scene exist):

| Issue | What | Depends on |
|-------|------|------------|
| #137 | Decision: board op log details (decided, see above) | |
| #138 | Spike: Canvas2D renderer with a DOM overlay, in the Tauri webview | |
| #139 | Spike: board text drawn on canvas, ProseMirror overlay while editing | |
| #140 | Raised stress fixture and whiteboard budgets in the bench | |
| #146 | Board op log in the store: records, ops, snapshots, polling, board at a seq | #137 |
| #147 | UI scene store: records, spatial index, ops, undo and redo | #137 |
| #148 | Migrate existing boards from Automerge to the op log | #146 |
| #149 | Attribution, Changes and Revert turn on the board op log | #146 |
| #150 | MCP board tools: batch create, update, archive, read by region | #146 |
| #151 | Canvas renderer with a DOM overlay and level of detail | #138, #147 |
| #152 | Interaction core: tool system, hit-testing, selection, handles | #147, #151 |
| #153 | Component contract, with doc, post-it and session moved onto it | #147, #150, #151 |

**Features** (a pool, any order once their dependencies are done):

| Area | Issues |
|------|--------|
| Diagrams | #155 shapes with text and styles · #156 connectors v2 · #171 quick-add a connected shape |
| Text | #157 board text with formatting · #172 contextual style toolbar |
| Arrange | #158 multi-select transforms and nudge · #159 group · #160 snapping and smart guides · #161 align and distribute · #162 layer order and lock · #163 frames |
| Navigate | #173 zoom to fit, zoom to selection, jump to a frame |
| Clipboard and drop | #145 local blob store · #164 clipboard · #165 images and files · #166 links and docs from Knowledge |
| History | #154 browse past versions of a board and restore one |
| Wrap-up | #175 polish pass |

## Next: M6 Custom components

New component kinds, each built on the component contract (#153):

| Issue | What |
|-------|------|
| #167 | Todo list (scope decided in #141) |
| #168 | Table from a CSV (static) |
| #174 | Live-data table; its first source is still open (#143, owner) |
| #144, #170 | Spike, then the browser window |
| #181 to #187 | Terminal that runs Claude Code, first after M1.5 ([findings](../spikes/terminal-component.md)) |
