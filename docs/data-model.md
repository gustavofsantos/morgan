# Data model

Boards and their editable content are Automerge CRDT documents. SQLite stores their Automerge
bytes and derived indexes alongside source data for single-writer agent sessions. This file is a
short copy of the engineering doc, which stays the source for decisions.

## Entities

There are four kinds of CRDT doc: **board**, **doc**, **post-it** and one **tags** doc for the whole
tree.

| Entity     | Stored as                          | Key fields                                                        | Notes |
|------------|------------------------------------|-------------------------------------------------------------------|-------|
| Board      | CRDT doc                           | id, title, pinned, archived_at, tag_ids, nodes map, connections map | Agents and MCP can move and connect nodes safely |
| Node       | Entry in a board's nodes map       | id, kind (`doc` \| `postit` \| `todo` \| `session`), content_id, x, y, w, h, z, mode, archived_at | `mode` = minimized or expanded; `z` is a fractional order. A `session` node's `content_id` is a session id (no content doc; 148 × 136 box around an 82 px sphere and its caption). Archiving it archives only the node: the session and its transcript stay. Readers skip a node of an unknown kind, so older builds keep working |
| Connection | Entry in a board's connections map | id, from_node, to_node, label, archived_at                        | Belongs to the board, not the content |
| Doc        | CRDT doc                           | id, title, archived_at, tag_ids, blocks map, comments map         | |
| Block      | Map inside a doc                   | id, order, type, attrs, text or rows                              | Stable ids; tables hold rows → cells |
| Comment    | Entry in a doc's comments map      | id, block_id, body, resolved, created_at                          | Anchored to a block |
| Post-it    | Small CRDT doc                     | id, text, tag_ids, archived_at                                     | A note lives on one board: placing refuses it, Duplicate copies it, deleting its node archives it too. Promoted to a doc in place: same id, so placements, connections and tags stay |
| Tag        | Entry in the tags doc              | id, name, parent_id, archived_at, merged_into                     | Nested tree; names unique among active siblings (case-insensitive); no `/` in names |

```mermaid
erDiagram
    BOARD ||--o{ NODE : "nodes map"
    BOARD ||--o{ CONNECTION : "connections map"
    CONNECTION }o--|| NODE : from_node
    CONNECTION }o--|| NODE : to_node
    NODE }o--o| DOC : content_id
    NODE }o--o| POSTIT : content_id
    NODE }o--o| TODO : content_id
    TODO ||--o{ TODO_ITEM : "items map"
    TODO }o--o{ TAG : tag_ids
    DOC ||--o{ BLOCK : "blocks map"
    DOC ||--o{ COMMENT : "comments map"
    COMMENT }o--|| BLOCK : block_id
    TAG |o--o{ TAG : parent_id
    BOARD }o--o{ TAG : tag_ids
    DOC }o--o{ TAG : tag_ids
    POSTIT }o--o{ TAG : tag_ids
```

