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
| `terminal.open`, `terminal.stop`, `terminal.stop_all` | span | `cols`, `rows` (open), `count` (stop_all); events `opened`, `resized` (debug), `exited` (`code`, `signalled`, `ran_ms`), `stopped` (`killed`, `took_ms`). Never output, input or commands |
| `ui.session_first_paint` | event | `fields`: `duration_ms`. From a run's first streamed delta arriving in the UI to the frame that shows it. With `agent.request.first_delta_ms` this splits first token to paint into its core and UI halves |

The indexer catch-up span lands with the indexer; it should be named `indexer.catch_up` with `rows`,
`from_seq`, `to_seq`.

## Perf harness

Dev only (`pnpm dev`, not a production build). It has two parts, both in `ui/src/perf/`:

1. **Frame-time overlay.** A box at the bottom right shows median, p95 and the share of frames over
   16.7 ms for the last one-second window that had wheel or drag input. Idle windows are skipped.
   The same frame sampler also writes `ui.frames` every 5 s.
2. **Generated board.** `window.morganPerf.load(nodes = 500, connections = 300)` adds a seeded board to
   the open board, through the app's own board edits (one batch for the nodes, one for the
   connections), so ids and order keys match real ones. It resolves with the time from the call to the
   second painted frame, and that time is also reported as `ui.board_first_frame` (`source: generate`).
   `morganPerf.clear()` archives what `load` added (soft archive, one batch, undone by ⌘Z).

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


## M1.5 baseline (#140)

The board as it is before the M1.5 engine work (DOM nodes, Automerge board), measured on the
`baseline` fixture: 2,000 nodes (667 documents and 1,333 post-its, from the sample shop) and 600
connections. That fixture is heavier than the M1.5 target mix (1,200 shapes and text items, 600
connectors, about 200 components): every item here is a content-backed DOM card, so the baseline is
pessimistic. Shapes and text join the generator (`NODE_MIX` in `crates/morgan-core/src/dev_fixture.rs`)
when the store has them.

Targets: frames under 16 ms at p95; a new item on the next frame; paste of 500 items under 100 ms;
board open under 200 ms.

### What each number measures

- **Frame interval**: time between `requestAnimationFrame` callbacks, from the first input event of
  the gesture to 50 ms after its last one. Median, p95 and the share over 20 ms. These are WebView
  callback intervals, not display presentation times. WebKitGTK reports them rounded to 1 ms.
- **Pan, zoom**: 120 wheel notches over bare canvas at 100% and at 10% (`pan`: reversing every 30
  notches; `zoom`: Ctrl held, reversing every 2 notches, one notch is about a 1.7x step). The bench
  checks that the world transform changed during each gesture. Each row gives the median gap between
  the wheel events as the page received them: Playwright delivers one notch per 50 ms, xdotool one
  per 16 ms, and WebKitGTK coalesces the queue (6 to 22 ms gaps) when frames run long.
- **Drag 200**: Shift+drag marquee selects 200 nodes (8 rows) at 10%, then 60 pointer moves 16 ms
  apart drag them 180 x 120 px. The bench checks that all 200 moved.
- **Click to new item**: N, then a click on empty canvas at 100%. Pointerdown to the second
  animation frame after the new post-it is in the DOM (an upper bound for "painted"). Five per run.
- **Paste of 500**: there is no paste or duplicate yet. The closest bulk operations are measured:
  Shift+drag marquee of 500 nodes at 10%, then **Delete** (archive 500), then **Ctrl+Z** (restore 500:
  500 nodes appear from one action, the paste proxy). Keydown to the frame after the last node-count
  change.
- **Open**: navigation start to the frame after all 2,000 nodes are in the DOM (first nodes and all
  nodes arrive in the same frame). It includes loading the bundle and the Automerge WebAssembly, and
  in Chromium the bridge's HTTP round trips. It is not `ui.board_first_frame`, which only dev
  bundles emit.

### Environment

i5-1135G7 (8 threads), 30 GB, Linux, 2026-11-22. Production UI bundle in both engines.
Each run copies a freshly seeded store into a temporary data dir (`MORGAN_DATA_DIR`, `MORGAN_CONFIG`
and the XDG folders point into it). 1-minute load average before and after each run is recorded.

- **WebKitGTK**: WebKitGTK 2.52.6 in a release Tauri build of the same source (dev telemetry on, so
  the probe can report through `telemetry_log`; the probe is a `<script>` added to a copy of the
  bundle). 1280 x 800 window on Xvfb, software rendering, X11 input from xdotool.
- **Chromium**: Chromium 159.0.8154.6 headless (Playwright), 1280 x 800 page, the bridge as the core.

### Numbers

