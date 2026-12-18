import type { AgentSeen } from '@morgan/protocol'
import { useSelector } from '@xstate/react'

import { ago } from '../ui/time'
import type { SettingsActor } from './machine'

interface Props { actor: SettingsActor; onConnect: () => void }

const changes = (count: number) => (count === 1 ? '1 change' : `${count} changes`)

function Agent({ agent }: { agent: AgentSeen }) {
  return (
    <li className="settings-agent">
      <b>{agent.name}</b>
      <span>{changes(agent.changes)} · {ago(agent.lastAt)}</span>
    </li>
  )
}

function Data({ actor, database }: { actor: SettingsActor; database: string | null }) {
  const exporting = useSelector(actor, (state) => state.matches('exporting'))
  return (
    <section aria-label="Data">
      <h3>Data</h3>
      {database == null ? <p>The boards in this window live only in memory and are gone when it closes.</p> : (
        <>
          <p>Your boards live in a file on your computer. Nothing leaves it.</p>
          <div className="connect-code">
            <pre>{database}</pre>
            <button type="button" aria-label="Copy the file path" onClick={() => actor.send({ type: 'copyPath' })}>Copy</button>
          </div>
        </>
      )}
      <div className="settings-row">
        <p>A JSON file with every board, note and line as they are now, without the history.</p>
        {/* aria-disabled, not disabled: a disabled button drops the focus to the page, and Esc stops closing. */}
        <button type="button" autoFocus aria-disabled={exporting} onClick={() => actor.send({ type: 'export' })}>
          {exporting ? 'Exportando…' : 'Export'}
        </button>
      </div>
    </section>
  )
}

function Agents({ agents, onConnect }: { agents: AgentSeen[]; onConnect: () => void }) {
  return (
    <section aria-label="Connected agents">
      <h3>Connected agents</h3>
      {agents.length === 0
        ? <p>No agent has written on your boards yet.</p>
        : <ul className="settings-agents">{agents.map((agent) => <Agent key={agent.name} agent={agent} />)}</ul>}
      <div><button type="button" onClick={onConnect}>Connect an agent</button></div>
    </section>
  )
}

/** Configurações (⌘,): Dados and Agentes conectados. */
export function SettingsPanel({ actor, onConnect }: Props) {
  const { settings, failed } = useSelector(actor, (state) => state.context)
  const close = () => actor.send({ type: 'close' })
  return (
    <>
      <button type="button" className="scrim" aria-label="Close settings" onClick={close} />
      <div role="dialog" aria-label="Settings" className="float connect settings"
        onKeyDown={(event) => { if (event.key === 'Escape') close() }}>
        <h2>Settings</h2>
        {failed ? <p>Could not read Morgan’s settings.</p> : null}
        {settings == null ? null : (
          <>
            <Data actor={actor} database={settings.database} />
            <Agents agents={settings.agents} onConnect={onConnect} />
          </>
        )}
      </div>
    </>
  )
}
