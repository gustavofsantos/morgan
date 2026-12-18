import { Morgan, createMemoryClient } from '@morgan/client'
import type { Note } from '@morgan/protocol'
import { describe, expect, it } from 'vitest'

import { reduce } from './reduce'
import { snapSize, snapTargets } from './snap'
import type { WhiteboardContext } from './types'

function note(id: string, fields: Partial<Note> = {}): Note {
  return {
    id, address: `morgan://note/${id}`, boardId: 'b', text: 'Política de devoluções', color: 'yellow',
    author: { kind: 'person' }, x: 0, y: 0, w: 260, h: 64, z: 1, column: null, order: null, originBoardId: null,
    diagram: null, nodeType: null, ownColor: null, priority: 'normal', createdAt: null, columnAt: null, archivedAt: null, addenda: [], ...fields,
  }
}

function context(fields: Partial<WhiteboardContext> = {}): WhiteboardContext {
  return {
    morgan: new Morgan(createMemoryClient()), boardId: 'b', board: null, notes: {}, lines: [], pending: {},
    camera: { x: 0, y: 0, zoom: 1 }, placed: true, viewport: { w: 1000, h: 800 }, heights: {}, selected: null,
    draft: null, lastColor: 'yellow', gesture: null, space: false, pointer: { x: 0, y: 0 }, undo: [], redo: [],
    queue: [], ids: {}, clip: null, focus: null, pulse: null, diagrams: [], choosing: null, connect: null, notation: null, creating: null, confirm: null, ...fields,
  }
}

const step = (ctx: WhiteboardContext, event: Parameters<typeof reduce>[1]) => ({ ...ctx, ...reduce(ctx, event) })

describe('snapSize', () => {
  const targets = [{ id: 'near', w: 300, h: 120 }, { id: 'far', w: 300, h: 90 }, { id: null, w: 260, h: 64 }]

  it('snaps each side on its own to the closest size within the tolerance', () => {
    expect(snapSize({ w: 296, h: 92 }, targets, 8)).toEqual({ size: { w: 300, h: 90 }, snapped: { w: { id: 'near' }, h: { id: 'far' } } })
    expect(snapSize({ w: 263, h: 200 }, targets, 8)).toEqual({ size: { w: 260, h: 200 }, snapped: { w: { id: null }, h: null } })
  })

  it('leaves a size alone when nothing is near', () => {
    expect(snapSize({ w: 280, h: 100 }, targets, 8)).toEqual({ size: { w: 280, h: 100 }, snapped: { w: null, h: null } })
    expect(snapSize({ w: 296, h: 116 }, targets, 3)).toEqual({ size: { w: 296, h: 116 }, snapped: { w: null, h: null } })
  })
})

describe('snapTargets', () => {
  it('lists the other notes nearest first, as drawn, then the size of a new note', () => {
    const notes = [note('self'), note('far', { x: 2000, w: 400 }), note('near', { x: 300, w: 320 })]
    expect(snapTargets('self', notes, { near: 150 })).toEqual([
      { id: 'near', w: 320, h: 150 },
      { id: 'far', w: 400, h: 64 },
      { id: null, w: 260, h: 64 },
    ])
  })
})

describe('resizing with snapping', () => {
  const notes = { a: note('a'), b: note('b', { x: 400, w: 300, h: 120 }) }

  it('snaps to a note nearby, marks it, and writes the snapped size', () => {
    let ctx = step(context({ notes }), { type: 'pressResize', id: 'a', at: { x: 0, y: 0 } })
    ctx = step(ctx, { type: 'move', at: { x: 36, y: 52 } })
    expect(ctx.notes.a).toMatchObject({ w: 300, h: 120 })
    expect(ctx.gesture).toMatchObject({ snapped: { w: { id: 'b' }, h: { id: 'b' } } })
    ctx = step(ctx, { type: 'release', at: { x: 36, y: 52 } })
    expect(ctx.queue).toEqual([{ op: 'update', id: 'a', patch: { w: 300, h: 120 } }])
  })

  it('resizes freely with the modifier held', () => {
    let ctx = step(context({ notes }), { type: 'pressResize', id: 'a', at: { x: 0, y: 0 } })
    ctx = step(ctx, { type: 'move', at: { x: 36, y: 52 }, free: true })
    expect(ctx.notes.a).toMatchObject({ w: 296, h: 116 })
    expect(ctx.gesture).toMatchObject({ snapped: { w: null, h: null } })
  })

  it('measures the reach in screen pixels, so it is tighter in world pixels when zoomed in', () => {
    let ctx = step(context({ notes, camera: { x: 0, y: 0, zoom: 2 } }), { type: 'pressResize', id: 'a', at: { x: 0, y: 0 } })
    ctx = step(ctx, { type: 'move', at: { x: 70, y: 100 } })
    expect(ctx.notes.a).toMatchObject({ w: 295, h: 114 })
    ctx = step(ctx, { type: 'move', at: { x: 72, y: 104 } })
    expect(ctx.notes.a).toMatchObject({ w: 300, h: 120 })
  })
})
