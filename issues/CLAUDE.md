# Morgan Issues

An issue tracker for one person and their local agents. The owner uses the window; agents use `mi`.
A command goes `mi` or app -> `client` -> `daemon` -> `core` -> `store`, and a reply comes back.

## Words

- **Board**: columns in the order work flows. **Column**: has rules agents read; only two are
  enforced, "requires a comment" and "agents can move here".
- **Issue**: `MOR-1`, on one board, with a priority, comments and history. **Relation**: a tie
  between two issues, of a type the owner keeps.
- **Project**: what an issue is about, with a colour, repositories and scripts.
- **Whiteboard**: text, boxes, notes and arrows between boxes, about any number of projects.
- **Automation**: what starts and the steps it takes, a YAML file in the data folder
  (`automations/<id>.yaml`); `mi automation check` says what is wrong with one.
- **Token**: an agent's right to write on one board or whiteboard, under a name that signs what it
  does on issues. What is written on a whiteboard is not signed, for now.
- **Workspace**: a folder with a git worktree of each repository of a project. Three other things
  share the name: the crate `issues/workspace` that makes them, the struct `Workspace` in
  `issues/app` (the window's state) and Cargo's own workspace.

## Decided

- It is agnostic about how one works. Boards, columns and rules are the owner's data, and no code
  depends on a default name. Three things can be renamed but not removed: a board's backlog (where
  new issues start), its done column, and the relation type that makes subtasks.
- A whiteboard has three tools: text, box and note. A box is text and a colour; it groups nothing.
  Arrows have no label and join boxes. No link between a whiteboard and issues.
- On a whiteboard an agent writes items and arrows; making, naming and removing it is the owner's.
- An issue is not a note. No assignee and no configured agents. Only the issue's side says which agent
  holds it.
- Reading is free. An agent writes with a token; the window writes as the owner, `mi` never does.
- Only the owner deletes issues and changes boards, columns, projects and relation types.
- Archiving can be undone. Deleting cannot, is refused while the issue has a workspace, and its
  number is never used again.
- An agent asks by commenting with ready replies (`--answer`), which are buttons in the window, and
  waits with `mi issue wait`.
- One daemon owns the SQLite file; the app and the CLI are its clients. Data is in
  `MORGAN_ISSUES_HOME`, by default apart from Morgan 0.3.x.

The design is the canvas "Morgan Issues" (https://claude.ai/artifact/96DvuVzQEFBBK2ktH53RPS), page
v3; its note "O que vale hoje" lists what holds. Its other pages are earlier ideas.

- An automation starts by itself only while the daemon runs: a time that passed is skipped. What a
  run writes starts no other one. What is on is the owner's, kept apart from the file, and ends when
  the file changes. A run's yes or no is given on the run, never read from comments.

## Not built: do not start unasked

Starting agents from the app other than by an automation, and code review. Automations are being
built: the owner runs one from the window, or turns it on to start when an issue enters a column or at
a time, and builds and edits it there, which writes the same file (comments in it are lost). Deleting
one there is not built yet. Signals from outside (Sentry, a DLQ, a failed CI) are out for now.

## To add a command

1. `issues/model`: the variant in `command.rs`, and raise `PROTOCOL_VERSION`.
2. `issues/core`: the rule, its line in `writes.rs` or `views.rs`, and a test in `tests/rules/`.
   Storing something new also takes a method of the `Store` port and a migration in `issues/store`.
3. `issues/cli`, when agents need it: argument with `--help`, `request.rs`, `render.rs`, a test.
4. `issues/app`, when the owner needs it: see its `CLAUDE.md`.
