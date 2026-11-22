# Dev telemetry

The app and `morgan mcp` write structured events and timed spans to a local JSON Lines file in dev
builds. One command reads them. Nothing leaves the machine: there is no network exporter, collector
or daemon. Everything installs through `cargo` and `pnpm`, so a cloud agent has the same tooling.

**Agents:** check telemetry before and after a perf-sensitive change (`pnpm telemetry summary`).

## Turn it on

Telemetry exists only in builds with the `dev-telemetry` cargo feature. There is no runtime switch,
and a build without the feature contains no subscriber, file sink or UI forwarding (CI checks this).

| What you run | Telemetry |
|---|---|
| `pnpm dev` (runs `tauri dev --features dev-telemetry`) | app and UI write events |
| `cargo run -p morgan --no-default-features --features dev-telemetry -- mcp` | headless `morgan mcp` writes events |
| `pnpm build`, `cargo build --release` | none |

The UI forwards its measures only under `import.meta.env.DEV`; the production bundle drops that code.
Frame-time metrics need a WebView, so they exist under `tauri dev` only, not in cloud CI.

## Where files live

- Default: `telemetry/` in the app data dir (`~/.local/share/morgan/telemetry` on Linux). Never in a work repo.
- `MORGAN_TELEMETRY_DIR` overrides it; `pnpm telemetry path` prints the resolved folder.
- One file per day (`morgan.YYYY-MM-DD.jsonl`), the last 7 kept.
- `MORGAN_LOG` sets the filter (`EnvFilter` syntax). Default: `warn,morgan=info,morgan_core=info,ui=info`.
  Fine-grained spans (`automerge.apply`, `automerge.save`) are `debug`: `MORGAN_LOG=info,morgan_core=debug`.
- `MORGAN_LOG_STDERR=1` also prints events to stderr. Stdout is never used: `morgan mcp` keeps it for the protocol.

## Event shape

One JSON object per line. Common keys: `ts` (UTC, ms), `level`, `process` (`app` | `mcp`), `pid`,
`session` (one id per process start), `target`, `name`, `kind` (`event` | `span`). A closed span also has
`duration_ms`. Any other key is the event's own field. Only ids, counts, sizes and durations are logged,
never document or post-it text.

