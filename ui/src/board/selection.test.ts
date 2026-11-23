import { createActor } from 'xstate'
import { describe, expect, it, test } from 'vitest'
import { selectionMachine } from './selection'

function start() {
  const actor = createActor(selectionMachine).start()
  const moves: unknown[] = []
  actor.on('moveNodes', (event) => moves.push(event))
  actor.on('nudgeNodes', (event) => moves.push(event))
  return { actor, moves }
}

type Actor = ReturnType<typeof start>['actor']
const ids = (actor: Actor) => actor.getSnapshot().context.ids
const point = (x: number, y: number, scale = 1) => ({
  screen: { x, y },
  world: { x: x / scale, y: y / scale },
})

function clickNode(actor: Actor, id: string, shift = false) {
  actor.send({ type: 'PRESS_NODE', point: point(0, 0), id, shift })
  actor.send({ type: 'RELEASE', point: point(0, 0) })
}

describe('selection machine', () => {
  it('selects, toggles, and selects a single node again on plain click', () => {
    const { actor } = start()
    clickNode(actor, 'a')
    clickNode(actor, 'b', true)
    expect(ids(actor)).toEqual(['a', 'b'])
    clickNode(actor, 'a', true)
    expect(ids(actor)).toEqual(['b'])
    clickNode(actor, 'a', true)
    clickNode(actor, 'a')
    expect(ids(actor)).toEqual(['a'])
  })

  it('clears on a blank click; a blank drag that touches nothing selects nothing', () => {
    const { actor } = start()
    clickNode(actor, 'a')
    actor.send({ type: 'PRESS_CANVAS', point: point(0, 0), nodes: [] })
    actor.send({ type: 'RELEASE', point: point(0, 0) })
    expect(ids(actor)).toEqual([])
    clickNode(actor, 'a')
    actor.send({ type: 'PRESS_CANVAS', point: point(0, 0), nodes: [] })
    actor.send({ type: 'MOVE', point: point(20, 0) })
    actor.send({ type: 'RELEASE', point: point(20, 0) })
    expect(ids(actor)).toEqual([])
  })

  it('adds a Shift-marquee to the selection, and selects everything on SELECT', () => {
    const { actor } = start()
    clickNode(actor, 'a')
    actor.send({ type: 'PRESS_CANVAS', point: point(0, 0), nodes: [{ id: 'b', x: 5, y: 5, w: 3, h: 3 }], shift: true })
    actor.send({ type: 'MOVE', point: point(10, 10) })
    expect(actor.getSnapshot().context.marquee?.ids).toEqual(['a', 'b'])
    actor.send({ type: 'RELEASE', point: point(10, 10) })
    expect(ids(actor)).toEqual(['a', 'b'])
    actor.send({ type: 'SELECT', ids: ['a', 'b', 'c'] })
    expect(ids(actor)).toEqual(['a', 'b', 'c'])
  })

  it('marquee-selects all touched nodes, including an edge hit, at the current scale', () => {
    const { actor, moves } = start()
    actor.send({
      type: 'PRESS_CANVAS',
      point: point(24, 24, 2),
      nodes: [
        { id: 'edge', x: 12, y: 10, w: 2, h: 2 },
        { id: 'inside', x: 5, y: 5, w: 3, h: 3 },
        { id: 'outside', x: -4, y: -4, w: 1, h: 1 },
      ],
    })
    actor.send({ type: 'MOVE', point: point(4, 4, 2) })
    expect(actor.getSnapshot().context.marquee).toEqual({
      bounds: { x: 2, y: 2, w: 10, h: 10 },
      ids: ['edge', 'inside'],
    })
    actor.send({ type: 'RELEASE', point: point(4, 4, 2) })
    expect(ids(actor)).toEqual(['edge', 'inside'])
    expect(actor.getSnapshot().context.marquee).toBeNull()
    expect(moves).toEqual([])
  })

  it('keeps the selected group, previews world offsets, and emits one move on release', () => {
    const { actor, moves } = start()
    clickNode(actor, 'a')
    clickNode(actor, 'b', true)
    const selected = ids(actor)
    actor.send({ type: 'PRESS_NODE', point: point(20, 20, 2), id: 'a', shift: false })
    actor.send({ type: 'MOVE', point: point(21, 20, 2) })
    expect(actor.getSnapshot().matches('nodePressed')).toBe(true)
    actor.send({ type: 'MOVE', point: point(30, 24, 2) })
    expect(actor.getSnapshot().context.offset).toEqual({ x: 5, y: 2 })
    actor.send({ type: 'MOVE', point: point(36, 28, 2) })
    expect(ids(actor)).toBe(selected)
    expect(moves).toEqual([])
    actor.send({ type: 'RELEASE', point: point(40, 30, 2) })
    expect(moves).toEqual([{ type: 'moveNodes', ids: ['a', 'b'], delta: { x: 10, y: 5 } }])
    expect(actor.getSnapshot().context.offset).toEqual({ x: 0, y: 0 })
  })

  it('uses release coordinates even if the pointer moves before a move event', () => {
    const { actor, moves } = start()
    actor.send({ type: 'PRESS_NODE', point: point(0, 0), id: 'a', shift: false })
    actor.send({ type: 'RELEASE', point: point(8, 3) })
    expect(ids(actor)).toEqual(['a'])
    expect(moves).toEqual([{ type: 'moveNodes', ids: ['a'], delta: { x: 8, y: 3 } }])
  })

  it('cancels the preview without committing and never nudges the active editor', () => {
    const { actor, moves } = start()
    actor.send({ type: 'NODE_CREATED', id: 'a', kind: 'postit' })
    expect(actor.getSnapshot().context.editingId).toBe('a')
    actor.send({ type: 'NUDGE', delta: { x: 1, y: 0 } })
    expect(moves).toEqual([])
    actor.send({ type: 'FINISH_EDIT' })
    actor.send({ type: 'NUDGE', delta: { x: 0, y: -10 } })
    actor.send({ type: 'PRESS_NODE', point: point(0, 0), id: 'a', shift: false })
    actor.send({ type: 'MOVE', point: point(15, 15) })
    actor.send({ type: 'CANCEL' })
    actor.send({ type: 'RELEASE', point: point(20, 20) })
    expect(moves).toEqual([{ type: 'nudgeNodes', ids: ['a'], delta: { x: 0, y: -10 } }])
    expect(ids(actor)).toEqual(['a'])
    expect(actor.getSnapshot().context.offset).toEqual({ x: 0, y: 0 })
  })
})

