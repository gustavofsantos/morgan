#!/usr/bin/env node
// Claude Code PostToolUse hook: lint a file right after the agent edits it, so complexity and
// correctness findings come back in the same turn instead of at commit or in CI.
// Findings go to stderr with exit 2 so the agent sees and fixes them.
//
// - frontend/**/*.ts(x), shells/tauri/web/**: oxlint on that file (.oxlintrc.json, complexity limits included).
// - crates/<dir>/**/*.rs, shells/<dir>/**/*.rs: clippy on that package (clippy.toml limits), reporting
//   only findings in the edited file: another file may be mid-edit.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { relative } from 'node:path'

const input = JSON.parse(readFileSync(0, 'utf8'))
const file = input.tool_input?.file_path
if (typeof file !== 'string') process.exit(0)
const root = process.env.CLAUDE_PROJECT_DIR || process.cwd()

const fail = (text) => {
  process.stderr.write(text)
  process.exit(2)
}

if (/\/(frontend|shells\/tauri\/web)\/.*\.(ts|tsx)$/.test(file)) {
  const run = spawnSync('pnpm', ['exec', 'oxlint', '--quiet', file], { cwd: root, encoding: 'utf8' })
  if (run.status !== 0) fail(run.stdout + run.stderr)
}

const dir = file.match(/\/((?:crates|shells)\/[^/]+)\/.*\.rs$/)?.[1]
if (dir) {
  const path = relative(root, file)
  const args = ['clippy', '--manifest-path', `${dir}/Cargo.toml`, '--all-targets', '--quiet', '--message-format=short', '--', '-D', 'warnings']
  const run = spawnSync('cargo', args, { cwd: root, encoding: 'utf8' })
  const mine = `${run.stdout}${run.stderr}`.split('\n').filter((line) => line.startsWith(`${path}:`))
  if (mine.length > 0) fail(`clippy (complexity limits in clippy.toml):\n${mine.join('\n')}\n`)
}
