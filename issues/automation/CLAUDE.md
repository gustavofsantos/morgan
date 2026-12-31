# morgan-issues-automation

Automations as YAML files in `<data folder>/automations`, one `<id>.yaml` each. The types are in
`morgan-issues-model`, since they cross to the clients; this crate reads, writes and checks them.

- `check.rs` says in words what keeps one from running. A new kind of step gets its checks there.
- A file is read again on every question: the owner and agents edit them outside the app.
- It knows the tracker only by the boards it is handed: it reaches neither rules nor storage.
