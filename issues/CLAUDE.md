# Morgan Issues

An issue tracker for one person and their local agents. Agents use the `mi` CLI.
A command goes `mi` or app -> `client` -> `daemon` -> `core` -> `store`, and a reply comes back.

- Design: the canvas "Morgan Issues" (https://claude.ai/artifact/96DvuVzQEFBBK2ktH53RPS). Its note
  "O que vale hoje" lists what is decided.
- Words: board, column (with rules agents read), issue, relation, project, repository, workspace, token.
- Morgan Issues is agnostic about how one works. Boards, columns and their rules are the owner's
  data: the defaults are plain and all removable, and no code depends on a default name.
- An issue is not a note. There is no assignee and no agent configuration.
- One daemon owns the SQLite file; the app and the CLI are its clients. Data is in
  `MORGAN_ISSUES_HOME`, by default apart from Morgan 0.3.x.
- `workspace` runs git and the owner's scripts, outside `core`: rules and records stay in `core`.
- To add a command: `model` (type), `core` (rule and test), `cli` (argument, `--help`, rendering).
