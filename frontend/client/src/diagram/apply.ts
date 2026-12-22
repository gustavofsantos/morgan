import type {
  Applied, Author, Change, DiagramOp, EdgePatch, EdgeType, NodeType,
} from '@morgan/protocol'

import { MorganError } from '../client'
import { checkText } from '../rules'
import type { Store } from '../store'
import { patchedEdge, typedLine } from './edges'
import {
  type StoredDiagram, type StoredLine, type StoredNote, type Writes, isMember, liveDiagram, liveLines, liveMembers,
  liveTyped, typedLines,
} from './lookup'
import { addMember, fitFrame, leave } from './members'

/** A diagram's short ids in one state: `n1…` for members, `e1…` for connections, `a1…` for annotations. */
export interface Index {
  members: StoredNote[]
  edges: StoredLine[]
  aliases: Map<string, string>
  stable: Map<string, string>
}

/** Applies a batch to a diagram read at `revision`: all of its operations, as one change, or none. */
export function diagramApply(
  store: Store,
  author: Author,
  args: { diagram: string; revision: number; batch: DiagramOp[] },
): { value: Applied; change: Change } {
  if (args.batch.length === 0) throw new MorganError('invalid', 'The batch has no operations')
  const frame = liveDiagram(store, args.diagram)
  const index = indexOf(store, frame)
  if (frame.revision !== args.revision) throw stale(frame, args.revision, index)
  const tx = store.begin(author)
  const batch = new Batch({ w: { store, tx }, frame, index, author })
  for (const op of args.batch) batch.op(op)
  fitFrame({ store, tx }, frame.id)
  const change = tx.commit()
  const after = liveDiagram(store, frame.id)
  const next = indexOf(store, after)
  const created = batch.created.map(({ ref, kind, id }) => ({
    ref, id: next.aliases.get(id) ?? '', address: `morgan://${kind}/${id}`,
  }))
  return { value: { revision: after.revision, created }, change }
}

/** The short ids of a diagram as they are now: members, typed connections and annotations, in order. */
export function indexOf(store: Store, frame: StoredDiagram): Index {
  const members = liveMembers(store, frame)
  const ids = new Set(members.map((member) => member.id))
  const edges = typedLines(store, frame).filter((line) => ids.has(line.from) && ids.has(line.to))
  const index: Index = { members, edges, aliases: new Map(), stable: new Map() }
  number(index, 'n', members.map((member) => member.id))
  number(index, 'e', edges.map((line) => line.id))
  number(index, 'a', annotations(store, frame, ids))
  return index
}

function number(index: Index, prefix: string, ids: string[]): void {
  ids.forEach((id, at) => {
    const alias = `${prefix}${at + 1}`
    index.aliases.set(id, alias)
    index.stable.set(alias, id)
  })
}

/** The loose notes that an annotation links to a member of the diagram. */
function annotations(store: Store, frame: StoredDiagram, members: Set<string>): string[] {
  const loose: string[] = []
  for (const line of liveLines(store, frame.boardId)) {
    if (line.edge !== 'annotation' || isMember(store, line.from) === isMember(store, line.to)) continue
    const [member, note] = members.has(line.from) ? [line.from, line.to] : [line.to, line.from]
    const record = store.get('note', note) as StoredNote | undefined
    if (members.has(member) && record != null && record.archivedAt == null && record.diagram == null) loose.push(note)
  }
  return loose
}

interface Scope {
  w: Writes
  frame: StoredDiagram
  index: Index
  author: Author
}

interface Created {
  ref: string | null
  kind: 'note' | 'line'
  id: string
}

/** The operations of one batch, run in order against the writes of one change. */
class Batch {
  readonly created: Created[] = []
  private readonly refs = new Map<string, string>()

  constructor(private readonly scope: Scope) {}

  op(op: DiagramOp): void {
    switch (op.op) {
      case 'member_add': this.memberAdd(op); return
      case 'member_update': this.memberUpdate(op); return
      case 'member_leave': this.memberLeave(op.id); return
      case 'edge_add': this.edgeAdd(op); return
      case 'edge_update': this.edgeUpdate(op); return
      case 'edge_remove': this.edgeRemove(op.id); return
    }
  }

  private get w(): Writes {
    return this.scope.w
  }

  private memberAdd(op: Extract<DiagramOp, { op: 'member_add' }>): void {
    const near = op.perto == null ? undefined : this.memberId(op.perto)
    const note = addMember(this.w, {
      frame: this.scope.frame,
      members: liveMembers(this.w.store, this.scope.frame),
      init: { nodeType: this.nodeType(op.tipo).id, text: op.texto, ownColor: op.cor ?? undefined, near },
      author: this.scope.author,
    })
    this.remember(op.ref ?? null, 'note', note.id)
  }

