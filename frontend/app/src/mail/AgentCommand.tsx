import type { AgentOutput } from '@morgan/protocol'
import type { MouseEvent, ReactNode } from 'react'
import { useState } from 'react'

import { Select } from '../ui/Select'
import { CaretRightIcon, PlayIcon } from '../ui/icons'
import { type CommandCheck, CommandResult } from './CommandResult'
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
    if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) field.value = value
  }
  set('command', preset.command)
  set('answer', preset.output.answer)
  set('session', preset.output.session)
  set('failed', preset.output.failed)
}

const FORMATS = [{ id: 'json', label: 'JSON' }, { id: 'lines', label: 'JSON lines' }, { id: 'text', label: 'Text' }] as const

type Format = AgentOutput['format']

/** Where the answer, the session and a failure are in what the command prints. */
function Output({ output, format, onFormat }: { output: AgentOutput; format: Format; onFormat: (format: Format) => void }) {
  return (
    <>
      <div className="agent-field">
        <span className="agent-label">Output</span>
        <span className="agent-input">
          <Select label="Output" value={format} options={FORMATS} onChange={onFormat} />
          <input type="hidden" name="format" value={format} />
        </span>
      </div>
      <Row label="Answer at"><input name="answer" aria-label="Answer at" className="mono" defaultValue={output.answer} placeholder="result" /></Row>
      <Row label="Session at"><input name="session" aria-label="Session at" className="mono" defaultValue={output.session} placeholder="session_id" /></Row>
      <Row label="Failed when"><input name="failed" aria-label="Failed when" className="mono" defaultValue={output.failed} placeholder="is_error" /></Row>
    </>
  )
}

interface Props {
  command: string
  output: AgentOutput
  check: CommandCheck | null
  /** Runs the command as the form now has it. */
  onTest: (form: HTMLFormElement) => void
}

/** The agent's process (design 9.5): a command for any CLI, run in the person's login shell. */
export function AgentCommand({ command, output, check, onTest }: Props) {
  const [format, setFormat] = useState(output.format)
  const current = presetOf(command, output)
  return (
    <details className="agent-advanced">
      <summary><CaretRightIcon />Advanced: process command and session</summary>
      <div className="agent-presets" role="group" aria-label="Start from">
        <span className="mail-cap">Start from</span>
        {PRESETS.map((preset) => (
          <button key={preset.id} type="button" className="btn small" aria-pressed={current?.id === preset.id}
            title={preset.note} onClick={(event) => { fill(event, preset); setFormat(preset.output.format) }}>{preset.label}</button>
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
      <Output output={output} format={format} onFormat={setFormat} />
      <div className="agent-test">
        <button type="button" className="btn small" disabled={check?.status === 'running'}
          onClick={(event) => { if (event.currentTarget.form != null) onTest(event.currentTarget.form) }}>
          <PlayIcon />{check?.status === 'running' ? 'Testing…' : 'Test command'}
        </button>
        <span className="mail-cap">Runs the command once, as the fields are now, with a short prompt. Nothing is saved.</span>
      </div>
      <CommandResult check={check} />
    </details>
  )
}
