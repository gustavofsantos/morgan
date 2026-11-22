// The scene store wired to the core for one board: open its records, write our batches, and poll the
// ops that others wrote. Only this file and the scene's `core.ts` calls connect the two.
import { openBoardRecords, pollBoardChanges, writeBoardOps } from '../core'
import { createSceneStore, type SceneStore } from './store'

/** Opens a board's records into a new scene store. Our batches go to the core as `write_board_ops`. */
export async function openBoardScene(boardId: string, onRejected?: (batchId: string, error: unknown) => void): Promise<SceneStore> {
  const opened = await openBoardRecords(boardId)
  const store = createSceneStore({
    write: (batch) => writeBoardOps(boardId, batch.batchId, batch.ops),
    onRejected,
  })
  store.load(opened.records, opened.cursor)
  return store
}

/** One poll: applies the ops written since the store's cursor. Throws when the core is unreachable; the cursor stays put. */
export async function pollBoardScene(boardId: string, store: SceneStore): Promise<void> {
  const update = await pollBoardChanges(boardId, store.cursor)
  store.applyRemote(update.ops, update.cursor)
}
