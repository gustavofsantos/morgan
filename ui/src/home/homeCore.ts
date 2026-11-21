// The core calls behind Home: load the boards and tags, run a board command, and watch the store's
// change sequence. homeMachine takes these as actors; this file is what the app wires in.
import { createBoard, latestChangeSeq, listBoards, renameBoard, setBoardArchived, setBoardPinned, type BoardInfo } from '../board/core'
import { tagsOf, tagsTree, untaggedItems, type TagRef } from '../tags/core'
import { NEW_BOARD_TITLE, type HomeCommand } from './homeMachine'
import type { HomeData } from './homeList'

/** How often Home asks the core whether anything changed. Same cadence as the open board's poll. */
export const WATCH_INTERVAL_MS = 250

/** Every board, its direct tags, the tag tree, and the untagged boards. */
export async function loadHome(): Promise<HomeData> {
  const [boards, tags, untagged] = await Promise.all([listBoards(), tagsTree(), untaggedItems()])
  const entries = await Promise.all(boards.map(async (board: BoardInfo) => [board.board_id, await tagsOf(board.board_id)] as const))
  const tagsByBoard = new Map<string, readonly TagRef[]>(entries)
  const untaggedBoards = new Set(untagged.filter((item) => item.target_kind === 'board').map((item) => item.target_id))
  return { boards, tags, tagsByBoard, untagged: untaggedBoards, loadedAt: Date.now() }
}

/** Runs one board command, then loads the list again. A create also reports the new board's id. */
export async function runHomeCommand(command: HomeCommand): Promise<{ data: HomeData; createdId: string | null }> {
  let createdId: string | null = null
  if (command.kind === 'create') createdId = (await createBoard(NEW_BOARD_TITLE)).board_id
  else if (command.kind === 'rename') await renameBoard(command.boardId, command.title)
  else if (command.kind === 'pin') await setBoardPinned(command.boardId, command.pinned)
  else await setBoardArchived(command.boardId, command.archived)
  return { data: await loadHome(), createdId }
}

/**
 * Calls `changed` once when watching starts, then whenever the change sequence moves. The first
 * call covers anything written before the list was read. Returns the stop function.
 */
export function watchChanges(changed: () => void): () => void {
  let last = -1
  let polling = false
  let stopped = false
  const tick = async () => {
    if (polling) return
    polling = true
    try {
      const seq = await latestChangeSeq()
      if (stopped || seq === last) return
      last = seq
      changed()
    } catch {
      // Try again on the next tick.
    } finally {
      polling = false
    }
  }
  void tick()
  const interval = window.setInterval(() => void tick(), WATCH_INTERVAL_MS)
  return () => {
    stopped = true
    window.clearInterval(interval)
  }
}
