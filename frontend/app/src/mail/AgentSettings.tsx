import { DEFAULT_COMMAND, DEFAULT_INSTRUCTIONS, DEFAULT_OUTPUT, DEFAULT_TEMPLATE } from '@morgan/client'
import type { Agent } from '@morgan/protocol'
import type { ReactNode } from 'react'

import { HashIcon, RestartIcon, TrashIcon } from '../ui/icons'
import { AgentCommand } from './AgentCommand'
import type { CommandCheck } from './CommandResult'
import { draftOf } from './draft'
import type { Draft, Job } from './jobs'

interface Props {
  /** The agent to change, or null for a new one. */
  agent: Agent | null
  running: boolean
  /** The command's Test, if one ran since the settings opened. */
  check: CommandCheck | null
  onAct: (job: Job) => void
  onTest: (draft: Draft) => void
  onClose: () => void
}

const NEW: Omit<Draft, 'id'> = {
  name: '', mailbox: '', repositories: [], model: null, instructions: DEFAULT_INSTRUCTIONS, template: DEFAULT_TEMPLATE, command: DEFAULT_COMMAND,
  output: DEFAULT_OUTPUT,
}

function Field({ label, caption, children }: { label: string; caption?: string; children: ReactNode }) {
  return (
    <label className="agent-field">
      <span className="agent-label">{label}</span>
      <span className="agent-input">{children}{caption == null ? null : <span className="mail-cap">{caption}</span>}</span>
    </label>
  )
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
export function AgentSettings({ agent, running, check, onAct, onTest, onClose }: Props) {
  const value = agent ?? NEW
  return (
    <form className="agent-settings" aria-label={agent == null ? 'New agent' : `${agent.name} settings`}
      onSubmit={(event) => { event.preventDefault(); onAct({ do: 'save', draft: draftOf(event.currentTarget, agent?.id ?? null) }) }}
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
      <AgentCommand command={value.command} output={value.output} check={check}
        onTest={(form) => onTest(draftOf(form, agent?.id ?? null))} />
      {agent == null ? null : (
        <button type="button" className="btn danger" onClick={() => onAct({ do: 'remove', agent: agent.id })}><TrashIcon />Remove agent</button>
      )}
    </form>
  )
}
