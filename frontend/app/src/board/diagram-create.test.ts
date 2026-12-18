import { Morgan, createMemoryClient } from '@morgan/client'
import type { Diagram, Note } from '@morgan/protocol'
import { describe, expect, it } from 'vitest'

import { EMPTY_FORM, NEW_FRAME, TEMPLATES, createFrame, placeFrame, startDiagram, editForm, cancelForm } from './diagram-create'
import { overlaps } from './geometry'
import type { Box } from './geometry'
import { reduce } from './reduce'
import type { WhiteboardContext, WhiteboardEvent } from './types'

const frame = (id: string, x: number, y: number): Diagram => ({
  id, address: `morgan://diagram/${id}`, boardId: 'b', title: 'Fluxo', purpose: '', x, y, w: 840, h: 650, revision: 0,
  notation: { template: 'fluxo', nodeTypes: [], edgeTypes: [] }, changed: {}, createdAt: 0, archivedAt: null,
})

const note = (id: string, x: number, y: number): Note => ({
  id, address: `morgan://note/${id}`, boardId: 'b', text: id, color: 'yellow', author: { kind: 'person' },
  x, y, w: 260, h: 64, z: 1, column: null, order: null, originBoardId: null, diagram: null, nodeType: null, ownColor: null, priority: 'normal', createdAt: null, columnAt: null,
  archivedAt: null, addenda: [],
})

function context(fields: Partial<WhiteboardContext> = {}): WhiteboardContext {
  return {
    morgan: new Morgan(createMemoryClient()), boardId: 'b', board: null, notes: {}, lines: [], pending: {}, diagrams: [],
    choosing: null, connect: null, notation: null, creating: null, confirm: null, camera: { x: 0, y: 0, zoom: 1 }, placed: true,
    viewport: { w: 1000, h: 800 }, heights: {}, selected: null, draft: null, lastColor: 'yellow', gesture: null, space: false,
    pointer: { x: 0, y: 0 }, undo: [], redo: [], queue: [], ids: {}, clip: null, focus: null, pulse: null, ...fields,
  }
}

const step = (ctx: WhiteboardContext, ...events: WhiteboardEvent[]) => events.reduce<WhiteboardContext>((next, event) => ({ ...next, ...reduce(next, event) }), ctx)

describe('templates', () => {
  it('offers the three templates of the spec, with the client ids', () => {
    expect(TEMPLATES.map((template) => [template.id, template.name])).toEqual([
      ['arquitetura', 'Arquitetura'], ['fluxo', 'Fluxo'], ['vazio', 'Em branco'],
    ])
  })

  it('opens the form with an empty name and the first template', () => {
    expect(EMPTY_FORM).toEqual({ title: '', purpose: '', template: 'arquitetura' })
  })
})

describe('placement', () => {
  const view = { camera: { x: 0, y: 0, zoom: 1 }, viewport: { w: 1000, h: 800 } }

  it('centres a new frame in the view when nothing is there', () => {
    // The view's centre is (500, 400); a frame of 840 × 650 centred on it starts at (80, 75).
    expect(placeFrame(view, [])).toEqual({ x: 80, y: 75 })
  })

  it('centres it on the view as the camera moved and zoomed', () => {
    const zoomed = { camera: { x: -400, y: -200, zoom: 2 }, viewport: { w: 1000, h: 800 } }
    // The view's centre in the world is ((500 + 400) / 2, (400 + 200) / 2) = (450, 300).
    expect(placeFrame(zoomed, [])).toEqual({ x: 30, y: -25 })
  })

  it('goes beside the frame in the centre when the centre is taken, without covering it', () => {
    // No place beside this frame has its middle on screen; the nearest clear one is below it (80, 650 + 32).
    const taken: Box[] = [{ x: 0, y: 0, w: 840, h: 650 }]
    const spot = placeFrame(view, taken)
    expect(spot).toEqual({ x: 80, y: 682 })
    expect(overlaps({ ...spot, ...NEW_FRAME }, taken[0])).toBe(false)
  })

  it('goes below a cluster of notes at the centre, where its middle is still on screen', () => {
    // The note covers the centre; beside it, the place below (80, 300 + 64 + 32) is the only one on screen.
    const taken: Box[] = [{ x: 300, y: 300, w: 260, h: 64 }]
    expect(placeFrame(view, taken)).toEqual({ x: 80, y: 396 })
  })

  it('keeps a new frame clear of the notes on the board, members included', () => {
    const taken: Box[] = [{ x: 60, y: 60, w: 260, h: 64 }]
    const spot = placeFrame(view, taken)
    expect(overlaps({ ...spot, ...NEW_FRAME }, taken[0])).toBe(false)
  })

  it('centres the frame on what the open menu leaves of the view, so its title is not under the menu', () => {
    // The menu hides the 312 px on the left of a 1280 px view; the rest is centred on (312 + 1280) / 2 = 796.
    const wide = { camera: { x: 0, y: 0, zoom: 1 }, viewport: { w: 1280, h: 800 }, covered: 312 }
    expect(placeFrame(wide, [])).toEqual({ x: 376, y: 75 })
  })

  it('rounds to whole pixels, so the frame sits on the wall grid', () => {
    const odd = { camera: { x: 0.4, y: 0, zoom: 1 }, viewport: { w: 1001, h: 800 } }
    const spot = placeFrame(odd, [])
    expect(Number.isInteger(spot.x)).toBe(true)
    expect(Number.isInteger(spot.y)).toBe(true)
  })
})

