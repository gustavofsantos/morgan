# morgan-issues-daemon

One per data folder, held by a file lock. It runs one command at a time and holds no rules.

- It leaves after `IDLE` with nobody connected and nothing running or scheduled; `IDLE` must stay longer than a
  token lives.
- A new data folder, and only a new one, is seeded with the board `tasks`. What the owner removes
  stays removed.
