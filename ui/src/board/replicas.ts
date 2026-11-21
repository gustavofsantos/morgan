// The UI's Automerge replicas of one board and its content docs, plus what the
// core has acknowledged. Edits apply here first and show at once; `pending()`
// says what to send and `ack()` records what the core stored.
import * as A from '@automerge/automerge/slim'
import {
  NODE_SIZES, nodeModeSize, readNode, readNodes, scalar, stackKey,
  type BoardDoc, type ContentDoc, type ContentKind, type NodeMode, type NodeSize,
} from './model'
import { uuidv7 } from './uuid'
import { isOrderKey, keyBetween } from './fractional'

export type LoadedBoard = {
  id: string
  doc: A.Doc<BoardDoc>
  contents: ReadonlyMap<string, A.Doc<ContentDoc>>
}

/** What one `archive` call removed: node and connection ids, and the note contents archived with them. */
export type Removal = { nodes: string[]; connections: string[]; notes: string[] }

/** Automerge incremental bytes, or a snapshot when opening newly referenced content. */
export type ReplicaChanges = { docId: string; bytes: Uint8Array }

export class BoardReplicas {
  private board: LoadedBoard
  /** The persisted frontier, updated by both save acknowledgements and polls. */
  private stored = new Map<string, A.Doc<unknown>>()
  private listeners = new Set<() => void>()
  private contentListeners = new Map<string, Set<() => void>>()

  constructor(board: LoadedBoard) {
    this.board = board
    this.stored.set(board.id, A.clone(board.doc))
    for (const [id, doc] of board.contents) this.stored.set(id, A.clone(doc))
  }

  /** Current docs; a new object after every change, for React. */
  snapshot = (): LoadedBoard => this.board

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  subscribeContent(contentId: string, listener: () => void): () => void {
    const listeners = this.contentListeners.get(contentId) ?? new Set()
    listeners.add(listener)
    this.contentListeners.set(contentId, listeners)
    return () => {
      listeners.delete(listener)
      if (listeners.size === 0) this.contentListeners.delete(contentId)
    }
  }

  changeBoard(fn: A.ChangeFn<BoardDoc>): void {
    const doc = A.change(this.board.doc, fn)
    if (doc === this.board.doc) return
    this.publish({ ...this.board, doc })
  }

  changeContent(contentId: string, fn: A.ChangeFn<ContentDoc>): void {
    const current = this.board.contents.get(contentId)
    if (!current) throw new Error(`content doc ${contentId} is not on this board`)
    const doc = A.change(current, fn)
    if (doc === current) return
    this.publish({ ...this.board, contents: new Map(this.board.contents).set(contentId, doc) }, [contentId])
  }

  updatePostit(contentId: string, text: string): void {
    // updateText converts the textarea diff to Automerge text splices.
    this.changeContent(contentId, (doc) => A.updateText(doc, ['text'], text))
  }

  /** Sets a document's title. updateText turns the input's diff into Automerge text splices. */
  renameDoc(contentId: string, title: string): void {
    this.changeContent(contentId, (doc) => A.updateText(doc, ['title'], title))
  }

  /** Converts a post-it in place, keeping its content id and every placement on this board. */
  promotePostit(contentId: string): void {
    const current = this.board.contents.get(contentId)
    if (!current || readScalarString(current.kind) !== 'postit') return
    const body = current.text ?? ''
    const title = (body.split('\n', 1)[0] ?? '').replace(/\r$/, '')
    const lastOrder = Object.values(current.blocks ?? {}).reduce<string | null>((last, raw) => {
      if (!raw || typeof raw !== 'object') return last
      const order = readScalarString((raw as { order?: unknown }).order)
      return order && isOrderKey(order) && (last === null || order > last) ? order : last
    }, null)
    const order = keyBetween(lastOrder, null)
    if (!order) throw new Error('Could not order the promoted paragraph')
    const blockId = uuidv7()
    const content = A.change(current, (draft) => {
      draft.kind = scalar('doc')
      draft.title = title
      delete draft.text
      draft.blocks ??= {}
      draft.blocks[blockId] = { order: scalar(order), type: scalar('paragraph'), text: body }
      draft.tag_ids ??= []
      draft.threads ??= {}
    })
    const doc = A.change(this.board.doc, (draft) => {
      for (const node of Object.values(draft.nodes)) {
        if (readScalarString(node.content_id) === contentId) node.kind = scalar('doc')
      }
    })
    this.publish({ ...this.board, doc, contents: new Map(this.board.contents).set(contentId, content) }, [contentId])
  }

