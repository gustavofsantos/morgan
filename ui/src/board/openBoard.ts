// One open board in the UI: its records in the scene store, its content docs in Automerge replicas,
// the view the DOM board reads, and the queue that saves both to the core in order.
import { saveChanges, writeBoardOps } from './core'
import { createBoardView, type BoardViewStore } from './boardView'
import type { BoardReplicas } from './replicas'
import { createSaveQueue, type SaveQueue } from './saveQueue'
import { createSceneStore, type SceneStore } from './scene/store'
import type { RecordSnapshot } from './scene/types'

/** Why the core refused the last board batch (it was rolled back); empty when none, or once a later batch is taken. */
export type Rejections = { subscribe: (listener: () => void) => () => void; get: () => string }

export type OpenBoard = {
  id: string
  scene: SceneStore
  replicas: BoardReplicas
  view: BoardViewStore
  saves: SaveQueue
  rejections: Rejections
}

export type OpenBoardInput = {
  replicas: BoardReplicas
  records: RecordSnapshot
  cursor: number
  /** An earlier version (#154): nothing it shows is saved, and every board edit is refused. */
  readOnly?: boolean
}

/** Why an edit on an earlier version is refused. */
export const READ_ONLY_MESSAGE = 'This is an earlier version of the board. Go back to now to edit it.'

/** Sends every unacknowledged content change in one call, so the core stores them in one transaction. */
async function saveContents(replicas: BoardReplicas): Promise<void> {
  const pending = replicas.pending()
  if (pending.length === 0) return
  await saveChanges(pending)
  replicas.ack(pending)
}

function createRejections(): Rejections & { set: (message: string) => void } {
  const listeners = new Set<() => void>()
  let message = ''
  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    get: () => message,
    set(next) {
      if (next === message) return
      message = next
      for (const listener of listeners) listener()
    },
  }
}

/** Builds an open board over loaded content replicas and the board's records at `cursor`. */
export function createOpenBoard({ replicas, records, cursor, readOnly = false }: OpenBoardInput): OpenBoard {
  const id = replicas.snapshot().id
  const rejections = createRejections()
  const saves = createSaveQueue(
    readOnly
      ? { saveContents: () => Promise.resolve(), writeBatch: () => Promise.reject(new Error(READ_ONLY_MESSAGE)) }
      : { saveContents: () => saveContents(replicas), writeBatch: (batch) => writeBoardOps(id, batch.batchId, batch.ops) },
  )
  const scene = createSceneStore({
    // A batch the core takes clears the notice about an earlier refused one.
    write: (batch) => saves.writeBatch(batch).then(() => rejections.set('')),
    onRejected: (_batchId, error) => rejections.set(error instanceof Error ? error.message : String(error)),
  })
  scene.load(records, cursor)
  return { id, scene, replicas, view: createBoardView(scene, id), saves, rejections }
}
