# Idea: embeds (custom canvas components)

Status: **parked idea**, not planned, no milestone. Written down so it can be picked up after dogfooding.
Files are planned in M1.5 (#165) and tables in M6 Custom components (#168, #174), as components in [whiteboard.md](whiteboard.md); both use this model.
Nothing here is a decision; decisions belong to the owner (see "Open decisions").

## Goal

Let a board hold more than docs and post-its: an embedded source file, a mermaid diagram, an image, a
PDF, a table from a data source. Each is shown by the best renderer and stays interactive (edit code,
zoom an image, search a table). Agents on the same board see all of it and can react.

## Model: Source → Transform → Frame → Renderer

```mermaid
flowchart LR
    S["Source<br/>file · url · sqlite · command · stream"] --> T["Transform<br/>identity · jq · SQL · parse"]
    T --> F["Frame (typed output)<br/>text{lang} · binary{mime} · table{schema} · series"]
    F --> R["Renderer (UI only)<br/>picked by frame type"]
    F --> A["Agent view<br/>schema + bounded sample + query"]
```

- **Frame is the contract.** Renderers declare which frame types they accept (content negotiation). A
  `.mmd` file is `text{lang: mermaid}`: the diagram renderer claims it, the code renderer is the
  fallback. A PNG is `binary{image/png}`; a CSV or SQL query is `table{schema, rows}`. New sources need
  no new renderer and the reverse.
- **Node kind `embed`** next to `doc | postit`. Its `content_id` points to a small CRDT doc with
  `{source, transform, renderer_hint, view_state}`, so the pipeline config is shared state, editable by
  agents and undoable. The data itself is not in that doc. Embeds carry `tag_ids` and `archived_at`;
  text frames get `library` and `search` rows so tags, Home and `knowledge_search` cover them.
- **Static embed** = static source + identity transform.

## Where it runs

- Source and transform run in `morgan-core`, so `morgan mcp` can compute frames while the app is
  closed (parity). Renderers (mermaid to SVG, pdf.js, image zoom, CodeMirror) live only in the UI.
- Agents get the frame (the mermaid *text*, a table schema and sample), never pixels.
- Live sources (streams, commands) run only while the app is open, like agent sessions.

## Storage classes

| Data | Class | Notes |
|------|-------|-------|
| Static frames | Derived cache | Rebuildable, keyed by source fingerprint |
| Stream ticks | Not derivable | In-memory ring buffer (recommended first), or a single-writer source table with retention like `session_items`. Never "derived": ticks cannot be replayed |
| Binaries (image, PDF) | Blob | Content-addressed files under `data_dir`, referenced by hash. Can be shared with media drop (#80) |
| Markdown and code import | CRDT | Reuse Doc blocks (`code`, `table`, ...); no new text kind |

## Agent awareness

- Extend `board_read` with a frame summary per embed (type, schema, bounded sample) instead of a new
  tool. Add `embed_read` and `embed_query(filter, limit)` for tables.
- Changes reach agents by polling a `seq`, the same way the app polls `doc_changes`. No push channel.
- Reacting to stream ticks is an **opt-in trigger with a rate or budget cap**. Reactive agents spend
  the user's plan, which is why sessions never resume by themselves.

## Constraints

- **Transforms are a security boundary.** Start declarative (jq, SQL, parsers). Command and network
  sources need explicit consent.
- **UI:** no `useEffect`, so each heavy renderer (CodeMirror, mermaid, pdf.js) gets an XState actor and
  is lazy-loaded. Each frame type needs a cheap *minimized* form, since nodes have `mode`.
- **Scope cap:** "edit Rust code" means CodeMirror plus an Automerge text binding. No LSP.

## Open decisions (owner)

1. **File ownership**, which overlaps the deferred "markdown materialization" in
   [data-model.md](../data-model.md):
   1. Import only: the CRDT is the truth; undo and agent edits work. *(recommended for v1)*
   2. Linked file, agents read-only. *(recommended as opt-in)*
   3. Linked file, snapshot before any write-back.
   4. Linked file, edits routed through an import.

   A plain linked file with agent write-back breaks "transparent and reversible".
2. Stream storage: ring buffer or single-writer table.
3. Renderer plugin API: probably no; keep the registry internal until transforms and streams exist.
4. Milestone: does not fit M1.x.

## Unknown to spike first

CodeMirror ↔ Automerge text binding. The ProseMirror binding needed its own spike (#15), so this is a
real unknown.

## Possible phasing

1. Static file embeds (image, code, markdown, mermaid, PDF) plus blobs.
2. Tables from CSV, JSON or SQLite, with `embed_read` and `embed_query`.
3. Transforms and streams.
4. Reactive agents.
