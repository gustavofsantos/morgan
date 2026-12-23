# Morgan Issues

An issue tracker for one person and their local agents. Agents use the `mi` CLI (not built yet).

- Design: the canvas "Morgan Issues" (https://claude.ai/artifact/96DvuVzQEFBBK2ktH53RPS). Its note
  "O que vale hoje" lists what is decided.
- Words: board, column (with rules agents read), issue, relation, project, repository, workspace, token.
- An issue is not a note. There is no assignee and no agent configuration.
- One daemon will own the SQLite file; the app and the CLI are its clients.
