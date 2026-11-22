// One queue for everything an open board sends to the core, so writes never overtake each other:
// - content saves (`save_changes`, scheduled by saveMachine.ts) and board batches (`write_board_ops`,
//   one per gesture from the scene store) run one at a time, in the order they were asked for;
// - a board batch first saves pending content, so the core has a post-it's content doc before the
//   node that places it (`open_board_records` loads the content of every placed node);
// - `idle` waits for both, for leaving a board without dropping an edit.
// The core orders fields last-writer-wins by seq, so two quick batches must reach it in order.
import type { Batch } from './scene/types'

export type SaveQueueOptions = {
  /** Sends every unacknowledged content change; resolves once the core stored them. */
  saveContents: () => Promise<void>
  /** Sends one board batch. */
  writeBatch: (batch: Batch) => Promise<unknown>
}

export type SaveQueue = {
  /** Saves pending content changes, after everything queued before. */
  saveContents: () => Promise<void>
  /** Saves pending content, then writes the batch. Rejects when either fails; the scene store rolls the batch back. */
  writeBatch: (batch: Batch) => Promise<unknown>
  /** Resolves once everything queued so far is sent and pending content is saved. */
  idle: () => Promise<void>
}

export function createSaveQueue(options: SaveQueueOptions): SaveQueue {
  let tail: Promise<unknown> = Promise.resolve()
  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task)
    // A failed task does not block the next one; its caller sees the failure.
    tail = run.catch(() => undefined)
    return run
  }
  return {
    saveContents: () => enqueue(options.saveContents),
    writeBatch: (batch) =>
      enqueue(async () => {
        await options.saveContents()
        return options.writeBatch(batch)
      }),
    idle: () => enqueue(options.saveContents),
  }
}
