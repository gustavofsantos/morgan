import { useSelector } from '@xstate/react'

import { CardIcon, CommandIcon, NoteIcon, SearchIcon, TaskboardIcon, WhiteboardIcon } from '../ui/icons'
import type { FinderActor } from './machine'
import type { Icon, Row } from './rows'

const ICONS: Record<Icon, () => React.ReactNode> = {
  whiteboard: WhiteboardIcon, taskboard: TaskboardIcon, note: NoteIcon, card: CardIcon, command: CommandIcon,
}

/** The title with what matched marked. */
function Title({ row }: { row: Row }) {
  const parts: React.ReactNode[] = []
  let at = 0
  for (const [start, end] of row.marks) {
    if (start < at) continue
    parts.push(row.title.slice(at, start), <mark key={start}>{row.title.slice(start, end)}</mark>)
    at = end
  }
  parts.push(row.title.slice(at))
  return <span className="find-title">{parts}</span>
}

function RowView({ row, on, onChoose }: { row: Row; on: boolean; onChoose: () => void }) {
  const Icon = ICONS[row.icon]
  return (
    <button type="button" role="option" aria-selected={on} className={on ? 'find-row on' : 'find-row'} onClick={onChoose}>
      <Icon />
      <Title row={row} />
      {row.detail == null ? null : <span className="find-detail">{row.detail}</span>}
      {row.keys == null ? null : <span className="keys">{row.keys}</span>}
      {row.label == null ? null : <span className="find-label">{row.label}</span>}
    </button>
  )
}

const KEYS: Record<string, { type: 'move'; by: number } | { type: 'choose' } | { type: 'close' }> = {
  ArrowDown: { type: 'move', by: 1 }, ArrowUp: { type: 'move', by: -1 }, Enter: { type: 'choose' }, Escape: { type: 'close' },
}

/** ⌘K: the one place to find a board or a note, or to run a command. */
export function Finder({ actor }: { actor: FinderActor }) {
  const { query, shown, cursor } = useSelector(actor, (state) => state.context)
  const starts = shown.groups.map((_, at) => shown.groups.slice(0, at).reduce((sum, group) => sum + group.rows.length, 0))
  return (
    <>
      <button type="button" className="scrim faint" aria-label="Fechar" onClick={() => actor.send({ type: 'close' })} />
      <div role="dialog" aria-label="Achar ou executar" className="float finder">
        <div className="find-input">
          <SearchIcon />
          <input aria-label="Achar ou executar" placeholder="Achar ou executar…" autoFocus value={query}
            onChange={(event) => actor.send({ type: 'type', text: event.currentTarget.value })}
            onKeyDown={(event) => {
              const next = KEYS[event.key]
              if (next == null) return
              event.preventDefault()
              actor.send(next)
            }} />
          <span className="keys">Esc</span>
        </div>
        <div role="listbox" aria-label="Resultados" className="find-list">
          {shown.nothing == null ? null : <p className="find-nothing">{shown.nothing}</p>}
          {shown.groups.map((group, number) => (
            <div key={group.name || 'acoes'} role="group" aria-label={group.name || 'Ações'}>
              {group.name === '' ? null : <div className="label">{group.name}</div>}
              {group.rows.map((row, place) => (
                <RowView key={row.key} row={row} on={starts[number] + place === cursor}
                  onChoose={() => actor.send({ type: 'choose', index: starts[number] + place })} />
              ))}
            </div>
          ))}
        </div>
        <div className="find-keys"><span><b>↑↓</b> navegar</span><span><b>↵</b> abrir</span><span><span className="keys">Esc</span> fechar</span></div>
      </div>
    </>
  )
}

