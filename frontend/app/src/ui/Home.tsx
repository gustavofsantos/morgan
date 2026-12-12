import type { Board } from '@morgan/protocol'

import { TrashIcon } from './icons'
import { BoardIcon, BusyDot } from './Sidebar'
import { ago } from './time'

interface Props {
  boards: Board[]
  loaded: boolean
  wide: boolean
  busy: ReadonlySet<string>
  onOpen: (id: string) => void
  onRemove: (id: string) => void
}

const kindName = (board: Board) => (board.layout === 'taskboard' ? 'Taskboard' : 'Whiteboard')

function Card({ board, busy, onOpen, onRemove }: { board: Board; busy: boolean } & Pick<Props, 'onOpen' | 'onRemove'>) {
  return (
    <li className="card">
      <button type="button" className="card-open" onClick={() => onOpen(board.id)}>
        <div className="thumb" aria-hidden="true" />
        <div className="card-text">
          <span className="card-title"><BoardIcon board={board} /><span className="grow">{board.title}</span>{busy ? <BusyDot /> : null}</span>
          <span className="meta">{kindName(board)} · {ago(Math.max(board.openedAt ?? 0, board.createdAt))}</span>
        </div>
      </button>
      <button type="button" className="icon-button card-remove" aria-label={`Remover ${board.title}`} onClick={() => onRemove(board.id)}>
        <TrashIcon />
      </button>
    </li>
  )
}

export function Home({ boards, loaded, wide, busy, onOpen, onRemove }: Props) {
  return (
    <main className={wide ? 'home wide' : 'home'}>
      <h1 hidden>Início</h1>
      {loaded && boards.length === 0 ? (
        <p className="empty"><b>Nenhum quadro ainda</b>Crie um em “+ Novo quadro”, ou peça a um agente conectado ao Morgan.</p>
      ) : (
        <ul className="cards" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {boards.map((board) => <Card key={board.id} board={board} busy={busy.has(board.id)} onOpen={onOpen} onRemove={onRemove} />)}
        </ul>
      )}
    </main>
  )
}
