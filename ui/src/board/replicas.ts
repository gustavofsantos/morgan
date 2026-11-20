// The UI's Automerge replicas of one board and its content docs, plus what the
// core has acknowledged. Edits apply here first and show at once; `pending()`
// says what to send and `ack()` records what the core stored.
import * as A from '@automerge/automerge/slim'
import { scalar, stackKey, type BoardDoc, type ContentDoc, type NodeKind } from './model'
import { uuidv7 } from './uuid'

export type LoadedBoard = {
  id: string
  doc: A.Doc<BoardDoc>
  contents: ReadonlyMap<string, A.Doc<ContentDoc>>
}

/** Changes for one doc that the core has not acknowledged yet. */
export type PendingChanges = {
  docId: string
  /** Automerge incremental bytes (`saveSince`), loadable by the core's `load_incremental`. */
  bytes: Uint8Array
  /** Heads the bytes reach; acknowledged as a whole on success. */
  heads: A.Heads
}

export class BoardReplicas {
  private board: LoadedBoard
  /** Heads the core has stored, per doc. A new doc has none: its first send is the whole doc. */
  private acked = new Map<string, A.Heads>()
  private listeners = new Set<() => void>()

  constructor(board: LoadedBoard) {
    this.board = board
    this.acked.set(board.id, A.getHeads(board.doc))
    for (const [id, doc] of board.contents) this.acked.set(id, A.getHeads(doc))
  }

  /** Current docs; a new object after every change, for React. */
  snapshot = (): LoadedBoard => this.board

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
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
    this.publish({ ...this.board, contents: new Map(this.board.contents).set(contentId, doc) })
  }

  updatePostit(contentId: string, text: string): void {
    // updateText converts the textarea diff to Automerge text splices.
    this.changeContent(contentId, (doc) => A.updateText(doc, ['text'], text))
  }

  /** Creates the content and its placement together, with a single optimistic publish. */
  createNode(kind: NodeKind, x: number, y: number): string {
    const createdAt = Date.now()
    const id = uuidv7(createdAt)
    const contentId = uuidv7(createdAt)
    const content = newContent(kind, '', createdAt)
    const [w, h] = kind === 'doc' ? [290, 230] : [180, 150]
    const z = stackKey(this.board.doc, true)
    const doc = A.change(this.board.doc, (draft) => {
      draft.nodes[id] = {
        kind: scalar(kind), content_id: scalar(contentId), x, y, w, h,
        mode: scalar('minimized'), z: scalar(z), created_at: createdAt,
      }
    })
    this.publish({ ...this.board, doc, contents: new Map(this.board.contents).set(contentId, content) })
    return id
  }

  /**
   * Adds a content doc and returns its id. Point a board node at it afterwards;
   * both go out in the same save, and the core registers the doc first.
   */
  createContent(kind: NodeKind, text = ''): string {
    const id = uuidv7()
    const doc = newContent(kind, text, Date.now())
    this.publish({ ...this.board, contents: new Map(this.board.contents).set(id, doc) })
    return id
  }

  /** Every doc with changes the core has not acknowledged; content docs before the board. */
  pending(): PendingChanges[] {
    const result: PendingChanges[] = []
    const add = (docId: string, doc: A.Doc<unknown>) => {
      const heads = A.getHeads(doc)
      const acked = this.acked.get(docId)
      if (acked && sameHeads(acked, heads)) return
      result.push({ docId, bytes: A.saveSince(doc, acked ?? []), heads })
    }
    for (const [id, doc] of this.board.contents) add(id, doc)
    add(this.board.id, this.board.doc)
    return result
  }

  /** The core stored these changes. Later edits stay pending. */
  ack(sent: readonly PendingChanges[]): void {
    for (const { docId, heads } of sent) this.acked.set(docId, heads)
  }

  private publish(board: LoadedBoard) {
    this.board = board
    for (const listener of this.listeners) listener()
  }
}

function sameHeads(a: A.Heads, b: A.Heads): boolean {
  return a.length === b.length && a.every((hash) => b.includes(hash))
}

function newContent(kind: NodeKind, text: string, createdAt: number): A.Doc<ContentDoc> {
  const fields = kind === 'doc' ? { title: text } : { text }
  return A.from<ContentDoc>({ kind: scalar(kind), created_at: createdAt, ...fields })
}
