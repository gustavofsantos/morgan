import type { AgentSeen } from '@morgan/protocol'
import { useSelector } from '@xstate/react'

import { ago } from '../ui/time'
import type { SettingsActor } from './machine'

interface Props { actor: SettingsActor; onConnect: () => void }

const changes = (count: number) => (count === 1 ? '1 mudança' : `${count} mudanças`)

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
    <section aria-label="Dados">
      <h3>Dados</h3>
      {database == null ? <p>Os quadros desta janela ficam só na memória e somem quando ela fecha.</p> : (
        <>
          <p>Seus quadros ficam num arquivo no seu computador. Nada sai dele.</p>
          <div className="connect-code">
            <pre>{database}</pre>
            <button type="button" aria-label="Copiar o caminho do arquivo" onClick={() => actor.send({ type: 'copyPath' })}>Copiar</button>
          </div>
        </>
      )}
      <div className="settings-row">
        <p>Um arquivo JSON com todos os quadros, notas e linhas como estão agora, sem o histórico.</p>
        {/* aria-disabled, not disabled: a disabled button drops the focus to the page, and Esc stops closing. */}
        <button type="button" autoFocus aria-disabled={exporting} onClick={() => actor.send({ type: 'export' })}>
          {exporting ? 'Exportando…' : 'Exportar'}
        </button>
      </div>
    </section>
  )
}

function Agents({ agents, onConnect }: { agents: AgentSeen[]; onConnect: () => void }) {
  return (
    <section aria-label="Agentes conectados">
      <h3>Agentes conectados</h3>
      {agents.length === 0
        ? <p>Nenhum agente escreveu nos seus quadros ainda.</p>
        : <ul className="settings-agents">{agents.map((agent) => <Agent key={agent.name} agent={agent} />)}</ul>}
      <div><button type="button" onClick={onConnect}>Conectar um agente</button></div>
    </section>
  )
}

/** Configurações (⌘,): Dados and Agentes conectados. */
export function SettingsPanel({ actor, onConnect }: Props) {
  const { settings, failed } = useSelector(actor, (state) => state.context)
  const close = () => actor.send({ type: 'close' })
  return (
    <>
      <button type="button" className="scrim" aria-label="Fechar as configurações" onClick={close} />
      <div role="dialog" aria-label="Configurações" className="float connect settings"
        onKeyDown={(event) => { if (event.key === 'Escape') close() }}>
        <h2>Configurações</h2>
        {failed ? <p>Não consegui ler as configurações do Morgan.</p> : null}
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
