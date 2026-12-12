import type { Author, Change, Event, Revert } from '@morgan/protocol'

import { MorganError } from './client'

export type Kind = 'board' | 'note' | 'line'

/** A stored board, note or line: what the Rust core keeps in `records`. */
export type Stored = { id: string; archivedAt: number | null } & Record<string, unknown>

interface Op { kind: Kind; id: string; board: string; field: string; prev: unknown; value: unknown; seq: number }

/** Where a write lands: the record and the board it belongs to. */
export interface Target { kind: Kind; id: string; board: string }

/** The same records, op log and Undo as the Rust core, in memory. */
export class Store {
  private records = new Map<string, Stored>()
  private changes = new Map<string, { change: Change; ops: Op[] }>()
  private seq = 0
  private clock = Date.now()

  constructor(
    private readonly emit: (event: Event) => void,
    private readonly workOf: (author: Author) => string | null = () => null,
  ) {}

  now(): number {
    this.clock += 1
    return this.clock
  }

  get(kind: Kind, id: string): Stored | undefined {
    return this.records.get(`${kind}/${id}`)
  }

  live(kind: Kind, id: string, what: string): Stored {
    const record = this.get(kind, id)
    if (record == null || record.archivedAt != null) throw new MorganError('not_found', `${what} ${id} não existe`)
    return record
  }

  all<T extends Stored>(kind: Kind, board?: string): T[] {
    return [...this.records.entries()]
      .filter(([key, record]) => key.startsWith(`${kind}/`) && (board == null || record.boardId === board))
      .map(([, record]) => record as T)
  }

  change(id: string): Change | undefined {
    return this.changes.get(id)?.change
  }

  /** Starts a change; nothing is announced until {@link Tx.commit}. */
  begin(author: Author, reverts: string | null = null): Tx {
    return new Tx(this, author, reverts)
  }

  /** @internal */
  apply(target: Target, write: { field: string; prev: unknown; value: unknown }): Op {
    this.seq += 1
    return { ...target, ...write, seq: this.seq }
  }

  /** @internal */
  put(kind: Kind, record: Stored): void {
    this.records.set(`${kind}/${record.id}`, record)
  }

  /** @internal */
  finish(author: Author, ops: Op[], reverts: string | null): Change {
    const id = crypto.randomUUID()
    // An agent writes through one connection per name here; the daemon gives each its own. Write
    // tokens live in the daemon: this stand-in lets an agent write without one, in its open work.
    const connection = author.kind === 'agent' ? `memory:${author.name}` : null
    const change: Change = { id, address: `morgan://change/${id}`, author, connection, startedAt: this.now(), reverts, work: this.workOf(author) }
    if (ops.length === 0) return change
    this.changes.set(id, { change, ops })
    const boards = [...new Set(ops.map((op) => op.board))]
    const notes = [...new Set(ops.filter((op) => op.kind === 'note').map((op) => op.id))]
    this.emit({ seq: this.seq, change, boards, notes })
    return change
  }

  /** Takes back changes (given oldest first) as one change, newest op first. */
  revert(author: Author, changeIds: string[]): { value: Revert; change: Change } {
    if (changeIds.length === 0) throw new MorganError('invalid', 'nenhuma mudança para desfazer')
    const ops = changeIds.flatMap((changeId) => {
      const found = this.changes.get(changeId)
      if (found == null) throw new MorganError('not_found', `morgan://change/${changeId} não existe`)
      return found.ops
    })
    const tx = this.begin(author, changeIds.at(-1) ?? null)
    const boards = new Set<string>()
    const skipped = new Set<string>()
    for (const op of ops.toSorted((a, b) => b.seq - a.seq)) {
      if (this.restore(tx, op)) boards.add(op.board)
      else skipped.add(`morgan://${op.kind}/${op.id}`)
    }
    return { value: { boards: [...boards], skipped: [...skipped] }, change: tx.commit() }
  }

  private restore(tx: Tx, op: Op): boolean {
    const current = this.get(op.kind, op.id)
    if (current == null) return false
    if (op.field === '') {
      if (current.archivedAt != null) return false
      tx.update(op, { archivedAt: this.now() })
      return true
    }
    if (this.writtenSince(op)) return false
    tx.update(op, { [op.field]: op.prev })
    return true
  }

  private writtenSince(op: Op): boolean {
    return [...this.changes.values()].some(({ ops }) =>
      ops.some((later) => later.kind === op.kind && later.id === op.id && later.field === op.field && later.seq > op.seq))
  }
}

/** One change being written. */
export class Tx {
  private ops: Op[] = []

  constructor(private readonly store: Store, private readonly author: Author, private readonly reverts: string | null) {}

  create<T extends Stored>(target: Target, record: T): T {
    this.store.put(target.kind, record)
    this.ops.push(this.store.apply(target, { field: '', prev: null, value: record }))
    return record
  }

  update<T extends Stored>(target: Target, patch: Partial<T>): T {
    const current = this.store.get(target.kind, target.id) as T | undefined
    if (current == null) throw new MorganError('not_found', `morgan://${target.kind}/${target.id} não existe`)
    const next: Stored = { ...current }
    for (const [field, value] of Object.entries(patch)) {
      if (value === undefined || current[field] === value) continue
      this.ops.push(this.store.apply(target, { field, prev: current[field], value }))
      next[field] = value
    }
    this.store.put(target.kind, next)
    return next as T
  }

  commit(): Change {
    return this.store.finish(this.author, this.ops, this.reverts)
  }
}