test('starts editing when a post-it is placed or chosen and keeps selection on exit', () => {
  const selection = createActor(selectionMachine).start()
  selection.send({ type: 'NODE_CREATED', id: 'new', kind: 'postit' })
  expect(selection.getSnapshot().context).toMatchObject({ ids: ['new'], editingId: 'new' })
  selection.send({ type: 'FINISH_EDIT' })
  expect(selection.getSnapshot().context).toMatchObject({ ids: ['new'], editingId: null })
  selection.send({ type: 'EDIT_POSTIT', id: 'existing' })
  expect(selection.getSnapshot().context).toMatchObject({ ids: ['existing'], editingId: 'existing' })
})

test('previews resize in world units, clamps at the minimum, and commits once on release', () => {
  const { actor, moves } = start()
  const resizes: unknown[] = []
  actor.on('resizeNodes', (event) => resizes.push(event))
  actor.send({
    type: 'PRESS_RESIZE',
    nodes: [{ id: 'doc', kind: 'doc', mode: 'minimized', x: 0, y: 0, w: 290, h: 230 }],
    handle: 'se',
    point: point(400, 400, 2),
  })
  actor.send({ type: 'MOVE', point: point(460, 440, 2) })
  expect(actor.getSnapshot().context.resizePreview).toEqual([{ id: 'doc', x: 0, y: 0, w: 320, h: 250 }])
  actor.send({ type: 'MOVE', point: point(0, 0, 2) })
  expect(actor.getSnapshot().context.resizePreview).toEqual([{ id: 'doc', x: 0, y: 0, w: 160, h: 100 }])
  expect(resizes).toEqual([])
  actor.send({ type: 'RELEASE', point: point(380, 340, 2) })
  expect(resizes).toEqual([{ type: 'resizeNodes', items: [{ id: 'doc', mode: 'minimized', box: { x: 0, y: 0, w: 280, h: 200 } }] }])
  expect(moves).toEqual([])
  expect(ids(actor)).toEqual(['doc'])
  expect(actor.getSnapshot().context.resizePreview).toBeNull()
})

