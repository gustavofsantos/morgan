# morgan-issues-model

Plain data: items, commands, replies. No rules, no storage, no transport.

- A change in the shape of `Command` or `Reply` raises `PROTOCOL_VERSION`.
- Rows in the database are these types as JSON: a new field needs `#[serde(default)]`.
