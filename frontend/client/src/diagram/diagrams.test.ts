import type { Board, Change, Command, Diagram, Line, Note, Written } from '@morgan/protocol'
import { describe, expect, it } from 'vitest'

import { MorganError } from '../client'
import { type MemoryClient, createMemoryClient } from '../memory'

interface Setup {
  client: MemoryClient
  board: Board
  diagram: Diagram
  /** The node type id of the architecture template, by name. */
  type: (name: string) => string
  /** The connection type id of the architecture template, by name. */
  verb: (name: string) => string
}

async function call<T>(client: MemoryClient, command: Command): Promise<T> {
  return (await client.request(command)) as T
}

async function setup(): Promise<Setup> {
  const client = createMemoryClient()
  const { value: board } = await call<Written<Board>>(client, {
    cmd: 'createBoard', args: { title: 'Fluxo de devoluções e trocas', layout: 'whiteboard' },
  })
  const { value: diagram } = await call<Written<Diagram>>(client, {
    cmd: 'createDiagram',
    args: { board: board.id, title: 'Arquitetura de devoluções', purpose: 'Como um pedido vira reembolso', template: 'arquitetura', x: 320, y: 110 },
  })
  const nodes = diagram.notation.nodeTypes
  const edges = diagram.notation.edgeTypes
  return {
    client,
    board,
    diagram,
    type: (name) => nodes.find((node) => node.name === name)?.id ?? '',
    verb: (name) => edges.find((edge) => edge.name === name)?.id ?? '',
  }
}

async function member(s: Setup, nodeType: string, text: string, x: number, y: number): Promise<Note> {
  const { value } = await call<Written<Note>>(s.client, {
    cmd: 'createMember', args: { diagram: s.diagram.id, member: { nodeType, text, x, y } },
  })
  return value
}

async function diagramNow(s: Setup): Promise<Diagram> {
  return call<Diagram>(s.client, { cmd: 'read', args: { uri: s.diagram.address } })
}

async function typed(s: Setup, from: string, to: string, edgeType: string): Promise<Written<Line>> {
  return call<Written<Line>>(s.client, {
    cmd: 'createEdge', args: { diagram: s.diagram.id, from, to, edge_type: edgeType, arrow: null, label: null },
  })
}

async function rejection(promise: Promise<unknown>): Promise<MorganError> {
  try {
    await promise
  } catch (error) {
    return MorganError.from(error)
  }
  throw new Error('expected a refusal')
}

