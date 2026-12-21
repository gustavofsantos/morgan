# Data model

One SQLite file per workspace, created by one initial migration. Locally there is one workspace,
`main`, in `<data dir>/main.sqlite`. Nothing is deleted for real: items carry `archived_at`.

## Entities

- **Board** (quadro): `id`, `title`, `layout` (`whiteboard` or `taskboard`, fixed at creation),
  `statuses` and `prefix` (taskboard only), `created_at`, `opened_at`, `archived_at`. A status is `id`,
  `name` and `category`, one of Linear's five: `backlog`, `unstarted`, `started`, `completed`, `canceled`.
  Statuses stay grouped by category in that order; every category keeps one status at least and
  `canceled` has exactly one; at most 20. A new taskboard has Backlog, Todo, In Progress, Done and
  Canceled. `prefix` (1 to 5 letters or digits, upper case) starts the keys of its tasks; a new
  taskboard takes the first three of its title.
- **Note** (nota): `text` (plain text, drawn as Markdown by the app), `color` (one of 7), `author` (`person`
  or the agent's name), `x`, `y`, `w`, `h`, `z` (`h` is the least height: a note grows with its text up to
  320 px, 560 px when it holds a ```mermaid block, then scrolls; new notes are 260 × 64), `created_at`,
  `archived_at`. Notes live on whiteboards only.
- **Task** (tarefa): a taskboard's item, as Linear's issue. `board_id`, `number` (the board's highest,
  archived ones included, plus one; `key` is `prefix-number`, filled on read), `title` (one line, 1 to
  200), `description` (Markdown), `status` (a status id of its board), `priority` (`none`, `urgent`,
  `high`, `medium` or `low`), `assignee` (none, `person`, or `agent` with its id), `thread_id` (the
  thread of its agent), `order` (fractional index inside its status), `author`, `created_at`, `status_at`
  (when it entered its status), `closed_at` (when it entered a completed or canceled status), `from_note`
  (the whiteboard note it was made from), `archived_at`. `run` is filled on read from the agent's thread:
  `queued` (the last message is not the agent's), `working` (a run is reading the thread), `failed` (the
  agent answered without reading the messages before: its run failed), `review` (it answered and the task
  is in the last started status of a board with two or more), `needsYou` (it answered); none when the
  task has no agent, is closed, or its thread is resolved. Giving a task to an agent opens a thread
  (subject `key title`) with a brief that names the task's address, and wakes the agent; the same agent
  again sends nothing; another agent gets a new thread. An agent's own answer in its thread moves `seen`.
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
  A task made from a note leaves the note, and its addenda, where they are.
- **Comment** (comentário): `task_id`, `board_id` (the task's board), `body` (Markdown, 1 to 20,000
  characters, trimmed), `author`, `created_at`, `edited_at` (set when its author rewrites it), `archived_at`.
  A child record of the task, like an addendum is of a note: a task is read with `comments`, its live
  comments oldest first, filled on every read and never stored in the task's record. Writing one wakes nobody.
- **Line** (linha): `from` and `to` (note ids on the same board), `archived_at`. Straight, no label, unless
  it is a typed connection: `edge` (`common`, `typed` or `annotation`, set when the line is made), `diagram`,
  `edge_type`, `arrow` (`fim`, `dois_lados` or `nenhuma`), `label`. A line between a member and a loose note is
  an annotation, never a typed connection. A board's content leaves out lines whose notes are archived, so
  restoring a note brings its lines back.
- **Agent** (agente): an agent Morgan runs, and its mailbox. `name` (1 to 80 characters), `mailbox`
  (the `#name` without `#`: lowercase letters, digits and hyphens, at most 40, unique among live agents),
  `repositories` (folders; it runs in the first, the others go as `--add-dir`), `model` (optional),
  `instructions` and `template` (minijinja; `name`, `mailbox`, `repos`, `project`, `subject`, `messages`, `note`),
  `command` (the command line a run hands to the login shell, a minijinja template: `{% if session %}`,
  `{% if model %}` and `{% for n in more_repos %}` choose flags; values come from `$MORGAN_*` variables;
  Claude Code unless changed), `output` (`format` `json`, `lines` or `text`, and the dotted paths of the
  `answer`, the `session` and a `failed` flag; Claude Code's `result`, `session_id`, `is_error` unless
  changed), `session` (the one the next run resumes; none starts a new one),
  `created_at`, `archived_at`. Its `board_id` is its own id. Only the person creates, changes or removes one.
- **Thread** (thread): `agent_id`, `subject` (1 to 200), `forwarded_from` (the thread it carries along),
  `created_at`, `resolved_at` (none while open; a new message opens it again), `seen` (the last message a
  run carried: what comes after, from anyone but the agent, is new to it), `key` (optional: what the thread
  is about outside Morgan, like `jira:SUP-123`; unique in its mailbox, so a program that sends with the
  same key lands in the same thread, and opens it with the key as its subject when it has none). `board_id`
  is the agent.
- **Message** (mensagem): `thread_id`, `agent_id`, `author`, `body` (1 to 20,000 characters, drawn as
  Markdown), `created_at`, `once` (optional: the id its writer gave it; sending again with the same `once`
  in the mailbox posts nothing and answers `duplicate`). A thread needs the person when it is open and its last message is not theirs.
  Events name the agents whose mailbox changed in `mailboxes`, never in `boards`.
- **Approval request** (pedido): `thread_id`, `agent_id`, `kind` (what it does, like `jira.comment`),
  `target` (what it acts on, like `jira:SUP-123`), `summary`, `payload` (the exact JSON a runner executes),
  `hash` (`sha256:` of the payload's canonical JSON: keys sorted, no spaces), `state` (`parked`, `approved`,
  `rejected`, `expired`, `claimed`, `executed`, `failed`), `author` (who parked it), `created_at`,
  `expires_at` (24 hours unless set; a parked request past it expires), `decided_at`, `claim` (`runner` and
  `until`: no other runner claims it before), `outcome` (the runner's result or error, or the person's note
  when rejecting), `ended_at`. Only the person approves or rejects, naming the hash they saw. A rejection,
  an expiry and the runner's result each write a message in the thread, which wakes the agent; approving
  wakes nobody. `board_id` is the agent; a thread needs the person while one of its requests is parked.
- **Project** (projeto): `name` (1 to 80), `description`, and links: `repositories` (folders), `agents`
  (ids) and `items` (board addresses), each kept once, in order. Nothing lives inside a project, and anything
  can be linked to several. Only the person creates, changes or archives one (Undo brings it back); an agent
  reads it by address. `board_id` is the project; events name it in `projects`. A run's templates get
  `project`: the names of the projects linking the agent.
- **Change** (mudança): `id`, `author_kind` (`person` or `agent`), `author` (the MCP client's name),
  `connection`, `started_at`. Groups the ops that Undo or Revert takes back at once. Writes from one MCP
  connection a few seconds apart join one change.

Ids are UUIDv7. Every item has an address `morgan://<kind>/<id>` with kind `board`, `note`, `task`, `comment`, `line`,
`diagram`, `addendum`, `change`, `agent`, `thread`, `message` or `project`. The address names the item, not where it is: a note keeps its address when it moves.

## Tables

| Table | Columns | Notes |
| --- | --- | --- |
| `records` | `workspace`, `kind`, `id`, `board_id`, `data` (JSON), `created`, `diagram_id` (generated from `data`) | Current state of every board, note, task, line, diagram, addendum, agent, thread, message and project (`kind`); a projection of `ops`. Schema version 3 adds `diagram_id` and its index; version 5 turns the cards of taskboards into tasks and their columns into statuses; version 6 turns agents' commands into templates |
| `ops` | `seq`, `change_id`, `workspace`, `kind`, `id`, `board_id`, `field`, `prev` (JSON), `value` (JSON), `at` | Append-only log; `field` empty means the record was created |
| `changes` | `id`, `workspace`, `author` (JSON), `connection`, `started_at`, `reverts` | |
| `recents` | `workspace`, `id`, `opened_at` | Boards by last opened; ⌘K recents later |
| `settings` | `key`, `value` | Data folder, connected agents. No API keys, no model |

Search (FTS5 over board titles and note text) arrives with ⌘K and is rebuildable from `records`. Search also
matches tasks by key, title and description.

## Op log

Boards, notes, tasks, lines, addenda and comments are records. Each addendum being its own record gives it its own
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
- Adding, rewriting or removing a comment is one change. Only its author rewrites a comment (`not_author`
  otherwise); the person removes any, an agent only its own. `archive` refuses a comment's address and points
  to `task_comment_remove`. An agent needs a write token of the task's board to comment.
- Addenda and comments are not searched: search and ⌘K read board titles, note text and tasks only.
- The export file (version 3) carries each note's `addenda`.
