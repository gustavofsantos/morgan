import type { Board } from '@morgan/protocol'

import { HomeIcon, PlusIcon, SearchIcon, SettingsIcon, TaskboardIcon, WhiteboardIcon } from './icons'

interface Props {
  boards: Board[]
  current: string | null
  onHome: () => void
  onOpen: (id: string) => void
  onNew: () => void
}

export function BoardIcon({ board }: { board: Pick<Board, 'layout'> }) {
  return board.layout === 'taskboard' ? <TaskboardIcon /> : <WhiteboardIcon />
}

export function Sidebar({ boards, current, onHome, onOpen, onNew }: Props) {
  return (
    <nav className="float sidebar" aria-label="Menu">
      <div className="row find"><SearchIcon /><span className="grow">Achar ou executar</span><span className="keys">⌘K</span></div>
      <button type="button" className={current == null ? 'row on' : 'row'} onClick={onHome}><HomeIcon />Início</button>
      <div className="label">Quadros</div>
      {boards.map((board) => (
        <button key={board.id} type="button" className={board.id === current ? 'row on' : 'row'} onClick={() => onOpen(board.id)}>
          <BoardIcon board={board} />
          <span className="grow">{board.title}</span>
        </button>
      ))}
      <button type="button" className="row quiet" onClick={onNew}><PlusIcon />Novo quadro</button>
      <div className="divider" />
      <div className="row quiet" aria-disabled="true"><SettingsIcon />Configurações</div>
    </nav>
  )
}
