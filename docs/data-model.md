# Data model

One SQLite file per workspace, created by one initial migration. Locally there is one workspace,
`main`, in `<data dir>/main.sqlite`. Nothing is deleted for real: items carry `archived_at`.

## Entities

- **Board** (quadro): `id`, `title`, `layout` (`whiteboard` or `taskboard`, fixed at creation),
  `columns` (taskboard only, in order: `id`, `name`, `color` (optional), `collapsed`, `limit` (optional, 1 to 999); `maybe` and `done` are always there, at most 20 columns), `created_at`, `opened_at`, `archived_at`.
- **Note** (nota): `text` (plain text, drawn as Markdown by the app), `color` (one of 7), `author` (`person`
  or the agent's name), `x`, `y`, `w`, `h`, `z` (`h` is the least height: a note grows with its text up to
  320 px, 560 px when it holds a ```mermaid block, then scrolls; new notes are 260 × 64); on a taskboard also `column`, `order` (fractional index),
  `priority` (`low`, `normal` or `important`), `created_at`, `column_at` (when it entered its column) and
  `origin_board_id`. `archived_at`.
- **Diagram** (diagrama): a frame on a board: `id`, `board_id`, `title`, `purpose`, `x`, `y`, `w`, `h` (at
  least 320 × 200; it grows when a member enters or nears its edge with a 40 px margin, and never shrinks by
  itself), `revision` (bumped by every change to the diagram or its members), `changed` (per item, the revision
  that last changed it), `notation` (the template it was copied from, its node types and connection types, each
  with an id, name, colour or arrow, and description), `archived_at`. Ids of types never change.
- **Note** (nota): as above, and a **member** when `diagram` is set: `node_type` (a type of its diagram's
  notation), `own_color` (replaces the type's colour behind the text, when set). A member's `x` and `y` are
  relative to its frame; a loose note's are on the board.
- **Addendum** (adendo): `note_id`, `board_id` (the note's board), `text` (plain text, 1 to 2,000
  characters, trimmed), `author`, `created_at`, `archived_at`. A child record of the note: it has no colour,
  position or lines. A note is read with `addenda`, its live addenda oldest first; that list is filled on
  every read (`read`, `openBoard`, previews, export) and never stored in the note's record. An archived
  note hides its addenda and restoring it brings them back; archiving the note writes nothing on them.
  Sending a note to a taskboard rewrites each live addendum's `board_id` in the same change.
- **Line** (linha): `from` and `to` (note ids on the same board), `archived_at`. Straight, no label, unless
  it is a typed connection: `edge` (`common`, `typed` or `annotation`, set when the line is made), `diagram`,
  `edge_type`, `arrow` (`fim`, `dois_lados` or `nenhuma`), `label`. A line between a member and a loose note is
  an annotation, never a typed connection. A board's content leaves out lines whose notes are archived, so
  restoring a note brings its lines back.
- **Agent** (agente): an agent Morgan runs, and its mailbox. `name` (1 to 80 characters), `mailbox`
  (the `#name` without `#`: lowercase letters, digits and hyphens, at most 40, unique among live agents),
  `repositories` (folders; it runs in the first, the others go as `--add-dir`), `model` (optional),
  `instructions` and `template` (minijinja; `name`, `mailbox`, `repos`, `project`, `subject`, `messages`, `note`),
  `command` (`claude` unless changed), `session` (the one the next run resumes; none starts a new one),
  `created_at`, `archived_at`. Its `board_id` is its own id. Only the person creates, changes or removes one.
- **Thread** (thread): `agent_id`, `subject` (1 to 200), `forwarded_from` (the thread it carries along),
  `created_at`, `resolved_at` (none while open; a new message opens it again), `seen` (the last message a
  run carried: what comes after, from anyone but the agent, is new to it). `board_id` is the agent.
- **Message** (mensagem): `thread_id`, `agent_id`, `author`, `body` (1 to 20,000 characters, drawn as
  Markdown), `created_at`. A thread needs the person when it is open and its last message is not theirs.
  Events name the agents whose mailbox changed in `mailboxes`, never in `boards`.
- **Project** (projeto): `name` (1 to 80), `description`, and links: `repositories` (folders), `agents`
  (ids) and `items` (board addresses), each kept once, in order. Nothing lives inside a project, and anything
  can be linked to several. Only the person creates, changes or archives one (Undo brings it back); an agent
  reads it by address. `board_id` is the project; events name it in `projects`. A run's templates get
  `project`: the names of the projects linking the agent.
- **Change** (mudança): `id`, `author_kind` (`person` or `agent`), `author` (the MCP client's name),
  `connection`, `started_at`. Groups the ops that Undo or Revert takes back at once. Writes from one MCP
  connection a few seconds apart join one change.

Ids are UUIDv7. Every item has an address `morgan://<kind>/<id>` with kind `board`, `note`, `line`,
`diagram`, `addendum`, `change`, `agent`, `thread`, `message` or `project`. The address names the item, not where it is: a note keeps its address when it moves.

## Tables

| Table | Columns | Notes |
| --- | --- | --- |
| `records` | `workspace`, `kind`, `id`, `board_id`, `data` (JSON), `created`, `diagram_id` (generated from `data`) | Current state of every board, note, line, diagram, addendum, agent, thread, message and project (`kind`); a projection of `ops`. Schema version 3 adds `diagram_id` and its index |
| `ops` | `seq`, `change_id`, `workspace`, `kind`, `id`, `board_id`, `field`, `prev` (JSON), `value` (JSON), `at` | Append-only log; `field` empty means the record was created |
| `changes` | `id`, `workspace`, `author` (JSON), `connection`, `started_at`, `reverts` | |
| `recents` | `workspace`, `id`, `opened_at` | Boards by last opened; ⌘K recents later |
| `settings` | `key`, `value` | Data folder, connected agents. No API keys, no model |

Search (FTS5 over board titles and note text) arrives with ⌘K and is rebuildable from `records`.

## Op log

Boards, notes, lines and addenda are records. Each addendum being its own record gives it its own
creation, archiving and Undo: adding a second addendum never blocks undoing the first. Every write appends one op per field it changes, with the value it
replaced (`prev`), and updates the record in `records` in the same transaction. Boards go through the
log too, so removing a board has the same Undo as everything else. Writing `archivedAt` archives;
writing it back to `null` restores.

Undo and Revert of a change restore, for each field the change set, the `prev` value, unless a later op
wrote the field since (then the field is skipped and reported). Undoing a creation archives the record.
The revert is itself a change.

## Rules

- No hard delete: `archived_at`, and the address still answers.
- Fractional order (`order` strings between `a0` and `zz`), so a move writes one field.
- A diagram's batch from an agent (`diagram_apply`) is one change: Undo takes all of it back at once. Before
  a Desfazer of an agent's work, the app lists the items edited since, and asks the person to confirm.
- Limits per diagram: 60 members, 120 typed connections, 10 types. The agent never creates, changes or removes a type.
- `records` and any index are rebuildable from `ops`.
- Adding or removing an addendum is one change. The person removes any addendum; an agent removes only one
  whose author is that agent (`not_author` otherwise). `archive` refuses an addendum's address and points
  to `note_remove_addendum`, so the authorship rule lives in one place.
- Addenda are not searched: search and ⌘K read board titles and note text only.
- The export file (version 3) carries each note's `addenda`.
