import { Morgan, createMemoryClient } from '@morgan/client'
import type { Note } from '@morgan/protocol'
import { describe, expect, it, vi } from 'vitest'

import { patchNote, withContent } from './content'
import { coveredByMenu, pressAt, scrollsNote, wheelDelta } from './dom'
import { edgePoint, fit, fitAll, freeSpot, noteAt, zoomAt, drawnHeight } from './geometry'
import { hintFor } from './Hints'
import { keyDown, keyUp } from './keys'
import { createMeasurer } from './measure'
import { reduce } from './reduce'
import type { WhiteboardContext } from './types'
import { failed, written } from './writes'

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

describe('geometry', () => {
  it('zooms around a point and stays within 25% and 200%', () => {
    const camera = zoomAt({ x: 0, y: 0, zoom: 1 }, { x: 100, y: 100 }, 2)
    expect(camera).toEqual({ x: -100, y: -100, zoom: 2 })
    expect(zoomAt(camera, { x: 0, y: 0 }, 10).zoom).toBe(2)
    expect(zoomAt(camera, { x: 0, y: 0 }, 0.01).zoom).toBe(0.25)
  })

  it('finds where a line leaves a note', () => {
    const box = { x: 0, y: 0, w: 200, h: 100 }
    expect(edgePoint(box, { x: 500, y: 50 })).toEqual({ x: 200, y: 50 })
    expect(edgePoint(box, { x: 100, y: -300 })).toEqual({ x: 100, y: 0 })
    expect(edgePoint(box, { x: 100, y: 50 })).toEqual({ x: 100, y: 50 })
    expect(edgePoint(box, { x: 120, y: 60 })).toEqual({ x: 120, y: 60 })
  })

  it('puts a new note clear of the others', () => {
    const notes = [note('a', { x: -130, y: -32 })]
    const spot = freeSpot(notes, {}, { x: 0, y: 0 })
    expect(noteAt(notes, {}, { x: spot.x + 10, y: spot.y + 10 })).toBeNull()
    expect(freeSpot([], {}, { x: 0, y: 0 })).toEqual({ x: -130, y: -32 })
  })

  it('picks the topmost note and centres the notes', () => {
    const notes = [note('a', { z: 2 }), note('b', { z: 5 }), note('c', { z: 3 })]
    expect(noteAt(notes, {}, { x: 10, y: 10 })?.id).toBe('b')
    expect(fit([], { w: 1000, h: 800 })).toEqual({ x: 500, y: 400, zoom: 1 })
    expect(fit([note('a', { x: 100, y: 100 })], { w: 1000, h: 800 })).toEqual({ x: 270, y: 268, zoom: 1 })
  })

  it('fits every note on screen, never past 100% and never under 25%', () => {
    const viewport = { w: 1000, h: 800 }
    expect(fitAll([], viewport)).toEqual({ x: 500, y: 400, zoom: 1 })
    expect(fitAll([{ x: 0, y: 0, w: 200, h: 100 }], viewport)).toEqual({ x: 400, y: 350, zoom: 1 })
    expect(fitAll([{ x: 0, y: 0, w: 200, h: 100 }, { x: 1480, y: 0, w: 200, h: 100 }], viewport)).toEqual({ x: 80, y: 375, zoom: 0.5 })
    expect(fitAll([{ x: 0, y: 0, w: 100, h: 100 }, { x: 0, y: 99_900, w: 100, h: 100 }], viewport).zoom).toBe(0.25)
  })

  it('resizes from any corner, the opposite corner staying put', () => {
    const start = context({ notes: { a: note('a', { x: 100, y: 100, w: 260, h: 64 }) }, camera: { x: 0, y: 0, zoom: 1 } })
    const pressed = { ...start, ...reduce(start, { type: 'pressResize', id: 'a', at: { x: 100, y: 100 }, corner: 'nw' }) }
    const dragged = { ...pressed, ...reduce(pressed, { type: 'move', at: { x: 60, y: 80 }, free: true }) }
    expect(dragged.notes.a).toMatchObject({ x: 60, y: 80, w: 300, h: 84 })
    const released = reduce(dragged, { type: 'release', at: { x: 60, y: 80 } })
    expect(released.queue?.at(-1)).toMatchObject({ op: 'update', patch: { x: 60, y: 80, w: 300, h: 84 } })
  })

  it('fits the notes on a Fit, and keeps the camera', () => {
    const ctx = context({ notes: { a: note('a', { x: 0, y: 0, w: 1680, h: 64 }) }, viewport: { w: 1000, h: 800 } })
    expect(reduce(ctx, { type: 'fit' }).camera?.zoom).toBe(0.5)
  })
})

