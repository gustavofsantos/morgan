#!/usr/bin/env node
// Claude Code PostToolUse hook: lint a file right after the agent edits it, so complexity and
// correctness findings come back in the same turn instead of at commit or in CI.
// Findings go to stderr with exit 2 so the agent sees and fixes them.
//
// - ui/src/**/*.ts(x): oxlint on that file (ui/.oxlintrc.json, complexity limits included).
// - crates/<crate>/**/*.rs: clippy on that crate (clippy.toml limits), reporting only findings
//   in the edited file: another file may be mid-edit.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { relative } from 'node:path'

const input = JSON.parse(readFileSync(0, 'utf8'))
const file = input.tool_input?.file_path
if (typeof file !== 'string') process.exit(0)

const fail = (text) => {
  process.stderr.write(text)
  process.exit(2)
}

if (/\/ui\/src\/.*\.(ts|tsx)$/.test(file)) {
  const run = spawnSync('pnpm', ['--filter', 'morgan-ui', 'exec', 'oxlint', '--quiet', file], { encoding: 'utf8' })
  if (run.status !== 0) fail(run.stdout + run.stderr)
}

const crate = file.match(/\/crates\/([^/]+)\/.*\.rs$/)?.[1]
if (crate) {
  const root = process.env.CLAUDE_PROJECT_DIR || process.cwd()
  const path = relative(root, file)
  const run = spawnSync('cargo', ['clippy', '-p', crate, '--all-targets', '--quiet', '--message-format=short', '--', '-D', 'warnings'], { cwd: root, encoding: 'utf8' })
  const mine = `${run.stdout}${run.stderr}`.split('\n').filter((line) => line.startsWith(`${path}:`))
  if (mine.length > 0) fail(`clippy (complexity limits in clippy.toml):\n${mine.join('\n')}\n`)
}
