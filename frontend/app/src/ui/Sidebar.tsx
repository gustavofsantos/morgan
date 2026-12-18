import type { Board } from '@morgan/protocol'

import { HomeIcon, LinkIcon, PlusIcon, SearchIcon, SettingsIcon, TaskboardIcon, WhiteboardIcon } from './icons'

interface Props {
  boards: Board[]
  current: string | null
  /** Boards an agent is writing on now. */
  busy: ReadonlySet<string>
  onHome: () => void
  onOpen: (id: string) => void
  onNew: () => void
  onConnect: () => void
  onSettings: () => void
  onFind: () => void
}

/** The orange dot of a board an agent is writing on. */
export const BusyDot = () => <span className="busy-dot" role="img" aria-label="An agent is writing" />

export function BoardIcon({ board }: { board: Pick<Board, 'layout'> }) {
  return board.layout === 'taskboard' ? <TaskboardIcon /> : <WhiteboardIcon />
}

export function Sidebar({ boards, current, busy, onHome, onOpen, onNew, onConnect, onSettings, onFind }: Props) {
  return (
    <nav className="float sidebar" aria-label="Menu">
      <button type="button" className="row find" onClick={onFind}><SearchIcon /><span className="grow">Find or run</span><span className="keys">⌘K</span></button>
      <button type="button" className={current == null ? 'row on' : 'row'} onClick={onHome}><HomeIcon />Home</button>
      <div className="label">Boards</div>
      {boards.map((board) => (
        <button key={board.id} type="button" className={board.id === current ? 'row on' : 'row'} onClick={() => onOpen(board.id)}>
          <BoardIcon board={board} />
          <span className="grow">{board.title}</span>
          {busy.has(board.id) ? <BusyDot /> : null}
        </button>
      ))}
      <button type="button" className="row quiet" onClick={onNew}><PlusIcon />New board</button>
      <div className="divider" />
      <button type="button" className="row quiet" onClick={onConnect}><LinkIcon />Connect an agent</button>
      <button type="button" className="row" onClick={onSettings}><SettingsIcon /><span className="grow">Settings</span><span className="keys">⌘,</span></button>
    </nav>
  )
}
