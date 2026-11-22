import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createNode } from '../board/boardEdits'
import { isOrderKey } from '../board/fractional'
import type { OpenBoard } from '../board/openBoard'
import { testBoard } from '../test/openBoard'
import { generateBoard, loadGeneratedBoard } from './generateBoard'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined), isTauri: () => true }))

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))

const emptyBoard = () => testBoard({ title: 'Summer sale launch' })
const nodesOf = (board: OpenBoard) => board.view.getSnapshot().nodes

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
    const board = emptyBoard()
    const plan = generateBoard(25, 12)
    const added = loadGeneratedBoard(board, plan)

    expect(added.nodes).toHaveLength(25)
    expect(added.connections).toHaveLength(12)
    expect(nodesOf(board)).toHaveLength(25)
    expect(board.view.getSnapshot().edges).toHaveLength(12)
    for (const id of [...added.nodes, ...added.connections]) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/)
    expect(nodesOf(board).every((node) => isOrderKey(node.z))).toBe(true)
    expect(new Set(nodesOf(board).map((node) => node.z)).size).toBe(25)
    // One batch for the nodes, one for the connections.
    board.scene.undo()
    expect(board.view.getSnapshot().edges).toHaveLength(0)
    expect(nodesOf(board)).toHaveLength(25)
  })

  it('returns only the ids it added when the board already had items', () => {
    const board = emptyBoard()
    createNode(board, 'doc', { x: 0, y: 0 })
    const added = loadGeneratedBoard(board, generateBoard(5, 3))
    expect(added.nodes).toHaveLength(5)
    expect(added.connections).toHaveLength(3)
    expect(nodesOf(board)).toHaveLength(6)
  })
})
