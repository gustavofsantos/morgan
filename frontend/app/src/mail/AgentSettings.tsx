import { DEFAULT_COMMAND, DEFAULT_INSTRUCTIONS, DEFAULT_TEMPLATE } from '@morgan/client'
import type { Agent } from '@morgan/protocol'
import type { FormEvent, ReactNode } from 'react'

import { CaretRightIcon, HashIcon, RestartIcon, TrashIcon } from '../ui/icons'
import type { Draft, Job } from './jobs'
import { valueOf } from './views'

interface Props {
  /** The agent to change, or null for a new one. */
  agent: Agent | null
  running: boolean
  onAct: (job: Job) => void
  onClose: () => void
}

const NEW: Omit<Draft, 'id'> = {
  name: '', mailbox: '', repositories: [], model: null, instructions: DEFAULT_INSTRUCTIONS, template: DEFAULT_TEMPLATE, command: DEFAULT_COMMAND,
}

function Field({ label, caption, children }: { label: string; caption?: string; children: ReactNode }) {
  return (
    <label className="agent-field">
      <span className="agent-label">{label}</span>
      <span className="agent-input">{children}{caption == null ? null : <span className="mail-cap">{caption}</span>}</span>
    </label>
  )
}

/** The form's fields as an agent's: one repository a line, an empty model the command's default. */
function draftOf(event: FormEvent<HTMLFormElement>, id: string | null): Draft {
  const form = new FormData(event.currentTarget)
  const text = (name: string) => valueOf(form, name)
  const model = text('model').trim()
  return {
    id, name: text('name').trim(), mailbox: text('mailbox').trim(),
    repositories: text('repositories').split('\n').map((line) => line.trim()).filter((line) => line !== ''),
    model: model === '' ? null : model, instructions: text('instructions'), template: text('template'), command: text('command').trim(),
  }
}

/** The agent's status, and New session, which makes its next run start fresh. */
function Status({ agent, running, onAct }: { agent: Agent; running: boolean; onAct: (job: Job) => void }) {
  return (
    <div className="agent-status">
      <span className={running ? 'busy-dot' : 'idle-dot'} aria-hidden="true" />
      <span className="grow">{running ? 'Running' : 'Idle'} · {agent.session == null ? 'no session yet' : 'session kept between messages'}</span>
      <button type="button" className="btn small" disabled={agent.session == null} onClick={() => onAct({ do: 'newSession', agent: agent.id })}>
        <RestartIcon />New session
      </button>
    </div>
  )
}

/** An agent's settings (design 4.2), also the form for a new agent. */
export function AgentSettings({ agent, running, onAct, onClose }: Props) {
  const value = agent ?? NEW
  return (
    <form className="agent-settings" aria-label={agent == null ? 'New agent' : `${agent.name} settings`}
      onSubmit={(event) => { event.preventDefault(); onAct({ do: 'save', draft: draftOf(event, agent?.id ?? null) }) }}
      onKeyDown={(event) => { if (event.key === 'Escape') onClose() }}>
      <div className="agent-head">
        <b className="grow">{agent == null ? 'New agent' : agent.name}</b>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="submit" className="btn dark">{agent == null ? 'Create' : 'Save'}</button>
      </div>
      {agent == null ? null : <Status agent={agent} running={running} onAct={onAct} />}
      <Field label="Name"><input name="name" aria-label="Name" defaultValue={value.name} required autoFocus={agent == null} placeholder="Agent A" /></Field>
      <Field label="Mailbox" caption="The # is added for you. Use lowercase letters, numbers and hyphens.">
        <span className="agent-hash"><HashIcon /><input name="mailbox" aria-label="Mailbox" defaultValue={value.mailbox} required placeholder="billing-api" /></span>
      </Field>
      <Field label="Repositories" caption="One folder a line. The agent runs in the first and may read the others.">
        <textarea name="repositories" aria-label="Repositories" className="mono" rows={2} defaultValue={value.repositories.join('\n')} placeholder="/Users/you/code/billing-api" />
      </Field>
      <Field label="Model" caption="Empty uses the command's default."><input name="model" aria-label="Model" defaultValue={value.model ?? ''} placeholder="claude-sonnet-5-5" /></Field>
      <Field label="Instructions" caption="Sent once, when the agent's session starts.">
        <textarea name="instructions" aria-label="Instructions" className="mono" rows={4} defaultValue={value.instructions} />
      </Field>
      <Field label="Message template" caption="Written to the agent for each new message. Minijinja: {{ subject }}, {{ messages }}, {{ note }}, {{ mailbox }}, {{ repos }}, {{ project }}.">
        <textarea name="template" aria-label="Message template" className="mono" rows={5} defaultValue={value.template} />
      </Field>
      <details className="agent-advanced">
        <summary><CaretRightIcon />Advanced: the command</summary>
        <Field label="Command" caption="Run once per message as: command -p <message> --output-format json, with --resume to keep the session.">
          <input name="command" aria-label="Command" className="mono" defaultValue={value.command} />
        </Field>
      </details>
      {agent == null ? null : (
        <button type="button" className="btn danger" onClick={() => onAct({ do: 'remove', agent: agent.id })}><TrashIcon />Remove agent</button>
      )}
    </form>
  )
}
