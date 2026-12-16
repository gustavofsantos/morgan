import type { Board, Note, RecentNote } from '@morgan/protocol'

import type { Store } from './store'

const MAX_RECENTS = 4

/** The same as the core: the live notes the person wrote last, on boards still there. */
export function recents(store: Store, boards: Board[]): RecentNote[] {
  const titles = new Map(boards.map((board) => [board.id, board.title]))
  return store.touched().flatMap(([id, touchedAt]): RecentNote[] => {
    const record = store.get('note', id)
    if (record == null || record.archivedAt != null) return []
    const note = { ...record, addenda: [] } as unknown as Note
    const boardTitle = titles.get(note.boardId)
    return boardTitle == null ? [] : [{ note, boardTitle, touchedAt }]
  }).slice(0, MAX_RECENTS)
}
