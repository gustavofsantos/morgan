// What agents changed and who is writing right now. Mirrors `crates/morgan-core/src/changes.rs`
// (the JSON is serialized by serde): keep the two in sync.
import { invokeCore } from '../transport'

export type ChangeKind = 'added' | 'removed' | 'moved' | 'edited'

/** One change inside a changed item. Block text is whole, before and after, so the reader can draw lines. */
export type Edit =
  | { type: 'block'; block_id: string; change: ChangeKind; block_type: string; before: string | null; after: string | null }
  | { type: 'text'; before: string; after: string }
  | { type: 'node'; node_id: string; change: ChangeKind; node_kind: string; content_id: string; title: string; from: [number, number] | null; to: [number, number] | null }
  | { type: 'connection'; connection_id: string; change: ChangeKind; from_node: string; to_node: string; label: string | null }

export type Placement = { board_id: string; node_id: string }
export type ChangedItem = { doc_id: string; kind: 'board' | 'doc' | 'postit' | 'todo'; title: string; placements: Placement[]; edits: Edit[] }
export type TurnChanges = { session_id: string; turn: number; items: ChangedItem[] }
export type TurnSummary = { turn: number; docs: number }

/** The turns of a session that edited something, newest first. */
export const sessionTurns = (sessionId: string) => invokeCore<TurnSummary[]>('session_turns', { sessionId })
export const turnChanges = (sessionId: string, turn: number) => invokeCore<TurnChanges>('turn_changes', { sessionId, turn })

/** What reverting a turn did: items put back, and items left alone because someone edited them since. */
export type RevertedItem = { doc_id: string; target: 'block' | 'node' | 'connection' | 'doc'; target_id: string }
export type SkippedItem = RevertedItem & { reason: string }
export type TurnRevert = { session_id: string; turn: number; reverted: RevertedItem[]; skipped: SkippedItem[] }
export const revertTurn = (sessionId: string, turn: number) => invokeCore<TurnRevert>('revert_turn', { sessionId, turn })

/** A block, node or connection an agent wrote to in the last few seconds. */
export type ActiveWriter = { session_id: string; doc_id: string; target_id: string; writer_name: string }
export const activeWriters = () => invokeCore<ActiveWriter[]>('active_writers')

/** A block a person and an agent both changed within 40 s of each other. */
export type BlockConflict = {
  id: string
  doc_id: string
  block_id: string
  session_id: string | null
  writer: string
  before: string
  agent: string
  person: string
  current: string
  detected_at: number
}
export const docConflicts = (docId: string) => invokeCore<BlockConflict[]>('doc_conflicts', { docId })
export const keepBothVersions = (docId: string, conflictId: string) => invokeCore<null>('keep_both_versions', { docId, conflictId })
export const dismissConflict = (docId: string, conflictId: string) => invokeCore<null>('dismiss_conflict', { docId, conflictId })
