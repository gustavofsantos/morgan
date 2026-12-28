# Morgan Issues

An issue tracker for one person and their local agents. The owner uses the window; agents use `mi`.
A command goes `mi` or app -> `client` -> `daemon` -> `core` -> `store`, and a reply comes back.

## Words

- **Board**: columns in the order work flows. **Column**: has rules agents read; only two are
  enforced, "requires a comment" and "agents can move here".
- **Issue**: `MOR-1`, on one board, with a priority, comments and history. **Relation**: a tie
  between two issues, of a type the owner keeps.
- **Project**: what an issue is about, with a colour, repositories and scripts.
- **Document** (prototype): `DOC-1`, a title and a Markdown body, associated with any number of
  projects, never inside one. Writing an issue's key in the body is what ties the two.
- **Token**: an agent's right to write on one board, under a name that signs what it does.
- **Workspace**: a folder with a git worktree of each repository of a project. Three other things
  share the name: the crate `issues/workspace` that makes them, the struct `Workspace` in
  `issues/app` (the window's state) and Cargo's own workspace.

## Decided

- It is agnostic about how one works. Boards, columns and rules are the owner's data, and no code
  depends on a default name. Three things can be renamed but not removed: a board's backlog (where
  new issues start), its done column, and the relation type that makes subtasks.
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

## Prototype: documents

The owner tries it before it becomes a feature, so what is here may change or go. Any agent with a
token writes documents and only the owner deletes them. While it is a prototype, the default data
folder is its own ("Morgan Issues Prototype", `morgan-issues-prototype`): `issues/client`'s
`data_dir.rs` goes back to the real one before this is merged.

## Not built: do not start unasked

Automations (drawn in the canvas, as YAML files), starting agents from the app, and code review.

## To add a command

1. `issues/model`: the variant in `command.rs`, and raise `PROTOCOL_VERSION`.
2. `issues/core`: the rule, its line in `writes.rs` or `views.rs`, and a test in `tests/rules/`.
   Storing something new also takes a method of the `Store` port and a migration in `issues/store`.
3. `issues/cli`, when agents need it: argument with `--help`, `request.rs`, `render.rs`, a test.
4. `issues/app`, when the owner needs it: see its `CLAUDE.md`.