  private memberUpdate(op: Extract<DiagramOp, { op: 'member_update' }>): void {
    const id = this.memberId(op.id)
    const old = this.w.store.live('note', id, 'Note') as StoredNote
    const patch: Partial<StoredNote> = {}
    if (op.texto != null) patch.text = checkText(op.texto)
    if (op.tipo != null) patch.nodeType = this.nodeType(op.tipo).id
    if (op.cor !== undefined) patch.ownColor = op.cor
    this.w.tx.update<StoredNote>({ kind: 'note', id, board: old.boardId }, patch)
  }

  private memberLeave(key: string): void {
    const member = this.w.store.live('note', this.memberId(key), 'Note') as StoredNote
    leave(this.w, member, this.scope.frame)
  }

  private edgeAdd(op: Extract<DiagramOp, { op: 'edge_add' }>): void {
    const line = typedLine(this.w.store, this.scope.frame, {
      from: this.memberId(op.origem),
      to: this.memberId(op.destino),
      type: this.edgeType(op.tipo),
      arrow: op.seta,
      label: op.rotulo,
    })
    this.w.tx.create({ kind: 'line', id: line.id, board: line.boardId }, line)
    this.remember(op.ref ?? null, 'line', line.id)
  }

  private edgeUpdate(op: Extract<DiagramOp, { op: 'edge_update' }>): void {
    const id = this.edgeId(op.id)
    const old = liveTyped(this.w.store, id)
    const patch: EdgePatch = {
      edgeType: op.tipo == null ? undefined : this.edgeType(op.tipo).id,
      arrow: op.seta,
      label: op.rotulo,
    }
    this.w.tx.update<StoredLine>({ kind: 'line', id, board: old.boardId }, patchedEdge(this.w.store, old, patch))
  }

  private edgeRemove(key: string): void {
    const id = this.edgeId(key)
    const old = liveTyped(this.w.store, id)
    this.w.tx.update<StoredLine>({ kind: 'line', id, board: old.boardId }, { archivedAt: this.w.store.now() })
  }

  /** A member of the diagram, named by a short id of the state read or by a `ref` of this batch. */
  private memberId(key: string): string {
    const id = this.resolve(key)
    const note = this.w.store.live('note', id, 'Note') as StoredNote
    if (note.diagram !== this.scope.frame.id) throw new MorganError('invalid', `${key} is not a member of this diagram`)
    return id
  }

  /** A typed connection of the diagram. */
  private edgeId(key: string): string {
    const id = this.resolve(key)
    const line = liveTyped(this.w.store, id)
    if (line.diagram !== this.scope.frame.id) throw new MorganError('invalid', `${key} is not a connection of this diagram`)
    return id
  }

  private resolve(key: string): string {
    const id = this.refs.get(key) ?? this.scope.index.stable.get(key)
    if (id == null) throw new MorganError('invalid', `There is no ${key} in this diagram; read it with diagram_read`)
    return id
  }

  /** A node type of the notation by its short id (`t1`…), id or name. */
  private nodeType(key: string): NodeType {
    const types = this.scope.frame.notation.nodeTypes
    const found = types.find((node, at) => key === `t${at + 1}` || key === node.id || key === node.name)
    if (found != null) return found
    const valid = types.map((node, at) => ({ id: `t${at + 1}`, nome: node.name }))
    throw refusal('TIPO_INEXISTENTE', `There is no node type ${key} in this diagram; agents do not create types`, { validos: valid })
  }

  /** A connection type of the notation by its short id (`c1`…), id or name. */
  private edgeType(key: string): EdgeType {
    const types = this.scope.frame.notation.edgeTypes
    const found = types.find((edge, at) => key === `c${at + 1}` || key === edge.id || key === edge.name)
    if (found != null) return found
    const valid = types.map((edge, at) => ({ id: `c${at + 1}`, nome: edge.name }))
    throw refusal('TIPO_INEXISTENTE', `There is no connection type ${key} in this diagram; agents do not create types`, { validos: valid })
  }

  private remember(ref: string | null, kind: 'note' | 'line', id: string): void {
    if (ref != null) {
      if (this.refs.has(ref)) throw new MorganError('invalid', `The ref ${ref} was already used in this batch`)
      this.refs.set(ref, id)
    }
    this.created.push({ ref, kind, id })
  }
}

function stale(frame: StoredDiagram, revision: number, index: Index): MorganError {
  const changed = Object.entries(frame.changed)
    .filter(([, at]) => at > revision)
    .map(([id]) => index.aliases.get(id) ?? id)
  return refusal(
    'REVISAO_DESATUALIZADA',
    `The diagram is at revision ${frame.revision} and the batch came from ${revision}; read it again with diagram_read`,
    { revisaoAtual: frame.revision, alteradosDesde: changed },
  )
}

/** A refusal as the daemon sends it: the message is the JSON of its code, text and detail. */
function refusal(code: string, message: string, detail: unknown): MorganError {
  return new MorganError('invalid', JSON.stringify({ codigo: code, mensagem: message, detalhe: detail }))
}
