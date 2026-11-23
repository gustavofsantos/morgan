// The connections machine (#156): which connector is selected or has its label open, and the drag in
// progress on one, as a draft the canvas draws. Pure: the Connection tool (interaction/connectorTool.ts)
// resolves points to ends and sends them; a drop emits what to write, and commands.ts writes it.
//
// Drags: `new` draws a connector from an item or a point; `end` moves one end of a selected connector
// (rebinding it, or freeing it on empty canvas); `bend` moves an elbow's middle segment; `label` slides
// the label along the line.
import { assign, emit, setup } from 'xstate'
import { isBound, type ConnectorEnd, type Point } from './connectors/spec'

export type EndName = 'from' | 'to'

export type Drag =
  | { kind: 'new'; from: ConnectorEnd; to: ConnectorEnd; target: string | null; moved: boolean }
  | { kind: 'end'; id: string; which: EndName; end: ConnectorEnd; target: string | null; moved: boolean }
  | { kind: 'bend'; id: string; bend: number; moved: boolean }
  | { kind: 'label'; id: string; labelAt: number; moved: boolean }

type Context = { drag: Drag | null; selectedId: string | null; editingId: string | null }

type Event =
  /** A new connector from an item's anchor or a point. */
  | { type: 'START'; from: ConnectorEnd; at: Point }
  /** One end, the elbow or the label of a selected connector. */
  | { type: 'GRAB_END'; id: string; which: EndName; end: ConnectorEnd }
  | { type: 'GRAB_BEND'; id: string; bend: number }
  | { type: 'GRAB_LABEL'; id: string; labelAt: number }
  /** Where the dragged end now is, and the item it would bind to. */
  | { type: 'MOVE'; end: ConnectorEnd; target: string | null }
  | { type: 'MOVE_BEND'; bend: number }
  | { type: 'MOVE_LABEL'; labelAt: number }
  | { type: 'DROP' }
  | { type: 'CANCEL' }
  | { type: 'SELECT'; id: string }
  | { type: 'CLEAR' }
  | { type: 'EDIT'; id: string }
  | { type: 'FINISH_EDIT' }

export type Emitted =
  | { type: 'createConnection'; from: ConnectorEnd; to: ConnectorEnd }
  | { type: 'updateConnector'; id: string; set: Record<string, unknown> }

/** Whether two ends land on the same item (a connector needs two different ones, or a free end). */
export const sameItem = (a: ConnectorEnd, b: ConnectorEnd) => isBound(a) && isBound(b) && a.id === b.id

/** What a drop writes, or null when it changes nothing. */
export function dropResult(drag: Drag): Emitted | null {
  if (!drag.moved) return null
  switch (drag.kind) {
    case 'new':
      return sameItem(drag.from, drag.to) ? null : { type: 'createConnection', from: drag.from, to: drag.to }
    case 'end':
      return { type: 'updateConnector', id: drag.id, set: { [drag.which]: drag.end } }
    case 'bend':
      return { type: 'updateConnector', id: drag.id, set: { bend: Math.round(drag.bend) || null } }
    case 'label':
      return { type: 'updateConnector', id: drag.id, set: { label_at: Math.round(drag.labelAt * 1000) / 1000 } }
  }
}

function moved(drag: Drag, event: Event): Drag {
  if (event.type === 'MOVE' && drag.kind === 'new') return { ...drag, to: event.end, target: event.target, moved: true }
  if (event.type === 'MOVE' && drag.kind === 'end') return { ...drag, end: event.end, target: event.target, moved: true }
  if (event.type === 'MOVE_BEND' && drag.kind === 'bend') return { ...drag, bend: event.bend, moved: true }
  if (event.type === 'MOVE_LABEL' && drag.kind === 'label') return { ...drag, labelAt: event.labelAt, moved: true }
  return drag
}

function grabbed(event: Event): Drag | null {
  switch (event.type) {
    case 'START':
      return { kind: 'new', from: event.from, to: event.at, target: null, moved: false }
    case 'GRAB_END':
      return { kind: 'end', id: event.id, which: event.which, end: event.end, target: null, moved: false }
    case 'GRAB_BEND':
      return { kind: 'bend', id: event.id, bend: event.bend, moved: false }
    case 'GRAB_LABEL':
      return { kind: 'label', id: event.id, labelAt: event.labelAt, moved: false }
    default:
      return null
  }
}

export const connectionsMachine = setup({
  types: { context: {} as Context, events: {} as Event, emitted: {} as Emitted },
  guards: { writes: ({ context }) => context.drag !== null && dropResult(context.drag) !== null },
  actions: {
    write: emit(({ context }) => {
      const result = context.drag && dropResult(context.drag)
      if (!result) throw new Error('A drop needs a drag that changes something')
      return result
    }),
    clearDrag: assign({ drag: null }),
    grab: assign(({ event }) => ({ drag: grabbed(event), editingId: null })),
    move: assign(({ context, event }) => ({ drag: context.drag && moved(context.drag, event) })),
  },
}).createMachine({
  context: { drag: null, selectedId: null, editingId: null },
  initial: 'idle',
  on: {
    SELECT: { actions: assign(({ event }) => ({ selectedId: event.id, editingId: null })) },
    CLEAR: { actions: assign({ selectedId: null, editingId: null }) },
    EDIT: { actions: assign(({ event }) => ({ selectedId: event.id, editingId: event.id })) },
    FINISH_EDIT: { actions: assign({ editingId: null }) },
    CANCEL: { target: '.idle', actions: 'clearDrag' },
  },
  states: {
    idle: {
      on: {
        START: { target: 'dragging', actions: ['grab', assign({ selectedId: null })] },
        GRAB_END: { target: 'dragging', actions: 'grab' },
        GRAB_BEND: { target: 'dragging', actions: 'grab' },
        GRAB_LABEL: { target: 'dragging', actions: 'grab' },
      },
    },
    dragging: {
      on: {
        MOVE: { actions: 'move' },
        MOVE_BEND: { actions: 'move' },
        MOVE_LABEL: { actions: 'move' },
        DROP: [
          { guard: 'writes', target: 'idle', actions: ['write', 'clearDrag'] },
          { target: 'idle', actions: 'clearDrag' },
        ],
      },
    },
  },
})
