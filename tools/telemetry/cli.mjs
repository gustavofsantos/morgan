#!/usr/bin/env node
// Query Morgan's dev telemetry (JSON Lines written by the app and `morgan mcp`).
// Usage: pnpm telemetry <path|tail|summary|sql> ... (see docs/telemetry.md)
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const USAGE = `usage: pnpm telemetry <command>
  path                                 print the telemetry directory
  tail [--process app|mcp] [--level L] follow events (--no-follow to print and exit, -n N lines)
  summary [--since 10m] [--name SPAN]  count, p50, p95, max per span name
  sql "<query>"                        raw SQL over the \`events\` view`

/** Mirrors the Rust side: MORGAN_TELEMETRY_DIR, else <data dir>/telemetry. */
export function telemetryDir(env = process.env) {
  if (env.MORGAN_TELEMETRY_DIR) return env.MORGAN_TELEMETRY_DIR
  let data = env.MORGAN_DATA_DIR
  if (!data) {
    const platform = process.platform
    const base =
      platform === 'darwin'
        ? join(homedir(), 'Library', 'Application Support')
        : platform === 'win32'
          ? (env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'))
          : (env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'))
    data = join(base, 'morgan')
  }
  return join(data, 'telemetry')
}

export function parseSince(text) {
  const match = /^(\d+)\s*(s|m|h|d)$/.exec(text)
  if (!match) throw new Error(`bad --since "${text}"; use e.g. 30s, 10m, 2h, 1d`)
  return Number(match[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[match[2]]
}

const LEVELS = ['trace', 'debug', 'info', 'warn', 'error']

function dataFiles(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((name) => name.endsWith('.jsonl'))
    .sort()
    .map((name) => join(dir, name))
}

function parseLines(text) {
  const events = []
  for (const line of text.split('\n')) {
    if (!line) continue
    try {
      events.push(JSON.parse(line))
    } catch {
      // A partly written last line; skip it.
    }
  }
  return events
}

function format(event) {
  const { ts, level, process: proc, name, kind, duration_ms, pid, session, target, ...rest } = event
  const extra = Object.entries(rest).map(([key, value]) => `${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`)
  if (duration_ms !== undefined) extra.unshift(`duration_ms=${Number(duration_ms).toFixed(2)}`)
  return `${ts} ${String(level).toLowerCase().padEnd(5)} ${proc}[${pid}] ${target} ${name} ${extra.join(' ')}`.trimEnd()
}

async function tail(args) {
  const { values } = parseArgs({
    args,
    options: {
      process: { type: 'string' },
      level: { type: 'string' },
      n: { type: 'string', short: 'n', default: '20' },
      'no-follow': { type: 'boolean', default: false },
    },
  })
  const minLevel = values.level ? LEVELS.indexOf(values.level.toLowerCase()) : 0
  if (minLevel < 0) throw new Error(`bad --level; use one of ${LEVELS.join(', ')}`)
  const wanted = (event) =>
    (!values.process || event.process === values.process) && LEVELS.indexOf(String(event.level).toLowerCase()) >= minLevel
  const dir = telemetryDir()
  const offsets = new Map()
  const read = (file, fromStart) => {
    const text = readFileSync(file, 'utf8')
    const start = fromStart ? 0 : (offsets.get(file) ?? 0)
    // Only whole lines: stop at the last newline and resume there.
    const end = text.lastIndexOf('\n') + 1
    offsets.set(file, Math.max(end, start))
    return parseLines(text.slice(start, end)).filter(wanted)
  }
  const initial = dataFiles(dir).flatMap((file) => read(file, true))
  for (const event of initial.slice(-Number(values.n))) console.log(format(event))
  if (values['no-follow']) return
  console.error(`following ${dir} (ctrl-c to stop)`)
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 500))
    for (const file of dataFiles(dir)) {
      if (statSync(file).size > (offsets.get(file) ?? 0)) for (const event of read(file, false)) console.log(format(event))
    }
  }
}

async function withDuckDb(run) {
  const dir = telemetryDir()
  if (dataFiles(dir).length === 0) throw new Error(`no telemetry files in ${dir}; run a dev build (see docs/telemetry.md)`)
  const { DuckDBInstance } = await import('@duckdb/node-api')
  const instance = await DuckDBInstance.create(':memory:')
  const connection = await instance.connect()
  try {
    await connection.run(`SET TimeZone = 'UTC'`)
    const glob = join(dir, '*.jsonl').replaceAll("'", "''")
    await connection.run(
      `CREATE VIEW events AS SELECT * FROM read_json_auto('${glob}', format = 'newline_delimited', union_by_name = true, ignore_errors = true)`,
    )
    return await run(connection)
  } finally {
    connection.closeSync()
    instance.closeSync()
  }
}

async function rows(connection, sql) {
  const reader = await connection.runAndReadAll(sql)
  // BIGINT columns (seq, counts) come back as bigint; make them plain numbers when safe.
  return reader.getRowObjects().map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => [
        key,
        typeof value === 'bigint' ? (Number.isSafeInteger(Number(value)) ? Number(value) : String(value)) : value,
      ]),
    ),
  )
}

