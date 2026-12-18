import { Morgan, createMemoryClient } from '@morgan/client'
import type { Diagram, Line, Note } from '@morgan/protocol'
import { describe, expect, it } from 'vitest'

import { memberView, legendOf, mostUsedType, optionsOf } from './diagram-state'
import { keyDown } from './keys'
import { reduce } from './reduce'
import type { WhiteboardContext, WhiteboardEvent } from './types'

const frame: Diagram = {
  id: 'd1', address: 'morgan://diagram/d1', boardId: 'b', title: 'Fluxo', purpose: '', x: 0, y: 0, w: 840, h: 650, revision: 1,
  notation: {
    template: 'fluxo',
    nodeTypes: [
      { id: 't1', name: 'etapa', color: 'blue', description: '' },
      { id: 't2', name: 'decisão', color: 'orange', description: '' },
    ],
    edgeTypes: [
      { id: 'c1', name: 'segue para', arrow: 'fim', description: '' },
      { id: 'c2', name: 'se sim', arrow: 'fim', description: '' },
    ],
  },
  changed: {}, createdAt: 0, archivedAt: null,
}

function member(id: string, x: number, y: number, nodeType = 't1', fields: Partial<Note> = {}): Note {
  return {
    id, address: `morgan://note/${id}`, boardId: 'b', text: `Passo ${id}`, color: 'yellow', author: { kind: 'person' },
    x, y, w: 180, h: 76, z: 1, column: null, order: null, originBoardId: null, diagram: 'd1', nodeType, ownColor: null, priority: 'normal', createdAt: null, columnAt: null,
    archivedAt: null, addenda: [], ...fields,
  }
}

function loose(id: string, x: number, y: number): Note {
  return { ...member(id, x, y), diagram: null, nodeType: null }
}

function context(fields: Partial<WhiteboardContext> = {}): WhiteboardContext {
  const notes = Object.fromEntries([member('a', 40, 120), member('b', 300, 120, 't2'), member('c', 300, 330)].map((note) => [note.id, note]))
  return {
    morgan: new Morgan(createMemoryClient()), boardId: 'b', board: null, notes, lines: [], pending: {}, diagrams: [frame],
    choosing: null, connect: null, notation: null, creating: null, confirm: null, camera: { x: 0, y: 0, zoom: 1 }, placed: true, viewport: { w: 1000, h: 800 },
    heights: {}, selected: { kind: 'note', id: 'a' }, draft: null, lastColor: 'yellow', gesture: null, space: false,
    pointer: { x: 0, y: 0 }, undo: [], redo: [], queue: [], ids: {}, clip: null, focus: null, pulse: null, ...fields,
  }
}

const step = (ctx: WhiteboardContext, ...events: WhiteboardEvent[]) => events.reduce<WhiteboardContext>((next, event) => ({ ...next, ...reduce(next, event) }), ctx)

