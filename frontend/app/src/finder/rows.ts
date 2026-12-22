import type { Board, Layout, Note, NoteHit, RecentNote, SearchResults, TaskHit } from '@morgan/protocol'

import { plainLines, plainTitle } from '../markdown/plain'
import { ago } from '../ui/time'

/** What choosing a row does. */
export type Action =
  | { kind: 'board'; id: string }
  | { kind: 'note'; board: string; note: string }
  | { kind: 'task'; board: string; task: string }
  | { kind: 'create'; layout: Layout }
  | { kind: 'newBoard' }
  | { kind: 'addNote' }
  | { kind: 'write'; text: string }
  | { kind: 'home' }
  | { kind: 'settings' }

export type Icon = 'whiteboard' | 'taskboard' | 'note' | 'card' | 'command'

export interface Row {
  key: string
  icon: Icon
  title: string
  /** Where the query matched in `title`, as [start, end) ranges. */
  marks: [number, number][]
  /** Where the result lives, such as "em Plano". */
  detail: string | null
  /** The kind at the right of the row, such as "note". */
  label: string | null
  /** The command's shortcut. */
  keys?: string
  action: Action
}

export interface Group { name: string; rows: Row[] }

/** What a chosen row asks of the app, or of the whiteboard on screen. */
export type Request =
  | { to: 'app'; event: { type: 'open'; id: string; note?: string } | { type: 'home' } | { type: 'create'; layout: Layout } | { type: 'newBoard' } | { type: 'openSettings' } }
  | { to: 'board'; event: { type: 'addNote' } | { type: 'paste'; text: string } }

export function request(action: Action): Request {
  switch (action.kind) {
    case 'board': return { to: 'app', event: { type: 'open', id: action.id } }
    case 'note': return { to: 'app', event: { type: 'open', id: action.board, note: action.note } }
    case 'task': return { to: 'app', event: { type: 'open', id: action.board, note: action.task } }
    case 'create': return { to: 'app', event: { type: 'create', layout: action.layout } }
    case 'home': return { to: 'app', event: { type: 'home' } }
    case 'newBoard': return { to: 'app', event: { type: 'newBoard' } }
    case 'settings': return { to: 'app', event: { type: 'openSettings' } }
    case 'addNote': return { to: 'board', event: { type: 'addNote' } }
    case 'write': return { to: 'board', event: { type: 'paste', text: action.text } }
  }
}

export interface Found { groups: Group[]; nothing: string | null }

/** Where the palette opened: the board on screen, if any. */
export interface Here { board: Board | null }

/** What the palette knows before searching. */
export interface Place { boards: Board[]; here: Here; recents: RecentNote[] }

const PER_GROUP = 3
const RECENT = 4
const SNIPPET = 48

/** Lower case without accents, so "Política" matches "politica", as the core searches. */
export const fold = (text: string) => text.toLowerCase().normalize('NFD').replaceAll(/\p{Mn}/gu, '')

export const words = (query: string) => fold(query).split(/\s+/).filter((word) => word !== '')

/** The ranges of `text` that each word matches, accents and case aside. */
export function marks(text: string, found: string[]): [number, number][] {
  let folded = ''
  const at: number[] = []
  for (let index = 0; index < text.length; index += 1) {
    const part = fold(text[index])
    folded += part
    for (let count = 0; count < part.length; count += 1) at.push(index)
  }
  const ranges = found.flatMap((word): [number, number][] => {
    const start = folded.indexOf(word)
    return start < 0 ? [] : [[at[start], at[start + word.length - 1] + 1]]
  })
  return ranges.toSorted((a, b) => a[0] - b[0])
}

const command = (title: string, action: Action, keys?: string): Row =>
  ({ key: `cmd:${title}`, icon: 'command', title, marks: [], detail: null, label: null, keys, action })

const addNote = command('New note on this board', { kind: 'addNote' })
const settings = command('Settings', { kind: 'settings' }, '⌘,')

/** The commands, as the place allows: a note only on a whiteboard. */
function commands(here: Here): Row[] {
  return [
    command('New whiteboard', { kind: 'create', layout: 'whiteboard' }),
    command('New kanban', { kind: 'create', layout: 'taskboard' }),
    ...(here.board?.layout === 'whiteboard' ? [addNote] : []),
    ...(here.board == null ? [] : [command('Go to Home', { kind: 'home' })]),
    settings,
  ]
}

/** The three commands offered before anything is typed. */
const first = (here: Here): Row[] =>
  [command('New board', { kind: 'newBoard' }), ...(here.board?.layout === 'whiteboard' ? [addNote] : []), settings]

const KIND: Record<Layout, string> = { whiteboard: 'whiteboard', taskboard: 'kanban' }

const boardRow = (board: Board, query: string[], detail: string): Row => ({
  key: `board:${board.id}`, icon: board.layout, title: board.title, marks: marks(board.title, query),
  detail, label: KIND[board.layout], action: { kind: 'board', id: board.id },
})

const piece = (text: string) => (text.length > SNIPPET ? `${text.slice(0, SNIPPET).trimEnd()}…` : text)

