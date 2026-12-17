import type { Board } from '@morgan/protocol'
import { useSelector } from '@xstate/react'

import type { AddendaActor } from '../addenda/machine'
import { BoardActions } from './BoardActions'
import { ColorBar } from './ColorBar'
import { visibleNotes } from './content'
import { DiagramPanels, Frames } from './DiagramPanels'
import { memberView } from './diagram-state'
import { NEW_NOTE } from './geometry'
import { Guides } from './Guides'
import { Lines } from './Lines'
import { NoteView } from './NoteView'
import { pointer, useHandlers } from './handlers'
import { useNoteMenu } from '../ui/NoteMenu'
import type { WhiteboardActor } from './handlers'

export type { WhiteboardActor } from './handlers'
import type { WhiteboardContext } from './types'

const GRID = 28
/** Dots stay at least 14 px apart when zoomed out, so the wall doesn't turn grey. */
function gridSize(zoom: number): number {
  let size = GRID * zoom
  while (size < GRID / 2) size *= 2
  return size
}
const spaceCursor = (space: boolean) => (space ? 'grab' : '')

/** The note the colour bar sits on: the one being written, or the selected one. A member's colour is its own, or its type's. */
function barFor(ctx: WhiteboardContext) {
  if (ctx.draft != null) return { x: ctx.draft.x, y: ctx.draft.y, color: ctx.draft.color, canRemove: false, member: null }
  if (ctx.selected?.kind !== 'note' || ctx.gesture != null) return null
  const note = ctx.notes[ctx.selected.id]
  if (note == null) return null
  const member = memberView(note, ctx.diagrams)
  return { x: note.x, y: note.y, color: member?.fill ?? note.color, canRemove: true, member: member ?? null }
}

/** The whiteboard: an endless dotted wall of notes and lines, moved and zoomed by its camera. */
const NONE: ReadonlySet<string> = new Set()
const NO_BOARDS: Board[] = []

/** `agentNotes`: notes an agent is writing now, marked "Agente editando". */
interface Props {
  actor: WhiteboardActor
  agentNotes?: ReadonlySet<string>
  onFind?: () => void
  taskboards?: Board[]
  /** Sends the selected note to a taskboard (null: a new one). */
  onSend?: (note: string, board: string | null) => void
  /** The stacks of addenda under the notes. */
  addenda?: AddendaActor
  /** Copies a note's address, from the menu a right-click opens on it. */
  onCopy?: (address: string) => void
}

/** A wall with no note, no diagram and no note being written: it shows how to start. */
const isEmpty = (ctx: WhiteboardContext) => Object.keys(ctx.notes).length === 0 && ctx.diagrams.length === 0 && ctx.draft == null

export function Whiteboard({ actor, agentNotes = NONE, onFind, taskboards = NO_BOARDS, onSend, addenda, onCopy }: Props) {
  const { onContextMenu, menu } = useNoteMenu(onCopy)
  const ctx = useSelector(actor, (state) => state.context)
  const { measure, viewport, onType, onFinish } = useHandlers(actor)
  const { camera, draft, gesture } = ctx
  const bar = barFor(ctx)
  const send = actor.send
  const empty = isEmpty(ctx)
  const cursor = gesture?.kind === 'pan' ? 'panning' : spaceCursor(ctx.space)
  return (
    <div ref={viewport} className={`board ${cursor}`} {...pointer(actor)} onContextMenu={onContextMenu} style={{
      backgroundPosition: `${camera.x}px ${camera.y}px`, backgroundSize: `${gridSize(camera.zoom)}px ${gridSize(camera.zoom)}px`,
    }}>
      <div className="board-world" style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})` }}>
        <Frames diagrams={ctx.diagrams} notes={ctx.notes} onNotation={(diagram) => send({ type: 'notation', diagram })} />
        <Lines lines={ctx.lines} notes={ctx.notes} heights={ctx.heights} selected={ctx.selected} gesture={gesture} diagrams={ctx.diagrams} />
        {visibleNotes(ctx).map((note) => (
          <NoteView key={note.id} note={note} measure={measure} onType={onType} onFinish={onFinish}
            selected={ctx.selected?.kind === 'note' && ctx.selected.id === note.id}
            editing={draft?.id === note.id ? draft.text : null} agent={agentNotes.has(note.id)}
            pulse={ctx.pulse === note.id} member={memberView(note, ctx.diagrams)} addenda={addenda} />
        ))}
        {draft?.id === null ? (
          <NoteView draft selected note={{ id: 'draft', text: '', color: draft.color, x: draft.x, y: draft.y, ...NEW_NOTE }}
            editing={draft.text} measure={measure} onType={onType} onFinish={onFinish} />
        ) : null}
        <Guides notes={ctx.notes} heights={ctx.heights} gesture={gesture} />
      </div>
      {bar == null ? null : (
        <ColorBar at={bar} camera={camera} current={bar.color} canRemove={bar.canRemove} viewport={ctx.viewport}
          onColor={(color) => actor.send({ type: 'color', color })} onRemove={() => actor.send({ type: 'remove' })}
          taskboards={taskboards} onSend={(board) => {
            if (ctx.selected?.kind === 'note') onSend?.(ctx.selected.id, board)
          }} member={bar.member == null ? undefined : {
            name: bar.member.name, onConnect: () => send({ type: 'connect' }), onLeave: () => send({ type: 'leave' }),
          }} onAddendum={addenda == null ? undefined : () => {
            if (ctx.selected?.kind === 'note') addenda.send({ type: 'startAdd', note: ctx.selected.id })
          }} />
      )}
      <DiagramPanels ctx={ctx} send={send} />
      {empty ? <p className="board-hint">Clique duas vezes para escrever uma nota.</p> : null}
      <BoardActions zoom={camera.zoom} onZoomReset={() => actor.send({ type: 'zoomReset' })} onAddNote={() => actor.send({ type: 'addNote' })}
        onAddDiagram={() => actor.send({ type: 'startDiagram' })} onFind={onFind} />
      {menu}
    </div>
  )
}