describe('diagrams in the in-memory client', () => {
  it('T2: a batch read at an old revision is refused and changes nothing', async () => {
    const s = await setup()
    await member(s, s.type('person'), 'Cliente', 40, 40)
    const read = await diagramNow(s)
    await call<Written<Diagram>>(s.client, { cmd: 'updateDiagram', args: { diagram: s.diagram.id, patch: { purpose: 'Outro propósito' } } })
    const error = await rejection(s.client.asAgent('Claude Code', {
      cmd: 'diagramApply',
      args: { diagram: s.diagram.id, revision: read.revision, batch: [{ op: 'member_add', tipo: 't1', texto: 'Atrasado' }] },
    }))
    expect(error.message).toContain('REVISAO_DESATUALIZADA')
    expect((await diagramNow(s)).revision).toBe(read.revision + 1)
  })

  it('T4: undo brings back a member that left and its typed connections', async () => {
    const s = await setup()
    const cliente = await member(s, s.type('person'), 'Cliente', 40, 40)
    const api = await member(s, s.type('service'), 'API', 300, 40)
    const { value: edge } = await typed(s, cliente.id, api.id, s.verb('uses'))
    const { change } = await call<Written<Note>>(s.client, { cmd: 'leaveDiagram', args: { note: cliente.id } })
    expect(edge.edge).toBe('typed')
    await call(s.client, { cmd: 'undo', args: { change: change.id } })
    const restored = await call<Note>(s.client, { cmd: 'read', args: { uri: `morgan://note/${cliente.id}` } })
    expect(restored.diagram).toBe(s.diagram.id)
    const line = await call<Line>(s.client, { cmd: 'read', args: { uri: `morgan://line/${edge.id}` } })
    expect(line.edge).toBe('typed')
  })

  it('T5: archiving the diagram gives its members back as loose notes and its connections as common lines', async () => {
    const s = await setup()
    const cliente = await member(s, s.type('person'), 'Cliente', 40, 40)
    const api = await member(s, s.type('service'), 'API', 300, 40)
    const { value: edge } = await typed(s, cliente.id, api.id, s.verb('calls'))
    await call(s.client, { cmd: 'archive', args: { uri: s.diagram.address } })
    const after = await call<Note>(s.client, { cmd: 'read', args: { uri: `morgan://note/${cliente.id}` } })
    expect(after.diagram).toBeNull()
    expect(after.nodeType).toBeNull()
    const line = await call<Line>(s.client, { cmd: 'read', args: { uri: `morgan://line/${edge.id}` } })
    expect(line.edge).toBe('common')
    expect(line.edgeType).toBeNull()
  })

  it('T6: a type in use is not removed, and the refusal counts its members', async () => {
    const s = await setup()
    await member(s, s.type('service'), 'API', 40, 40)
    const error = await rejection(s.client.request({
      cmd: 'editNotation',
      args: { diagram: s.diagram.id, change: { op: 'removeNodeType', node_type: s.type('service') } },
    }))
    expect(error.message).toContain('used by 1 members')
    expect((await diagramNow(s)).notation.nodeTypes).toHaveLength(5)
  })

  it('T7: a plain line between a member and a loose note is an annotation, not a typed connection', async () => {
    const s = await setup()
    const cliente = await member(s, s.type('person'), 'Cliente', 40, 40)
    const { value: loose } = await call<Written<Note>>(s.client, {
      cmd: 'createNote', args: { board: s.board.id, note: { text: 'Nota solta', color: 'yellow', x: 700, y: 400 } },
    })
    const { value: line } = await call<Written<Line>>(s.client, {
      cmd: 'createLine', args: { board: s.board.id, from: cliente.id, to: loose.id },
    })
    expect(line.edge).toBe('annotation')
    expect(line.edgeType).toBeNull()
  })

  it('T8: an agent cannot create a type of notation', async () => {
    const s = await setup()
    const error = await rejection(s.client.asAgent('Claude Code', {
      cmd: 'editNotation',
      args: { diagram: s.diagram.id, change: { op: 'addNodeType', name: 'queue', description: '' } },
    }))
    expect(error.code).toBe('invalid')
  })

  it('T9: renaming a type keeps its id, and only that diagram changes', async () => {
    const s = await setup()
    const other = await call<Written<Diagram>>(s.client, {
      cmd: 'createDiagram',
      args: { board: s.board.id, title: 'Outro', purpose: '', template: 'arquitetura', x: 0, y: 0 },
    })
    const id = s.type('service')
    await call(s.client, {
      cmd: 'editNotation',
      args: { diagram: s.diagram.id, change: { op: 'updateNodeType', node_type: id, name: 'microsserviço' } },
    })
    const renamed = await diagramNow(s)
    expect(renamed.notation.nodeTypes.find((node) => node.id === id)?.name).toBe('microsserviço')
    // The other diagram has its own copy of the notation, with its own ids, and keeps its names.
    const untouched = await call<Diagram>(s.client, { cmd: 'read', args: { uri: other.value.address } })
    expect(untouched.notation.nodeTypes.map((node) => node.name)).toContain('service')
    expect(untouched.notation.nodeTypes.some((node) => node.id === id)).toBe(false)
  })

  it('T10: the same type between the same two members is refused in both directions', async () => {
    const s = await setup()
    const a = await member(s, s.type('person'), 'Cliente', 40, 40)
    const b = await member(s, s.type('service'), 'API', 300, 40)
    await typed(s, a.id, b.id, s.verb('uses'))
    const reverse = await rejection(typed(s, b.id, a.id, s.verb('uses')))
    expect(reverse.message).toContain('already a “uses” connection')
    await expect(typed(s, b.id, a.id, s.verb('calls'))).resolves.toBeDefined()
  })

  it('T12: the eighth type repeats the first colour and keeps its name', async () => {
    const s = await setup()
    for (const name of ['a', 'b', 'c']) {
      await call(s.client, { cmd: 'editNotation', args: { diagram: s.diagram.id, change: { op: 'addNodeType', name, description: '' } } })
    }
    const types = (await diagramNow(s)).notation.nodeTypes
    expect(types).toHaveLength(8)
    expect(types[7]?.color).toBe(types[0]?.color)
    expect(types[7]?.name).toBe('c')
  })

  it('T13: the 61st member is refused with a message', async () => {
    const s = await setup()
    for (let at = 0; at < 60; at++) await member(s, s.type('person'), `Pessoa ${at}`, 40, 40)
    const error = await rejection(s.client.request({
      cmd: 'createMember',
      args: { diagram: s.diagram.id, member: { nodeType: s.type('person'), text: 'Excedente', x: 40, y: 40 } },
    }))
    expect(error.message).toContain('60 members')
  })

  it('T15: a batch is one change, and undo takes all of it back', async () => {
    const s = await setup()
    await member(s, s.type('person'), 'Cliente', 40, 40)
    const read = await diagramNow(s)
    const { value, change } = await call<{ value: { revision: number; created: { ref: string | null; id: string }[] }; change: Change }>(
      s.client,
      {
        cmd: 'diagramApply',
        args: {
          diagram: s.diagram.id,
          revision: read.revision,
          batch: [
            { op: 'member_add', tipo: 't2', texto: 'API de devoluções', perto: 'n1', ref: 'api' },
            { op: 'edge_add', origem: 'n1', destino: 'api', tipo: 'c1' },
          ],
        },
      },
    )
    expect(value.created).toHaveLength(2)
    await call(s.client, { cmd: 'undo', args: { change: change.id } })
    const after = await diagramNow(s)
    expect(after.revision).toBeGreaterThan(read.revision)
    const board = await call<{ notes: Note[]; lines: Line[] }>(s.client, { cmd: 'read', args: { uri: s.board.address } })
    expect(board.notes.filter((note) => note.diagram === s.diagram.id)).toHaveLength(1)
    expect(board.lines).toHaveLength(0)
  })

  it('T15: an item edited after the batch is a conflict that Undo must confirm', async () => {
    const s = await setup()
    const read = await diagramNow(s)
    const { value, change } = await call<{ value: { created: { id: string; address: string }[] }; change: Change }>(s.client, {
      cmd: 'diagramApply',
      args: { diagram: s.diagram.id, revision: read.revision, batch: [{ op: 'member_add', tipo: 't1', texto: 'Gerente' }] },
    })
    const address = value.created[0]?.address ?? ''
    const id = address.replace('morgan://note/', '')
    await call(s.client, { cmd: 'updateNote', args: { note: id, patch: { text: 'Gerente comercial' } } })
    expect(await call<string[]>(s.client, { cmd: 'changeConflicts', args: { changes: [change.id] } })).toEqual([address])
  })

  it('revisions grow with each change; a member edited in place stays a member', async () => {
    const s = await setup()
    const before = (await diagramNow(s)).revision
    const cliente = await member(s, s.type('person'), 'Cliente', 40, 40)
    expect((await diagramNow(s)).revision).toBe(before + 1)
    await call(s.client, { cmd: 'updateNote', args: { note: cliente.id, patch: { x: 200, y: 60 } } })
    const moved = await call<Note>(s.client, { cmd: 'read', args: { uri: `morgan://note/${cliente.id}` } })
    expect(moved.diagram).toBe(s.diagram.id)
    expect((await diagramNow(s)).revision).toBe(before + 2)
  })

  it('refuses a label longer than forty characters', async () => {
    const s = await setup()
    const a = await member(s, s.type('person'), 'Cliente', 40, 40)
    const b = await member(s, s.type('service'), 'API', 300, 40)
    const error = await rejection(s.client.request({
      cmd: 'createEdge',
      args: { diagram: s.diagram.id, from: a.id, to: b.id, edge_type: s.verb('uses'), arrow: null, label: 'x'.repeat(41) },
    }))
    expect(error.message).toContain('40 characters')
  })

  it('the notation of a diagram is a copy: a new diagram has new ids', async () => {
    const s = await setup()
    const second = await call<Written<Diagram>>(s.client, {
      cmd: 'createDiagram',
      args: { board: s.board.id, title: 'Outro', purpose: '', template: 'arquitetura', x: 0, y: 0 },
    })
    expect(second.value.notation.nodeTypes[0]?.id).not.toBe(s.type('person'))
  })
})
