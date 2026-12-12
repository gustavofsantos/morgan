import type { Author, Board, Change, Command, Item, Revert } from '@morgan/protocol'

import type { MorganClient, Signal } from './client'
import { MorganError } from './client'
import { boardColumns, cleanTitle } from './rules'

interface Op { board: string; field: keyof Board | ''; prev: unknown; value: unknown; seq: number }

/** An in-memory Morgan, for tests, Storybook and the app in a plain browser. Boards only, for now. */
export interface MemoryClient extends MorganClient {
  /** Writes as an agent would, so the app hears an event it did not cause. */
  asAgent(name: string, command: Command): Promise<unknown>
  /** Simulates the system opening an address. */
  open(uri: string): void
  /** Simulates a lost connection. */
  reconnect(): void
  copied: string[]
}

export function createMemoryClient(boards: Partial<Board>[] = []): MemoryClient {
  return new Memory(boards)
}

class Memory implements MemoryClient {
  private boards = new Map<string, Board>()
  private opened = new Map<string, number>()
  private changes = new Map<string, { change: Change; ops: Op[] }>()
  private listeners = new Set<(signal: Signal) => void>()
  private openers = new Set<(uri: string) => void>()
  private seq = 0
  private clock = Date.now()
  copied: string[] = []

  constructor(seed: Partial<Board>[]) {
    for (const partial of seed) {
      const board = this.newBoard(partial.title ?? '', partial.layout ?? 'whiteboard')
      this.boards.set(board.id, { ...board, ...partial, id: board.id, address: board.address })
    }
  }

  private now(): number {
    this.clock += 1
    return this.clock
  }

  private newBoard(title: string, layout: Board['layout']): Board {
    const id = crypto.randomUUID()
    return {
      id, address: `morgan://board/${id}`, title: cleanTitle(title), layout,
      columns: boardColumns(layout), createdAt: this.now(), openedAt: null, archivedAt: null,
    }
  }

  subscribe(listener: (signal: Signal) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  onOpen(listener: (uri: string) => void): () => void {
    this.openers.add(listener)
    return () => this.openers.delete(listener)
  }

  copyText(text: string): Promise<void> {
    this.copied.push(text)
    return Promise.resolve()
  }

  open(uri: string): void {
    for (const opener of this.openers) opener(uri)
  }

  reconnect(): void {
    this.emit({ kind: 'reconnected' })
  }

  request(command: Command): Promise<unknown> {
    return this.run({ kind: 'person' }, command)
  }

  asAgent(name: string, command: Command): Promise<unknown> {
    return this.run({ kind: 'agent', name }, command)
  }

  private emit(signal: Signal): void {
    for (const listener of this.listeners) listener(signal)
  }

  private run(author: Author, command: Command): Promise<unknown> {
    try {
      return Promise.resolve(this.execute(author, command))
    } catch (error) {
      return Promise.reject(MorganError.from(error))
    }
  }

  private execute(author: Author, command: Command): unknown {
    switch (command.cmd) {
      case 'listBoards': return this.list()
      case 'createBoard': return this.create(author, command.args.title, command.args.layout)
      case 'renameBoard': return this.write(command.args.board, { title: cleanTitle(command.args.title) }, { author })
      case 'archiveBoard': return this.archive(author, command.args.board)
      case 'openBoard': return this.openBoard(command.args.board)
      case 'read': return this.read(command.args.uri)
      case 'undo': return this.undo(author, command.args.change)
      default: throw new MorganError('invalid', `${command.cmd} ainda não existe aqui`)
    }
  }

  private list(): Board[] {
    return [...this.boards.values()]
      .filter((board) => board.archivedAt == null)
      .map((board) => Object.assign({}, board, { openedAt: this.opened.get(board.id) ?? null }))
      .toSorted((a, b) => Math.max(b.openedAt ?? 0, b.createdAt) - Math.max(a.openedAt ?? 0, a.createdAt))
  }

  private live(id: string): Board {
    const board = this.boards.get(id)
    if (board == null || board.archivedAt != null) throw new MorganError('not_found', `O quadro ${id} não existe`)
    return board
  }

  private commit(author: Author, ops: Op[], reverts: string | null = null): Change {
    const id = crypto.randomUUID()
    const change: Change = { id, address: `morgan://change/${id}`, author, connection: null, startedAt: this.now(), reverts }
    if (ops.length === 0) return change
    this.changes.set(id, { change, ops })
    this.emit({ kind: 'event', event: { seq: this.seq, change, boards: [...new Set(ops.map((op) => op.board))] } })
    return change
  }

  private op(fields: Omit<Op, 'seq'>): Op {
    this.seq += 1
    return { ...fields, seq: this.seq }
  }

  private create(author: Author, title: string, layout: Board['layout']) {
    const board = this.newBoard(title, layout)
    this.boards.set(board.id, board)
    const change = this.commit(author, [this.op({ board: board.id, field: '', prev: null, value: board })])
    return { value: board, change }
  }

  private write(id: string, patch: Partial<Board>, by: { author: Author; reverts?: string }) {
    const board = this.boards.get(id)
    if (board == null) throw new MorganError('not_found', `O quadro ${id} não existe`)
    const ops = Object.entries(patch)
      .filter(([field, value]) => board[field as keyof Board] !== value)
      .map(([field, value]) => this.op({ board: id, field: field as keyof Board, prev: board[field as keyof Board], value }))
    const next = { ...board, ...patch }
    this.boards.set(id, next)
    return { value: next, change: this.commit(by.author, ops, by.reverts ?? null) }
  }

  private archive(author: Author, id: string) {
    this.live(id)
    const { change } = this.write(id, { archivedAt: this.now() }, { author })
    return { value: this.read(`morgan://board/${id}`), change }
  }

  private openBoard(id: string) {
    this.live(id)
    this.opened.set(id, this.now())
    const { kind: _kind, ...content } = this.read(`morgan://board/${id}`)
    return content
  }

  private read(uri: string): Item & { kind: 'board' } {
    const match = /^morgan:\/\/board\/([\w-]+)$/.exec(uri)
    const board = match == null ? undefined : this.boards.get(match[1])
    if (board == null) throw new MorganError('not_found', `${uri} não existe`)
    return { kind: 'board', board: { ...board, openedAt: this.opened.get(board.id) ?? null }, notes: [], lines: [] }
  }

  private undo(author: Author, changeId: string): { value: Revert; change: Change } {
    const found = this.changes.get(changeId)
    if (found == null) throw new MorganError('not_found', `morgan://change/${changeId} não existe`)
    const revert: Revert = { boards: [], skipped: [] }
    let change: Change | null = null
    for (const op of found.ops.toReversed()) {
      const patch = op.field === '' ? { archivedAt: this.now() } : { [op.field]: op.prev }
      change = this.write(op.board, patch, { author, reverts: changeId }).change
      revert.boards.push(op.board)
    }
    return { value: revert, change: change ?? this.commit(author, [], changeId) }
  }
}
