import { Morgan, createMemoryClient } from '@morgan/client'
import type { BoardContent, Diagram, Note } from '@morgan/protocol'
import { describe, expect, it } from 'vitest'

import { withContent } from './content'
import { doubleAt, pressAt } from './dom'
import { reduce } from './reduce'
import type { WhiteboardContext, WhiteboardEvent } from './types'

const frame: Diagram = {
  id: 'd1', address: 'morgan://diagram/d1', boardId: 'b', title: 'Fluxo', purpose: '', x: 100, y: 100, w: 840, h: 650, revision: 1,
  notation: {
    template: 'fluxo',
    nodeTypes: [{ id: 't1', name: 'etapa', color: 'blue', description: '' }],
    edgeTypes: [{ id: 'c1', name: 'segue para', arrow: 'fim', description: '' }],
  },
  changed: {}, createdAt: 0, archivedAt: null,
}

function member(id: string, x: number, y: number): Note {
  return {
    id, address: `morgan://note/${id}`, boardId: 'b', text: `Passo ${id}`, color: 'yellow', author: { kind: 'person' },
    x, y, w: 180, h: 76, z: 1, column: null, order: null, originBoardId: null, diagram: 'd1', nodeType: 't1', ownColor: null, priority: 'normal', createdAt: null, columnAt: null,
    archivedAt: null, addenda: [],
  }
}

const loose: Note = { ...member('loose', 2000, 2000), diagram: null, nodeType: null, text: 'Anotação' }

function context(fields: Partial<WhiteboardContext> = {}): WhiteboardContext {
  // Members are kept on the wall, where the frame has them: relative positions (40, 40) and (300, 140) plus the frame.
  const notes = Object.fromEntries([member('a', 140, 140), member('b', 400, 240), loose].map((item) => [item.id, item]))
  return {
    morgan: new Morgan(createMemoryClient()), boardId: 'b', board: null, notes, lines: [], pending: {}, diagrams: [frame],
    choosing: null, connect: null, notation: null, creating: null, confirm: null, camera: { x: 0, y: 0, zoom: 1 }, placed: true,
    viewport: { w: 1000, h: 800 }, heights: {}, selected: { kind: 'note', id: 'a' }, draft: null, lastColor: 'yellow', gesture: null,
    space: false, pointer: { x: 0, y: 0 }, undo: [], redo: [], queue: [], ids: {}, clip: null, focus: null, pulse: null, ...fields,
  }
}

const step = (ctx: WhiteboardContext, ...events: WhiteboardEvent[]) => events.reduce<WhiteboardContext>((next, event) => ({ ...next, ...reduce(next, event) }), ctx)

