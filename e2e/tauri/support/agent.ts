import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * A stand-in for `claude -p`: a script that writes down how it was called (through the person's login
 * shell, as every agent runs) and answers with a fixed reply
 * in Claude's JSON output. Scenarios never run a real agent.
 */

const folder = mkdtempSync(join(tmpdir(), 'morgan-agents-'))

/**
 * Writes the script for a mailbox and gives back the command to put in its settings: a template, as the
 * agent's Advanced settings keep it, whose values come from the MORGAN_* variables of the login shell.
 */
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
  return `${script} -p "$MORGAN_PROMPT" {% if session %}--resume "$MORGAN_SESSION"{% endif %}`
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

/**
 * An agent whose run parks a Jira comment for the person's approval with `morgan request park`, the way
 * the Claude Code gate's hook does, then answers. The run reaches the app's daemon through MORGAN_HOME.
 */
export function parkingAgent(mailbox: string, comment: string): string {
  const script = join(folder, `${mailbox}.sh`)
  const payload = JSON.stringify({ body: comment }).replaceAll("'", "'\\''")
  const answer = JSON.stringify({ result: 'Estacionei o comentário para você aprovar.', session_id: `sessao-${mailbox}` })
  const lines = [
    '#!/bin/sh',
    `'${process.env.MORGAN_BIN ?? 'morgan'}' request park --thread "$MORGAN_THREAD" --kind jira.comment --target jira:SUP-123 `
      + `--summary 'Pedir o número do segundo boleto' --payload '${payload}' --from "$MORGAN_AGENT" >> '${logOf(mailbox)}' 2>&1`,
    `printf '%s\\n' '${answer.replaceAll("'", "'\\''")}'`,
  ]
  writeFileSync(script, `${lines.join('\n')}\n`)
  chmodSync(script, 0o755)
  return `${script}`
}
