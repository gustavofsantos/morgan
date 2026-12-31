# morgan-issues-core

Every rule lives here, behind `Core::run`. It reaches data only through the `Store` port and time only
through the clock it is given.

- Writes go through `issues/core/src/writes.rs`: check the writer, one transaction, a history line when
  an issue changes.
- A refusal is a `CoreError` whose message tells an agent what to do next.
- Tokens live in memory, one board or whiteboard each, and are good by their value: each `mi` call is a new
  connection. Each write renews them.
- Tests are one binary, `issues/core/tests/rules/main.rs`, over a database in memory.
