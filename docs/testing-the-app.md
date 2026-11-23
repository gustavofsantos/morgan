# Testing the app in a browser

Install dependencies with `pnpm install` and Chromium with `pnpm e2e:setup`. Run
`pnpm app:browser` and open the printed local URL. The app uses the real core and a fresh temporary
store by default. To share a store with `morgan mcp`, start with
`pnpm app:browser -- --data-dir /path/to/data`, and set `MORGAN_DATA_DIR` to that path for MCP.
The bridge keeps its settings in `<data dir>/config.toml`, never in `~/.config/morgan`; set
`MORGAN_CONFIG` the same way for `morgan mcp` runs that must not read your real settings.
The bridge uses a random loopback port; pass `--port` to select one. `MORGAN_VITE_PORT` selects
another UI port.

The project `.mcp.json` starts Playwright MCP headlessly. Start the app first, then use the
Playwright tools to navigate to its URL, inspect the accessibility tree, click, type, drag, and
capture screenshots. For a local visible browser, remove `--headless` from the Playwright MCP
arguments. Chromium does not reproduce native WebView, window, menu, or plugin behavior.

The bridge offers `empty`, `small`, `stress` and `baseline` fixtures. Pass `--fixture small` on startup.
To reset while it runs, execute this from the app's browser console, then reload:

```js
await fetch('/__morgan_dev/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fixture: 'empty' }) })
location.reload()
```

Reset creates a new default board; it does not delete prior documents. Use a temporary data directory
for repeatable tests. `stress` contains 500 nodes and 300 connections; `baseline` (the M1.5
budget board, #140) 2,000 nodes and 600 connections. Seeding `baseline` takes minutes in a debug
build; `pnpm bench:board` seeds it with an optimized bridge (see [telemetry.md](telemetry.md)).

For a bug: reproduce it in the browser, add a failing `pnpm e2e` test, fix it, rerun the test,
and inspect the telemetry. Failed tests retain screenshots, traces, and telemetry in the printed
`test-results` folder. `MORGAN_TELEMETRY_DIR` controls the telemetry location; the browser launcher
uses a temporary directory by default. Use `pnpm telemetry` with that directory to query events.

## Driving a session run

The app starts runs with `send_session_message`, `retry_session` (no new message, after a failure) and `stop_session`. For tests with no network, start the bridge with `MORGAN_AGENT_PROVIDER=fake` (dev builds only): the model echoes the prompt as `You said: …`. A prompt's prefix draws another state (the table lives on `FakeDriver` in `crates/morgan/src/app_dev_runs.rs`):

| prefix | what happens |
|---|---|
| `fail:` | usage-limit error before the request; the session pauses |
| `signedout:` | signed out before the request |
| `offline:` | the request cannot reach the model (retryable); it is asked again twice (200 and 400 ms), then fails |
| `budget:` | `echo` calls that each report 8M tokens, so the default token budget pauses the run after three requests; Continue answers "Picking up where we left off." |
| `drop:` | the reply starts, then the stream drops |
| `slow:` | a long reply (about four seconds), to queue a message and press Stop |
| `long:` | a very long reply with paragraphs and one 400-character word |
| `tool:` | a reasoning summary, an `echo` tool call, then an answer |
| `edit: <doc id> <block id> [n]` | `doc.read`, then `n` (default 3) `doc.patch` calls that append ` (agent k)` to the block, about 300 ms apart, through the real tool registry |

A retry answers "Picking up where we left off." `pnpm e2e` sets the variable for you (`tests/e2e/session-workspace.spec.ts`). The fake model has `echo` and the shared tool registry run as the session, so an `edit:` run writes like a real agent: the editor shows its mark, the Changes tab its turn, and the conflict card applies. `tests/e2e/agent-doc-edit.spec.ts` has the agent edit one block while the person types in another. Release builds do not contain it; CI greps the release binary. The bridge also has a one-off scripted run. With a session on the board
(press S and click), `POST /__morgan_dev/sessions/<session id>/scripted-run` starts a run of that
session and streams to whoever is subscribed. The orb carries the id in `data-session-id`. The JSON
body is optional: `text` (the reply), `chunk_chars` (default 4), `delay_ms` between chunks (default
30) and `prompt`. The bridge also serves the run stream the app gets over a Tauri channel: `POST
/__morgan_dev/streams/subscribe_session` with `{ "sessionId": ... }` returns server-sent events
(a `snapshot`, then live events). `tests/e2e/session-stream.spec.ts` shows both.

For a long transcript, `POST /__morgan_dev/sessions/<session id>/seed` with `{ "items": 500 }` (the
default) appends stored items (questions, reasoning, tool calls and answers) to an idle session;
reload to see them. `MORGAN_PERF=1 pnpm e2e session-perf` measures opening and scrolling a 500-item
transcript, streaming at its end, and panning the board with five running orbs (headless Chromium,
so compare before and after rather than read the numbers as WebView truth); it writes
`session-perf.json` to the e2e run folder.
