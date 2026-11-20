import { A } from './automerge'
import type { BoardDoc, ContentDoc } from './model'
import { contentKind } from './model'
import type { LoadedBoard } from './useBoard'

type Replica = A.Doc<BoardDoc> | A.Doc<ContentDoc>
type Pending = { id: string; kind: 'board' | 'doc' | 'postit'; bytes: string }
type Saved = { kind: Pending['kind']; heads: A.Heads }

const toBase64 = (bytes: Uint8Array) => {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

export class ReplicaWriter {
  private saved = new Map<string, Saved>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private inFlight: Promise<void> | undefined
  private saving = false
  private failed = false
  public board: LoadedBoard
  private send: (changes: Pending[]) => Promise<void>
  private onChange: (board: LoadedBoard, error: string | null) => void

  constructor(
    board: LoadedBoard,
    send: (changes: Pending[]) => Promise<void>,
    onChange: (board: LoadedBoard, error: string | null) => void,
  ) {
    this.board = board
    this.send = send
    this.onChange = onChange
    this.saved.set(board.id, { kind: 'board', heads: A.getHeads(board.doc) })
    for (const [id, doc] of board.contents) this.saved.set(id, { kind: contentKind(doc), heads: A.getHeads(doc) })
  }

  changeBoard(change: A.ChangeFn<BoardDoc>) {
    this.board = { ...this.board, doc: A.change(this.board.doc, change) }
    this.changed()
  }

  changeContent(id: string, change: A.ChangeFn<ContentDoc>) {
    const doc = this.board.contents.get(id)
    if (!doc) throw new Error(`Unknown content document: ${id}`)
    const contents = new Map(this.board.contents)
    contents.set(id, A.change(doc, change))
    this.board = { ...this.board, contents }
    this.changed()
  }

  addContent(id: string, doc: A.Doc<ContentDoc>) {
    if (this.saved.has(id)) throw new Error(`Document already exists: ${id}`)
    this.saved.set(id, { kind: contentKind(doc), heads: [] })
    const contents = new Map(this.board.contents)
    contents.set(id, doc)
    this.board = { ...this.board, contents }
    this.changed()
  }

  retry() {
    this.failed = false
    this.schedule()
  }

  async finish(): Promise<boolean> {
    do {
      if (this.timer) clearTimeout(this.timer)
      this.timer = undefined
      if (this.inFlight) await this.inFlight
      if (this.failed) return false
      if (this.timer) clearTimeout(this.timer)
      this.timer = undefined
      await this.flush()
      if (this.failed) return false
    } while (this.hasChanges())
    return true
  }

  private hasChanges() {
    for (const [id, saved] of this.saved) {
      const doc = id === this.board.id ? this.board.doc : this.board.contents.get(id)
      if (doc && A.saveSince(doc, saved.heads).length) return true
    }
    return false
  }

  private changed() {
    this.onChange(this.board, this.failed ? 'Changes could not be saved.' : null)
    if (!this.failed) this.schedule()
  }

  private schedule() {
    if (!this.timer && !this.saving) this.timer = setTimeout(() => {
      this.inFlight = this.flush().finally(() => { this.inFlight = undefined })
    }, 100)
  }

  private async flush() {
    this.timer = undefined
    if (this.saving || this.failed) return
    const batch: Pending[] = []
    const heads = new Map<string, A.Heads>()
    for (const [id, saved] of this.saved) {
      const doc: Replica | undefined = id === this.board.id ? this.board.doc : this.board.contents.get(id)
      if (!doc) continue
      const bytes = A.saveSince(doc, saved.heads)
      if (!bytes.length) continue
      batch.push({ id, kind: saved.kind, bytes: toBase64(bytes) })
      heads.set(id, A.getHeads<unknown>(doc))
    }
    if (!batch.length) return
    this.saving = true
    try {
      await this.send(batch)
      for (const [id, savedHeads] of heads) this.saved.get(id)!.heads = savedHeads
      this.onChange(this.board, null)
    } catch (error) {
      this.failed = true
      this.onChange(this.board, `Changes could not be saved: ${String(error)}`)
    } finally {
      this.saving = false
    }
    if (!this.failed) this.schedule()
  }
}
