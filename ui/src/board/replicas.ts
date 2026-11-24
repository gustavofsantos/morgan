// The UI's Automerge replicas of the content docs (documents and post-its) on one board, plus what
// the core has acknowledged. Edits apply here first and show at once; `pending()` says what to send
// and `ack()` records what the core stored. The board's own records live in the scene store
// (scene/store.ts), not here.
import * as A from '@automerge/automerge/slim'
import { componentOf } from './components/registry'
import { readString, scalar, type ContentDoc, type ContentKind } from './content'
import { uuidv7 } from './uuid'
import { isOrderKey, keyBetween } from './fractional'

/** What turns a post-it into a todo list when typed first: `[] ` or `[ ] `. */
export const NOTE_MARKER = /^\[ ?\] /

export type LoadedBoard = {
  id: string
  contents: ReadonlyMap<string, A.Doc<ContentDoc>>
}

/** Automerge incremental bytes, or a snapshot when opening newly referenced content. */
export type ReplicaChanges = { docId: string; bytes: Uint8Array }

/** A new content doc: its kind, its first text, and optionally its id and creation time. */
export type NewContent = { kind: ContentKind; text?: string; id?: string; createdAt?: number }

export class BoardReplicas {
  private board: LoadedBoard
  /** The persisted frontier, updated by both save acknowledgements and polls. */
  private stored = new Map<string, A.Doc<unknown>>()
  private listeners = new Set<() => void>()
  private contentListeners = new Map<string, Set<() => void>>()