Nodes point at content by `content_id`. Many nodes, on one board or several, can point at the same
doc, so a doc is never copied; removing a doc's node leaves the doc in the library. A post-it (a
note) belongs to one board (#106). Items reference tags by id, so renaming or moving a tag
touches only the tags doc.

A **todo list** (#167, `kind: "todo"`) is a content doc owned by its one node, like a post-it:
`{ kind, created_at, title: Text, items: Map<item id, item>, tag_ids }`. An item is
`{ order, text: Text, checked, checked_at?, due?, assignee?, archived_at? }`. Items are ordered by the
fractional `order` string (scalar), never by position, so a move writes only `order` and a concurrent
edit of the item's text, a tick or a new item all merge. Ticking writes `checked` and `checked_at`
together; removing sets `archived_at` and nothing is deleted. `due` (`YYYY-MM-DD`) and `assignee`
are optional scalars. `library` and `search` index the title and every active item's text; changes
show as `todo_item` block edits (`[x] text`), and revert turn covers items like blocks. An "all my
todos" view and handing items to sessions are follow-ups (#141).

Tag decisions (#23):

- **Tree:** one `tags` CRDT doc holds every tag (`id`, `name`, `parent_id`, `archived_at`,
  optional `merged_into`). Names are unique among siblings.
- **Taggings:** each board, doc and post-it keeps its own `tag_ids`. The `taggings` index is derived
  from them.
- **Filter:** filtering by a parent tag includes its descendants (`catalog` matches `catalog/sku`),
  and tree counts roll up.
- **Merge:** merging A into B is an alias. The tags doc sets A's `merged_into = B` and archives A.
  The indexer resolves A to B, so tagged items are not rewritten.
- **Label vs folder tags:** deferred until markdown materialization exists.

A node's `w` and `h` are its current dimensions. Optional `minimized_size` and `expanded_size` maps
keep custom dimensions for each mode. Older nodes fall back to the defaults when toggled.

Doc body shape:

```
doc (Automerge)
└─ blocks: Map<block id, Map>
   ├─ { order: "a0", type: "heading",   attrs: {level: 2}, text: Text }  (archived_at optional)
   ├─ { order: "a1", type: "paragraph", text: Text }
   └─ { order: "a2", type: "table", rows: Map<row id, Map{ order, cells: Map<column key, Text> }> }
```

## SQLite tables

**Source** (Automerge bytes):

| Table         | Columns                                                    |
|---------------|------------------------------------------------------------|
| `docs`        | id, kind (`board` \| `doc` \| `postit` \| `todo` \| `tags`), created_at, compacted_at |
| `doc_changes` | seq (autoincrement), doc_id → docs, bytes (Automerge changes or a snapshot) |
| `meta`        | key, value — `default_board` (the board opened last; the app opens it at launch), `indexed_seq` |
| `sessions`    | id, title, state (`idle` \| `running` \| `completed` \| `failed` \| `stopped` \| `interrupted` \| `paused`), agent_settings (JSON: model, instructions, reasoning effort, run `budget`), created_at, archived_at |
| `session_usage` | session_id, usage (JSON: input, output, cached input and reasoning tokens, requests); the session's totals, rewritten at the end of each run |
| `session_items` | session_id, seq, kind (`user` \| `assistant_text` \| `reasoning` \| `tool_call` \| `tool_result` \| `notice` \| `compaction`), payload (JSON); append-only completed transcript items. A `compaction` item (`through`, `summary` or null) changes what later requests send, never the items before it |
| `agent_activity` | session_id, doc_id, target_id, writer_name, updated_at; the blocks, nodes and connections an agent wrote to in the last ~5 s (ephemeral, like `presence`) |
| `dismissed_conflicts` | doc_id, block_id, agent_hash; conflict cards a person dismissed or resolved |
| `turn_heads`  | session_id, turn, doc_id → docs, heads_before, heads_after (JSON arrays of change hashes); one row per agent turn and touched doc |
| `blobs`       | hash (SHA-256, lowercase hex, primary key), size (bytes), mime, name (original file name, may be empty), created_at; the record of each file in the blob store (see Blobs) |
| `terminals`   | id, folder (a path on this machine), shell, cols, rows, title (the folder's name at first), state (`new` \| `running` \| `exited` \| `stopped_by_quit`), exit_code, last_screen (`state_formatted()` text: saved about every 5 s while output changes and when the terminal ends; cleared by a restart), created_at, ended_at, archived_at; what a `terminal` node points at (see Terminals) |

Sessions and their transcripts are source data, not derived indexes. The transcript has one writer;
the store rejects stale sequence positions and persists each completed item in its own transaction.
Streaming deltas stay in memory. Rebuilding derived indexes leaves sessions untouched.

Terminals (#182) are machine-local: a `terminal` node's `content_id` is a `terminals` row, and the
folder, screen and process state stay in that row, never in a board's op log or a CRDT. They are not
indexed (no `library`, `search` or tag rows) and `morgan mcp` never reads them (#180): `board.read`
shows a terminal node's kind, position and size only. The row follows its node: writing
`archived_at` on the node (remove, undo, restore) archives or restores the row in the same
transaction; the app then stops a running terminal whose row is archived (#186). Copying a board
gives each terminal a new row in the same folder, `new` (not started).
No `doc_changes` row records a terminal's state.

**Derived** (rebuilt from the log, never edited directly):

| Table        | Columns                                  |
|--------------|------------------------------------------|
| `placements` | content_id, board_id, node_id (active nodes, on any board, archived boards included) |
| `library`    | content_id, kind, title, updated_at, archived_at (docs, post-its and todo lists, archived included) |
| `tag_paths`  | tag_id, parent_id, path (`catalog/sku`)  |
| `taggings`   | target_id, target_kind, tag_id           |
| `search`     | FTS5: title, body text; rowid = `library` rowid |

## Attribution

Agent writes are told apart from a person's, and from each other, inside the Automerge changes
themselves (#63; revert approach in [spikes/43](spikes/43-revert-agent-turn.md)):

- **Actor id.** An in-app session writes under a stable actor id derived from its session id; `morgan mcp`
  (Claude Code) writes under its own random actor id per process. A person's UI replica keeps its own.
  One live writer per actor: Automerge numbers an actor's changes in sequence.
- **Change message.** `session:<id> turn:<n>` for an in-app turn (`n` counts the messages the person
  has sent the session; a retry is the same turn), `mcp:claude-code` for `morgan mcp`. Revert finds a
  turn's changes by it.
- **Heads per turn.** In the same transaction as each append, `turn_heads` records the doc's heads
  before the turn's first write and after its latest. Untouched docs get no row.
- **What a turn changed.** `turn_changes` reads the recorded heads into block-, node- and
  connection-level diffs (added, removed, moved, edited) by loading the doc at each heads. It is
  derived on demand, not stored.
- **Conflicts.** `doc_conflicts` (`morgan-core/src/conflicts.rs`) looks at changes from the last
  10 minutes: a block that an agent change and a person's change both edited within 40 s is a
  conflict. The change that adds a block does not count as editing it. Who wrote a change is
  `attribution::ChangeOrigin`, read from the message (`session:<id> turn:<n>`, `mcp:`, none for a
  person); the writers' messages come from the same module, so a new agent source is one place.
  Automerge stamps seconds in the UI and milliseconds in the core, so both are normalized.
- **Compaction.** Actor and message live in the change, and compaction keeps every change, so
  attribution and recorded heads stay valid after rows are folded into a snapshot.

**On the board op log (#149).** Op-log boards need no `turn_heads` row (its `doc_id` references `docs`):

- **Finding a turn.** Every batch carries `actor` and `message` (`session:<id> turn:<n>`,
  `mcp:claude-code`), so a turn's board ops are `board_ops WHERE message = …` (a scan for now; an index
  on `message` can come with the cutover's schema bump). `session_turns` adds, per turn, the op-log
  boards it wrote to.
- **What a turn changed.** `turn_changes` reads the turn's own ops (`board_log/turn_diff.rs`): per record,
  each field's value before the turn's first op on it (that op's `prev`) and after its last. Other
  writers' ops in between do not count. A record is `added` (created or restored), `removed` (archived),
  `moved` (only `x`/`y`/`parent`) or `edited`; `aspects` says more (`moved`, `resized`, `restyled`,
  `text_edited`, `rebound`) and is left out on Automerge boards, so the UI's four change words still
  cover everything. A connector is a `connection` edit; a board title change is a `text` edit.
- **Revert turn** (`board_log/revert.rs`) writes one batch per board, actor `person`, message
  `revert session:<id> turn:<n>`, in the same transaction as the Automerge part. Per field: already at its
  value from before the turn → nothing; written by another op after the turn's last op on it → left and
  reported (`<fields> edited after the agent changed it`); otherwise its value from before is put back. A
  record the turn created is archived, unless someone wrote to it since. A second revert writes nothing.
  An old Automerge turn on a board that has since migrated is reported, not written.
- **Activity.** A batch written in an agent turn upserts `agent_activity` for each record it touched
  (`doc_id` = board id, `target_id` = record id).

## Board op log (M1.5)

Decided in #137; the core side is built in #146 (`crates/morgan-core/src/board_log.rs`). Boards are still
Automerge docs until the cutover below, so a board with no ops keeps the Automerge path. Plan:
[ideas/whiteboard.md](ideas/whiteboard.md).

**Built shape (#146).**

- **Tables.** `board_ops` and `board_snapshots` are in the migration after `dismissed_conflicts`. `board_ops`
  has indexes on `(board_id, seq)` and `(batch_id)`; `"set"` and `prev` hold JSON text. `board_snapshots`
  has primary key `(board_id, seq)`.
- **One write path.** `Store::write_board_ops` is the only writer. It runs in one IMMEDIATE transaction,
  rejects a board that is still an Automerge doc (a `docs` row and no ops), and takes actor and message from the thread's attribution scope
  (`session:<id> turn:<n>` or `mcp:claude-code`). With no scope it is the person: actor `person`, message
  `null`. Each op's `prev` is computed from the state the earlier ops in the batch left.
- **Writers are strict, readers lenient.** A write of an unknown record type or field is refused. A read
  skips ops on unknown types and ignores unknown fields, so an older build keeps working on a newer board.
- **Seq choice.** A board op takes its `seq` from the AUTOINCREMENT counter of `doc_changes`
  (`sqlite_sequence`), inside the same IMMEDIATE transaction. A plain `MAX(seq) + 1` would reuse a number
  after compaction deletes `doc_changes` rows, and a poller that had passed it would miss the op. The counter
  never goes down. `latest_change_seq` is the max over both tables.
- **Snapshot rule.** After every 500 ops of a board, a snapshot of the resolved records is written at the
  seq of that 500th op. A load reads the newest snapshot at or before the requested seq, then the ops after
  it. Ops are never deleted, and a replay from seq 0 gives the same state (tested).
- **Placements.** Boards with an op log get their `placements` from their active `node` records of kind
  `doc`, `postit` or `session`. The indexer recomputes them for each op-log board that has an op in the
  range it catches up. A full rebuild gives the same rows.
- **Tags (#177).** An op-log board's taggings come from its `board` record's `tag_ids`, resolved through
  merges with archived tags left out, as for every other item (`board_log/index.rs`). The indexer rewrites
  them for each op-log board with an op in the range, and for every op-log board when the tags doc changed
  (it clears all taggings then). The Automerge path skips boards that have ops, so a migrated board's old
  `tag_ids` never come back. `apply_tag` and `remove_tag` on an op-log board write one op on `tag_ids`,
  attributed like any board edit (no op when the list does not change); `tag_items` and `untagged_items`
  read its title and archive from the record. Index version 3.
- **Migration (#148).** `Store::migrate_board` (`board_log/migrate.rs`) converts one Automerge board into
  records and writes them as one `import` batch (actor and message `import`) in one IMMEDIATE
  transaction: the `board` record (title, pin, archive, `tag_ids` as stored), every node (archived ones and
  unknown kinds included, with `z`, `mode`, and `minimized_size`/`expanded_size`), and every connection as
  a `connector` with `from`/`to` bound by id (`{ "id": … }`) and its label. Ids are kept. It reads the raw
  Automerge maps, so nothing a reader would skip is lost; fields the op log does not know stay only in the
  Automerge bytes. **The marker is the ops:** a board is migrated once it has rows in `board_ops`, which
  commit with the import, so a reader sees the Automerge board or the whole migrated one, never half. Its
  `docs` row and change rows stay; `append_changes` refuses to write them again, and `write_board_ops`
  accepts the board. A second run does nothing. `Store::migrate_all_boards` migrates every board left,
  one transaction each; nothing calls it yet: calling it when the store opens is the cutover (#178).

- **Boards leave Automerge.** A board becomes a set of records (`node`, `shape`, `text`, `connector`,
  `frame`, `group`, and the board's own metadata: title, pin, archive, tags) kept as an append-only log of
  ops in SQLite, resolved last-writer-wins per field. Docs, post-its and todo lists keep their Automerge
  content.
- **One change sequence.** Board ops take their `seq` from the same sequence as `doc_changes`, so the
  app's poll, the indexer's `indexed_seq` and agents follow one log.
- **One row per record patch:** board, record id and type, the new field values (JSON), the values they
  replaced (JSON, the inverse), batch id, actor, message (`session:<id> turn:<n>`, `mcp:claude-code`) and
  timestamp. A batch (one drag, one paste, one tool call) is one undo step and one unit for Revert turn.
- **Kept forever.** A snapshot every 500 ops per board speeds up loading; ops are never deleted or
  folded, so a board can be read as of any past `seq` (history and restore).
- **Migration.** Each existing board is converted once into records and an `import` batch, keeping ids;
  its Automerge bytes stay.

### Contract (shared by the core, the UI scene store and the tools)

This is the interface #146 (core), #147 (UI scene store) and #150 (tools) build against. Feature issues
add fields and record types; they never change the meaning of an existing field.

**Tables.**

| Table | Columns |
|-------|---------|
| `board_ops` | `seq` (primary key, from the shared change sequence), `board_id`, `record_id`, `record_type`, `set` (JSON object: field → new value), `prev` (JSON object: the same keys → the value replaced, `null` when absent), `batch_id` (UUIDv7), `actor`, `message` (nullable), `ts` (ms since epoch). Indexes on `(board_id, seq)` and `(batch_id)`. |
| `board_snapshots` | `board_id`, `seq` (the last op it includes), `records` (JSON: record id → record). One row per 500 ops per board; never replaces ops. |

- **Shared sequence.** A `seq` is unique across `doc_changes` and `board_ops` and strictly increasing in
  commit order, so `latest_change_seq` is the max of both and one cursor covers both.
- **`prev` is computed by the core** inside the write transaction from the board's current state, never
  sent by a client. That makes every op its own exact inverse.
- **Field values are JSON.** `null` in `set` unsets a field. Numbers are world pixels (`x`, `y`, `w`,
  `h`) or radians (`rotation`). Times are ms since epoch.
- **Record type is fixed at creation.** The first op on a record sets `type` in `set`; later ops carry the
  same `record_type`. Readers skip ops on an unknown record type and ignore unknown fields.
- **Messages.** `session:<id> turn:<n>` (in-app agent), `mcp:claude-code` (`morgan mcp`), `import`
  (migration), `null` for the person in the app. `actor` is the writer id (as today's Automerge actor).

**Records.** Every board item has the common fields; a type adds its own.

| Record type | Fields |
|-------------|--------|
| common (items) | `type`, `x`, `y`, `w`, `h`, `rotation` (default 0), `z` (fractional key), `parent` (frame or group id, or `null`), `locked` (default false), `created_at`, `archived_at` |
| `board` (record id = board id; one per board) | `type`, `title`, `pinned`, `archived_at`, `tag_ids` (array) |
| `node` (a component placement) | common + `kind` (`doc` \| `postit` \| `session` \| an unknown kind), `content_id`, `mode` (`minimized` \| `expanded`), `minimized_size`, `expanded_size` (`{w, h}`, optional) |
| `connector` | common + `from`, `to` (each bound, `{ "id": <item id>, "anchor"?: … }`, or free, `{ "x", "y" }`; `anchor` is `top` \| `right` \| `bottom` \| `left` \| `center` or a relative `{ x, y }` from 0 to 1 on the item's box, unset = the side facing the other end), `label`, `label_at` (0 to 1 along the line, unset = 0.5), `routing` (`straight` default \| `elbow` \| `curved`), `arrows` (`{ from?, to? }`, each `none` default \| `arrow` \| `triangle` \| `dot` \| `diamond`), `bend` (elbow middle segment offset, world px), `style` (a shape's stroke keys). Rules in `connectors.rs` and `ui/src/board/connectors/spec.ts` (#156). Migrated connections bind `from`/`to` by id, with no anchor, routing or arrows, so they draw as before. |
| `shape` (#155) | common + `shape` (`rectangle` \| `rounded` \| `ellipse` \| `diamond` \| `triangle` \| `parallelogram` \| `cylinder` \| `sticky`; table in `shapes.rs` and `shapes.ts`), `text` (plain string; rich text arrives with #157), `style` (object: `fill` palette name or `none`, `stroke` palette name, `stroke_width` 1/2/4/6, `dash` `solid`/`dashed`/`dotted`, `opacity` 0.1 to 1). No content doc. |
| `text` (#157) | common + `blocks` (rich text as one JSON value, last writer wins: `[{ type: paragraph \| bullet \| ordered \| check, checked?, runs: [{ text, marks? }] }]`, marks `bold`, `italic`, `strike`, `code`, `{ link }`, `{ color }`), `size` (font px, 16 when unset), `align` (`left` \| `center` \| `right`), `wrap` (`true`: the width is set and text wraps; unset: the item grows with its text and `w`/`h` are its measured box). Rules in `board_text.rs` and `ui/src/board/text/blocks.ts`. No content doc (spike #139). |
| `frame`, `group` | common + fields written by their issues (#163, #159). |

**Core API** (Tauri commands; `morgan mcp` and agents call the same Rust functions).

- `write_board_ops({ boardId, batchId, ops: [{ recordId, recordType, set }] })` →
  `{ seqFirst, seqLast }`. One transaction; actor and message come from the caller.
- `open_board_records({ boardId, atSeq? })` → `{ boardId, records: { [id]: record }, contents, cursor }`.
  `atSeq` loads the board as of a past seq (history).
- `poll_board_changes({ boardId, cursor })` gains `ops: [{ seq, recordId, recordType, set, prev,
  batchId, actor, message, ts }]` next to the content doc changes, under the same cursor.
- `board_history({ boardId, limit?, before? })` → `{ entries: [{ batchId, seqFirst, seqLast, ts, writer:
  { kind, name, sessionId, turn }, summary, ops }], nextBefore }` (#154): the board's batches newest first
  (50 a page, at most 200). A batch's seqs are contiguous (one IMMEDIATE transaction), so a page reads ops
  backwards and stops at the batch after the limit. `writer.kind` is `person` (name "You"), `agent` (the
  session's title from `sessions`, or "Claude Code" for `mcp:claude-code`) or `import` ("Morgan").
  `summary` is read from the batch's ops alone ("moved 12 items", "added 4 shapes", "renamed the board to
  …"); `restore seq:<n>` and `revert …` messages name themselves. `board.history` in MCP.
- `restore_board_version({ boardId, atSeq })` → `{ seqFirst, seqLast } | null` (#154): one new batch that
  sets every field that differs from the board at `atSeq` back (`null` where it was absent) and archives
  records created since; nothing is rewritten or deleted. The person's restore has message
  `restore seq:<n>`; an agent's carries its own attribution. Undo is a restore to `seqFirst - 1`.
  Content docs are not restored. `board.restore` in MCP; `board.read` takes `at_seq` to read a version.

**Cutover.** The op log is built next to the Automerge board, not instead of it. The app keeps reading
and writing the Automerge board until one cutover commit switches every board write path (UI, tools,
agents) to the op log together. It lands when the migration (#148) and the UI scene store (#147, with
an adapter that feeds today's DOM board) are both in. The canvas renderer (#151) builds on the scene
store after that.

## Blobs (#145)

Images, files and CSVs dropped on a board (#165) or into a session (#80) live outside SQLite, as
content-addressed files next to the store: `<data_dir>/blobs/<sha256>` (`crates/morgan-core/src/blobs.rs`).

- **Write.** `Store::put_blob(bytes, mime, name)` hashes the bytes, writes them to a temp file in the
  blob folder, syncs it and renames it to the hash, then records a `blobs` row (`INSERT OR IGNORE`). It
  returns the record. The same bytes stored twice keep one file and the first row (its name and MIME
  type). A file left without a row by a crash gets its row on the next put of the same bytes.
- **Read by hash only.** `blob_info`, `read_blob` and `blob_path` refuse anything that is not 64 lowercase
  hex characters and any hash without a row, so no caller can name a file outside the blob folder.
- **Never deleted.** Nothing removes a blob or its row; collecting unreferenced blobs is out of scope.
- **Where it is read.** `morgan mcp`: `blob.read` (`hash`, `as`: `metadata` | `text`) returns the
  record, the local path and, for text, the content (UTF-8, up to 1 MiB); never image bytes. The app:
  the webview loads `morgan-blob://localhost/<hash>` (Windows: `http://morgan-blob.localhost/<hash>`),
  a Tauri protocol that answers 400 for anything that is not a hash and 404 for a hash the store does
  not have, allowed for `img-src` and `media-src` in the CSP; the `read_blob` command returns the record
  and the bytes (base64), which the dev browser uses since it has no protocol (`ui/src/blobs.ts`).
- **Previews.** A downscaled preview blob for drawing images at low zoom comes with the image item (#165).

## Settings (not in SQLite)

Settings are a TOML file, `~/.config/morgan/config.toml`, shared by the app and `morgan mcp`. See
[architecture.md](architecture.md#settings). Keys: `data_dir` (absolute or `~/`), `[canvas] grid`.

## Rules

- **Ids are UUIDv7**, so they sort by creation time and insert in order.
- **No hard deletes.** Archiving sets `archived_at`; null means active.
- **Fractional order.** Blocks, table rows and node `z` use a fractional-index string, never list
  position. Automerge has no native move; a move changes only `order`, so a concurrent edit inside
  the moved item is kept.
- **One write path for collaborative content.** Board and document changes are CRDT changes,
  whether made by the UI, the MCP server or an agent. Session transcripts are single-writer data.
- **Snapshot + change rows.** Writers only insert `doc_changes` rows; nobody reads, merges and
  rewrites a whole doc. A doc loads by replaying its rows in `seq` order. When a doc passes about
  500 rows, one transaction replaces them with a single snapshot row and sets `docs.compacted_at`.
- **Rebuildable indexes.** The indexer reads rows past `meta.indexed_seq`, updates the derived
  tables, then moves the watermark, in one IMMEDIATE transaction. Readers catch up before they
  query, so a write from the app or `morgan mcp` is visible to the other. A doc touched by the log
  is recomputed from its full replay, so compaction (which gives the snapshot a new `seq`) needs no
  special case. A change to the tags doc recomputes `tag_paths` and every item's taggings, because
  merges and archives move taggings of items that were not touched. Dropping every derived table and
  replaying from zero gives the same result; a change of `meta.index_version` (or a missing derived
  table) triggers a full rebuild.
- **Tag rules in the index.** Taggings hold only active tags, with merges resolved. An archived tag
  (or a tag under an archived one) drops out of the index but keeps its id in the item's `tag_ids`,
  so unarchiving restores it. Meta keys: `index_version`, `indexed_seq`, `tags_doc` (the id of the
  one tags doc).
- **Library and search.** A touched doc or post-it rewrites its `library` and `search` rows; a
  touched board rewrites its `placements`. A doc's body is its active blocks' text and table cells; a
  post-it's is its whole text. Search uses `unicode61` with diacritics removed, and every query word
  matches as a quoted prefix, so user input is never read as FTS5 syntax.
- **Timestamps.** Each doc stores `created_at`; `updated_at` comes from its last Automerge change.

Fractional keys use ASCII digits ordered as `!0–9A–Za–z`. Keys never end in `!`, which leaves
room to insert before a suffix and keeps existing keys such as `a0` and `a00` in order. Sort
equal keys by entity id, using ordinal string comparison. If frequent insertions make keys
long, re-space the siblings by assigning fresh keys in their current order. Coordinate that
maintenance with other writers so it does not supersede a concurrent move.

Block types: `paragraph`, `heading`, `list_item`, `code`, `quote`, `table`. Blocks stay flat (no
nesting): a heading has attr `level` (Int, 1–3); a list item has attr `list` (`bullet`, `ordered` or
`check`), for `check` also `checked` (Bool), and when nested `indent` (Int, 1–5, absent at the top
level). Nesting stays flat: an item's children are the list items right after it with a deeper
`indent`, and an item sits at most one level below the item before it (Tab and Shift-Tab move an item
with its children). Numbering of ordered items is computed at render time per level from consecutive
items. Attr strings are scalars, like `order` and `type`. Readers skip blocks with an
unknown type or a missing or invalid `order`. Table cells are keyed by a column key, not list
position, so rows can gain cells without index shifts. `order` and `type` are scalar strings: JS
peers write them as `ImmutableString`, or Automerge makes them Text and concurrent moves
interleave characters (spike #15). Text offsets count Unicode code points.