describe('hints', () => {
  it('shows a line under the note being written, at the corner being resized and by a line being drawn', () => {
    expect(hintFor(context())).toBeNull()
    const writing = hintFor(context({ draft: { id: null, text: '', color: 'yellow', x: 100, y: 50 }, camera: { x: 10, y: 0, zoom: 2 } }))
    expect(writing?.text).toContain('⌘↵ new note below')
    expect(writing?.at.x).toBe(210)
    const notes = { a: note('a', { w: 300, h: 132 }) }
    const resize = { kind: 'resize' as const, id: 'a', from: { x: 0, y: 0 }, origin: { x: 0, y: 0, w: 260, h: 64 }, corner: 'se' as const, targets: [] }
    expect(hintFor(context({ notes, gesture: { ...resize, snapped: { w: { id: null }, h: null } } }))).toMatchObject({ text: '300 × 132 · snapped · ⌥ to resize freely', mono: true })
    expect(hintFor(context({ notes, gesture: { ...resize, snapped: { w: null, h: null } } }))?.text).toBe('300 × 132')
    expect(hintFor(context({ gesture: { kind: 'link', id: 'a', to: { x: 5, y: 5 } } }))?.text).toContain('lines carry no text')
    expect(hintFor(context({ gesture: { ...resize, id: 'gone', snapped: { w: null, h: null } } }))).toBeNull()
  })
})

describe('keys and pointer targets', () => {
  it('maps the board keys', () => {
    const k = (key: string, meta = false, shift = false, repeat = false) => keyDown({ key, meta, shift, repeat })
    expect(k('z', true)).toEqual({ type: 'undo' })
    expect(k('Z', true, true)).toEqual({ type: 'redo' })
    expect(k('y', true)).toEqual({ type: 'redo' })
    expect(k('+', true)).toEqual({ type: 'zoom', by: 1.25 })
    expect(k('k', true)).toBeNull()
    expect(k(' ', false, false, true)).toBeNull()
    expect(k('a')).toBeNull()
    expect(k('n')).toEqual({ type: 'addNote' })
    expect(keyUp({ key: ' ' })).toEqual({ type: 'space', down: false })
    expect(keyUp({ key: 'a' })).toBeNull()
  })

  it('measures how much of the board the open menu hides, with its margin', () => {
    const root = document.createElement('div')
    expect(coveredByMenu(root)).toBe(0)
    root.innerHTML = '<nav class="sidebar"></nav><div class="board"></div>'
    const [menu, board] = [root.querySelector('nav')!, root.querySelector('.board')!]
    vi.spyOn(menu, 'getBoundingClientRect').mockReturnValue(new DOMRect(24, 84, 264, 300))
    vi.spyOn(board, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1280, 800))
    // The menu ends at 24 + 264 = 288; with its 24 px margin it hides 312 px of the board.
    expect(coveredByMenu(root)).toBe(312)
  })

  it('reads wheel units and what a press is on', () => {
    expect(wheelDelta({ deltaX: 1, deltaY: 2, deltaMode: 1 })).toEqual({ x: 16, y: 32 })
    expect(wheelDelta({ deltaX: 1, deltaY: 0, deltaMode: 2 })).toEqual({ x: 800, y: 0 })
    const div = document.createElement('div')
    div.dataset.note = 'n'
    expect(pressAt(div, { x: 1, y: 2 }, 1)).toEqual({ type: 'pressEmpty', at: { x: 1, y: 2 }, button: 1 })
    expect(scrollsNote(div, false)).toBe(false)
    expect(scrollsNote(div, true)).toBe(false)
    expect(scrollsNote(null, false)).toBe(false)
  })

  it('measures notes in batches', () => {
    const watched: Element[] = []
    const reports: ResizeObserverCallback[] = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: ResizeObserverCallback) { reports.push(callback) }
      observe(element: Element) { watched.push(element) }
      unobserve() {}
    })
    const heights = vi.fn()
    const viewport = vi.fn()
    const measurer = createMeasurer({ heights, viewport })
    const element = document.createElement('div')
    element.dataset.note = 'n'
    const stop = measurer.note(element)
    expect(measurer.note(null)).toBeUndefined()
    reports[0]([{ target: element } as unknown as ResizeObserverEntry], {} as ResizeObserver)
    expect(heights).toHaveBeenCalledWith({ n: 0 })
    measurer.viewport(element)
    reports[1]([{ contentRect: { width: 640, height: 480 } } as unknown as ResizeObserverEntry], {} as ResizeObserver)
    expect(viewport).toHaveBeenCalledWith({ w: 640, h: 480 })
    stop?.()
    expect(watched).toEqual([element, element])
    vi.unstubAllGlobals()
  })
})