describe('the form', () => {
  it('"+ Diagrama" opens the form and closes the panels that were open', () => {
    const open = context({ notation: 'd1', choosing: { kind: 'create', diagram: 'd1', at: { x: 1, y: 1 }, index: 0 } })
    const next = step(open, { type: 'startDiagram' })
    expect(next.creating).toEqual(EMPTY_FORM)
    expect(next.notation).toBeNull()
    expect(next.choosing).toBeNull()
  })

  it('a field of the form changes without writing anything', () => {
    const next = step(context({ creating: EMPTY_FORM }), { type: 'editDiagramForm', patch: { title: 'Fluxo de cadastro' } }, { type: 'editDiagramForm', patch: { template: 'fluxo' } })
    expect(next.creating).toEqual({ title: 'Fluxo de cadastro', purpose: '', template: 'fluxo' })
    expect(next.queue).toEqual([])
  })

  it('"Criar diagrama" queues the creation with the form and the placed frame, and closes the form', () => {
    const start = context({ creating: { title: 'Fluxo de cadastro', purpose: 'Conta ativa', template: 'fluxo' } })
    const next = step(start, { type: 'createDiagram' })
    expect(next.creating).toBeNull()
    expect(next.queue).toEqual([{
      op: 'newDiagram', board: 'b', title: 'Fluxo de cadastro', purpose: 'Conta ativa', template: 'fluxo', x: 80, y: 75,
    }])
  })

  it('places the new frame clear of the frames already on the board', () => {
    const start = context({ creating: EMPTY_FORM, diagrams: [frame('d1', 0, 0)] })
    const [write] = step(start, { type: 'createDiagram' }).queue
    expect(write).toMatchObject({ op: 'newDiagram', template: 'arquitetura', x: 80, y: 682 })
  })

  it('a frame placed out of sight brings the view to it', () => {
    // The centre is taken by a note; the frame goes below it, out of the 500 px high view, so the view moves.
    const start = context({ creating: EMPTY_FORM, notes: { n1: note('n1', 300, 300) }, viewport: { w: 1000, h: 500 } })
    const next = step(start, { type: 'createDiagram' })
    const [write] = next.queue
    expect(write).toMatchObject({ op: 'newDiagram', x: 80, y: 396 })
    // The frame's middle, (80 + 420, 396 + 325), is now at the middle of the 1000 × 500 view.
    expect(next.camera.x).toBeCloseTo(500 - 500)
    expect(next.camera.y).toBeCloseTo(250 - 721)
    expect(next.camera.zoom).toBe(1)
  })

  it('"Criar diagrama" with the menu open places the frame clear of the menu', () => {
    const start = context({ creating: EMPTY_FORM, viewport: { w: 1280, h: 800 } })
    const next = step(start, { type: 'createDiagram', covered: 312 })
    expect(next.queue).toEqual([expect.objectContaining({ op: 'newDiagram', x: 376, y: 75 })])
    expect(next.camera).toEqual({ x: 0, y: 0, zoom: 1 })
  })

  it('a frame wider than what the menu leaves brings the view to it, centred on that part', () => {
    // The menu hides 600 of the 1200 px: the 840 px frame starts under it, so the view moves.
    const start = context({ creating: EMPTY_FORM, viewport: { w: 1200, h: 800 } })
    const next = step(start, { type: 'createDiagram', covered: 600 })
    const [write] = next.queue
    expect(write).toMatchObject({ op: 'newDiagram' })
    // The frame's middle lands at the middle of what shows, (600 + 1200) / 2 = 900.
    const { x } = write as { x: number }
    expect(next.camera.x + (x + 420) * next.camera.zoom).toBeCloseTo(900)
  })

  it('a frame placed in sight leaves the view where it is', () => {
    const next = step(context({ creating: EMPTY_FORM }), { type: 'createDiagram' })
    expect(next.camera).toEqual({ x: 0, y: 0, zoom: 1 })
  })

  it('creating with no form open does nothing', () => {
    expect(createFrame(context())).toEqual({})
    expect(step(context(), { type: 'createDiagram' }).queue).toEqual([])
  })

  it('Cancelar and Esc close the form and write nothing', () => {
    const open = context({ creating: EMPTY_FORM })
    expect(step(open, { type: 'cancelDiagram' }).creating).toBeNull()
    expect(step(open, { type: 'escape' }).creating).toBeNull()
    expect(step(open, { type: 'escape' }).queue).toEqual([])
    expect(cancelForm(context())).toEqual({})
  })

  it('while the form is open, the board takes only what the form and the view need', () => {
    const open = context({ creating: EMPTY_FORM, notes: { n1: note('n1', 0, 0) }, selected: { kind: 'note', id: 'n1' } })
    const pressed = step(open, { type: 'pressEmpty', at: { x: 5, y: 5 }, button: 0 }, { type: 'remove' }, { type: 'doubleEmpty', at: { x: 5, y: 5 } })
    expect(pressed.creating).toEqual(EMPTY_FORM)
    expect(pressed.gesture).toBeNull()
    expect(pressed.draft).toBeNull()
    expect(pressed.queue).toEqual([])
    expect(step(open, { type: 'zoom', by: 1.25 }).camera.zoom).toBeCloseTo(1.25)
  })

  it('editForm and startDiagram keep to the form', () => {
    expect(editForm(context(), { title: 'x' })).toEqual({})
    expect(startDiagram(context({ creating: EMPTY_FORM })).creating).toEqual(EMPTY_FORM)
  })
})
