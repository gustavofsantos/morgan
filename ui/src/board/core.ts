// The only module that talks to the core for board data. A different transport
// (see the headless e2e setup) replaces these three calls and nothing else.
import { invokeCore } from '../transport'
import { toBase64 } from './base64'
import type { Op, Patch, RecordSnapshot } from './scene/types'

export type BoardSnapshot = { boardId: string; board: string; contents: Record<string, string>; cursor: number }
export type BoardUpdates = { cursor: number; docs: { docId: string; changes: string }[]; ops: Op[] }

export const openDefaultBoard = () => invokeCore<BoardSnapshot>('open_default_board')
export const pollBoardChanges = (boardId: string, cursor: number) => invokeCore<BoardUpdates>('poll_board_changes', { boardId, cursor })

/** The op-log board as the scene store reads it (`open_board_records`). `atSeq` opens it as of a past seq. */
export type BoardRecords = { boardId: string; records: RecordSnapshot; contents: Record<string, string>; cursor: number }
export const openBoardRecords = (boardId: string, atSeq?: number) =>
  invokeCore<BoardRecords>('open_board_records', atSeq === undefined ? { boardId } : { boardId, atSeq })
/** Writes one batch of record patches (`write_board_ops`). The core computes `prev`, actor and seq. */
export const writeBoardOps = (boardId: string, batchId: string, ops: Patch[]) =>
  invokeCore<{ seqFirst: number; seqLast: number }>('write_board_ops', { boardId, batchId, ops })
export const saveChanges = (docs: { docId: string; bytes: Uint8Array }[]) =>
  invokeCore('save_changes', { docs: docs.map(({ docId, bytes }) => ({ docId, changes: toBase64(bytes) })) })

export const otherBoardCount = (docId: string, boardId: string) => invokeCore<number>('other_board_count', { docId, boardId })

export type DocPresence = { session_id: string; writer_name: string; block_id: string; anchor: number; head: number }
export const readPresence = (docId: string) => invokeCore<DocPresence[]>('read_doc_presence', { docId })
export const publishPresence = (docId: string, cursor: DocPresence) =>
  invokeCore('publish_doc_presence', { cursor: { ...cursor, doc_id: docId } })

/** A board as the core lists it (`boards.list` in MCP; same fields). */
export type BoardInfo = { board_id: string; title: string; pinned: boolean; archived_at: number | null; node_count: number; updated_at: number }

/** The newest change sequence in the store. It moves on every write, from any board, doc or tag, MCP included. */
export const latestChangeSeq = () => invokeCore<number>('latest_change_seq')
export const openBoard = (boardId: string) => invokeCore<BoardSnapshot>('open_board', { boardId })
export const listBoards = () => invokeCore<BoardInfo[]>('list_boards')
export const createBoard = (title: string) => invokeCore<BoardInfo>('create_board', { title })
export const renameBoard = (boardId: string, title: string) => invokeCore<BoardInfo>('rename_board', { boardId, title })
export const setBoardPinned = (boardId: string, pinned: boolean) => invokeCore<BoardInfo>('set_board_pinned', { boardId, pinned })
export const setBoardArchived = (boardId: string, archived: boolean) => invokeCore<BoardInfo>('set_board_archived', { boardId, archived })
/** Copies a board (`boards.duplicate` in MCP). The copy is neither pinned nor archived. */
export const duplicateBoard = (boardId: string) => invokeCore<BoardInfo>('duplicate_board', { boardId })

/** A node removed from a board, as its "Removed" list shows it. */
export type RemovedItem = { node_id: string; content_id: string; kind: 'doc' | 'postit' | 'session'; title: string; removed_at: number }
/** The board's removed notes and documents, newest first. */
export const removedItems = (boardId: string) => invokeCore<RemovedItem[]>('removed_items', { boardId })
/** Puts a removed node back; a note's content comes back with it. The board poll shows it. */
export const restoreNode = (boardId: string, nodeId: string) => invokeCore<void>('restore_node', { boardId, nodeId })
