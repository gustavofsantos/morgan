# morgan-issues-daemon

One per data folder, held by a file lock. It runs one command at a time and holds no rules.

- It leaves after `IDLE` with nobody connected; `IDLE` must stay longer than a token lives.
- A new data folder is seeded with the board `delivery`.
