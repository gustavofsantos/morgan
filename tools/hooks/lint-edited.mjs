#!/usr/bin/env node
// Claude Code PostToolUse hook: lint a front-end file right after the agent edits it.
// Findings go to stderr with exit 2 so the agent sees and fixes them in the same turn.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const input = JSON.parse(readFileSync(0, 'utf8'))
const file = input.tool_input?.file_path
if (typeof file !== 'string' || !/\/ui\/src\/.*\.(ts|tsx)$/.test(file)) process.exit(0)

const run = spawnSync('pnpm', ['--filter', 'morgan-ui', 'exec', 'oxlint', '--quiet', file], { encoding: 'utf8' })
if (run.status !== 0) {
  process.stderr.write(run.stdout + run.stderr)
  process.exit(2)
}
