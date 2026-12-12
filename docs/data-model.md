# Data model

One SQLite file per workspace, created by one initial migration. Locally there is one workspace,
`main`, in `<data dir>/main.sqlite`. Nothing is deleted for real: items carry `archived_at`.

## Entities

- **Board** (quadro): `id`, `title`, `layout` (`whiteboard` or `taskboard`, fixed at creation),
  `columns` (taskboard only: id and name of each column), `created_at`, `opened_at`, `archived_at`.
- **Note** (nota): `text` (plain text), `color` (one of 7), `author` (`person` or the agent's name),
  `x`, `y`, `w`, `h`, `z`; on a taskboard also `column`, `order` (fractional index) and
  `origin_board_id`. `archived_at`.
- **Line** (linha): `from` and `to` (note ids), `archived_at`. Straight, no label.
- **Change** (mudança): `id`, `author_kind` (`person` or `agent`), `author` (the MCP client's name),
  `connection`, `started_at`. Groups the ops that Undo or Revert takes back at once. Writes from one MCP
  connection a few seconds apart join one change.

Ids are UUIDv7. Every item has an address `morgan://<kind>/<id>` with kind `board`, `note`, `line` or
`change`. The address names the item, not where it is: a note keeps its address when it moves.

## Tables

| Table | Columns | Notes |
| --- | --- | --- |
| `boards` | `id`, `title`, `layout`, `columns` (JSON), `created_at`, `opened_at`, `archived_at` | One row per board |
| `board_ops` | `seq`, `board_id`, `record_id`, `record_type`, `set` (JSON), `prev` (JSON), `change_id`, `ts` | Append-only op log of notes and lines |
| `board_snapshots` | `board_id`, `seq`, `records` (JSON) | Cache of resolved records; rebuildable |
| `changes` | `id`, `author_kind`, `author`, `connection`, `started_at`, `reverts` | |
| `search` | FTS5 over board titles and note text | Rebuildable from the op log |
| `recents` | `address`, `opened_at` | Recents of ⌘K |
| `settings` | `key`, `value` | Data folder, connected agents. No API keys, no model |

## Op log

A note or line is a record, resolved last-writer-wins per field from the ops of its board. An op sets
some fields of one record (`set`) and stores the values it replaced (`prev`), so a change can be undone
field by field. Writing `archived_at` archives; writing it back to `null` restores.

Undo and Revert of a change restore, for each field the change set, the `prev` value, unless a later op
wrote the field since (then the field is skipped and reported). The revert is itself a change.

## Rules

- No hard delete: `archived_at`, and the address still answers.
- Fractional order (`order` strings between `a0` and `zz`), so a move writes one field.
- Indexes (`search`, snapshots) are rebuildable from the op log.