  /**
   * Removes nodes and connections from the board: sets `archived_at` on them in one change. A note
   * lives on this board, so a removed note's content is archived too, unless another active node
   * here still points at it. Documents are untouched: they stay in the library. Returns exactly
   * what changed, for `restore`; null when nothing did.
   */
  archive(nodeIds: readonly string[], connectionIds: readonly string[]): Removal | null {
    const doc = this.board.doc
    const nodes = nodeIds.filter((id) => doc.nodes[id] && doc.nodes[id].archived_at == null)
    const connections = connectionIds.filter((id) => doc.connections[id] && doc.connections[id].archived_at == null)
    if (nodes.length === 0 && connections.length === 0) return null
    const removed = new Set(nodes)
    const stillShown = new Set(
      readNodes(doc)
        .filter((node) => !removed.has(node.id))
        .map((node) => node.contentId),
    )
    const notes = [
      ...new Set(
        nodes
          .map((id) => readNode(doc, id))
          .filter((node) => node?.kind === 'postit' && !stillShown.has(node.contentId))
          .map((node) => node?.contentId ?? ''),
      ),
    ].filter((id) => {
      const content = this.board.contents.get(id)
      return content !== undefined && content.archived_at == null
    })
    const at = Date.now()
    this.changeBoard((draft) => {
      for (const id of nodes) draft.nodes[id].archived_at = at
      for (const id of connections) draft.connections[id].archived_at = at
    })
    for (const id of notes) {
      this.changeContent(id, (draft) => {
        draft.archived_at = at
      })
    }
    return { nodes, connections, notes }
  }

  /** Puts back exactly what `archive` removed. Later edits elsewhere are kept. */
  restore(removal: Removal): void {
    this.changeBoard((draft) => {
      for (const id of removal.nodes) delete draft.nodes[id]?.archived_at
      for (const id of removal.connections) delete draft.connections[id]?.archived_at
    })
    for (const id of removal.notes) {
      if (!this.board.contents.has(id)) continue
      this.changeContent(id, (draft) => {
        delete draft.archived_at
      })
    }
  }

  resizeNode(id: string, mode: NodeMode, size: NodeSize): void {
    this.changeBoard((doc) => {
      const node = readNode(doc, id)
      if (!node) return
      const draft = doc.nodes[id]
      draft[`${mode}_size`] = { ...size }
      // A peer may have toggled the mode while the user was dragging.
      if (node.mode === mode) {
        draft.w = size.w
        draft.h = size.h
      }
    })
  }

  toggleNodeMode(id: string): void {
    this.changeBoard((doc) => {
      const node = readNode(doc, id)
      // A session node has one size until its workspace exists.
      if (!node || node.kind === 'session') return
      const draft = doc.nodes[id]
      const next = node.mode === 'minimized' ? 'expanded' : 'minimized'
      const size = nodeModeSize(draft, node.kind, next)
      const current = nodeModeSize(draft, node.kind, node.mode)
      if (node.w !== current.w || node.h !== current.h) {
        draft[`${node.mode}_size`] = { w: node.w, h: node.h }
      }
      draft.mode = scalar(next)
      draft.w = size.w
      draft.h = size.h
    })
  }

  /** Creates the content and its placement together, with a single optimistic publish. */
  createNode(kind: ContentKind, x: number, y: number): string {
    const createdAt = Date.now()
    const id = uuidv7(createdAt)
    const contentId = uuidv7(createdAt)
    const content = newContent(kind, '', createdAt)
    const { w, h } = NODE_SIZES[kind].minimized
    const z = stackKey(this.board.doc, true)
    const doc = A.change(this.board.doc, (draft) => {
      draft.nodes[id] = {
        kind: scalar(kind), content_id: scalar(contentId), x, y, w, h,
        mode: scalar('minimized'), z: scalar(z), created_at: createdAt,
      }
    })
    this.publish({ ...this.board, doc, contents: new Map(this.board.contents).set(contentId, content) }, [contentId])
    return id
  }

  /** Places an existing session on the board. A session node has no content doc. */
  createSessionNode(sessionId: string, x: number, y: number): string {
    const createdAt = Date.now()
    const id = uuidv7(createdAt)
    const { w, h } = NODE_SIZES.session.minimized
    const z = stackKey(this.board.doc, true)
    const doc = A.change(this.board.doc, (draft) => {
      draft.nodes[id] = {
        kind: scalar('session'), content_id: scalar(sessionId), x, y, w, h,
        mode: scalar('minimized'), z: scalar(z), created_at: createdAt,
      }
    })
    this.publish({ ...this.board, doc }, [])
    return id
  }

