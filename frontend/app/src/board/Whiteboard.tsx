import type { Board } from '@morgan/protocol'
import { useSelector } from '@xstate/react'
import { useCallback, useState } from 'react'
import type { ActorRefFrom } from 'xstate'

import type { AddendaActor } from '../addenda/machine'
import { BoardActions } from './BoardActions'
import { ColorBar } from './ColorBar'
import { visibleNotes } from './content'
import { doubleAt, ownsPointer, pressAt } from './dom'
import { NEW_NOTE } from './geometry'
import { Guides } from './Guides'
import { Lines } from './Lines'
import { listen } from './listeners'
import type { whiteboardMachine } from './machine'
import { createMeasurer } from './measure'
import { NoteView } from './NoteView'
import type { WhiteboardContext } from './types'

export type WhiteboardActor = ActorRefFrom<typeof whiteboardMachine>

const GRID = 28
/** Dots stay at least 14 px apart when zoomed out, so the wall doesn't turn grey. */
function gridSize(zoom: number): number {
  let size = GRID * zoom
  while (size < GRID / 2) size *= 2
  return size
}
const spaceCursor = (space: boolean) => (space ? 'grab' : '')
const at = (event: React.PointerEvent | React.MouseEvent) => ({ x: event.clientX, y: event.clientY })

/** The note the colour bar sits on: the one being written, or the selected one. */
function barFor(ctx: WhiteboardContext) {
  if (ctx.draft != null) return { x: ctx.draft.x, y: ctx.draft.y, color: ctx.draft.color, canRemove: false }
  if (ctx.selected?.kind !== 'note' || ctx.gesture != null) return null
  const note = ctx.notes[ctx.selected.id]
  return note == null ? null : { x: note.x, y: note.y, color: note.color, canRemove: true }
}

function useHandlers(actor: WhiteboardActor) {
  const [measurer] = useState(() => createMeasurer({
    heights: (heights) => actor.send({ type: 'measured', heights }),
    viewport: (size) => actor.send({ type: 'resized', size }),
  }))
  const viewport = useCallback((element: HTMLElement | null) => {
    if (element == null) return undefined
    const stopListening = listen(element, actor)
    const stopMeasuring = measurer.viewport(element)
    return () => {
      stopListening()
      stopMeasuring?.()
    }
  }, [actor, measurer])
  const onType = useCallback((text: string) => actor.send({ type: 'type', text }), [actor])
  const onFinish = useCallback(() => actor.send({ type: 'finish' }), [actor])
  return { measure: measurer.note, viewport, onType, onFinish }
}

/** Keeps the moves coming while the pointer leaves the window; a pointer that is already gone has none. */
function capture(event: React.PointerEvent<HTMLDivElement>) {
  try {
    event.currentTarget.setPointerCapture(event.pointerId)
  } catch {
    // Nothing to capture.
  }
}

function pointer(actor: WhiteboardActor) {
  return {
    onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
      const target = event.target as Element
      if (ownsPointer(target) || event.button > 1) return
      capture(event)
      actor.send(pressAt(target, at(event), event.button))
    },
    onPointerMove: (event: React.PointerEvent) => {
      if (actor.getSnapshot().context.gesture != null) actor.send({ type: 'move', at: at(event), free: event.altKey })
    },
    onPointerUp: (event: React.PointerEvent) => actor.send({ type: 'release', at: at(event) }),
    onPointerCancel: (event: React.PointerEvent) => actor.send({ type: 'release', at: at(event) }),
    onDoubleClick: (event: React.MouseEvent) => {
      // The press captured the pointer, so the event names the wall: ask what is under the pointer.
      const under = document.elementFromPoint?.(event.clientX, event.clientY) ?? (event.target as Element)
      const next = doubleAt(under, at(event))
      if (next != null) actor.send(next)
    },
  }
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
}

export function Whiteboard({ actor, agentNotes = NONE, onFind, taskboards = NO_BOARDS, onSend, addenda }: Props) {
  const ctx = useSelector(actor, (state) => state.context)
  const { measure, viewport, onType, onFinish } = useHandlers(actor)
  const { camera, draft, gesture } = ctx
  const bar = barFor(ctx)
  const empty = Object.keys(ctx.notes).length === 0 && draft == null
  const cursor = gesture?.kind === 'pan' ? 'panning' : spaceCursor(ctx.space)
  return (
    <div ref={viewport} className={`board ${cursor}`} {...pointer(actor)} style={{
      backgroundPosition: `${camera.x}px ${camera.y}px`, backgroundSize: `${gridSize(camera.zoom)}px ${gridSize(camera.zoom)}px`,
    }}>
      <div className="board-world" style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})` }}>
        <Lines lines={ctx.lines} notes={ctx.notes} heights={ctx.heights} selected={ctx.selected} gesture={gesture} />
        {visibleNotes(ctx).map((note) => (
          <NoteView key={note.id} note={note} measure={measure} onType={onType} onFinish={onFinish}
            selected={ctx.selected?.kind === 'note' && ctx.selected.id === note.id}
            editing={draft?.id === note.id ? draft.text : null} agent={agentNotes.has(note.id)}
            pulse={ctx.pulse === note.id} addenda={addenda} />
        ))}
        {draft?.id === null ? (
          <NoteView draft selected note={{ id: 'draft', text: '', color: draft.color, x: draft.x, y: draft.y, ...NEW_NOTE }}
            editing={draft.text} measure={measure} onType={onType} onFinish={onFinish} />
        ) : null}
        <Guides notes={ctx.notes} heights={ctx.heights} gesture={gesture} />
      </div>
      {bar == null ? null : (
        <ColorBar at={bar} camera={camera} current={bar.color} canRemove={bar.canRemove}
          onColor={(color) => actor.send({ type: 'color', color })} onRemove={() => actor.send({ type: 'remove' })}
          taskboards={taskboards} onSend={(board) => {
            if (ctx.selected?.kind === 'note') onSend?.(ctx.selected.id, board)
          }} onAddendum={addenda == null ? undefined : () => {
            if (ctx.selected?.kind === 'note') addenda.send({ type: 'startAdd', note: ctx.selected.id })
          }} />
      )}
      {empty ? <p className="board-hint">Clique duas vezes para escrever uma nota.</p> : null}
      <BoardActions zoom={camera.zoom} onZoomReset={() => actor.send({ type: 'zoomReset' })} onAddNote={() => actor.send({ type: 'addNote' })} onFind={onFind} />
    </div>
  )
}