describe('membership', () => {
  it('a double click inside a frame drafts a member of the most used type', () => {
    const next = step(context(), { type: 'doubleEmpty', at: { x: 400, y: 300 } })
    expect(next.draft?.enter).toEqual({ diagram: 'd1', nodeType: 't1' })
  })

  it('a frame without members asks the type first (rule 8)', () => {
    const next = step(context({ notes: {} }), { type: 'doubleEmpty', at: { x: 400, y: 300 } })
    expect(next.choosing).toMatchObject({ kind: 'create', diagram: 'd1' })
    expect(next.draft).toBeNull()
    const drafted = step(next, { type: 'pick', id: 't2' })
    expect(drafted.draft?.enter).toEqual({ diagram: 'd1', nodeType: 't2' })
  })

  it('a loose note let go inside a frame asks which type it takes; "Leave out" keeps it loose (rule 4)', () => {
    const ctx = context({ notes: { ...context().notes, n: loose('n', 400, 300) }, selected: { kind: 'note', id: 'n' } })
    const dragged = step(ctx, { type: 'pressNote', id: 'n', at: { x: 0, y: 0 } }, { type: 'move', at: { x: 60, y: 30 } }, { type: 'release', at: { x: 60, y: 30 } })
    expect(dragged.choosing).toEqual({ kind: 'enter', note: 'n', diagram: 'd1', index: 0 })
    const kept = step(dragged, { type: 'escape' })
    expect(kept.choosing).toBeNull()
    expect(kept.queue.some((write) => write.op === 'enter')).toBe(false)
  })

  it('choosing a type enqueues the membership write (rule 4)', () => {
    const dragged = context({ choosing: { kind: 'enter', note: 'n', diagram: 'd1', index: 0 }, notes: { n: loose('n', 400, 300) } })
    const next = step(dragged, { type: 'pick', id: 't2' })
    expect(next.queue).toEqual([{ op: 'enter', note: 'n', diagram: 'd1', nodeType: 't2' }])
  })

  it('"Take out of the diagram" enqueues the leave of the selected member; a loose note has nothing to leave', () => {
    expect(step(context(), { type: 'leave' }).queue).toEqual([{ op: 'leave', note: 'a' }])
    const loosely = context({ notes: { x: loose('x', 0, 0) }, selected: { kind: 'note', id: 'x' } })
    expect(step(loosely, { type: 'leave' }).queue).toEqual([])
  })
})

describe('connecting from the keyboard (T14)', () => {
  it('Enter on a selected member opens "Connect to…", the arrows choose the target, Enter confirms, then the type', () => {
    const opened = step(context(), keyDownEvent('Enter'))
    expect(opened.connect).toEqual({ diagram: 'd1', from: 'a', to: null, index: 0 })
    expect(optionsOf(opened).map((option) => option.id)).toEqual(['b', 'c'])
    const target = step(opened, keyDownEvent('ArrowDown'), keyDownEvent('Enter'))
    expect(target.connect).toMatchObject({ to: 'c', index: 0 })
    const typed = step(target, keyDownEvent('ArrowDown'), keyDownEvent('ArrowDown'), keyDownEvent('Enter'))
    expect(typed.connect).toBeNull()
    expect(typed.queue).toEqual([{ op: 'edge', diagram: 'd1', from: 'a', to: 'c', edgeType: 'c1' }])
  })

  it('Esc cancels the connection without writing', () => {
    const cancelled = step(context(), keyDownEvent('c'), keyDownEvent('Escape'))
    expect(cancelled.connect).toBeNull()
    expect(cancelled.queue).toEqual([])
  })

  it('the arrows wrap around the options', () => {
    const wrapped = step(context(), keyDownEvent('Enter'), keyDownEvent('ArrowUp'))
    expect(wrapped.connect?.index).toBe(1)
  })

  it('a drag from a border onto another member of the diagram asks the type, not a plain line', () => {
    const dragged = step(context(), { type: 'pressHandle', id: 'a', at: { x: 0, y: 0 } }, { type: 'release', at: { x: 330, y: 150 } })
    expect(dragged.connect).toMatchObject({ from: 'a', to: 'b' })
    expect(dragged.queue).toEqual([])
  })
})