describe('board reducers', () => {
  it('keeps a note in the hand when the board is read again', () => {
    const held = note('a', { x: 50 })
    const ctx = context({ notes: { a: held }, gesture: { kind: 'move', id: 'a', from: { x: 0, y: 0 }, origin: { x: 0, y: 0 }, moved: true } })
    const next = withContent(ctx, { board: {} as never, notes: [note('a'), note('b')], lines: [], diagrams: [] })
    expect(next.notes?.a.x).toBe(50)
    expect(next.notes?.b).toBeTruthy()
  })

  it('folds edits of a note not yet created into its creation', () => {
    let ctx = context({ lastColor: 'green' })
    ctx = step(ctx, { type: 'doubleEmpty', at: { x: 10, y: 20 } })
    ctx = step(ctx, { type: 'type', text: 'Vaso Alba' })
    ctx = step(ctx, { type: 'finish' })
    const [create] = ctx.queue
    expect(create).toMatchObject({ op: 'create', note: { text: 'Vaso Alba', color: 'green', x: 10, y: 20 } })
    const tmp = create.op === 'create' ? create.tmp : ''
    ctx = { ...ctx, ...patchNote({ ...ctx, queue: [{ op: 'line', from: 'x', to: 'y' }, ...ctx.queue] }, tmp, { x: 99 }) }
    expect(ctx.queue.find((write) => write.op === 'create')).toMatchObject({ note: { x: 99 } })
  })

  it('opens a new note right below on ⌘↵, in the same colour', () => {
    let ctx = context({ lastColor: 'green' })
    ctx = step(ctx, { type: 'doubleEmpty', at: { x: 10, y: 20 } })
    ctx = step(ctx, { type: 'type', text: 'Vaso Alba' })
    ctx = step(ctx, { type: 'color', color: 'pink' })
    ctx = step(ctx, { type: 'below' })
    expect(ctx.queue[0]).toMatchObject({ op: 'create', note: { text: 'Vaso Alba', color: 'pink', y: 20 } })
    expect(ctx.draft).toMatchObject({ id: null, text: '', color: 'pink', x: 10 })
    expect(ctx.draft?.y).toBeGreaterThan(20 + 64)
    expect(reduce(context(), { type: 'below' })).toEqual({})
  })

  it('gives a created note its real id, and drops it if the write fails', () => {
    const tmp = 'tmp:9'
    const ctx = context({
      notes: { [tmp]: note(tmp) }, selected: { kind: 'note', id: tmp }, heights: { [tmp]: 80 },
      draft: { id: tmp, text: 'x', color: 'yellow', x: 0, y: 0 }, pending: { [tmp]: { x: 4 } },
      queue: [{ op: 'create', tmp, note: { text: 'x', x: 0, y: 0 } }, { op: 'update', id: tmp, patch: { x: 4 } }],
    })
    const done = written(ctx, { change: 'c1', note: note('real') })
    expect(done.ids).toEqual({ [tmp]: 'real' })
    expect(done.selected).toEqual({ kind: 'note', id: 'real' })
    expect(done.draft?.id).toBe('real')
    expect(done.heights).toEqual({ [tmp]: 80, real: 80 })
    expect(done.pending).toEqual({ real: { x: 4 } })
    expect(done.undo).toEqual(['c1'])
    const lost = failed(ctx)
    expect(lost.queue).toEqual([])
    expect(lost.notes).toEqual({})
    expect(failed(context({ queue: [{ op: 'line', from: 'a', to: 'b' }] })).queue).toEqual([])
  })

  it('moves Undo and Redo between their stacks, and skips them when empty', () => {
    const ctx = context({ undo: ['c1'], queue: [{ op: 'undo', from: 'undo' }] })
    expect(written(ctx, { change: 'c2', note: null })).toMatchObject({ undo: [], redo: ['c2'] })
    const back = context({ redo: ['c2'], queue: [{ op: 'undo', from: 'redo' }] })
    expect(written(back, { change: 'c3', note: null })).toMatchObject({ redo: [], undo: ['c3'] })
    expect(reduce(context(), { type: 'undo' })).toEqual({})
    expect(written(context(), { change: null, note: null })).toEqual({ queue: [] })
  })

  it('leaves alone what it cannot act on', () => {
    const ctx = context()
    expect(reduce(ctx, { type: 'pressNote', id: 'gone', at: { x: 0, y: 0 } })).toEqual({})
    expect(reduce(ctx, { type: 'pressResize', id: 'gone', at: { x: 0, y: 0 } })).toEqual({})
    expect(reduce(ctx, { type: 'edit' })).toEqual({})
    expect(reduce(ctx, { type: 'copy' })).toEqual({})
    expect(reduce(ctx, { type: 'remove' })).toEqual({})
    expect(reduce(ctx, { type: 'paste', text: '  ' })).toEqual({})
    expect(reduce(ctx, { type: 'type', text: 'x' })).toEqual({})
    expect(reduce(ctx, { type: 'color', color: 'blue' })).toEqual({ lastColor: 'blue' })
    expect(reduce(ctx, { type: 'flush' })).toEqual({})
    expect(reduce(ctx, { type: 'release', at: { x: 0, y: 0 } })).toEqual({ gesture: null })
    expect(patchNote(ctx, 'gone', { x: 1 })).toEqual({})
  })

  it('lets a click on a note move nothing, and a resize that changes nothing write nothing', () => {
    let ctx = context({ notes: { a: note('a') } })
    ctx = step(ctx, { type: 'pressNote', id: 'a', at: { x: 10, y: 10 } })
    ctx = step(ctx, { type: 'move', at: { x: 11, y: 10 } })
    ctx = step(ctx, { type: 'release', at: { x: 11, y: 10 } })
    ctx = step(ctx, { type: 'pressResize', id: 'a', at: { x: 0, y: 0 } })
    ctx = step(ctx, { type: 'release', at: { x: 0, y: 0 } })
    expect(ctx.queue).toEqual([])
    ctx = step(ctx, { type: 'resized', size: { w: 400, h: 300 } })
    ctx = step(ctx, { type: 'measured', heights: { a: 90 } })
    expect([ctx.viewport, ctx.heights]).toEqual([{ w: 400, h: 300 }, { a: 90 }])
  })
})

