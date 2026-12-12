# Data model

One SQLite file per workspace, created by one initial migration. Locally there is one workspace,
`main`, in `<data dir>/main.sqlite`. Nothing is deleted for real: items carry `archived_at`.

## Entities

- **Board** (quadro): `id`, `title`, `layout` (`whiteboard` or `taskboard`, fixed at creation),
  `columns` (taskboard only: id and name of each column), `created_at`, `opened_at`, `archived_at`.
- **Note** (nota): `text` (plain text), `color` (one of 7), `author` (`person` or the agent's name),
  `x`, `y`, `w`, `h`, `z` (`h` is the least height: a note grows with its text up to 320 px, then
  scrolls; new notes are 260 × 64); on a taskboard also `column`, `order` (fractional index) and
  `origin_board_id`. `archived_at`.
- **Line** (linha): `from` and `to` (note ids on the same board), `archived_at`. Straight, no label.
  A board's content leaves out lines whose notes are archived, so restoring a note brings its lines back.
- **Change** (mudança): `id`, `author_kind` (`person` or `agent`), `author` (the MCP client's name),
  `connection`, `started_at`. Groups the ops that Undo or Revert takes back at once. Writes from one MCP
  connection a few seconds apart join one change.

Ids are UUIDv7. Every item has an address `morgan://<kind>/<id>` with kind `board`, `note`, `line` or
`change`. The address names the item, not where it is: a note keeps its address when it moves.

## Tables

| Table | Columns | Notes |
| --- | --- | --- |
| `records` | `workspace`, `kind`, `id`, `board_id`, `data` (JSON), `created` | Current state of every board, note and line; a projection of `ops` |
| `ops` | `seq`, `change_id`, `workspace`, `kind`, `id`, `board_id`, `field`, `prev` (JSON), `value` (JSON), `at` | Append-only log; `field` empty means the record was created |
| `changes` | `id`, `workspace`, `author` (JSON), `connection`, `started_at`, `reverts` | |
| `recents` | `workspace`, `id`, `opened_at` | Boards by last opened; ⌘K recents later |
| `settings` | `key`, `value` | Data folder, connected agents. No API keys, no model |

Search (FTS5 over board titles and note text) arrives with ⌘K and is rebuildable from `records`.

## Op log

Boards, notes and lines are records. Every write appends one op per field it changes, with the value it
replaced (`prev`), and updates the record in `records` in the same transaction. Boards go through the
log too, so removing a board has the same Undo as everything else. Writing `archivedAt` archives;
writing it back to `null` restores.

Undo and Revert of a change restore, for each field the change set, the `prev` value, unless a later op
wrote the field since (then the field is skipped and reported). Undoing a creation archives the record.
The revert is itself a change.

## Rules

- No hard delete: `archived_at`, and the address still answers.
- Fractional order (`order` strings between `a0` and `zz`), so a move writes one field.
- `records` and any index are rebuildable from `ops`.