describe('dragging a frame by its header', () => {
  it('a press on the header takes the frame, not the wall, and clears the selection', () => {
    const next = step(context(), { type: 'pressFrame', id: 'd1', at: { x: 300, y: 300 } })
    expect(next.gesture).toEqual({ kind: 'frame', id: 'd1', from: { x: 300, y: 300 }, origin: { x: 100, y: 100 }, moved: false })
    expect(next.selected).toBeNull()
  })

  it('moves the frame and its members together, and leaves loose notes where they are', () => {
    const moved = step(context(), { type: 'pressFrame', id: 'd1', at: { x: 300, y: 300 } }, { type: 'move', at: { x: 420, y: 330 } })
    expect(moved.diagrams[0]).toMatchObject({ x: 220, y: 130 })
    expect(moved.notes.a).toMatchObject({ x: 260, y: 170 })
    expect(moved.notes.b).toMatchObject({ x: 520, y: 270 })
    expect(moved.notes.loose).toMatchObject({ x: 2000, y: 2000 })
    expect(moved.queue).toEqual([])
  })

  it('follows the zoom: a screen pixel is a fraction of a world pixel', () => {
    const zoomed = { camera: { x: 0, y: 0, zoom: 2 } }
    const moved = step(context(zoomed), { type: 'pressFrame', id: 'd1', at: { x: 300, y: 300 } }, { type: 'move', at: { x: 400, y: 300 } })
    expect(moved.diagrams[0]).toMatchObject({ x: 150, y: 100 })
  })

  it('letting go saves the place once, as one change', () => {
    const released = step(
      context(),
      { type: 'pressFrame', id: 'd1', at: { x: 300, y: 300 } },
      { type: 'move', at: { x: 420, y: 330 } },
      { type: 'release', at: { x: 420, y: 330 } },
    )
    expect(released.gesture).toBeNull()
    expect(released.queue).toEqual([{ op: 'diagram', diagram: 'd1', patch: { x: 220, y: 130 } }])
  })

  it('a click on the header moves nothing and saves nothing', () => {
    const clicked = step(context(), { type: 'pressFrame', id: 'd1', at: { x: 300, y: 300 } }, { type: 'move', at: { x: 301, y: 300 } }, { type: 'release', at: { x: 301, y: 300 } })
    expect(clicked.diagrams[0]).toMatchObject({ x: 100, y: 100 })
    expect(clicked.queue).toEqual([])
    expect(clicked.gesture).toBeNull()
  })

  it('with the space bar held, a press on the header pans the wall', () => {
    const next = step(context({ space: true }), { type: 'pressFrame', id: 'd1', at: { x: 300, y: 300 } })
    expect(next.gesture).toEqual({ kind: 'pan', from: { x: 300, y: 300 }, origin: { x: 0, y: 0 } })
  })

  it('a frame that is gone ends the drag', () => {
    const next = step(context({ diagrams: [] }), { type: 'pressFrame', id: 'd1', at: { x: 300, y: 300 } })
    expect(next.gesture).toBeNull()
  })

  it('a board refresh during the drag keeps the frame where the hand has it', () => {
    const dragging = step(context(), { type: 'pressFrame', id: 'd1', at: { x: 300, y: 300 } }, { type: 'move', at: { x: 420, y: 330 } })
    const content: BoardContent = {
      board: { id: 'b', address: 'morgan://board/b', title: 'Quadro', layout: 'whiteboard', columns: [], createdAt: 0, openedAt: null, archivedAt: null },
      notes: [member('a', 40, 40), member('b', 300, 140)], lines: [], diagrams: [frame],
    }
    const refreshed = { ...dragging, ...withContent(dragging, content) }
    expect(refreshed.diagrams[0]).toMatchObject({ x: 220, y: 130 })
    expect(refreshed.notes.a).toMatchObject({ x: 260, y: 170 })
  })

  it('an unsaved move stays on the wall until the daemon has it', () => {
    const released = step(context(), { type: 'pressFrame', id: 'd1', at: { x: 300, y: 300 } }, { type: 'move', at: { x: 420, y: 330 } }, { type: 'release', at: { x: 420, y: 330 } })
    const content: BoardContent = {
      board: { id: 'b', address: 'morgan://board/b', title: 'Quadro', layout: 'whiteboard', columns: [], createdAt: 0, openedAt: null, archivedAt: null },
      notes: [member('a', 40, 40)], lines: [], diagrams: [frame],
    }
    const refreshed = { ...released, ...withContent(released, content) }
    expect(refreshed.diagrams[0]).toMatchObject({ x: 220, y: 130 })
    expect(refreshed.notes.a).toMatchObject({ x: 260, y: 170 })
  })
})

describe('the header in the DOM', () => {
  function header(): HTMLElement {
    const element = document.createElement('header')
    element.setAttribute('data-frame-move', 'd1')
    const title = document.createElement('h2')
    element.append(title)
    document.body.append(element)
    return title
  }

  it('a left press on a frame header is a press on the frame', () => {
    expect(pressAt(header(), { x: 1, y: 2 }, 0)).toEqual({ type: 'pressFrame', id: 'd1', at: { x: 1, y: 2 } })
  })

  it('a right press on a frame header is an empty-wall press', () => {
    expect(pressAt(header(), { x: 1, y: 2 }, 2)).toEqual({ type: 'pressEmpty', at: { x: 1, y: 2 }, button: 2 })
  })

  it('a double click on a frame header creates no member', () => {
    expect(doubleAt(header(), { x: 1, y: 2 })).toBeNull()
  })
})
