import type { Board, Layout, Note, NoteHit, SearchResults } from '@morgan/protocol'

/** What choosing a row does. */
export type Action =
  | { kind: 'board'; id: string }
  | { kind: 'note'; board: string; note: string }
  | { kind: 'create'; layout: Layout }
  | { kind: 'addNote' }
  | { kind: 'write'; text: string }
  | { kind: 'home' }
  | { kind: 'settings' }

export type Icon = 'whiteboard' | 'taskboard' | 'note' | 'command'

export interface Row {
  key: string
  icon: Icon
  title: string
  /** Where the query matched in `title`, as [start, end) ranges. */
  marks: [number, number][]
  /** Where the result lives, such as "em Plano". */
  detail: string | null
  /** The kind at the right of the row, such as "nota". */
  label: string | null
  action: Action
}

export interface Group { name: string; rows: Row[] }

/** What a chosen row asks of the app, or of the whiteboard on screen. */
export type Request =
  | { to: 'app'; event: { type: 'open'; id: string; note?: string } | { type: 'home' } | { type: 'create'; layout: Layout } | { type: 'openSettings' } }
  | { to: 'board'; event: { type: 'addNote' } | { type: 'paste'; text: string } }

export function request(action: Action): Request {
  switch (action.kind) {
    case 'board': return { to: 'app', event: { type: 'open', id: action.id } }
    case 'note': return { to: 'app', event: { type: 'open', id: action.board, note: action.note } }
    case 'create': return { to: 'app', event: { type: 'create', layout: action.layout } }
    case 'home': return { to: 'app', event: { type: 'home' } }
    case 'settings': return { to: 'app', event: { type: 'openSettings' } }
    case 'addNote': return { to: 'board', event: { type: 'addNote' } }
    case 'write': return { to: 'board', event: { type: 'paste', text: action.text } }
  }
}

export interface Found { groups: Group[]; nothing: string | null }

/** Where the palette opened: the board on screen, if any. */
export interface Here { board: Board | null }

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

/** The commands, as the place allows: a note only on a whiteboard. */
function commands(here: Here): Row[] {
  const list: [string, Icon, Action][] = [
    ['Novo quadro whiteboard', 'whiteboard', { kind: 'create', layout: 'whiteboard' }],
    ['Novo quadro taskboard', 'taskboard', { kind: 'create', layout: 'taskboard' }],
    ['Nova nota neste quadro', 'note', { kind: 'addNote' }],
    ['Ir para o Início', 'command', { kind: 'home' }],
    ['Configurações', 'command', { kind: 'settings' }],
  ]
  return list
    .filter(([, , action]) => action.kind !== 'addNote' || here.board?.layout === 'whiteboard')
    .filter(([, , action]) => action.kind !== 'home' || here.board != null)
    .map(([title, icon, action]) => ({ key: `cmd:${title}`, icon, title, marks: [], detail: null, label: null, action }))
}

const boardRow = (board: Board, query: string[]): Row => ({
  key: `board:${board.id}`, icon: board.layout, title: board.title, marks: marks(board.title, query),
  detail: null, label: board.layout, action: { kind: 'board', id: board.id },
})

/** A note reads as its first line, then a piece of the rest. */
export function noteTitle(note: Pick<Note, 'text'>): string {
  const [first, ...rest] = note.text.trim().split('\n')
  const more = rest.join(' ').replaceAll(/\s+/g, ' ').trim()
  if (more === '') return first
  return `${first} · ${more.length > SNIPPET ? `${more.slice(0, SNIPPET).trimEnd()}…` : more}`
}

const noteRow = ({ note, boardTitle }: NoteHit, query: string[], here: Here): Row => {
  const title = noteTitle(note)
  return {
    key: `note:${note.id}`, icon: 'note', title, marks: marks(title, query),
    detail: note.boardId === here.board?.id ? null : `em ${boardTitle}`, label: 'nota',
    action: { kind: 'note', board: note.boardId, note: note.id },
  }
}

const group = (name: string, rows: Row[]): Group[] => (rows.length === 0 ? [] : [{ name, rows: rows.slice(0, PER_GROUP) }])

/** With nothing typed: recent boards and three commands. */
function empty(boards: Board[], here: Here): Found {
  const recent = boards.slice(0, RECENT).map((board) => boardRow(board, []))
  return { groups: [...group('Recentes', recent), { name: 'Comandos', rows: commands(here).slice(0, 3) }], nothing: null }
}

/** After ">": only commands. */
function onlyCommands(query: string, here: Here): Found {
  const wanted = words(query)
  const rows = commands(here)
    .filter((row) => wanted.every((word) => fold(row.title).includes(word)))
    .map((row) => ({ ...row, marks: marks(row.title, wanted) }))
  return { groups: rows.length === 0 ? [] : [{ name: 'Comandos', rows }], nothing: rows.length === 0 ? `Nenhum comando para “${query.trim()}”.` : null }
}

/** Search results in groups: this board's notes first, then boards and the other notes. */
function results(query: string, found: SearchResults, here: Here): Found {
  const wanted = words(query)
  const hits = found.notes.map((hit) => noteRow(hit, wanted, here))
  const inHere = hits.filter((row) => row.action.kind === 'note' && row.action.board === here.board?.id)
  const groups = [
    ...group('Neste quadro', inHere),
    ...group('Quadros', found.boards.map((board) => boardRow(board, wanted))),
    ...group('Notas', hits.filter((row) => !inHere.includes(row))),
  ]
  if (groups.length > 0) return { groups, nothing: null }
  const text = query.trim()
  const create: Row[] = here.board?.layout === 'whiteboard'
    ? [{ key: 'write', icon: 'note', title: `Criar uma nota com “${text}”`, marks: [], detail: 'neste quadro', label: null, action: { kind: 'write', text } }]
    : []
  return { groups: create.length === 0 ? [] : [{ name: '', rows: create }], nothing: `Nada para “${text}”.` }
}

/**
 * What the palette shows for a query. `found` is the search for that same query, or null while it
 * runs; the palette then keeps showing what it had.
 */
export function find(query: string, found: SearchResults | null, { boards, here }: { boards: Board[]; here: Here }): Found | null {
  if (query.trim() === '') return empty(boards, here)
  if (query.trimStart().startsWith('>')) return onlyCommands(query.trimStart().slice(1), here)
  return found == null ? null : results(query, found, here)
}

export const rowsOf = (found: Found) => found.groups.flatMap((group) => group.rows)
