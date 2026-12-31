# morgan-issues-automation

Automations as YAML files in `<data folder>/automations`, one `<id>.yaml` each, and their runs. The
types are in `morgan-issues-model`, since they cross to the clients; this crate reads, writes,
checks and runs them.

- `check.rs` says in words what keeps one from running. A new kind of step gets its checks there,
  its words in `describe.rs`, what it does in `engine.rs` and what it may change in `save.rs`; also
  `needs_issue` in the model, `AUTOMATION_FILE` in the CLI and the window's `automation_*` files.
- A file is read again on every question: the owner and agents edit them outside the app.
- It reaches neither rules nor storage: the daemon gives it the tracker as a `Tracker`. What a run
  writes there has an agent's rights, under the automation's name.
- `triggers.rs` starts the enabled ones. The daemon tells it of the owner's and agents' moves and the
  time; what a run writes goes through `Tracker` and so starts nothing. Nor does an agent's move on an
  issue a run is at work on; a run waiting for an answer is not at work.
- Only the owner starts and stops a run. `mi` shows plans and runs, and never starts one.
- What an agent answered is never put in a shell command.
- No tool is pre-approved with `--allowedTools`: an allow rule reaches every folder of the computer.
- `control.rs` is what is said to runs going on: stop, yes or no, and which of them wait.
- A question is told on the issue and answered on its run, by number (`desk.rs`): comments are never
  read as an answer.
- Which automations are on is kept in `approval.rs`, apart from their files: a file cannot turn
  itself on, and one that changes is off again.
- `remove.rs` deletes a file and its approval, never while it runs; its runs stay.
- `comments.rs` tells the window that saving would lose comments, so that it asks first.
- `save.rs` writes what the window built: it stays on only while what was allowed still covers it.
- Every program of a run has `MORGAN_ISSUES_RUN` set, so that what it writes through `mi` starts
  nothing.
- Every program is started under a watcher that ends it if the daemon is gone.
- The history is one JSON file per run, in the folder of runs beside what its programs wrote.
- Tests stand in for `claude` and `cursor-agent` with `tests/fixtures/agent.sh`.
