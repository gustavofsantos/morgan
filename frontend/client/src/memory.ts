import type { Author, Board, Command, Item } from '@morgan/protocol'

import type { MorganClient, Signal } from './client'
import { MorganError } from './client'
import {
  archive, content, createLine, createNote, readItem, updateNote,
} from './notes'
import { boardColumns, cleanTitle } from './rules'
import type { Stored } from './store'
import { Store } from './store'

type StoredBoard = Board & Stored

/** An in-memory Morgan, for tests and the app in a plain browser. */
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
  private store: Store
  private opened = new Map<string, number>()
  private listeners = new Set<(signal: Signal) => void>()
  private openers = new Set<(uri: string) => void>()
  copied: string[] = []

  constructor(seed: Partial<Board>[]) {
    this.store = new Store((change, boards, seq) => this.emit({ kind: 'event', event: { seq, change, boards } }))
    for (const partial of seed) {
      const board = this.newBoard(partial.title ?? '', partial.layout ?? 'whiteboard')
      this.store.put('board', { ...board, ...partial, id: board.id, address: board.address })
    }
  }

  private newBoard(title: string, layout: Board['layout']): StoredBoard {
    const id = crypto.randomUUID()
    return {
      id, address: `morgan://board/${id}`, title: cleanTitle(title), layout,
      columns: boardColumns(layout), createdAt: this.store.now(), openedAt: null, archivedAt: null,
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
    const { store } = this
    switch (command.cmd) {
      case 'listBoards': return this.list()
      case 'createBoard': return this.create(author, command.args.title, command.args.layout)
      case 'renameBoard': return this.rename(author, command.args.board, command.args.title)
      case 'archiveBoard': return this.archive(author, `morgan://board/${command.args.board}`)
      case 'openBoard': return this.openBoard(command.args.board)
      case 'read': return this.read(command.args.uri)
      case 'createNote': return createNote(store, author, command.args)
      case 'updateNote': return updateNote(store, author, command.args)
      case 'createLine': return createLine(store, author, command.args)
      case 'archive': return this.archive(author, command.args.uri)
      case 'undo': return store.undo(author, command.args.change)
      default: throw new MorganError('invalid', 'Comando desconhecido')
    }
  }

  private withOpened(board: StoredBoard): Board {
    return { ...board, openedAt: this.opened.get(board.id) ?? null }
  }

  private list(): Board[] {
    return this.store.all<StoredBoard>('board')
      .filter((board) => board.archivedAt == null)
      .map((board) => this.withOpened(board))
      .toSorted((a, b) => Math.max(b.openedAt ?? 0, b.createdAt) - Math.max(a.openedAt ?? 0, a.createdAt))
  }

  private create(author: Author, title: string, layout: Board['layout']) {
    const board = this.newBoard(title, layout)
    const tx = this.store.begin(author)
    tx.create({ kind: 'board', id: board.id, board: board.id }, board)
    return { value: board as Board, change: tx.commit() }
  }

  private rename(author: Author, id: string, title: string) {
    this.store.live('board', id, 'O quadro') as StoredBoard
    const tx = this.store.begin(author)
    const value = tx.update<StoredBoard>({ kind: 'board', id, board: id }, { title: cleanTitle(title) })
    return { value: this.withOpened(value), change: tx.commit() }
  }

  private archive(author: Author, uri: string) {
    const { change } = archive(this.store, author, uri)
    return { value: this.read(uri), change }
  }

  private openBoard(id: string) {
    this.store.live('board', id, 'O quadro')
    this.opened.set(id, this.store.now())
    const { kind: _kind, ...rest } = this.read(`morgan://board/${id}`) as Item & { kind: 'board' }
    return rest
  }

  private read(uri: string): Item {
    const match = /^morgan:\/\/(board|note|line|change)\/([\w-]+)\/?$/.exec(uri)
    if (match == null) throw new MorganError('invalid', `${uri} não é um endereço do Morgan`)
    const [, kind, id] = match
    if (kind === 'board') {
      const board = this.store.get('board', id) as StoredBoard | undefined
      if (board == null) throw new MorganError('not_found', `${uri} não existe`)
      return { kind: 'board', ...content(this.store, this.withOpened(board)) }
    }
    const item = readItem(this.store, kind, id)
    if (item == null) throw new MorganError('not_found', `${uri} não existe`)
    return item
  }
}