/** What a note that is only a block reads as. */
function blockKind(text: string): string {
  const [, lang = ''] = /^\s*(?:`{3,}|~{3,})\s*(\w*)/.exec(text) ?? []
  if (lang === 'math') return 'Equation'
  return lang === 'mermaid' ? 'Diagram' : 'Code'
}

/**
 * A note reads as its first line, then a piece of the rest: the line that matched, when one did. Without
 * Markdown marks, and without the source of its diagrams and equations: the search finds them, the row
 * shows the words.
 */
export function noteTitle(note: Pick<Note, 'text'>, query: string[] = []): string {
  const [first = blockKind(note.text), ...rest] = plainLines(note.text.trim()).filter((line) => line.trim() !== '')
  const lines = rest.map((line) => line.replaceAll(/\s+/g, ' ').trim()).filter((line) => line !== '')
  if (lines.length === 0) return first
  const hit = marks(first, query).length > 0 ? undefined : lines.find((line) => marks(line, query).length > 0)
  return `${first} · ${piece(hit ?? lines.join(' '))}`
}

const noteRow = (hit: NoteHit, query: string[], { here }: { boards: Board[]; here: Here }): Row => {
  const title = noteTitle(hit.note, query)
  return {
    key: `note:${hit.note.id}`, icon: 'note', title, marks: marks(title, query),
    detail: hit.note.boardId === here.board?.id ? null : `in ${hit.boardTitle}`, label: 'note',
    action: { kind: 'note', board: hit.note.boardId, note: hit.note.id },
  }
}

/** A task reads as its key and title, and says its status, with its board when it is elsewhere. */
const taskRow = (hit: TaskHit, query: string[], { boards, here }: { boards: Board[]; here: Here }): Row => {
  const title = `${hit.task.key} ${hit.task.title}`
  const status = boards.find((board) => board.id === hit.task.boardId)?.statuses.find((known) => known.id === hit.task.status)?.name ?? null
  const where = hit.task.boardId === here.board?.id ? status : [`in ${hit.boardTitle}`, status].filter(Boolean).join(' · ')
  return {
    key: `task:${hit.task.id}`, icon: 'card', title, marks: marks(title, query), detail: where, label: 'task',
    action: { kind: 'task', board: hit.task.boardId, task: hit.task.id },
  }
}

const group = (name: string, rows: Row[]): Group[] => (rows.length === 0 ? [] : [{ name, rows: rows.slice(0, PER_GROUP) }])

const touched = (board: Board) => Math.max(board.openedAt ?? 0, board.createdAt)

/** A recent note reads by its first line alone, and always says where it is. */
const recentRow = (recent: RecentNote, boards: Board[]): Row =>
  ({ ...noteRow(recent, [], { boards, here: { board: null } }), title: plainTitle(recent.note.text) })

/** With nothing typed: what was touched last (boards, notes and cards) and three commands. */
function empty({ boards, here, recents }: Place): Found {
  const rows = [
    ...boards.map((board) => ({ at: touched(board), row: boardRow(board, [], 'Board') })),
    ...recents.map((recent) => ({ at: recent.touchedAt, row: recentRow(recent, boards) })),
  ].toSorted((a, b) => b.at - a.at).slice(0, RECENT).map(({ row }) => row)
  const recent = rows.length === 0 ? [] : [{ name: 'Recent', rows }]
  return { groups: [...recent, { name: 'Commands', rows: first(here) }], nothing: null }
}

/** After ">": only commands. */
function onlyCommands(query: string, here: Here): Found {
  const wanted = words(query)
  const rows = commands(here)
    .filter((row) => wanted.every((word) => fold(row.title).includes(word)))
    .map((row) => ({ ...row, marks: marks(row.title, wanted) }))
  return { groups: rows.length === 0 ? [] : [{ name: 'Commands', rows }], nothing: rows.length === 0 ? `No command for “${query.trim()}”.` : null }
}

const boardOf = (action: Action) => (action.kind === 'note' || action.kind === 'task' ? action.board : null)

/** Search results in groups: this board's notes and tasks first, then boards, the other notes and the tasks. */
function results(query: string, found: SearchResults, { boards, here }: Place): Found {
  const wanted = words(query)
  const hits = [...found.notes.map((hit) => noteRow(hit, wanted, { boards, here })), ...found.tasks.map((hit) => taskRow(hit, wanted, { boards, here }))]
  const inHere = hits.filter((row) => here.board != null && boardOf(row.action) === here.board.id)
  const others = hits.filter((row) => !inHere.includes(row))
  const changed = (board: Board) => ago(touched(board))
  const groups = [
    ...group('On this board', inHere),
    ...group('Boards', found.boards.map((board) => boardRow(board, wanted, changed(board)))),
    ...group('Notes', others.filter((row) => row.icon === 'note')),
    ...group('Tasks', others.filter((row) => row.icon === 'card')),
  ]
  if (groups.length > 0) return { groups, nothing: null }
  const text = query.trim()
  const create: Row[] = here.board?.layout === 'whiteboard'
    ? [{ key: 'write', icon: 'note', title: `Create a note with “${text}”`, marks: [], detail: 'on this board', label: '↵', action: { kind: 'write', text } }]
    : []
  return { groups: create.length === 0 ? [] : [{ name: '', rows: create }], nothing: `Nothing for “${text}”.` }
}

/**
 * What the palette shows for a query. `found` is the search for that same query, or null while it
 * runs; the palette then keeps showing what it had.
 */
export function find(query: string, found: SearchResults | null, place: Place): Found | null {
  if (query.trim() === '') return empty(place)
  if (query.trimStart().startsWith('>')) return onlyCommands(query.trimStart().slice(1), place.here)
  return found == null ? null : results(query, found, place)
}

export const rowsOf = (found: Found) => found.groups.flatMap((group) => group.rows)
