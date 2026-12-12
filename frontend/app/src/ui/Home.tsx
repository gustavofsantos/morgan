import type { Board, Note } from '@morgan/protocol'

import { TrashIcon } from './icons'
import { BoardIcon, BusyDot } from './Sidebar'
import { Thumb } from './Thumb'
import { ago } from './time'

interface Props {
  boards: Board[]
  /** Each board's notes, by board id. */
  thumbs: Record<string, Note[]>
  loaded: boolean
  wide: boolean
  busy: ReadonlySet<string>
  onOpen: (id: string) => void
  onRemove: (id: string) => void
}

const kindName = (board: Board) => (board.layout === 'taskboard' ? 'Taskboard' : 'Whiteboard')

const count = (notes: Note[] | undefined, board: Board) => {
  const total = notes?.length ?? 0
  const one = board.layout === 'taskboard' ? 'cartão' : 'nota'
  if (total === 1) return `1 ${one}`
  return `${total} ${board.layout === 'taskboard' ? 'cartões' : 'notas'}`
}

type CardProps = { board: Board; notes: Note[] | undefined; busy: boolean } & Pick<Props, 'onOpen' | 'onRemove'>

function Card({ board, notes, busy, onOpen, onRemove }: CardProps) {
  return (
    <li className="card">
      <button type="button" className="card-open" onClick={() => onOpen(board.id)}>
        <Thumb board={board} notes={notes} />
        <div className="card-text">
          <span className="card-title"><BoardIcon board={board} /><span className="grow">{board.title}</span>{busy ? <BusyDot /> : null}</span>
          <span className="meta">{kindName(board)} · {count(notes, board)} · {ago(Math.max(board.openedAt ?? 0, board.createdAt))}</span>
        </div>
      </button>
      <button type="button" className="icon-button card-remove" aria-label={`Remover ${board.title}`} onClick={() => onRemove(board.id)}>
        <TrashIcon />
      </button>
    </li>
  )
}

export function Home({ boards, thumbs, loaded, wide, busy, onOpen, onRemove }: Props) {
  return (
    <main className={wide ? 'home wide' : 'home'}>
      <h1 hidden>Início</h1>
      {loaded && boards.length === 0 ? (
        <p className="empty"><b>Nenhum quadro ainda</b>Crie um em “+ Novo quadro”, ou peça a um agente conectado ao Morgan.</p>
      ) : (
        <ul className="cards" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {boards.map((board) => <Card key={board.id} board={board} notes={thumbs[board.id]} busy={busy.has(board.id)} onOpen={onOpen} onRemove={onRemove} />)}
        </ul>
      )}
    </main>
  )
}
