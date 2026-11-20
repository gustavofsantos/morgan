// The only module that talks to the core for board data. A different transport
// (see the headless e2e setup) replaces these three calls and nothing else.
import { invoke } from '@tauri-apps/api/core'
import { toBase64 } from './base64'

export type BoardSnapshot = { boardId: string; board: string; contents: Record<string, string>; cursor: number }
export type BoardUpdates = { cursor: number; docs: { docId: string; changes: string }[] }

export const openDefaultBoard = () => invoke<BoardSnapshot>('open_default_board')
export const pollBoardChanges = (boardId: string, cursor: number) => invoke<BoardUpdates>('poll_board_changes', { boardId, cursor })
export const saveChanges = (docs: { docId: string; bytes: Uint8Array }[]) =>
  invoke('save_changes', { docs: docs.map(({ docId, bytes }) => ({ docId, changes: toBase64(bytes) })) })