Two runs per engine; cells read run 1 / run 2. Frame cells are median / p95, then the share over 20 ms.

| Gesture | WebKitGTK (Tauri) | Chromium (headless) |
| --- | --- | --- |
| Wheel events received every | 22 ms (pan 100%), 6 to 9 ms (others) | 50 ms |
| Load before → after | 0.90 → 0.90 / 0.90 → 0.84 | 0.84 → 1.26 / 1.26 → 1.18 |
| Open | 2,015 / 2,014 ms | 1,287 / 1,353 ms |
| Pan at 100% | 31 / 37 ms, 97%; 31 / 38 ms, 95% | 16.7 / 16.7 ms, 0%; 16.7 / 16.7 ms, 0% |
| Zoom from 100% | 48 / 70 ms, 86%; 46 / 78 ms, 88% | 16.7 / 16.8 ms, 0%; 16.7 / 16.8 ms, 0% |
| Pan at 10% | 41 / 278 ms, 89%; 61 / 241 ms, 100% | 16.7 / 16.8 ms, 1%; 16.7 / 16.8 ms, 1% |
| Zoom from 10% | 49 / 225 ms, 90%; 34 / 215 ms, 87% | 16.7 / 16.8 ms, 2%; 16.7 / 16.7 ms, 0% |
| Drag 200 at 10% | 441 / 476 ms, 100%; 441 / 452 ms, 100% (4 frames in the drag) | 16.7 / 116.7 ms, 33%; 16.7 / 116.7 ms, 32% |
| Click to new post-it (5 per run) | 162, 129, 140, 115, 111; 183, 121, 116, 119, 143 ms | 66, 23, 46, 41, 42; 78, 23, 50, 48, 24 ms |
| Delete 500 | 997 / 989 ms | 728 / 729 ms |
| Restore 500 (paste proxy) | 1,163 / 1,197 ms | 879 / 904 ms |

Every target is missed in the Tauri WebView. Pan and zoom at 100% already run at about 30 to 50 ms
per frame under sustained input; at 10% the board paints a frame every 200 ms or more at p95; a
200-node drag manages 2 frames per second. Headless Chromium keeps pan and zoom at 60 Hz (the world
is one composited transform there) but not the drag (p95 117 ms), and its bulk and open times are the
same order as WebKitGTK's. Neither engine creates an item on the next frame (Chromium 23 to 78 ms,
WebKitGTK 111 to 183 ms).

An earlier WebKitGTK pass with xdotool's default 100 ms wait after each wheel click (one notch per
116 ms) showed pan at 100% at 16 / 28 ms: slow input hides the cost, so the gap column matters when
comparing runs.

### Rerun

```sh
pnpm bench:board                      # Chromium, 2 runs
pnpm bench:board --engine webkitgtk   # Tauri app on Xvfb (needs Xvfb and xdotool)
```

`--runs n`, `--skip-build` (reuse the last build), `--seed-dir <dir>` (seed once into `<dir>` and
reuse it; it is only ever copied), `--max-load 4` (wait up to 10 minutes for the 1-minute load average
to drop under it, then refuse to measure), `--verbose` (geometry at each step).

The bench builds `ui/dist`, then the dev bridge with an optimized profile defined on the command line
(`--profile bench-bridge`, release settings plus debug assertions in the workspace crates, which the
bridge needs): seeding the 2,000 nodes takes about 70 s there instead of about 20 minutes in a debug
build. The WebKitGTK engine also runs `pnpm tauri build --no-bundle --features dev-telemetry` with
`frontendDist` pointed at the probed copy of the bundle, and copies the binary to
`$CARGO_TARGET_DIR/bench-board/morgan-webkitgtk`; that build overwrites `target/release/morgan`. The
probe is `tools/browser/board-probe.js`; it only observes, and the bench slices what it recorded by
wall-clock windows, so both engines share the measurement code. A failed check (marquee count, drag
distance, zoom level, node counts, view change) stops the run instead of printing numbers.

## Canvas renderer, first step (#151)

`pnpm bench:board --engine webkitgtk --runs 2` on the same machine and fixture as the M1.5 baseline above
(Tauri release build, WebKitGTK 2.52.6, Xvfb, software rendering, 2,000 nodes and 600 connections), after the
renderer change: components below 50% zoom drawn on a canvas, components above it mounted only near the
viewport. Load 3.06 → 0.71 (run 1) and 0.71 → 0.64 (run 2). Frame cells are median / p95, share over 20 ms.