  createConnection(from: string, to: string): void {
    if (from === to || !this.board.doc.nodes[from] || !this.board.doc.nodes[to]) return
    const id = uuidv7()
    this.changeBoard((doc) => {
      doc.connections[id] = { from_node: scalar(from), to_node: scalar(to) }
    })
  }

  labelConnection(id: string, value: string): void {
    if (!this.board.doc.connections[id]) return
    this.changeBoard((doc) => {
      if (value) doc.connections[id].label = scalar(value)
      else delete doc.connections[id].label
    })
  }

  /**
   * Adds a content doc and returns its id. Point a board node at it afterwards;
   * both go out in the same save, and the core registers the doc first.
   */
  createContent(kind: ContentKind, text = ''): string {
    const id = uuidv7()
    const doc = newContent(kind, text, Date.now())
    this.publish({ ...this.board, contents: new Map(this.board.contents).set(id, doc) }, [id])
    return id
  }

  /** Every doc with changes the core has not acknowledged; content docs before the board. */
  pending(): ReplicaChanges[] {
    const result: ReplicaChanges[] = []
    const add = (docId: string, doc: A.Doc<unknown>) => {
      const stored = this.stored.get(docId)
      const heads = stored ? A.getHeads(stored) : []
      if (stored && sameHeads(heads, A.getHeads(doc))) return
      result.push({ docId, bytes: A.saveSince(doc, heads) })
    }
    for (const [id, doc] of this.board.contents) add(id, doc)
    add(this.board.id, this.board.doc)
    return result
  }

  /** A save acknowledgement may arrive after a poll; merge its history into the persisted frontier. */
  ack(sent: readonly ReplicaChanges[]): void {
    for (const { docId, bytes } of sent) this.updateStored(docId, bytes)
  }

  /** Merges changes written by another process while preserving unsaved local edits. */
  receive(changes: readonly ReplicaChanges[]): void {
    let doc = this.board.doc
    let contents: Map<string, A.Doc<ContentDoc>> | undefined
    const changedContents = new Set<string>()
    for (const { docId, bytes } of changes) {
      const stored = this.updateStored(docId, bytes)
      if (docId === this.board.id) {
        doc = mergeStored(doc, stored as A.Doc<BoardDoc>)
      } else {
        const current = (contents ?? this.board.contents).get(docId)
        const incoming = stored as A.Doc<ContentDoc>
        const merged = current ? mergeStored(current, incoming) : A.clone(incoming)
        if (merged !== current) {
          contents ??= new Map(this.board.contents)
          contents.set(docId, merged)
          changedContents.add(docId)
        }
      }
    }
    if (doc !== this.board.doc || contents) {
      this.publish({ ...this.board, doc, contents: contents ?? this.board.contents }, changedContents)
    }
  }

  private updateStored(docId: string, bytes: Uint8Array): A.Doc<unknown> {
    const stored = A.loadIncremental(this.stored.get(docId) ?? A.init(), bytes)
    this.stored.set(docId, stored)
    return stored
  }

  private publish(board: LoadedBoard, changedContents: Iterable<string> = []) {
    this.board = board
    for (const listener of this.listeners) listener()
    for (const id of changedContents) {
      for (const listener of this.contentListeners.get(id) ?? []) listener()
    }
  }
}

function mergeStored<T>(current: A.Doc<T>, stored: A.Doc<T>): A.Doc<T> {
  if (A.hasHeads(current, A.getHeads(stored))) return current
  return A.merge(current, stored)
}

function sameHeads(a: A.Heads, b: A.Heads): boolean {
  return a.length === b.length && a.every((hash) => b.includes(hash))
}

function readScalarString(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  return A.isImmutableString(value) ? value.val : undefined
}

function newContent(kind: ContentKind, text: string, createdAt: number): A.Doc<ContentDoc> {
  // A doc starts with its `blocks` map and `tag_ids` list, like the core's, so two peers never both
  // create `blocks` lazily (Automerge would keep only one of the two maps).
  const fields = kind === 'doc' ? { title: text, blocks: {}, threads: {}, tag_ids: [] } : { text }
  return A.from<ContentDoc>({ kind: scalar(kind), created_at: createdAt, ...fields })
}
