# Plan: whiteboard (M1.5 and M1.6)

Status: **planned**. The owner's decisions from the planning discussion are below. Open questions are
`decision` issues; the work is in milestones **M1.5 Board engine** (foundation, first) and
**M1.6 Whiteboard** (features, any order once M1.5 is done).

Examples use the sample shop: Maya maps the **Summer sale launch** on a board, with a flow of shapes and
connectors, the **Launch checklist** doc, a todo list and a CSV of discounted SKUs.

## Goal

A whiteboard as good as FigJam or Miro **for one person thinking**, with agents as peers on the board.
The bar is how those tools feel when you use them alone: creation without friction, connectors that just
work, keyboard first, never lost on the board, every gesture on the next frame.

**In:** diagrams (shapes with text, connectors), text with formatting, select, move, group, arrange,
copy and paste, dropping things on the board, and components (docs, post-its, sessions, todo lists,
tables, files, transclusions, a browser window, and more later).

**Out for now:** freehand drawing, stamps, stickers, timers, voting, music, multiplayer cursors and
facilitation tools.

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
| **Agent parity per feature.** A feature is done when an agent can do it through `morgan-tools`, attributed and undoable. | Catching up at the end costs more than building it alongside. |

## Board op log

```mermaid
flowchart LR
    ui["UI scene store"] -- ops --> core["morgan-core"]
    mcp["morgan mcp / agents"] -- ops --> core
    core --> log[("board_ops<br/>seq · board · target · field · value · prev · actor · message")]
    log --> snap[("board snapshots<br/>(load speed only)")]
    log -- "poll max seq (250 ms)" --> ui
    log --> idx["indexer: placements"]
```

- **Records.** A board is a set of records (`item` rows by id). An item has a `type` (`node` for a
  component placement, `shape`, `text`, `connector`, `frame`, `group`) and fields (`x`, `y`, `w`, `h`,
  `rotation`, `z`, `parent`, `style`, `text`, `from`, `to`, `archived_at`, ...).
- **Ops.** Each op sets one field of one record (or creates or archives a record) and stores the value it
  replaced, so it carries its own **inverse**. Ops written together (one drag, one paste, one tool call)
  share a `batch` id. Each batch records its actor and message (`session:<id> turn:<n>`, `mcp:claude-code`,
  or the person), as Automerge changes do today.
- **Ordering.** One writer at a time in SQLite, so `seq` is a total order and last-writer-wins needs no
  clock. Multi-device sync later needs a hybrid logical clock per op (noted, not built).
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

Every component kind (doc, post-it, session, todo list, table, file, transclusion, browser, ...) declares:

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

**M1.5 Board engine** (in dependency order; no feature work starts before the store and scene exist):

| What | Kind |
|------|------|
| Decision: board op log details (shared seq with `doc_changes` or its own, snapshot cadence, record schema) | decision |
| Spike: Canvas2D renderer with a DOM overlay against the raised fixture, in WebKitGTK | spike |
| Spike: board text drawn on canvas, ProseMirror overlay while editing | spike |
| Raised stress fixture and budgets in `pnpm bench` | perf |
| Board op log in the store: tables, apply, snapshots, polling, board at a seq | core, store |
| Migrate existing boards from Automerge to the op log | core, store |
| Attribution, Changes and Revert turn on the op log | core |
| MCP board tools over the op log: batch create, update, archive; `board.read` by region | mcp |
| UI scene store: records, spatial index, ops, undo and redo | ui |
| Canvas renderer with DOM overlay and level of detail | ui, perf |
| Interaction core: tool system, hit-testing, selection, move and resize handles | ui |
| Component contract, with doc, post-it and session moved onto it | ui, core, mcp |

**M1.6 Whiteboard** (a pool, any order):

- Diagrams: shapes with text and styles; connectors v2 (anchors, free ends, arrowheads, straight, elbow
  and curved, follow on move; existing connections migrated); quick-add a connected shape (Tab, handle
  drag).
- Text: board text with formatting (bold, italic, size, colour, alignment, lists); one contextual style
  toolbar for shapes, text, connectors and post-its.
- Arrange: multi-select transforms and keyboard nudge; group and ungroup; snapping and smart guides;
  align and distribute; layer order and lock; frames (contain, name, jump to).
- Navigate: zoom to fit, zoom to selection, jump to a frame.
- Clipboard and drop: copy, paste, duplicate and Alt-drag within and across boards; local blob store;
  drop images, files and links; drop docs from Knowledge.
- Components: todo list; table from a CSV; file; transclusion; live-data table; browser window (spike
  first: a page can't just sit in a zoomable canvas, since iframes are mostly blocked and a native webview
  doesn't scale with the board).
- History: browse a board's past versions and restore one.
- A polish pass.

## Open decisions (owner)

1. **Todo list scope:** a checklist on one board, or todos across boards (one "all my todos" view, due
   dates, handed to an agent session)?
2. **Transclusion of what:** a doc block or section, a frame from another board, or both?
3. **Live tables:** first source (a CSV on disk that refreshes, a SQLite file, an HTTP or JSON endpoint)?
4. **Op log details** (first M1.5 issue).
