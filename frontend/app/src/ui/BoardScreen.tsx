import type { Board, BoardContent } from '@morgan/protocol'

import type { AddendaActor } from '../addenda/machine'
import type { WhiteboardActor } from '../board/Whiteboard'
import { Whiteboard } from '../board/Whiteboard'
import type { TaskboardActor } from '../tasks/Taskboard'
import { Taskboard } from '../tasks/Taskboard'
import { LinkIcon, SidebarIcon } from './icons'
import { BusyDot } from './Sidebar'

interface Props {
  content: BoardContent | null
  whiteboard: WhiteboardActor | undefined
  taskboard: TaskboardActor | undefined
  addenda?: AddendaActor
  boards: Board[]
  /** The menu is open (the taskboard's columns start after it). */
  sidebar: boolean
  naming: boolean
  /** Notes an agent is writing now, and whether one is writing on this board. */
  agentNotes: ReadonlySet<string>
  busy: boolean
  onToggleSidebar: () => void
  onEditTitle: () => void
  onRename: (title: string) => void
  onCopyAddress: () => void
  /** Copies the address of a note or card, from its right-click menu. */
  onCopyNote: (address: string) => void
  onFind: () => void
  onOpenBoard: (id: string) => void
  onSendNote: (note: string, board: string | null) => void
}

function Title({ title, naming, onEditTitle, onRename }: { title: string } & Pick<Props, 'naming' | 'onEditTitle' | 'onRename'>) {
  if (!naming) {
    return <button type="button" className="title-text" aria-label="Renomear o quadro" onClick={onEditTitle}>{title}</button>
  }
  const isNew = title === 'Sem título'
  return (
    <input
      className="title-input"
      aria-label="Nome do quadro"
      autoFocus
      defaultValue={isNew ? '' : title}
      placeholder="Sem título"
      onFocus={(event) => event.currentTarget.select()}
      onBlur={(event) => onRename(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') {
          event.currentTarget.value = isNew ? '' : title
          event.currentTarget.blur()
        }
      }}
    />
  )
}

function Surface(props: Props & { content: BoardContent }) {
  const { content, whiteboard, taskboard, agentNotes, onFind, addenda } = props
  if (content.board.layout === 'whiteboard') {
    if (whiteboard == null) return null
    const taskboards = props.boards.filter((board) => board.layout === 'taskboard')
    return <Whiteboard actor={whiteboard} agentNotes={agentNotes} onFind={onFind} taskboards={taskboards} onSend={props.onSendNote} addenda={addenda} onCopy={props.onCopyNote} />
  }
  if (taskboard == null) return null
  return (
    <Taskboard actor={taskboard} boards={props.boards} sidebar={props.sidebar} agentNotes={agentNotes}
      onFind={onFind} onOpenBoard={props.onOpenBoard} addenda={addenda} onCopy={props.onCopyNote} />
  )
}

export function BoardScreen(props: Props) {
  const { content, naming, busy, onToggleSidebar, onEditTitle, onRename, onCopyAddress } = props
  if (content == null) return null
  const { board } = content
  return (
    <main>
      <Surface {...props} content={content} />
      <div className="float pill title-pill">
        <button type="button" className="icon-button" aria-label="Mostrar ou esconder o menu" onClick={onToggleSidebar}>
          <SidebarIcon />
        </button>
        <Title key={`${board.id}${String(naming)}`} title={board.title} naming={naming} onEditTitle={onEditTitle} onRename={onRename} />
        <span className="layout-tag">{board.layout === 'taskboard' ? 'Taskboard' : 'Whiteboard'}</span>
        {busy ? <BusyDot /> : null}
        <button type="button" className="icon-button copy-address" aria-label="Copiar endereço" title="Copiar endereço" onClick={onCopyAddress}>
          <LinkIcon />
        </button>
      </div>
    </main>
  )
}
