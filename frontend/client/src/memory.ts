import type { Author, Board, Command, Item, Work } from '@morgan/protocol'

import { addAddendum, removeAddendum } from './addenda'
import { moveNote, sendNote } from './cards'
import { addColumn, moveColumn, removeColumn, updateColumn } from './columns'
import type { MorganClient, Signal } from './client'
import { MorganError } from './client'
import {
  createDiagram, createEdge, createMember, diagramApply, editNotation, enterDiagram, leaveDiagram, updateDiagram, updateEdge,
} from './diagram'
import {
  archive, content, createLine, createNote, readItem, updateNote,
} from './notes'
import { mailboxHandlers } from './mailbox'
import { boardColumns, cleanTitle } from './rules'
import { recents } from './recents'
import { search } from './search'
import type { Stored } from './store'
import { Store } from './store'
import { Works } from './works'

type StoredBoard = Board & Stored
type Args<C> = C extends { args: infer A } ? A : undefined

/** An in-memory Morgan, for tests and the app in a plain browser. */
export interface MemoryClient extends MorganClient {
  /** Writes as an agent would, so the app hears an event it did not cause. */
  asAgent(name: string, command: Command): Promise<unknown>
  /** An agent takes a board's write token: its writes from now on belong to this work. */
  startWork(name: string, board: string): Work
  /** The agent gives the token back. */
  endWork(id: string): void
  /** Simulates the system opening an address. */
  open(uri: string): void
  /** Simulates a lost connection. */
  reconnect(): void
  copied: string[]
  /** Files the app saved, by name. */
  saved: { name: string; text: string }[]
  /** Links the app opened in the browser. */
  visited: string[]
  /** The runs the daemon would start: an agent and a thread, for each message it did not write. */
  woken: { agent: string; thread: string }[]
}

export function createMemoryClient(boards: Partial<Board>[] = []): MemoryClient {
  return new Memory(boards)
}

class Memory implements MemoryClient {
  private store: Store
  private works: Works
  private opened = new Map<string, number>()
  private listeners = new Set<(signal: Signal) => void>()
  private openers = new Set<(uri: string) => void>()
  copied: string[] = []
  saved: { name: string; text: string }[] = []
  visited: string[] = []
  woken: { agent: string; thread: string }[] = []

  constructor(seed: Partial<Board>[]) {
    this.store = new Store((event) => this.emit({ kind: 'event', event }), (author) => this.works.of(author))
    this.works = new Works(() => this.store.now(), (work) => this.emit({ kind: 'work', work }))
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

  saveFile(name: string, text: string): Promise<string> {
    this.saved.push({ name, text })
    return Promise.resolve(`~/Downloads/${name}`)
  }

  /** Notes the link; the web shell opens it in a new tab. */
  openUrl(url: string): Promise<void> {
    if (!/^https?:\/\//.test(url)) return Promise.reject(new MorganError('invalid', 'Só endereços http(s) abrem no navegador'))
    this.visited.push(url)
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

  startWork(name: string, board: string): Work {
    return this.works.start(name, board)
  }

  endWork(id: string): void {
    this.works.end(id)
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
    const table = this.handlers as Partial<Record<string, (author: Author, args: unknown) => unknown>>
    const handle = table[command.cmd as string]
    if (handle == null) throw new MorganError('invalid', 'Comando desconhecido')
    return handle(author, 'args' in command ? command.args : undefined)
  }

  /** One handler per command, so adding a command is one line. */
  private readonly handlers: { [C in Command as C['cmd']]: (author: Author, args: Args<C>) => unknown } = {
    listBoards: () => this.list(),
    createBoard: (author, args) => this.create(author, args.title, args.layout),
    renameBoard: (author, args) => this.rename(author, args.board, args.title),
    archiveBoard: (author, args) => this.archive(author, `morgan://board/${args.board}`),
    openBoard: (_author, args) => this.openBoard(args.board),
    read: (_author, args) => this.read(args.uri),
    createNote: (author, args) => createNote(this.store, author, args),
    updateNote: (author, args) => updateNote(this.store, author, args),
    createLine: (author, args) => createLine(this.store, author, args),
    moveNote: (author, args) => moveNote(this.store, author, args),
    sendNote: (author, args) => sendNote(this.store, author, args),
    addColumn: (author, args) => addColumn(this.store, author, args),
    updateColumn: (author, args) => updateColumn(this.store, author, args),
    moveColumn: (author, args) => moveColumn(this.store, author, args),
    removeColumn: (author, args) => removeColumn(this.store, author, args),
    archive: (author, args) => this.archive(author, args.uri),
    addAddendum: (author, args) => addAddendum(this.store, author, args),
    removeAddendum: (author, args) => removeAddendum(this.store, author, args),
    undo: (author, args) => this.store.revert(author, [args.change]),
    revert: (author, args) => this.store.revert(author, args.changes),
    search: (_author, args) => search(this.store, this.list(), args),
    listWorks: () => this.works.active(),
    previews: () => this.list().map((board) => content(this.store, board)),
    recents: () => recents(this.store, this.list()),
    settings: () => ({ database: null, agents: this.store.agents() }),
    createDiagram: (author, args) => createDiagram(this.store, author, args),
    updateDiagram: (author, args) => updateDiagram(this.store, author, args),
    editNotation: (author, args) => editNotation(this.store, author, args),
    enterDiagram: (author, args) => enterDiagram(this.store, author, args),
    leaveDiagram: (author, args) => leaveDiagram(this.store, author, args),
    createMember: (author, args) => createMember(this.store, author, args),
    createEdge: (author, args) => createEdge(this.store, author, args),
    updateEdge: (author, args) => updateEdge(this.store, author, args),
    diagramApply: (author, args) => diagramApply(this.store, author, args),
    changeConflicts: (_author, args) => this.store.conflicts(args.changes),
    ...mailboxHandlers(() => this.store, (agent, thread) => this.woken.push({ agent, thread })),
    export: () => ({
      format: 'morgan', version: 3, exportedAt: this.store.now(),
      boards: this.list().map((board) => content(this.store, board)),
    }),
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
    const match = /^morgan:\/\/(board|note|line|diagram|addendum|change)\/([\w-]+)\/?$/.exec(uri)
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
