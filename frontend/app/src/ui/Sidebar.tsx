import type { Board } from '@morgan/protocol'

import { HomeIcon, LinkIcon, PlusIcon, SearchIcon, SettingsIcon, SidebarIcon, TaskboardIcon, WhiteboardIcon } from './icons'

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
  onHide?: () => void
}

/** The orange dot of a board an agent is writing on. */
export const BusyDot = () => <span className="busy-dot" role="img" aria-label="An agent is writing" />

export function BoardIcon({ board }: { board: Pick<Board, 'layout'> }) {
  return board.layout === 'taskboard' ? <TaskboardIcon /> : <WhiteboardIcon />
}

type Section = Pick<Props, 'current' | 'busy' | 'onOpen'> & { name: string; boards: Board[] }

/** One kind of board under its label; a kind with no boards shows no label. */
function Boards({ name, boards, current, busy, onOpen }: Section) {
  if (boards.length === 0) return null
  return (
    <>
      <div className="label">{name}</div>
      {boards.map((board) => (
        <button key={board.id} type="button" className={board.id === current ? 'row on' : 'row'} onClick={() => onOpen(board.id)}>
          <BoardIcon board={board} />
          <span className="grow">{board.title}</span>
          {busy.has(board.id) ? <BusyDot /> : null}
        </button>
      ))}
    </>
  )
}

/** The side menu (design V3): Morgan and ⌘K on top, Home, the boards by kind, and New, Connect and Settings below. */
export function Sidebar({ boards, current, busy, onHome, onOpen, onNew, onConnect, onSettings, onFind, onHide }: Props) {
  const of = (layout: Board['layout']) => boards.filter((board) => board.layout === layout)
  return (
    <nav className="sidebar" aria-label="Menu">
      <div className="brand-row">
        <span className="grow">Morgan</span>
        <button type="button" className="icon-button" aria-label="Find or run" title="Find or run (⌘K)" onClick={onFind}><SearchIcon /></button>
        {onHide == null ? null : (
          <button type="button" className="icon-button" aria-label="Show or hide the menu" onClick={onHide}><SidebarIcon /></button>
        )}
      </div>
      <button type="button" className={current == null ? 'row on' : 'row'} onClick={onHome}><HomeIcon />Home</button>
      <div className="sections">
        <Boards name="Whiteboards" boards={of('whiteboard')} current={current} busy={busy} onOpen={onOpen} />
        <Boards name="Kanbans" boards={of('taskboard')} current={current} busy={busy} onOpen={onOpen} />
      </div>
      <div className="divider" />
      <button type="button" className="row quiet" onClick={onNew}><PlusIcon />New board</button>
      <button type="button" className="row quiet" onClick={onConnect}><LinkIcon />Connect an agent</button>
      <button type="button" className="row" onClick={onSettings}><SettingsIcon /><span className="grow">Settings</span><span className="keys">⌘,</span></button>
    </nav>
  )
}
