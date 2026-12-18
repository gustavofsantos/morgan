import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * A stand-in for `claude -p`: a script that writes down how it was called and answers with a fixed reply
 * in Claude's JSON output. Scenarios never run a real agent.
 */

const folder = mkdtempSync(join(tmpdir(), 'morgan-agents-'))

/** Writes the script for a mailbox and gives back the command to put in its settings. */
export function fakeAgent(mailbox: string, reply: string): string {
  const script = join(folder, `${mailbox}.sh`)
  const answer = JSON.stringify({ type: 'result', result: reply, session_id: `sessao-${mailbox}` })
  const lines = [
    '#!/bin/sh',
    // The prompt has line breaks: one run is one line of the log.
    `printf '%s' "$*" | tr '\\n' ' ' >> '${logOf(mailbox)}'`,
    `echo >> '${logOf(mailbox)}'`,
    `printf '%s\\n' '${answer.replaceAll("'", "'\\''")}'`,
  ]
  writeFileSync(script, `${lines.join('\n')}\n`)
  chmodSync(script, 0o755)
  return script
}

const logOf = (mailbox: string) => join(folder, `${mailbox}.log`)

/** One line per run: the arguments the agent got. */
export function runsOf(mailbox: string): string[] {
  try {
    return readFileSync(logOf(mailbox), 'utf8').split('\n').filter((line) => line !== '')
  } catch {
    return []
  }
}