| Gesture | Baseline (#140) | Run 1 | Run 2 | Target |
| --- | --- | --- | --- | --- |
| Open | 2,014–2,015 ms | 2,204 ms | 2,144 ms | < 200 ms |
| Pan at 100% | 31 / 37–38 ms, 95–97% | 17 / 33 ms, 19% | 17 / 34 ms, 23% | 16 ms p95 |
| Zoom from 100% | 46–48 / 70–78 ms, 86–88% | 18 / 43 ms, 44% | 22 / 36 ms, 55% | 16 ms p95 |
| Pan at 10% | 41–61 / 241–278 ms, 89–100% | 17 / 18 ms, 1% | 17 / 18 ms, 0% | 16 ms p95 |
| Zoom from 10% | 34–49 / 215–225 ms, 87–90% | 26 / 34 ms, 62% | 20 / 34 ms, 49% | 16 ms p95 |
| Drag 200 (at 10%) | 441 / 452–476 ms | 16 / 19 ms, 2% | 16 / 20 ms, 2% | 16 ms p95 |
| Click to post-it | 111–183 ms | 38–68 ms (median 53) | 39–66 ms (median 51) | next frame |
| Delete 500 | 989–997 ms | 181 ms | 182 ms | |
| Ctrl+Z restore 500 (paste proxy) | 1,163–1,197 ms | 203 ms | 218 ms | < 100 ms |

Pan at 10% and the 200-item drag meet the budget. Still over: pan and zoom at 100% (DOM components near the
viewport), zoom from 10% (frames crossing in and out of culling), click-to-node, bulk edits, and open time, which
is dominated by loading 2,000 content docs before the first paint. These carry into the rest of #151 (connectors
and selection on the canvas at every zoom, lazy content load) and #152.

## Canvas renderer, complete (#151)

Same bench, machine and fixture as above, after the rest of #151: connections on the lower canvas at every zoom,
marquee, placement preview and hovered connection on an upper canvas, one React root per mounted component,
and no component mounting while the view moves (the canvas previews new components until the view settles,
150 ms). Load 2.41 → 0.42 (run 1) and 0.42 → 0.18 (run 2). Frame intervals are whole milliseconds and Xvfb paces
frames at 16.7 ms, so 17 ms is one frame.

| Gesture | Baseline (#140) | First step | Run 1 | Run 2 |
| --- | --- | --- | --- | --- |
| Open | 2,014–2,015 ms | 2,144–2,204 ms | 1,541 ms | 1,559 ms |
| Pan at 100% | 31 / 37–38 ms | 17 / 33–34 ms | 17 / 18 ms, 3% | 17 / 18 ms, 2% |
| Zoom from 100% | 46–48 / 70–78 ms | 18–22 / 36–43 ms | 17 / 18 ms, 0% | 17 / 17 ms, 0% |
| Pan at 10% | 41–61 / 241–278 ms | 17 / 18 ms | 17 / 18 ms, 1% | 17 / 17 ms, 0% |
| Zoom from 10% | 34–49 / 215–225 ms | 20–26 / 34 ms | 17 / 17 ms, 0% | 17 / 17 ms, 0% |
| Drag 200 (at 10%) | 441 / 452–476 ms | 16 / 19–20 ms | 16 / 19 ms, 2% | 16 / 19 ms, 3% |
| Click to post-it | 111–183 ms | median ~52 ms | median 41 ms | median 39 ms |
| Delete 500 | 989–997 ms | 181–182 ms | 193 ms | 174 ms |
| Ctrl+Z restore 500 | 1,163–1,197 ms | 203–218 ms | 239 ms | 207 ms |

What moved pan at 100% from 33 to 18 ms p95: mounting React components while the view moves (confirmed by
turning it off alone). Deferring unmounts and time-slicing mounts did not change it. Still over the M1.5
targets and outside #151: open time (< 200 ms), click-to-new-item (next frame) and bulk edits (< 100 ms).

## Interaction core (#152)

Same bench and fixture (`pnpm bench:board --engine webkitgtk --runs 3`), after the tool router, the
selection handles and the drag preview in the scene store (`scene/preview.ts`: the moved boxes every
frame, one batch on release).

| Gesture (p95) | #151 complete | #152 |
|---|---|---|
| Pan / zoom at 100% | 17–18 ms | 17–18 ms |
| Pan / zoom at 10% | 17–18 ms | 17–18 ms |
| Drag 200 items | 19 ms | 19–21 ms (median 16 ms) |
| Open | 1.54–1.56 s | 1.51–1.58 s |

The drag held its frame: the median is one Xvfb frame and the p95 is within run-to-run noise of
#151. The 16 ms p95 budget is under this harness's 16.7 ms frame pacing, so it can only be confirmed
on a machine with GPU compositing. A first try asked the selection frame for its handles on every
pointer move by building the box around all 200 items (20–21 ms); `handleTarget` now rules out a
multi-selection first.
