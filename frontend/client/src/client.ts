import type {
  Addendum, Board, BoardContent, Command, ErrorCode, Event, Export, Item, Layout, Line, Note, NoteInit, NotePatch, RecentNote, Revert,
  SearchResults, Settings, Work, Written,
} from '@morgan/protocol'

/** What the app hears without asking. */
export type Signal =
  | { kind: 'event'; event: Event }
  /** An agent's work on a board started or ended. */
  | { kind: 'work'; work: Work }
  /** The connection to Morgan was lost and made again: refetch everything. */
  | { kind: 'reconnected' }

/** The port the app talks through. The Tauri shell, the browser and tests each bring one. */
export interface MorganClient {
  /** Runs a command; rejects with a {@link MorganError}. */
  request(command: Command): Promise<unknown>
  subscribe(listener: (signal: Signal) => void): () => void
  /** Addresses (`morgan://…`) the system asks the app to open, such as a deep link. */
  onOpen(listener: (uri: string) => void): () => void
  copyText(text: string): Promise<void>
  /** Saves a file where the person keeps downloads; resolves to where it went. */
  saveFile(name: string, text: string): Promise<string>
  /** Opens an http(s) link in the person's browser. */
  openUrl(url: string): Promise<void>
}

export class MorganError extends Error {
  readonly code: ErrorCode

  constructor(code: ErrorCode, message: string) {
    super(message)
    this.code = code
  }

  static from(error: unknown): MorganError {
    if (error instanceof MorganError) return error
    if (typeof error === 'object' && error != null && 'code' in error && 'message' in error) {
      return new MorganError(error.code as ErrorCode, String(error.message))
    }
    return new MorganError('unavailable', String(error))
  }
}

/** Typed commands over a {@link MorganClient}. */
export class Morgan {
  readonly client: MorganClient

  constructor(client: MorganClient) {
    this.client = client
  }

  private async run<T>(command: Command): Promise<T> {
    try {
      return (await this.client.request(command)) as T
    } catch (error) {
      throw MorganError.from(error)
    }
  }

  listBoards(): Promise<Board[]> {
    return this.run({ cmd: 'listBoards' })
  }

  createBoard(title: string, layout: Layout): Promise<Written<Board>> {
    return this.run({ cmd: 'createBoard', args: { title, layout } })
  }

  renameBoard(board: string, title: string): Promise<Written<Board>> {
    return this.run({ cmd: 'renameBoard', args: { board, title } })
  }

  archiveBoard(board: string): Promise<Written<Item>> {
    return this.run({ cmd: 'archiveBoard', args: { board } })
  }

  openBoard(board: string): Promise<BoardContent> {
    return this.run({ cmd: 'openBoard', args: { board } })
  }

  read(uri: string): Promise<Item> {
    return this.run({ cmd: 'read', args: { uri } })
  }

  createNote(board: string, note: NoteInit): Promise<Written<Note>> {
    return this.run({ cmd: 'createNote', args: { board, note } })
  }

  updateNote(note: string, patch: NotePatch): Promise<Written<Note>> {
    return this.run({ cmd: 'updateNote', args: { note, patch } })
  }

  createLine(board: string, from: string, to: string): Promise<Written<Line>> {
    return this.run({ cmd: 'createLine', args: { board, from, to } })
  }

  /** Moves a card to `column`, at `index` among its other cards (0 is the top). */
  moveNote(note: string, column: string, index = 0): Promise<Written<Note>> {
    return this.run({ cmd: 'moveNote', args: { note, column, index } })
  }

  /** Takes a note off its whiteboard to the top of the taskboard's first column. */
  sendNote(note: string, board: string): Promise<Written<Note>> {
    return this.run({ cmd: 'sendNote', args: { note, board } })
  }

  renameColumn(board: string, column: string, name: string): Promise<Written<Board>> {
    return this.run({ cmd: 'renameColumn', args: { board, column, name } })
  }

  /** Adds a dated addendum to a note; the note's text stays. */
  addAddendum(note: string, text: string): Promise<Written<Addendum>> {
    return this.run({ cmd: 'addAddendum', args: { note, text } })
  }

  /** Removes an addendum; Undo of its change brings it back. */
  removeAddendum(addendum: string): Promise<Written<Addendum>> {
    return this.run({ cmd: 'removeAddendum', args: { addendum } })
  }

  /** Archives a board, a note or a line by address. */
  archive(uri: string): Promise<Written<Item>> {
    return this.run({ cmd: 'archive', args: { uri } })
  }

  undo(change: string): Promise<Written<Revert>> {
    return this.run({ cmd: 'undo', args: { change } })
  }

  /** Takes several changes back as one, such as everything an agent did on a board. */
  revert(changes: string[]): Promise<Written<Revert>> {
    return this.run({ cmd: 'revert', args: { changes } })
  }

  /** The agents' works in progress. */
  listWorks(): Promise<Work[]> {
    return this.run({ cmd: 'listWorks' })
  }

  /** Boards by title and notes by text; notes of `board` first. */
  search(query: string, board: string | null = null): Promise<SearchResults> {
    return this.run({ cmd: 'search', args: { query, board } })
  }

  /** The boards of Início, in its order, with their notes and lines; opens nothing. */
  previews(): Promise<BoardContent[]> {
    return this.run({ cmd: 'previews' })
  }

  /** The notes and cards the person wrote last, newest first. */
  recents(): Promise<RecentNote[]> {
    return this.run({ cmd: 'recents' })
  }

  /** What Configurações shows: where the data lives and the agents that wrote. */
  settings(): Promise<Settings> {
    return this.run({ cmd: 'settings' })
  }

  /** Every live board with its notes and lines, without history. */
  export(): Promise<Export> {
    return this.run({ cmd: 'export' })
  }
}