test('resizes several items together from a handle of their box (#158)', () => {
  const { actor } = start()
  const resizes: unknown[] = []
  actor.on('resizeNodes', (event) => resizes.push(...event.items))
  const nodes = [
    { id: 'note', kind: 'postit', mode: 'minimized', x: 0, y: 0, w: 180, h: 150 },
    { id: 'orb', kind: 'session', mode: 'minimized', x: 200, y: 0, w: 80, h: 100 },
  ] as const
  actor.send({ type: 'SELECT', ids: ['orb', 'note'] })
  actor.send({ type: 'PRESS_RESIZE', nodes, handle: 'e', point: point(280, 50) })
  expect(ids(actor)).toEqual(['orb', 'note'])
  actor.send({ type: 'MOVE', point: point(560, 50) })
  expect(actor.getSnapshot().context.resizePreview).toEqual([
    { id: 'note', x: 0, y: 0, w: 360, h: 150 },
    { id: 'orb', x: 440, y: 0, w: 80, h: 100 },
  ])
  actor.send({ type: 'RELEASE', point: point(560, 50) })
  expect(resizes).toEqual([
    { id: 'note', mode: 'minimized', box: { x: 0, y: 0, w: 360, h: 150 } },
    { id: 'orb', mode: 'minimized', box: { x: 440, y: 0, w: 80, h: 100 } },
  ])
})

test('cancels a resize without persisting and leaves a stationary grip press unchanged', () => {
  const { actor } = start()
  const resizes: unknown[] = []
  actor.on('resizeNodes', (event) => resizes.push(event))
  const press = {
    type: 'PRESS_RESIZE', point: point(0, 0),
    nodes: [{ id: 'note', kind: 'postit', mode: 'expanded', x: 0, y: 0, w: 360, h: 300 }],
    handle: 'se',
  } as const
  actor.send(press)
  actor.send({ type: 'MOVE', point: point(-500, -400) })
  expect(actor.getSnapshot().context.resizePreview).toEqual([{ id: 'note', x: 0, y: 0, w: 100, h: 80 }])
  actor.send({ type: 'CANCEL' })
  expect(actor.getSnapshot().context.resizePreview).toBeNull()
  actor.send(press)
  actor.send({ type: 'RELEASE', point: press.point })
  expect(resizes).toEqual([])
})

test('resizes from the top-left handle, with Shift for the ratio and Alt from the centre', () => {
  const { actor } = start()
  const resizes: unknown[] = []
  actor.on('resizeNodes', (event) => resizes.push(event))
  const node = { id: 'doc', kind: 'doc', mode: 'minimized', x: 100, y: 100, w: 290, h: 230 } as const
  actor.send({ type: 'PRESS_RESIZE', nodes: [node], handle: 'nw', point: point(100, 100) })
  actor.send({ type: 'MOVE', point: point(90, 70) })
  expect(actor.getSnapshot().context.resizePreview).toEqual([{ id: 'doc', x: 90, y: 70, w: 300, h: 260 }])
  actor.send({ type: 'MOVE', point: point(90, 100), keys: { shift: false, alt: true } })
  expect(actor.getSnapshot().context.resizePreview).toEqual([{ id: 'doc', x: 90, y: 100, w: 310, h: 230 }])
  actor.send({ type: 'RELEASE', point: point(-190, 100), keys: { shift: true, alt: false } })
  expect(resizes).toEqual([{ type: 'resizeNodes', items: [{ id: 'doc', mode: 'minimized', box: { x: -190, y: -130, w: 580, h: 460 } }] }])
})
