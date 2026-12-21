import type { CommandTest } from '@morgan/protocol'

/** Where the command's Test is: running, what it saw, or why it could not run. */
export type CommandCheck = { status: 'running' } | { status: 'done'; result: CommandTest } | { status: 'error'; text: string }

const seconds = (millis: number) => `${(millis / 1000).toFixed(1)} s`

/** Where the shell found the command's program, or that it did not. */
function programLine(result: CommandTest): string {
  if (result.program === '') return 'The command is empty.'
  if (result.found == null) return `${result.program} was not found in your login shell.`
  return `${result.program} found at ${result.found}.`
}

function toneOf(check: CommandCheck): string {
  if (check.status === 'running') return 'running'
  return check.status === 'done' && check.result.ok ? 'ok' : 'failed'
}

function Seen({ result }: { result: CommandTest }) {
  return (
    <>
      <b>{result.ok ? `Test passed in ${seconds(result.millis)}` : `Test failed after ${seconds(result.millis)}`}</b>
      <span>Shell {result.shell}, PATH has {result.pathEntries} folders. {programLine(result)}</span>
      {result.answer == null ? null : <span>Answer: {result.answer}</span>}
      {result.session == null ? null : <span>Session: <code>{result.session}</code></span>}
      {result.failure === '' ? null : <pre className="mono">{result.failure}</pre>}
    </>
  )
}

/** The Test's outcome under the command (design 9.5). */
export function CommandResult({ check }: { check: CommandCheck | null }) {
  if (check == null) return null
  const tone = toneOf(check)
  return (
    <output className={`command-result ${tone}`}>
      {check.status === 'running' ? <span>Testing: the command runs once with a short prompt.</span> : null}
      {check.status === 'error' ? <span>{check.text}</span> : null}
      {check.status === 'done' ? <Seen result={check.result} /> : null}
    </output>
  )
}
