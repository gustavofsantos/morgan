// The only module that talks to the core for board data. A different transport
// (see the headless e2e setup) replaces these three calls and nothing else.
import { invokeCore } from '../transport'
import { toBase64 } from './base64'

export type BoardSnapshot = { boardId: string; board: string; contents: Record<string, string>; cursor: number }
export type BoardUpdates = { cursor: number; docs: { docId: string; changes: string }[] }

export const openDefaultBoard = () => invokeCore<BoardSnapshot>('open_default_board')
export const pollBoardChanges = (boardId: string, cursor: number) => invokeCore<BoardUpdates>('poll_board_changes', { boardId, cursor })
export const saveChanges = (docs: { docId: string; bytes: Uint8Array }[]) =>
  invokeCore('save_changes', { docs: docs.map(({ docId, bytes }) => ({ docId, changes: toBase64(bytes) })) })

export const otherBoardCount = (docId: string, boardId: string) => invokeCore<number>('other_board_count', { docId, boardId })

export type DocPresence = { session_id: string; writer_name: string; block_id: string; anchor: number; head: number }
export const readPresence = (docId: string) => invokeCore<DocPresence[]>('read_doc_presence', { docId })
export const publishPresence = (docId: string, cursor: DocPresence) =>
  invokeCore('publish_doc_presence', { cursor: { ...cursor, doc_id: docId } })