describe('focus', () => {
  it('waits for the note, then centres it, selects it and pulses', () => {
    const missing = reduce(context({ focus: 'gone' }), { type: 'content', content: { board: { id: 'b' } as never, notes: [], lines: [], diagrams: [] } })
    expect(missing.focus).toBe('gone')
    const ctx = context({ focus: 'n', placed: false, camera: { x: 0, y: 0, zoom: 1 } })
    const next = reduce(ctx, { type: 'content', content: { board: { id: 'b' } as never, notes: [note('n', { x: 100, y: 100 })], lines: [], diagrams: [] } })
    expect(next.camera).toEqual({ zoom: 1, x: 500 - 230, y: 400 - 132 })
    expect(next.selected).toEqual({ kind: 'note', id: 'n' })
    expect(next.pulse).toBe('n')
    expect(next.focus).toBeNull()
  })
})

describe('drawnHeight', () => {
  it('grows a note with its lines and wraps, up to the limit', () => {
    expect(drawnHeight({ text: 'a', w: 260, h: 64 })).toBe(64)
    expect(drawnHeight({ text: 'a\nb\nc', w: 260, h: 64 })).toBe(98.5)
    expect(drawnHeight({ text: 'a'.repeat(100), w: 260, h: 64 })).toBe(106)
    expect(drawnHeight({ text: 'a\n'.repeat(60), w: 260, h: 64 })).toBe(320)
  })
})