describe('removing a member (rule 7)', () => {
  const typed: Line = {
    id: 'l1', address: 'morgan://line/l1', boardId: 'b', from: 'a', to: 'b', edge: 'typed', diagram: 'd1',
    edgeType: 'c1', arrow: 'fim', label: null, archivedAt: null,
  }

  it('asks before a member goes, and Esc or a press on the wall keeps it', () => {
    const asked = step(context({ lines: [typed] }), { type: 'remove' })
    expect(asked).toMatchObject({ confirm: 'a', queue: [] })
    expect(step(asked, { type: 'escape' })).toMatchObject({ confirm: null, queue: [] })
    expect(step(asked, { type: 'pressEmpty', at: { x: 900, y: 700 }, button: 0 })).toMatchObject({ confirm: null, queue: [] })
  })

  it('Excluir removes the member and its connections, as one notice with Desfazer', () => {
    const removed = step(context({ lines: [typed] }), { type: 'remove' }, { type: 'confirmRemove' })
    expect(removed.queue).toEqual([{ op: 'archive', uri: 'morgan://note/a', notice: 'Member deleted' }])
    expect(removed).toMatchObject({ confirm: null, lines: [] })
    expect(removed.notes.a).toBeUndefined()
  })

  it('Enter confirms the question', () => {
    const removed = step(context(), { type: 'remove' }, keyDownEvent('Enter'))
    expect(removed.queue).toEqual([{ op: 'archive', uri: 'morgan://note/a', notice: 'Member deleted' }])
  })

  it('a loose note still goes at once, with its own notice', () => {
    const looseCtx = context({ notes: { x: loose('x', 40, 500) }, selected: { kind: 'note', id: 'x' } })
    expect(step(looseCtx, { type: 'remove' })).toMatchObject({
      confirm: null, queue: [{ op: 'archive', uri: 'morgan://note/x', notice: 'Deleted 1 note' }],
    })
  })

  it('leaving the diagram drops the question', () => {
    expect(step(context(), { type: 'remove' }, { type: 'leave' })).toMatchObject({ confirm: null })
  })
})

describe('notation and helpers', () => {
  it('"Notation" opens the panel of its diagram; Esc closes it', () => {
    expect(step(context(), { type: 'notation', diagram: 'd1' }).notation).toBe('d1')
    expect(step(context({ notation: 'd1' }), { type: 'escape' }).notation).toBeNull()
  })

  it('a notation change and a new title are written to the diagram; an empty title is not', () => {
    const changed = step(context(), { type: 'notationChange', diagram: 'd1', change: { op: 'updateNodeType', node_type: 't1', name: 'passo' } })
    expect(changed.queue).toEqual([{ op: 'notation', diagram: 'd1', change: { op: 'updateNodeType', node_type: 't1', name: 'passo' } }])
    expect(step(context(), { type: 'renameDiagram', diagram: 'd1', title: '  ' }).queue).toEqual([])
    expect(step(context(), { type: 'renameDiagram', diagram: 'd1', title: 'Devoluções' }).queue).toEqual([{ op: 'diagram', diagram: 'd1', patch: { title: 'Devoluções' } }])
  })

  it('the legend lists only the types in use, and the most used type wins a new member', () => {
    const notes = context().notes
    expect(legendOf(frame, notes).map((item) => [item.name, item.count])).toEqual([['etapa', 2], ['decisão', 1]])
    expect(mostUsedType(frame, notes)?.id).toBe('t1')
    expect(mostUsedType(frame, {})).toBeUndefined()
  })

  it('a member shows its type name, its stripe and its own colour when it has one', () => {
    expect(memberView(member('a', 0, 0), [frame])).toEqual({ name: 'etapa', stripe: 'blue', fill: 'blue' })
    expect(memberView(member('a', 0, 0, 't1', { ownColor: 'green' }), [frame])?.fill).toBe('green')
    expect(memberView(loose('x', 0, 0), [frame])).toBeUndefined()
  })

  it('keys map to the diagram events', () => {
    expect(keyDown({ key: 'c', meta: false, shift: false, repeat: false })).toEqual({ type: 'connect' })
    expect(keyDown({ key: 'F2', meta: false, shift: false, repeat: false })).toEqual({ type: 'edit' })
    expect(keyDown({ key: 'Enter', meta: false, shift: false, repeat: false })).toEqual({ type: 'enter' })
  })
})

function keyDownEvent(key: string): WhiteboardEvent {
  const event = keyDown({ key, meta: false, shift: false, repeat: false })
  if (event == null) throw new Error(`no event for ${key}`)
  return event
}