function printTable(table) {
  if (table.length === 0) return console.log('(no rows)')
  const columns = Object.keys(table[0])
  const width = (column) => Math.max(column.length, ...table.map((row) => String(row[column] ?? '').length))
  const widths = Object.fromEntries(columns.map((column) => [column, width(column)]))
  console.log(columns.map((column) => column.padEnd(widths[column])).join('  '))
  for (const row of table) console.log(columns.map((column) => String(row[column] ?? '').padEnd(widths[column])).join('  '))
}

const quote = (text) => `'${text.replaceAll("'", "''")}'`

async function summary(args) {
  const { values } = parseArgs({ args, options: { since: { type: 'string' }, name: { type: 'string' } } })
  const seconds = values.since ? parseSince(values.since) : undefined
  await withDuckDb(async (connection) => {
    const columns = new Set((await rows(connection, 'DESCRIBE events')).map((column) => column.column_name))
    if (!columns.has('duration_ms')) return console.log('(no spans recorded yet)')
    // MCP tool calls share one span name; split them by tool.
    const label = columns.has('tool') ? `name || COALESCE(' ' || tool, '')` : 'name'
    const where = [`kind = 'span'`]
    if (seconds !== undefined) where.push(`CAST(ts AS TIMESTAMPTZ) >= now() - INTERVAL ${seconds} SECOND`)
    if (values.name) where.push(`(name = ${quote(values.name)} OR ${columns.has('tool') ? `tool = ${quote(values.name)} OR ` : ''}${label} = ${quote(values.name)})`)
    printTable(
      await rows(
        connection,
        `SELECT ${label} AS span, count(*) AS count,
                round(quantile_cont(duration_ms, 0.5), 2) AS p50_ms,
                round(quantile_cont(duration_ms, 0.95), 2) AS p95_ms,
                round(max(duration_ms), 2) AS max_ms
         FROM events WHERE ${where.join(' AND ')}
         GROUP BY 1 ORDER BY count DESC, span`,
      ),
    )
  })
}

async function sql(args) {
  if (args.length !== 1) throw new Error('usage: pnpm telemetry sql "<query>"')
  await withDuckDb(async (connection) => {
    for (const row of await rows(connection, args[0])) console.log(JSON.stringify(row, (_key, value) => (typeof value === 'bigint' ? String(value) : value)))
  })
}

async function main(argv) {
  const [command, ...rest] = argv
  switch (command) {
    case 'path':
      return console.log(telemetryDir())
    case 'tail':
      return tail(rest)
    case 'summary':
      return summary(rest)
    case 'sql':
      return sql(rest)
    default:
      console.error(USAGE)
      process.exitCode = command ? 2 : 0
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`telemetry: ${error.message}`)
    process.exitCode = 1
  })
}
