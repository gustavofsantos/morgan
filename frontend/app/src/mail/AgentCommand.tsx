import type { AgentOutput } from '@morgan/protocol'
import type { MouseEvent, ReactNode } from 'react'

import { CaretRightIcon } from '../ui/icons'
import { PRESETS, type Preset, VARIABLES, presetOf } from './presets'

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="agent-field">
      <span className="agent-label">{label}</span>
      <span className="agent-input">{children}</span>
    </label>
  )
}

/** Fills the command and output fields of the form the button sits in. */
function fill(event: MouseEvent<HTMLButtonElement>, preset: Preset) {
  const form = event.currentTarget.form
  if (form == null) return
  const set = (name: string, value: string) => {
    const field = form.elements.namedItem(name)
    if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement || field instanceof HTMLSelectElement) field.value = value
  }
  set('command', preset.command)
  set('format', preset.output.format)
  set('answer', preset.output.answer)
  set('session', preset.output.session)
  set('failed', preset.output.failed)
}

/** Where the answer, the session and a failure are in what the command prints. */
function Output({ output }: { output: AgentOutput }) {
  return (
    <>
      <Row label="Output">
        <select name="format" aria-label="Output" defaultValue={output.format}>
          <option value="json">JSON</option>
          <option value="lines">JSON lines</option>
          <option value="text">Text</option>
        </select>
      </Row>
      <Row label="Answer at"><input name="answer" aria-label="Answer at" className="mono" defaultValue={output.answer} placeholder="result" /></Row>
      <Row label="Session at"><input name="session" aria-label="Session at" className="mono" defaultValue={output.session} placeholder="session_id" /></Row>
      <Row label="Failed when"><input name="failed" aria-label="Failed when" className="mono" defaultValue={output.failed} placeholder="is_error" /></Row>
    </>
  )
}

/** The agent's process (design 9.5): a command for any CLI, run in the person's login shell. */
export function AgentCommand({ command, output }: { command: string; output: AgentOutput }) {
  const current = presetOf(command, output)
  return (
    <details className="agent-advanced">
      <summary><CaretRightIcon />Advanced: process command and session</summary>
      <div className="agent-presets" role="group" aria-label="Start from">
        <span className="mail-cap">Start from</span>
        {PRESETS.map((preset) => (
          <button key={preset.id} type="button" className="btn small" aria-pressed={current?.id === preset.id}
            title={preset.note} onClick={(event) => fill(event, preset)}>{preset.label}</button>
        ))}
        <span className="mail-cap">A preset only fills the fields below. Everything stays editable.</span>
      </div>
      <Row label="Command">
        <textarea name="command" aria-label="Command" className="mono" rows={5} defaultValue={command} />
        <span className="mail-cap">
          Runs in your login shell, like a new terminal window. Line breaks become spaces. Values never go into the text:
          use the variables, which the shell expands. {'{% if session %}'} and {'{% if model %}'} pick which flags appear;
          they read whether a value exists, never the value.
        </span>
        <span className="agent-vars">{VARIABLES.map((name) => <code key={name}>{name}</code>)}</span>
      </Row>
      <Output output={output} />
    </details>
  )
}
