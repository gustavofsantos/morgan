import type { Board, NoteHit, SearchResults, TaskHit } from '@morgan/protocol'

import { liveNotes } from './store'
import type { Store } from './store'
import { filled } from './task-runs'
import { liveTasks } from './tasks'

const MAX_BOARDS = 20
const MAX_NOTES = 50

/** Lower case without accents, so "Política" matches "politica" (as the Rust core does). */
export function fold(text: string): string {
  return text.toLowerCase().normalize('NFD').replaceAll(/\p{Mn}/gu, '')
}

const matches = (text: string, words: string[]) => {
  const folded = fold(text)
  return words.every((word) => folded.includes(word))
}

/** The same search as the core: every word, current board first, then boards as Início orders them. */
export function search(store: Store, boards: Board[], args: { query: string; board: string | null }): SearchResults {
  const words = fold(args.query).split(/\s+/).filter((word) => word !== '')
  if (words.length === 0) return { boards: [], notes: [], tasks: [] }
  const ordered = boards.toSorted((a, b) => Number(a.id !== args.board) - Number(b.id !== args.board))
  const notes: NoteHit[] = ordered.flatMap((board) =>
    liveNotes(store, board.id)
      .filter((note) => matches(note.text, words))
      .toSorted((a, b) => b.z - a.z)
      .map((note) => ({ note: { ...note, addenda: [] }, boardTitle: board.title })))
  const tasks: TaskHit[] = ordered.flatMap((board) => liveTasks(store, board.id)
    .map((task) => filled({ store }, board, task))
    .filter((task) => matches(`${task.key} ${task.title} ${task.description}`, words))
    .map((task) => ({ task, boardTitle: board.title })))
  return {
    boards: ordered.filter((board) => matches(board.title, words)).slice(0, MAX_BOARDS),
    notes: notes.slice(0, MAX_NOTES),
    tasks: tasks.slice(0, MAX_NOTES),
  }
}