| name | kind | fields |
|---|---|---|
| `mcp.tool_call` | span | `tool`, `outcome` (`ok` \| `invalid_params` \| `internal_error`) |
| `core.open_default_board`, `core.open_board`, `core.save`, `core.apply_changes` | span | `board_id`, `docs` |
| `store.write_tx` | span | `docs`, `bytes` |
| `store.compaction` | span | `doc_id`, `rows_folded`, `bytes_before`, `bytes_after` |
| `automerge.apply`, `automerge.save` | span (debug) | `doc_id`, `bytes` |
| `doc_changes.append` | event | `seq_first`, `seq_last`, `docs`: the rows one commit wrote |
| `core.poll_apply` | span | `from_seq`, `to_seq`: only polls that found rows, never idle ticks |
| `poll.summary` | event | `ticks`, `applies` per 60 s window |
| `ui.board_open`, `ui.automerge_wasm_init` | event | `duration_ms`, `board_id`, `docs` (UI events carry their fields as JSON in `fields`) |
| `ui.frames` | event | `fields`: `frames`, `median_ms`, `p95_ms`, `over_budget_pct`, `window_ms` |
| `ui.board_first_frame` | event | `fields`: `duration_ms`, `source` (`open` \| `generate`), `nodes`, `connections`. Time to the second painted frame after the board is in React |
| `agent.run` | span | `history_items`, `tools`, `requests`, `tool_calls`, `outcome` (`completed` \| `stopped` \| `turn_limit` \| `provider_error` \| `storage_error` \| `failed`): one run of the agent loop |
| `agent.request` | span | `request` (1-based), `history_items`, `first_delta_ms` (request start to the first streamed delta; absent when none streamed), `deltas`, `items`: one model request. Closes before the request's tools run |
| `agent.tool` | span | `tool` (the tool's name, or `unregistered` for a name the model made up), `outcome` (`ok` \| `error` \| `unavailable` \| `invalid_arguments` \| `panicked`): one tool call |
| `agent.publish` | span | none: one run event fanned out to the session's subscribers (about 0.03 ms) |
| `ui.session_first_paint` | event | `fields`: `duration_ms`. From a run's first streamed delta arriving in the UI to the frame that shows it. With `agent.request.first_delta_ms` this splits first token to paint into its core and UI halves |

The indexer catch-up span lands with the indexer; it should be named `indexer.catch_up` with `rows`,
`from_seq`, `to_seq`.

## Perf harness

Dev only (`pnpm dev`, not a production build). It has two parts, both in `ui/src/perf/`:

1. **Frame-time overlay.** A box at the bottom right shows median, p95 and the share of frames over
   16.7 ms for the last one-second window that had wheel or drag input. Idle windows are skipped.
   The same frame sampler also writes `ui.frames` every 5 s.
2. **Generated board.** `window.morganPerf.load(nodes = 500, connections = 300)` adds a seeded board to
   the open board, through the app's own `createNode` and `createConnection`, so ids and order keys
   match real ones. It resolves with the time from the call to the second painted frame, and that time
   is also reported as `ui.board_first_frame` (`source: generate`). `morganPerf.clear()` archives what
   `load` added (soft archive, undone by ⌘Z only for the last archive).

Steps:

1. `pnpm dev`, then open the app and wait for the default board.
2. Open the WebView devtools console and run `morganPerf.load()`. Repeat calls add more nodes.
3. Pan and zoom for about 10 s. Read the overlay, or query the events:
   `pnpm telemetry sql "select ts, json_extract(fields, '$.median_ms') median, json_extract(fields, '$.p95_ms') p95 from events where name = 'ui.frames' order by ts desc limit 10"`
4. Open time for the default board is `ui.board_open` (until the replica exists) and `ui.board_first_frame`
   with `source: open` (until the first painted frame). Target: under 200 ms.
5. `morganPerf.clear()` when done.

**The generated nodes are written to your real default board**, the same store the app uses. Nothing
isolates them yet: `MORGAN_TELEMETRY_DIR` only moves the telemetry folder. Run `clear()` afterwards.
The generator is seeded, so the same call produces the same layout every time.

Use the Tauri app to measure native WebView frame times. It uses WebKitGTK on Linux and WKWebView on
macOS. The headless browser benchmark measures a different rendering stack.

## Query

```sh
pnpm telemetry path                         # resolved folder
pnpm telemetry tail --process mcp --level info   # follow events (--no-follow, -n 50)
pnpm telemetry summary --since 10m          # count, p50, p95, max per span
pnpm telemetry summary --name board.read    # one span or tool
pnpm telemetry sql "select ..."             # raw SQL (DuckDB) over the view `events`
```

`events` unions every file in the folder. Missing keys are `NULL`; a key no event has yet is not a
column, so query it only after such an event exists (`DESCRIBE events`).

## Example queries

p95 of every tool call:

```sh
pnpm telemetry sql "select tool, count(*) n, quantile_cont(duration_ms, 0.95) p95_ms from events where name = 'mcp.tool_call' group by tool"
```

Slowest commands in the last run (latest session):

```sh
pnpm telemetry sql "select name, duration_ms from events where kind = 'span' and session = (select session from events order by ts desc limit 1) order by duration_ms desc limit 10"
```

Failed tool calls:

```sh
pnpm telemetry sql "select ts, tool, outcome from events where name = 'mcp.tool_call' and outcome <> 'ok' order by ts desc"
```

MCP write → app apply lag (time from the commit that wrote a `seq` to the app apply whose range covers it):

```sh
pnpm telemetry sql "select w.seq_last, date_diff('millisecond', w.ts, a.ts) as lag_ms from events w join events a on a.name = 'core.poll_apply' and a.process = 'app' and w.seq_last > a.from_seq and w.seq_last <= a.to_seq where w.name = 'doc_changes.append' and w.process = 'mcp' order by w.ts desc limit 20"
```

The apply span's `ts` is its close time, so this slightly overstates lag by the apply duration.

SQLite write cost by size:

```sh
pnpm telemetry sql "select round(avg(duration_ms), 2) avg_ms, max(duration_ms) max_ms, sum(bytes) bytes from events where name = 'store.write_tx'"
```

Compaction effect:

```sh
pnpm telemetry sql "select ts, doc_id, rows_folded, bytes_before, bytes_after, duration_ms from events where name = 'store.compaction' order by ts desc"
```

Frame times while panning (needs `tauri dev`):

```sh
pnpm telemetry sql "select ts, json_extract(fields, '$.median_ms') median, json_extract(fields, '$.p95_ms') p95, json_extract(fields, '$.over_budget_pct') over_pct from events where name = 'ui.frames' order by ts desc limit 10"
```

Before and after a change: run `pnpm telemetry summary --since 5m`, make the change, repeat the workload,
and compare the same span's p95.

## Rules for adding signals

- Spans at command or tool granularity are `info`; finer ones are `debug`.
- One event at the boundary that owns an outcome. No log-and-rethrow, no per-item logs in loops: summarise.
- Ids, counts, sizes, durations only.
- Add no telemetry tools to `morgan mcp`: agents read the data through `pnpm telemetry`.

## Document typing on the stress fixture

`pnpm bench:typing` builds the production UI bundle, serves it behind the loopback bridge with the
stress fixture (500 nodes, 300 connections, 500 blocks in Product page 1), shims the Tauri IPC, and
types into the expanded first document in headless Chromium. It reports keydown to the committed
frame (rAF, then a task after it), Event Timing (input to next paint, rounded to 8 ms, reported from
16 ms), and frame intervals while panning and zooming, also zoomed out to 10%. `--trace` prints main-thread
time per trace event per keystroke, `--layers` lists composited layers and why, and `--css '<rule>'`
injects a rule to test a hypothesis. `--browser webkit` needs `pnpm exec playwright install-deps webkit`.
`--agent` has an agent session write to the same document while you type: the fake model's `edit:`
run (see [testing-the-app.md](testing-the-app.md)) appends to the block after the caret's about every
300 ms through `doc.patch`, so the editor receives each write as remote changes from the store poll.
`--executable <path>` launches another Chromium build.

Measured in Chromium, production bundle, 600 keystrokes over three runs
([#86](https://github.com/gustavofsantos/morgan/issues/86)):

| | Before | After |
| --- | --- | --- |
| Keydown to committed frame, median | 12.7 ms | 4.8 ms |
| Keydown to committed frame, p95 | 18 to 21 ms | 14.6 to 15.8 ms |
| Event Timing entries at 24 ms or more | 10 to 19 per 150 keys | 0 |
| Layerize per keystroke | 8.3 ms | 0.3 ms |
| Composited layers while typing | 55 | 9 |
| Dropped frames: pan, zoom, pan at 10% | 0, 2, not measured | 0, 0, 0 |

The cost was `will-change: transform` on `.board__world`. While the world was its own layer, any
repaint inside it (a keystroke) made Chromium re-layerize every painted node and promote about 45
nodes and edge labels that overlap the editor's composited scroller and caret. Removing the hint
fixed typing and did not cost pan or zoom frames.

[#22](https://github.com/gustavofsantos/morgan/issues/22) measured the production UI bundle inside
Tauri's WebKitGTK 2.52.6 WebView on Linux. The run used Xvfb with software rendering and the stress
fixture above. Each editor received 200 X11 keystrokes. The timer ran from keydown to a task after
`requestAnimationFrame`, a proxy for frame commit.

| Editor | Median | p95 |
| --- | --- | --- |
| Expanded node | 9 ms | 15 ms |
| Focus panel | 12 ms | 21 ms |

The expanded node met the 16 ms p95 target in this run. The focus panel exceeded it. WKWebView
measurements are pending.

### Native typing after deferring the preview and footer (#90)

The canvas card preview and focus footer now refresh at lower priority than the editor. The editor
still writes each edit to the shared replica immediately. In a control run, holding the canvas
preview text steady brought focus typing from 19 ms to 15 ms p95, even with preview computation
still enabled. Disabling the word recount alone did not help.

The production UI bundle ran in Tauri's WebKitGTK 2.52.6 on Linux on an i5-1135G7, in a 1280 × 800
window on Xvfb with software rendering and an idle frame interval of about 16.7 ms. In each view,
three fresh copies of the stress fixture received 200 X11 keystrokes at 68 ms intervals in the
first block. The probe verified that all characters reached the editor and measured keydown to a
task after `requestAnimationFrame`, the same frame-commit proxy as above.

| Editor | Keystrokes | Per-run median | Per-run p95 |
| --- | --- | --- | --- |
| Expanded node | 600 | 9 / 10 / 8 ms | 14 / 17 / 14 ms |
| Focus panel | 600 | 8 / 7 / 8 ms | 14 / 11 / 13 ms |

Focus met the 16 ms p95 target in all three runs. Expanded typing was under 16 ms p95 in two
of three runs. WKWebView remains untested.

### Native viewport on Linux (#89)

The production UI bundle ran in a debug Tauri host with Rust telemetry enabled, using WebKitGTK
2.52.6 on Linux on an i5-1135G7. It used a 1280 × 800 app window on Xvfb with software rendering.
Each gesture sent 120 X11 wheel steps
(Ctrl+wheel for zoom) about 17 ms apart, over bare canvas. At 10% the pan started with the full
500-node, 300-connection board in view. The probe counted animation-frame intervals and checked
that the world transform changed during each gesture.

| Gesture | Median interval | p95 interval | Intervals over 20 ms |
| --- | --- | --- | --- |
| Pan at 100% | 16 ms | 17 ms | 0 / 162 |
| Zoom from 100% | 12 ms | 19 ms | 2 / 180 |
| Pan at 10% | 25 ms | 35 ms | 59 / 84 |
| Zoom from 10% | 16 ms | 36 ms | 20 / 125 |

Pan at 10% averaged 41 animation callbacks per second. These are WebView frame intervals, not
physical presentation times. Restoring `will-change: transform` on the world did not fix the 10%
pan (p95 36 ms). Neither disabling the dot grid (p95 43 ms) nor removing the connection layer
(p95 35 ms) fixed it. Hiding all card interiors and connection labels raised the callback rate to
62 per second (p95 19 ms), but hiding only card text and icons was not enough. These were diagnostic
runs; the viewport rendering is unchanged.

### Linux release retest with and without GPU acceleration (#89)

`pnpm tauri build --no-bundle --ci -- --locked` built the release executable, but the stock build
showed “Board could not open”: WebKitGTK's `script-src` blocked compilation of Automerge's
WebAssembly. The benchmark used a release build of the same source with a temporary CSP override
that allowed `'wasm-unsafe-eval'`. The product configuration was not changed. Rust and UI dev
telemetry were off. A WebKit user script collected frame intervals without changing the UI bundle.

The retest used the same i5-1135G7, WebKitGTK 2.52.6, 1280 × 800 window, and X11 input as above.
The GPU runs used Xwayland on a headless 60 Hz Weston output with Mesa 26.0.8 and Intel Iris Xe.
WebKit's DRM render counter advanced during both GPU runs. In the software control on the same
Xwayland session, WebKit did no GPU rendering; Weston still used the GPU to composite the window.

Each viewport run sent 120 wheel steps per gesture. The table shows mean animation callbacks per
second and p95 callback interval. The first and last columns summarize two runs each; the middle
column is one control run. Callback rates, including rates above 60, are not display FPS.

| Gesture | Xvfb software | Xwayland WebView software | Xwayland WebView GPU |
| --- | --- | --- | --- |
| Pan at 100% | 76–77/s, 17 ms | 76/s, 17 ms | 60–61/s, 18–19 ms |
| Zoom from 100% | 87–88/s, 19–20 ms | 89/s, 18 ms | 35–37/s, 94–96 ms |
| Pan at 10% | 36–39/s, 35–40 ms | 36/s, 40 ms | 62/s, 17 ms |
| Zoom from 10% | 56–58/s, 36–42 ms | 61/s, 34 ms | 41–49/s, 39–48 ms |

One diagnostic run per Xwayland configuration reversed the zoom every wheel step rather than
every three steps. From 100%, GPU zoom reached 60 callbacks/s at 19 ms p95 (software: 16 ms p95).
From 10%, GPU zoom still ran at 42 callbacks/s and 46 ms p95 (software: 36 ms p95).

Expanded editor typing used 200 verified X11 keystrokes per run in the same 500-block document.
The timer measured keydown to a task after the next animation frame.

| WebView configuration | Per-run median | Per-run p95 |
| --- | --- | --- |
| Xvfb software | 11 / 8 ms | 19 / 13 ms |
| Xwayland WebView software | 9 ms | 14 ms |
| Xwayland WebView GPU | 13 / 12 ms | 19 / 19 ms |

## Board op log (#146)

Measured with `cargo test -p morgan-core --release --test board_log_timing -- --ignored --nocapture` (release build, SQLite WAL in a temp dir, 5 runs, median). Fixture: 2,000 shape records, one op each, then 250 tail ops; the write is a 500-op batch of updates to existing records.

| Measure | Median |
| --- | --- |
| Write a 500-op batch (one transaction, snapshot at the 500th op) | 13.1 ms |
| Load 2,000 records (newest snapshot plus 250-op tail) | 3.0 ms |
