import type {
  Author, Board, Change, Diagram, DiagramPatch, Notation, NotationChange,
} from '@morgan/protocol'

import { MorganError } from '../client'
import { checkPosition } from '../rules'
import type { Store, Stored, Tx } from '../store'
import { FRAME_H, FRAME_W } from './frame'
import { type StoredDiagram, liveDiagram, liveLines, liveMembers } from './lookup'
import { leave } from './members'
import {
  checkRoom, diagramPurpose, diagramTitle, edgeType, nextColor, nodeType, notationFrom, typeName,
} from './notation'

type NodeChange = Extract<NotationChange, { op: 'addNodeType' | 'updateNodeType' | 'removeNodeType' }>
type EdgeChange = Extract<NotationChange, { op: 'addEdgeType' | 'updateEdgeType' | 'removeEdgeType' }>

/** A new diagram on a whiteboard, with the notation of a template. */
export function createDiagram(
  store: Store,
  author: Author,
  args: { board: string; title: string; purpose: string; template: string; x: number; y: number },
): { value: Diagram; change: Change } {
  const board = store.live('board', args.board, 'O quadro') as Board & Stored
  if (board.layout !== 'whiteboard') {
    throw new MorganError('invalid', 'Diagramas ficam num quadro de notas livres, não num taskboard')
  }
  const id = crypto.randomUUID()
  const tx = store.begin(author)
  tx.create({ kind: 'diagram', id, board: args.board }, {
    id,
    address: `morgan://diagram/${id}`,
    boardId: args.board,
    title: diagramTitle(args.title),
    purpose: diagramPurpose(args.purpose),
    x: checkPosition(args.x),
    y: checkPosition(args.y),
    w: FRAME_W,
    h: FRAME_H,
    revision: 0,
    notation: notationFrom(args.template),
    changed: {},
    createdAt: store.now(),
    archivedAt: null,
  })
  return writtenDiagram(store, tx, id)
}

/** Renames or moves a diagram. Its members move with it, since they sit relative to the frame. */
export function updateDiagram(store: Store, author: Author, args: { diagram: string; patch: DiagramPatch }) {
  const old = liveDiagram(store, args.diagram)
  const { patch } = args
  const tx = store.begin(author)
  tx.update<StoredDiagram>({ kind: 'diagram', id: old.id, board: old.boardId }, {
    title: patch.title == null ? undefined : diagramTitle(patch.title),
    purpose: patch.purpose == null ? undefined : diagramPurpose(patch.purpose),
    x: patch.x == null ? undefined : checkPosition(patch.x),
    y: patch.y == null ? undefined : checkPosition(patch.y),
  })
  return writtenDiagram(store, tx, old.id)
}

/** The person changes a type of a diagram's notation; an agent does not create or change types. */
export function editNotation(store: Store, author: Author, args: { diagram: string; change: NotationChange }) {
  if (author.kind === 'agent') throw new MorganError('invalid', 'Só a pessoa muda os tipos de um diagrama')
  const old = liveDiagram(store, args.diagram)
  const notation = editedNotation(store, old, args.change)
  const tx = store.begin(author)
  tx.update<StoredDiagram>({ kind: 'diagram', id: old.id, board: old.boardId }, { notation })
  return writtenDiagram(store, tx, old.id)
}

/** Archives a diagram: its members become loose notes where they stand, its connections common lines. */
export function archiveDiagram(store: Store, author: Author, id: string): { change: Change } {
  const diagram = liveDiagram(store, id)
  const tx = store.begin(author)
  for (const member of liveMembers(store, diagram)) leave({ store, tx }, member, diagram)
  tx.update<StoredDiagram>({ kind: 'diagram', id, board: diagram.boardId }, { archivedAt: store.now() })
  return { change: tx.commit() }
}

function editedNotation(store: Store, diagram: StoredDiagram, change: NotationChange): Notation {
  const notation: Notation = structuredClone(diagram.notation)
  const usage = usageOf(store, diagram, change)
  if (change.op === 'addNodeType' || change.op === 'updateNodeType' || change.op === 'removeNodeType') {
    editNodeTypes(notation, change, usage)
  } else {
    editEdgeTypes(notation, change, usage)
  }
  return notation
}

/** How many members (for a node type) or connections (for a connection type) use the type a change removes. */
function usageOf(store: Store, diagram: StoredDiagram, change: NotationChange): number {
  if (change.op === 'removeNodeType') {
    return liveMembers(store, diagram).filter((note) => note.nodeType === change.node_type).length
  }
  if (change.op === 'removeEdgeType') {
    return liveLines(store, diagram.boardId)
      .filter((line) => line.edge === 'typed' && line.diagram === diagram.id && line.edgeType === change.edge_type).length
  }
  return 0
}

function editNodeTypes(notation: Notation, change: NodeChange, usage: number): void {
  if (change.op === 'addNodeType') {
    checkRoom(notation.nodeTypes.length)
    const color = change.color ?? nextColor(notation.nodeTypes.length)
    notation.nodeTypes.push(nodeType(typeName(change.name), color, change.description.trim()))
    return
  }
  const found = findType(notation.nodeTypes, change.node_type)
  if (change.op === 'updateNodeType') {
    if (change.name != null) found.name = typeName(change.name)
    if (change.color != null) found.color = change.color
    if (change.description != null) found.description = change.description.trim()
    return
  }
  refuseInUse(found.name, usage, 'membros')
  notation.nodeTypes = notation.nodeTypes.filter((known) => known.id !== change.node_type)
}

function editEdgeTypes(notation: Notation, change: EdgeChange, usage: number): void {
  if (change.op === 'addEdgeType') {
    checkRoom(notation.edgeTypes.length)
    notation.edgeTypes.push(edgeType(typeName(change.name), change.arrow, change.description.trim()))
    return
  }
  const found = findType(notation.edgeTypes, change.edge_type)
  if (change.op === 'updateEdgeType') {
    if (change.name != null) found.name = typeName(change.name)
    if (change.arrow != null) found.arrow = change.arrow
    if (change.description != null) found.description = change.description.trim()
    return
  }
  refuseInUse(found.name, usage, 'conexões')
  notation.edgeTypes = notation.edgeTypes.filter((known) => known.id !== change.edge_type)
}

function findType<T extends { id: string }>(types: T[], id: string): T {
  const found = types.find((known) => known.id === id)
  if (found == null) throw new MorganError('not_found', `O tipo ${id} não existe`)
  return found
}

function refuseInUse(name: string, count: number, what: string): void {
  if (count > 0) {
    throw new MorganError('invalid', `O tipo ${name} está em uso por ${count} ${what}; tire-os antes de excluir o tipo`)
  }
}

/** The diagram as the store holds it after the change, with the change that wrote it. */
function writtenDiagram(store: Store, tx: Tx, id: string): { value: Diagram; change: Change } {
  const change = tx.commit()
  return { value: store.get('diagram', id) as Diagram, change }
}