  constructor(board: LoadedBoard) {
    this.board = board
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

  changeContent(contentId: string, fn: A.ChangeFn<ContentDoc>): void {
    const current = this.board.contents.get(contentId)
    if (!current) throw new Error(`content doc ${contentId} is not on this board`)
    const doc = A.change(current, fn)
    if (doc === current) return
    this.publish(new Map(this.board.contents).set(contentId, doc), [contentId])
  }

  updatePostit(contentId: string, text: string): void {
    // updateText converts the textarea diff to Automerge text splices.
    this.changeContent(contentId, (doc) => A.updateText(doc, ['text'], text))
  }

  /** Sets a document's title. updateText turns the input's diff into Automerge text splices. */
  renameDoc(contentId: string, title: string): void {
    this.changeContent(contentId, (doc) => A.updateText(doc, ['title'], title))
  }

  /**
   * Converts a post-it's content to a document in place, keeping its content id. Returns whether it
   * did; the caller points the board's nodes at the new kind.
   */
  promotePostit(contentId: string): boolean {
    const current = this.board.contents.get(contentId)
    if (!current || readString(current.kind) !== 'postit') return false
    const body = current.text ?? ''
    const title = (body.split('\n', 1)[0] ?? '').replace(/\r$/, '')
    const order = keyBetween(lastBlockOrder(current), null)
    if (!order) throw new Error('Could not order the promoted paragraph')
    const blockId = uuidv7()
    this.changeContent(contentId, (draft) => {
      draft.kind = scalar('doc')
      draft.title = title
      delete draft.text
      draft.blocks ??= {}
      draft.blocks[blockId] = { order: scalar(order), type: scalar('paragraph'), text: body }
      draft.tag_ids ??= []
      draft.threads ??= {}
    })
    return true
  }

  /**
   * Converts a post-it whose text began with `[] ` to a todo list in place, keeping its content id:
   * what follows the marker is the first item. Returns that item's id, or undefined when the content
   * is not a post-it. The caller points the board's nodes at the new kind.
   */
  noteToTodo(contentId: string): string | undefined {
    const current = this.board.contents.get(contentId)
    if (!current || readString(current.kind) !== 'postit') return undefined
    const first = (current.text ?? '').replace(NOTE_MARKER, '')
    const itemId = uuidv7()
    this.changeContent(contentId, (draft) => {
      draft.kind = scalar('todo')
      delete draft.text
      draft.title = ''
      draft.items = { [itemId]: { order: scalar('a0'), checked: false, text: first } }
      draft.tag_ids ??= []
    })
    return itemId
  }

  /** Whether a content doc is here and archived. */
  isArchived(contentId: string): boolean {
    return this.board.contents.get(contentId)?.archived_at != null
  }

  /** Archives content docs (deleted notes) at `at`; docs already archived or not here are skipped. */
  archiveContents(ids: readonly string[], at: number): void {
    for (const id of ids) {
      if (!this.board.contents.has(id) || this.isArchived(id)) continue
      this.changeContent(id, (draft) => {
        draft.archived_at = at
      })
    }
  }

  /** Puts archived content docs back. */
  restoreContents(ids: readonly string[]): void {
    for (const id of ids) {
      if (!this.isArchived(id)) continue
      this.changeContent(id, (draft) => {
        delete draft.archived_at
      })
    }
  }

  /**
   * Adds a content doc and returns its id. Point a board node at it afterwards; the content is
   * saved before the batch that places it (see saveQueue.ts).
   */
  createContent({ kind, text = '', id = uuidv7(), createdAt = Date.now() }: NewContent): string {
    this.publish(new Map(this.board.contents).set(id, newContent(kind, text, createdAt)), [id])
    return id
  }

  /** Every content doc with changes the core has not acknowledged. */
  pending(): ReplicaChanges[] {
    const result: ReplicaChanges[] = []
    for (const [docId, doc] of this.board.contents) {
      const stored = this.stored.get(docId)
      const heads = stored ? A.getHeads(stored) : []
      if (stored && sameHeads(heads, A.getHeads(doc))) continue
      result.push({ docId, bytes: A.saveSince(doc, heads) })
    }
    return result
  }

  /** A save acknowledgement may arrive after a poll; merge its history into the persisted frontier. */
  ack(sent: readonly ReplicaChanges[]): void {
    for (const { docId, bytes } of sent) this.updateStored(docId, bytes)
  }

  /** Merges changes written by another process while preserving unsaved local edits. */
  receive(changes: readonly ReplicaChanges[]): void {
    let contents: Map<string, A.Doc<ContentDoc>> | undefined
    const changed = new Set<string>()
    for (const { docId, bytes } of changes) {
      const incoming = this.updateStored(docId, bytes) as A.Doc<ContentDoc>
      const current = (contents ?? this.board.contents).get(docId)
      const merged = current ? mergeStored(current, incoming) : A.clone(incoming)
      if (merged === current) continue
      contents ??= new Map(this.board.contents)
      contents.set(docId, merged)
      changed.add(docId)
    }
    if (contents) this.publish(contents, changed)
  }

  private updateStored(docId: string, bytes: Uint8Array): A.Doc<unknown> {
    const stored = A.loadIncremental(this.stored.get(docId) ?? A.init(), bytes)
    this.stored.set(docId, stored)
    return stored
  }

  private publish(contents: ReadonlyMap<string, A.Doc<ContentDoc>>, changedContents: Iterable<string>) {
    this.board = { ...this.board, contents }
    for (const listener of this.listeners) listener()
    for (const id of changedContents) {
      for (const listener of this.contentListeners.get(id) ?? []) listener()
    }
  }
}

function lastBlockOrder(doc: ContentDoc): string | null {
  return Object.values(doc.blocks ?? {}).reduce<string | null>((last, raw) => {
    if (!raw || typeof raw !== 'object') return last
    const order = readString((raw as { order?: unknown }).order)
    return order && isOrderKey(order) && (last === null || order > last) ? order : last
  }, null)
}

function mergeStored<T>(current: A.Doc<T>, stored: A.Doc<T>): A.Doc<T> {
  if (A.hasHeads(current, A.getHeads(stored))) return current
  return A.merge(current, stored)
}

function sameHeads(a: A.Heads, b: A.Heads): boolean {
  return a.length === b.length && a.every((hash) => b.includes(hash))
}

function newContent(kind: ContentKind, text: string, createdAt: number): A.Doc<ContentDoc> {
  // The kind's schema (components/registry.ts), like the core's: a doc starts with its `blocks` map
  // and `tag_ids` list, so two peers never both create `blocks` lazily (Automerge keeps only one).
  const schema = componentOf(kind).schema ?? { textField: 'text', maps: [], lists: [] }
  const fields: Record<string, unknown> = { [schema.textField]: text }
  for (const map of schema.maps) fields[map] = {}
  for (const list of schema.lists) fields[list] = []
  return A.from<ContentDoc>({ kind: scalar(kind), created_at: createdAt, ...fields })
}
