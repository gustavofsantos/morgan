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

The indexer catch-up span lands with the indexer; it should be named `indexer.catch_up` with `rows`,
`from_seq`, `to_seq`.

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
