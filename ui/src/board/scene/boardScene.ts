// An open board wired to the core: open its records and content docs, and poll what others wrote.
// One poll feeds both sides under one cursor (the scene store's): content doc changes go to the
// replicas, board ops to the scene store. Our own batches go out through the board's save queue.
import { openBoardRecords, openDefaultBoard, pollBoardChanges } from '../core'
import { fromBase64 } from '../base64'
import { createOpenBoard, type OpenBoard } from '../openBoard'
import { loadReplicas } from '../loadReplicas'

/** Opens a board's records and content docs; the launch board when `boardId` is null. */
export async function openBoardScene(boardId: string | null): Promise<OpenBoard> {
  const opened = boardId === null ? await openDefaultBoard() : await openBoardRecords(boardId)
  const replicas = await loadReplicas(opened.boardId, opened.contents)
  return createOpenBoard({ replicas, records: opened.records, cursor: opened.cursor })
}

/** Opens the board as it was at `atSeq`, read-only (#154). It is never polled or saved. */
export async function openBoardVersion(boardId: string, atSeq: number): Promise<OpenBoard> {
  const opened = await openBoardRecords(boardId, atSeq)
  const replicas = await loadReplicas(opened.boardId, opened.contents)
  return createOpenBoard({ replicas, records: opened.records, cursor: opened.cursor, readOnly: true })
}

/** One poll: applies the content changes and ops written since the board's cursor. Throws when the core is unreachable; the cursor stays put. */
export async function pollBoardScene(board: OpenBoard): Promise<void> {
  const update = await pollBoardChanges(board.id, board.scene.cursor)
  board.replicas.receive(update.docs.map(({ docId, changes }) => ({ docId, bytes: fromBase64(changes) })))
  board.scene.applyRemote(update.ops, update.cursor)
}
