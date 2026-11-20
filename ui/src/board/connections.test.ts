import { createActor } from 'xstate'
import { expect, test } from 'vitest'
import { connectionGeometry, connectionsMachine, nodesBounds } from './connections'
import { readConnections, readNodes, scalar, type BoardDoc } from './model'

test('connects different endpoints and drops transient state', () => {
  const actor = createActor(connectionsMachine).start()
  const created: unknown[] = []
  actor.on('createConnection', (connection) => created.push(connection))
  actor.send({ type: 'START', id: 'from', point: { x: 10, y: 5 } })
  actor.send({ type: 'MOVE', point: { x: 40, y: 25 } })
  expect(actor.getSnapshot().context.draft).toEqual({ from: 'from', point: { x: 40, y: 25 } })
  actor.send({ type: 'DROP', id: 'to' })
  expect(actor.getSnapshot().context.draft).toBeNull()
  expect(created).toEqual([{ type: 'createConnection', from: 'from', to: 'to' }])
})

test('cancels self, empty, and canceled connection drops', () => {
  const actor = createActor(connectionsMachine).start()
  const created: unknown[] = []
  actor.on('createConnection', (connection) => created.push(connection))
  for (const id of ['from', null]) {
    actor.send({ type: 'START', id: 'from', point: { x: 0, y: 0 } })
    actor.send({ type: 'DROP', id })
    expect(actor.getSnapshot().matches('idle')).toBe(true)
  }
  actor.send({ type: 'START', id: 'from', point: { x: 0, y: 0 } })
  actor.send({ type: 'CANCEL' })
  actor.send({ type: 'DROP', id: 'to' })
  expect(created).toEqual([])
})

test('keeps the label centered between rectangle boundaries after a resize and move', () => {
  expect(connectionGeometry({ x: 0, y: 0, w: 20, h: 10 }, { x: 80, y: 0, w: 20, h: 10 })).toEqual({
    start: { x: 20, y: 5 }, end: { x: 80, y: 5 }, middle: { x: 50, y: 5 },
  })
  expect(connectionGeometry({ x: 0, y: 0, w: 50, h: 10 }, { x: 120, y: 0, w: 20, h: 10 })).toEqual({
    start: { x: 50, y: 5 }, end: { x: 120, y: 5 }, middle: { x: 85, y: 5 },
  })
})

test('reads MCP scalar labels and skips edges whose endpoints are absent', () => {
  const node = { kind: scalar('doc'), content_id: scalar('content'), x: 0, y: 0, w: 10, h: 10, z: scalar('a0'), mode: scalar('minimized') }
  const doc: BoardDoc = {
    meta: {}, nodes: { a: node, b: node },
    connections: {
      valid: { from_node: scalar('a'), to_node: scalar('b'), label: scalar('uses') },
      missing: { from_node: scalar('a'), to_node: scalar('c') },
    },
  }
  expect(readConnections(doc, readNodes(doc))).toEqual([{ id: 'valid', from: 'a', to: 'b', label: 'uses' }])
})

test('nodesBounds always includes the origin and every node', () => {
  expect(nodesBounds([])).toEqual({ left: 0, top: 0, width: 1, height: 1 })
  expect(nodesBounds([{ x: -50, y: 20, w: 100, h: 40 }, { x: 300, y: 10, w: 80, h: 200 }])).toEqual({
    left: -50, top: 0, width: 430, height: 210,
  })
})
