import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { beforeAll, describe, expect, it } from 'vitest'
import { readConnections, readNodes, type BoardDoc } from '../board/model'
import { isOrderKey } from '../board/fractional'
import { BoardReplicas } from '../board/replicas'
import { generateBoard, loadGeneratedBoard } from './generateBoard'

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))

const emptyBoard = () =>
  new BoardReplicas({ id: 'board', doc: A.from<BoardDoc>({ meta: {}, nodes: {}, connections: {} }), contents: new Map() })

describe('generateBoard', () => {
  it('makes the requested counts with default 500 nodes and 300 connections', () => {
    const board = generateBoard()
    expect(board.nodes).toHaveLength(500)
    expect(board.connections).toHaveLength(300)
  })

  it('is repeatable for one seed and differs between seeds', () => {
    expect(generateBoard(50, 20, 7)).toEqual(generateBoard(50, 20, 7))
    expect(generateBoard(50, 20, 7)).not.toEqual(generateBoard(50, 20, 8))
  })

  it('never links a node to itself or links the same pair twice', () => {
    const { connections } = generateBoard(30, 200)
    const pairs = new Set(connections.map(({ from, to }) => [Math.min(from, to), Math.max(from, to)].join(':')))
    expect(connections.every(({ from, to }) => from !== to)).toBe(true)
    expect(pairs.size).toBe(connections.length)
  })

  it('makes both kinds of node and keeps every index in range', () => {
    const board = generateBoard(40, 10)
    expect(new Set(board.nodes.map((node) => node.kind))).toEqual(new Set(['doc', 'postit']))
    expect(board.connections.every(({ from, to }) => from < 40 && to < 40)).toBe(true)
  })

  it('rejects counts the nodes cannot hold', () => {
    expect(() => generateBoard(3, 4)).toThrow(RangeError)
    expect(() => generateBoard(-1, 0)).toThrow(RangeError)
    expect(() => generateBoard(10.5, 0)).toThrow(RangeError)
  })
})

describe('loadGeneratedBoard', () => {
  it('writes the plan through the app commands: UUIDv7 ids and valid order keys', () => {
    const replicas = emptyBoard()
    const plan = generateBoard(25, 12)
    const added = loadGeneratedBoard(replicas, plan)
    const { doc } = replicas.snapshot()

    expect(added.nodes).toHaveLength(25)
    expect(added.connections).toHaveLength(12)
    expect(readNodes(doc)).toHaveLength(25)
    expect(readConnections(doc, readNodes(doc))).toHaveLength(12)
    for (const id of [...added.nodes, ...added.connections]) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/)
    expect(readNodes(doc).every((node) => isOrderKey(node.z))).toBe(true)
    expect(new Set(readNodes(doc).map((node) => node.z)).size).toBe(25)
  })

  it('returns only the ids it added when the board already had items', () => {
    const replicas = emptyBoard()
    replicas.createNode('doc', 0, 0)
    replicas.createConnection(readNodes(replicas.snapshot().doc)[0].id, readNodes(replicas.snapshot().doc)[0].id)
    const added = loadGeneratedBoard(replicas, generateBoard(5, 3))
    expect(added.nodes).toHaveLength(5)
    expect(added.connections).toHaveLength(3)
    expect(readNodes(replicas.snapshot().doc)).toHaveLength(6)
  })
})
