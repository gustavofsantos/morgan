import type {
  Addendum, Applied, Arrow, Board, BoardContent, Command, DiagramOp, DiagramPatch, Diagram, EdgePatch, ErrorCode, Event, Export, Item,
  Layout, Line, MemberInit, Note, NoteInit, NotePatch, NotationChange, RecentNote, Revert, SearchResults, Settings, StatusCategory, Task,
  TaskInit, TaskPatch, Work, Written,
} from '@morgan/protocol'

import { Mailboxes } from './mailboxes'
import { Projects } from './projects'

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
  /** Agents, their mailboxes and threads. */
  readonly mail: Mailboxes
  /** Projects and what is linked to them. */
  readonly projects: Projects

  constructor(client: MorganClient) {
    this.client = client
    this.mail = new Mailboxes(async (command) => this.run(command))
    this.projects = new Projects(async (command) => this.run(command))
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

  /** A new task at the top of its status (the first backlog status when absent). */
  createTask(board: string, task: TaskInit): Promise<Written<Task>> {
    return this.run({ cmd: 'createTask', args: { board, task } })
  }

  /** Changes a task; giving it to an agent sends it to the agent's mailbox. */
  updateTask(task: string, patch: TaskPatch): Promise<Written<Task>> {
    return this.run({ cmd: 'updateTask', args: { task, patch } })
  }

  /** Moves a task to `status`, at `index` among its other tasks (0 is the top). */
  moveTask(task: string, status: string, index = 0): Promise<Written<Task>> {
    return this.run({ cmd: 'moveTask', args: { task, status, index } })
  }

  /** A task on the taskboard `board` from a whiteboard note, which stays where it is. */
  taskFromNote(note: string, board: string): Promise<Written<Task>> {
    return this.run({ cmd: 'createTaskFromNote', args: { note, board } })
  }

  /** A new status of `category`, at `index` among that category's statuses (the end when null). */
  addStatus(board: string, status: { name: string; category: StatusCategory; index?: number | null }): Promise<Written<Board>> {
    return this.run({ cmd: 'addStatus', args: { board, name: status.name, category: status.category, index: status.index ?? null } })
  }

  renameStatus(board: string, status: string, name: string): Promise<Written<Board>> {
    return this.run({ cmd: 'renameStatus', args: { board, status, name } })
  }

  moveStatus(board: string, status: string, index: number): Promise<Written<Board>> {
    return this.run({ cmd: 'moveStatus', args: { board, status, index } })
  }

  /** Removes a status; its tasks go to the bottom of `to` (the first backlog status when null). */
  removeStatus(board: string, status: string, to: string | null = null): Promise<Written<Board>> {
    return this.run({ cmd: 'removeStatus', args: { board, status, to } })
  }

  setPrefix(board: string, prefix: string): Promise<Written<Board>> {
    return this.run({ cmd: 'setPrefix', args: { board, prefix } })
  }

  /** Adds a dated addendum to a note; the note's text stays. */
  addAddendum(note: string, text: string): Promise<Written<Addendum>> {
    return this.run({ cmd: 'addAddendum', args: { note, text } })
  }

  /** Removes an addendum; Undo of its change brings it back. */
  removeAddendum(addendum: string): Promise<Written<Addendum>> {
    return this.run({ cmd: 'removeAddendum', args: { addendum } })
  }

  /** Archives a board, a note, a task or a line by address. */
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

  /** The notes the person wrote last, newest first. */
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

  /** A diagram: a frame on a whiteboard, with the notation of `template`. */
  createDiagram(board: string, fields: { title: string; purpose: string; template: string; x: number; y: number }): Promise<Written<Diagram>> {
    return this.run({ cmd: 'createDiagram', args: { board, ...fields } })
  }

  updateDiagram(diagram: string, patch: DiagramPatch): Promise<Written<Diagram>> {
    return this.run({ cmd: 'updateDiagram', args: { diagram, patch } })
  }

  /** The person changes a type of a diagram's notation. */
  editNotation(diagram: string, change: NotationChange): Promise<Written<Diagram>> {
    return this.run({ cmd: 'editNotation', args: { diagram, change } })
  }

  /** A loose note joins a diagram as a member of `nodeType`. */
  enterDiagram(note: string, diagram: string, nodeType: string): Promise<Written<Note>> {
    return this.run({ cmd: 'enterDiagram', args: { note, diagram, node_type: nodeType } })
  }

  /** "Tirar do diagrama": the member becomes a loose note where it stands. */
  leaveDiagram(note: string): Promise<Written<Note>> {
    return this.run({ cmd: 'leaveDiagram', args: { note } })
  }

  createMember(diagram: string, member: MemberInit): Promise<Written<Note>> {
    return this.run({ cmd: 'createMember', args: { diagram, member } })
  }

  /** A typed connection between two members; `arrow` and `label` default to the type's arrow and none. */
  createEdge(diagram: string, edge: { from: string; to: string; edgeType: string; arrow?: Arrow | null; label?: string | null }): Promise<Written<Line>> {
    const { from, to, edgeType, arrow = null, label = null } = edge
    return this.run({ cmd: 'createEdge', args: { diagram, from, to, edge_type: edgeType, arrow, label } })
  }

  updateEdge(edge: string, patch: EdgePatch): Promise<Written<Line>> {
    return this.run({ cmd: 'updateEdge', args: { edge, patch } })
  }

  /** An agent's batch, applied only if `revision` is the diagram's current one. */
  diagramApply(diagram: string, revision: number, batch: DiagramOp[]): Promise<Written<Applied>> {
    return this.run({ cmd: 'diagramApply', args: { diagram, revision, batch } })
  }

  /** The addresses of the items these changes wrote that a later change wrote too. */
  changeConflicts(changes: string[]): Promise<string[]> {
    return this.run({ cmd: 'changeConflicts', args: { changes } })
  }
}
