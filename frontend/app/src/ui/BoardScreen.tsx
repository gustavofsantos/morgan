import type { Board, BoardContent } from '@morgan/protocol'
import { useState } from 'react'

import type { AddendaActor } from '../addenda/machine'
import type { WhiteboardActor } from '../board/Whiteboard'
import { Whiteboard } from '../board/Whiteboard'
import type { ProjectsActor } from '../projects/machine'
import { ProjectTags } from '../projects/ProjectTags'
import type { TaskboardActor } from '../tasks/Taskboard'
import { Taskboard } from '../tasks/Taskboard'
import { LinkIcon } from './icons'
import { BusyDot } from './Sidebar'
import { ActionsSlot, TopBar } from './TopBar'

interface Props {
  content: BoardContent | null
  whiteboard: WhiteboardActor | undefined
  taskboard: TaskboardActor | undefined
  addenda?: AddendaActor
  /** The projects, for the tags of those that link this board. */
  projects?: ProjectsActor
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
  onConnect: () => void
  /** Copies the address of a note or card, from its right-click menu. */
  onCopyNote: (address: string) => void
  onFind: () => void
  onOpenBoard: (id: string) => void
  onSendNote: (note: string, board: string | null) => void
}

function Title({ title, naming, onEditTitle, onRename }: { title: string } & Pick<Props, 'naming' | 'onEditTitle' | 'onRename'>) {
  if (!naming) {
    return <button type="button" className="title-text" aria-label="Rename the board" onClick={onEditTitle}>{title}</button>
  }
  const isNew = title === 'Untitled'
  return (
    <input
      className="title-input"
      aria-label="Board name"
      autoFocus
      defaultValue={isNew ? '' : title}
      placeholder="Untitled"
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
  const { content, whiteboard, taskboard, agentNotes, addenda } = props
  if (content.board.layout === 'whiteboard') {
    if (whiteboard == null) return null
    const taskboards = props.boards.filter((board) => board.layout === 'taskboard')
    return <Whiteboard actor={whiteboard} agentNotes={agentNotes} taskboards={taskboards} onSend={props.onSendNote} addenda={addenda} onCopy={props.onCopyNote} wide={!props.sidebar} />
  }
  if (taskboard == null) return null
  return (
    <Taskboard actor={taskboard} boards={props.boards} sidebar={props.sidebar} agentNotes={agentNotes}
      onOpenBoard={props.onOpenBoard} addenda={addenda} onCopy={props.onCopyNote} />
  )
}

export function BoardScreen(props: Props) {
  const { content, naming, busy, sidebar, onToggleSidebar, onEditTitle, onRename, onCopyAddress, onConnect, onFind } = props
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  if (content == null) return null
  const { board } = content
  const right = (
    <>
      <button type="button" className="btn" onClick={onCopyAddress}><LinkIcon />Copy address</button>
      {board.layout === 'whiteboard' ? <button type="button" className="btn" onClick={onConnect}>Connect an agent</button> : null}
      <div className="top-actions" ref={setSlot} />
    </>
  )
  return (
    <main>
      <ActionsSlot value={slot}>
        <Surface {...props} content={content} />
      </ActionsSlot>
      <TopBar sidebar={sidebar} onShowSidebar={onToggleSidebar} onFind={onFind} right={right}>
        <Title key={`${board.id}${String(naming)}`} title={board.title} naming={naming} onEditTitle={onEditTitle} onRename={onRename} />
        <span className="tg">{board.layout === 'taskboard' ? 'Kanban' : 'Whiteboard'}</span>
        {props.projects == null ? null : <ProjectTags actor={props.projects} address={board.address} />}
        {busy ? <BusyDot /> : null}
      </TopBar>
    </main>
  )
}
