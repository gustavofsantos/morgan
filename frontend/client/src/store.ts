import type { AgentSeen, Author, Change, Event, Note, Revert } from '@morgan/protocol'

import { MorganError } from './client'

export type Kind = 'board' | 'note' | 'task' | 'line' | 'diagram' | 'addendum' | 'comment' | 'agent' | 'thread' | 'message' | 'request' | 'project'

/** Agents, threads, messages and requests: their `board` is the agent, and events name it among `mailboxes`. */
const MAIL = new Set<Kind>(['agent', 'thread', 'message', 'request'])
/** Projects: their `board` is the project, and events name it among `projects`. */
const OWN = new Set<Kind>([...MAIL, 'project'])

/** Fields the core writes itself: a diagram's revision and the revision of each item. Undo skips them. */
export function isBookkeeping(op: { kind: Kind; field: string }): boolean {
  return op.kind === 'diagram' && (op.field === 'revision' || op.field === 'changed')
}

/** A stored board, note, task, line or addendum: what the Rust core keeps in `records`. */
export type Stored = { id: string; archivedAt: number | null } & Record<string, unknown>

interface Op { kind: Kind; id: string; board: string; field: string; prev: unknown; value: unknown; seq: number }

/** A note as stored: its addenda live in their own records. */
export type StoredNote = Omit<Note, 'addenda'> & Stored

/** The live notes of a board, as stored (without their addenda). */
export function liveNotes(store: Store, board: string): StoredNote[] {
  return store.all<StoredNote>('note', board).filter((note) => note.archivedAt == null)
}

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
    if (record == null || record.archivedAt != null) throw new MorganError('not_found', `${what} ${id} does not exist`)
    return record
  }

  all<T extends Stored>(kind: Kind, board?: string): T[] {
    return [...this.records.entries()]
      .filter(([key, record]) => key.startsWith(`${kind}/`) && (board == null || record.boardId === board))
      .map(([, record]) => record as T)
  }

  /** The agents that wrote, with how many changes and the last one; the most recent first. */
  agents(): AgentSeen[] {
    const seen = new Map<string, AgentSeen>()
    for (const { change } of this.changes.values()) {
      if (change.author.kind !== 'agent') continue
      const { name } = change.author
      const before = seen.get(name)
      seen.set(name, { name, changes: (before?.changes ?? 0) + 1, lastAt: Math.max(before?.lastAt ?? 0, change.startedAt) })
    }
    return [...seen.values()].toSorted((a, b) => b.lastAt - a.lastAt || a.name.localeCompare(b.name))
  }

  /** The notes the person wrote, with when they last did; the most recent first. */
  touched(): [string, number][] {
    const last = new Map<string, number>()
    for (const { change, ops } of this.changes.values()) {
      if (change.author.kind !== 'person') continue
      for (const op of ops.filter((known) => known.kind === 'note')) {
        // Deleted first, so the map keeps the order of the latest writes.
        last.delete(op.id)
        last.set(op.id, change.startedAt)
      }
    }
    return [...last.entries()].toReversed()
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
  finish(author: Author, ops: Op[], meta: { reverts: string | null; touched: string[] }): Change {
    const { reverts, touched } = meta
    const id = crypto.randomUUID()
    // An agent writes through one connection per name here; the daemon gives each its own. Write
    // tokens live in the daemon: this stand-in lets an agent write without one, in its open work.
    const connection = author.kind === 'agent' ? `memory:${author.name}` : null
    const change: Change = { id, address: `morgan://change/${id}`, author, connection, startedAt: this.now(), reverts, work: this.workOf(author) }
    if (ops.length === 0) return change
    this.changes.set(id, { change, ops })
    const onBoards = ops.filter((op) => !OWN.has(op.kind))
    const boards = [...new Set([...onBoards.map((op) => op.board), ...touched])]
    const mailboxes = [...new Set(ops.filter((op) => MAIL.has(op.kind)).map((op) => op.board))]
    const of = (kind: Kind) => [...new Set(ops.filter((op) => op.kind === kind).map((op) => op.id))]
    this.emit({ seq: this.seq, change, boards, notes: of('note'), lines: of('line'), tasks: of('task'), addenda: of('addendum'), mailboxes, projects: of('project') })
    return change
  }

  /** Takes back changes (given oldest first) as one change, newest op first. */
  revert(author: Author, changeIds: string[]): { value: Revert; change: Change } {
    if (changeIds.length === 0) throw new MorganError('invalid', 'there is no change to undo')
    const ops = changeIds.flatMap((changeId) => {
      const found = this.changes.get(changeId)
      if (found == null) throw new MorganError('not_found', `morgan://change/${changeId} does not exist`)
      return found.ops
    })
    const tx = this.begin(author, changeIds.at(-1) ?? null)
    const boards = new Set<string>()
    const skipped = new Set<string>()
    for (const op of ops.filter((known) => !isBookkeeping(known)).toSorted((a, b) => b.seq - a.seq)) {
      const board = this.restore(tx, op)
      if (board == null) skipped.add(`morgan://${op.kind}/${op.id}`)
      else boards.add(op.board).add(board)
    }
    return { value: { boards: [...boards], skipped: [...skipped] }, change: tx.commit() }
  }

  /**
   * The items the given changes wrote that a later change wrote too: the same field, or any field
   * when the item was created. Undo of them asks the person first.
   */
  conflicts(changeIds: string[]): string[] {
    const found = new Set<string>()
    for (const changeId of changeIds) {
      for (const op of this.changes.get(changeId)?.ops ?? []) {
        if (isBookkeeping(op)) continue
        const latest = this.latestWrite(op)
        if (latest != null && latest.change !== changeId && latest.seq > op.seq) found.add(`morgan://${op.kind}/${op.id}`)
      }
    }
    return [...found].toSorted()
  }

  /** The last op, and the change that wrote it, of the field of `op`; of any field when `op` created it. */
  private latestWrite(op: Op): { seq: number; change: string } | undefined {
    let latest: { seq: number; change: string } | undefined
    for (const [change, { ops }] of this.changes) {
      for (const other of ops) {
        const sameItem = other.kind === op.kind && other.id === op.id
        if (!sameItem || (op.field !== '' && other.field !== op.field)) continue
        if (latest == null || other.seq > latest.seq) latest = { seq: other.seq, change }
      }
    }
    return latest
  }

  /** Restores one op, and gives the board the record is on after it; null when it can't. */
  private restore(tx: Tx, op: Op): string | null {
    const current = this.get(op.kind, op.id)
    if (current == null) return null
    if (op.field === '') {
      if (current.archivedAt != null) return null
      tx.update(op, { archivedAt: this.now() })
      return op.board
    }
    if (this.writtenSince(op)) return null
    const board = op.field === 'boardId' ? String(op.prev) : boardOf(current, op.board)
    tx.update({ ...op, board }, { [op.field]: op.prev })
    tx.touch(op.board)
    return board
  }

  private writtenSince(op: Op): boolean {
    return [...this.changes.values()].some(({ ops }) =>
      ops.some((later) => later.kind === op.kind && later.id === op.id && later.field === op.field && later.seq > op.seq))
  }
}

function boardOf(record: Stored, fallback: string): string {
  return typeof record.boardId === 'string' ? record.boardId : fallback
}

/** One change being written. */
export class Tx {
  private ops: Op[] = []
  private touched = new Set<string>()
  /** The diagrams the change wrote, and the notes and lines it wrote in each. */
  private diagrams = new Set<string>()
  private written = new Map<string, Set<string>>()

  constructor(private readonly store: Store, private readonly author: Author, private readonly reverts: string | null) {}

  create<T extends Stored>(target: Target, record: T): T {
    this.store.put(target.kind, record)
    this.ops.push(this.store.apply(target, { field: '', prev: null, value: record }))
    this.track(target, record)
    return record
  }

  update<T extends Stored>(target: Target, patch: Partial<T>): T {
    const current = this.store.get(target.kind, target.id) as T | undefined
    if (current == null) throw new MorganError('not_found', `morgan://${target.kind}/${target.id} does not exist`)
    const next: Stored = { ...current }
    let wrote = false
    for (const [field, value] of Object.entries(patch)) {
      if (value === undefined || current[field] === value) continue
      this.ops.push(this.store.apply(target, { field, prev: current[field], value }))
      next[field] = value
      wrote = true
    }
    this.store.put(target.kind, next)
    if (wrote) this.track(target, next)
    return next as T
  }

  /** Notes and lines mark their diagrams; a diagram is marked by itself. */
  private track(target: Target, record: Stored): void {
    if (target.kind === 'diagram') {
      this.diagrams.add(target.id)
      return
    }
    const diagram = record.diagram
    if (typeof diagram !== 'string') return
    this.diagrams.add(diagram)
    const items = this.written.get(diagram) ?? new Set<string>()
    this.written.set(diagram, items.add(target.id))
  }

  /** Each diagram the change wrote gets the next revision, and the items written in it. */
  private bumpDiagrams(): void {
    for (const id of this.diagrams) {
      const old = this.store.get('diagram', id)
      if (old == null) continue
      const target = { kind: 'diagram' as const, id, board: String(old.boardId) }
      const revision = Number(old.revision) + 1
      const changed: Record<string, number> = { ...(old.changed as Record<string, number>) }
      for (const item of this.written.get(id) ?? []) changed[item] = revision
      this.ops.push(this.store.apply(target, { field: 'revision', prev: old.revision, value: revision }))
      this.ops.push(this.store.apply(target, { field: 'changed', prev: old.changed, value: changed }))
      this.store.put('diagram', { ...old, revision, changed })
    }
  }

  /** Counts a board as touched by the change, such as the whiteboard a note left. */
  touch(board: string): void {
    this.touched.add(board)
  }

  commit(): Change {
    this.bumpDiagrams()
    return this.store.finish(this.author, this.ops, { reverts: this.reverts, touched: [...this.touched] })
  }
}
