// The fake core's board history (#154), as `board_history` and `restore_board_version` answer:
// batches newest first with a writer and a short summary, and the patches that restore a version.
// Simpler than the core's summaries, which are tested in Rust; the shapes match.
import type { HistoryEntry, HistoryPage, HistoryWriter } from '../board/core'
import type { Op, Patch, RecordSnapshot } from '../board/scene/types'

/** The message of a restore batch, as the core writes it. */
export const RESTORE_MESSAGE = 'restore seq:'
const PAGE = 50

type Session = { id: string; title: string }

function writerOf(op: Op, sessions: readonly Session[]): HistoryWriter {
  const person: HistoryWriter = { kind: 'person', name: 'You', sessionId: null, turn: null }
  const message = op.message ?? ''
  if (message === 'mcp:claude-code') return { ...person, kind: 'agent', name: 'Claude Code' }
  const turn = /^session:(\S+) turn:(\d+)$/.exec(message)
  if (!turn) return person
  const title = sessions.find((session) => session.id === turn[1])?.title.trim()
  return { kind: 'agent', name: title || 'Agent', sessionId: turn[1], turn: Number(turn[2]) }
}

const isMove = (op: Op) => Object.keys(op.set).every((field) => field === 'x' || field === 'y')
const isCreate = (op: Op) => 'type' in op.set && op.prev.type == null
const isRemove = (op: Op) => op.set.archived_at != null && op.prev.archived_at == null

function summaryOf(ops: readonly Op[]): string {
  if (ops[0].message?.startsWith(RESTORE_MESSAGE)) return 'restored an earlier version'
  const count = new Set(ops.map((op) => op.recordId)).size
  const items = count === 1 ? 'item' : 'items'
  if (ops.every(isCreate)) return `added ${count} ${items}`
  if (ops.every(isMove)) return `moved ${count} ${items}`
  if (ops.every(isRemove)) return `removed ${count} ${items}`
  return `changed ${count} ${items}`
}

/** Groups a board's ops (in seq order) into batches, newest first. */
function batches(ops: readonly Op[]): Op[][] {
  const grouped: Op[][] = []
  for (const op of ops) {
    const last = grouped.at(-1)
    if (last?.[0].batchId === op.batchId) last.push(op)
    else grouped.push([op])
  }
  return grouped.toReversed()
}

/** One page of a board's history: the batches before `before`, newest first. */
export function historyPage(ops: readonly Op[], options: { before?: number | undefined; sessions: readonly Session[] }): HistoryPage {
  const older = batches(ops).filter((batch) => batch[0].seq < (options.before ?? Infinity))
  const entries: HistoryEntry[] = older.slice(0, PAGE).map((batch) => ({
    batchId: batch[0].batchId,
    seqFirst: batch[0].seq,
    seqLast: batch.at(-1)?.seq ?? batch[0].seq,
    ts: batch.at(-1)?.ts ?? 0,
    writer: writerOf(batch[0], options.sessions),
    summary: summaryOf(batch),
    ops: batch.length,
  }))
  return { entries, nextBefore: older.length > PAGE ? (entries.at(-1)?.seqFirst ?? null) : null }
}

/** The fields of `current` that differ from `earlier`, set to their earlier values (`null` where absent). */
function changedFields(earlier: Record<string, unknown>, current: Record<string, unknown>): Record<string, unknown> {
  const set: Record<string, unknown> = {}
  for (const field of new Set([...Object.keys(earlier), ...Object.keys(current)])) {
    if (field !== 'type' && JSON.stringify(earlier[field]) !== JSON.stringify(current[field])) set[field] = earlier[field] ?? null
  }
  return set
}

/** The patches that turn `now` back into `then`: changed fields set back, records added since archived. */
export function restorePatches(then: RecordSnapshot, now: RecordSnapshot, archivedAt: number): Patch[] {
  const patches: Patch[] = []
  for (const [recordId, current] of Object.entries(now)) {
    const earlier = then[recordId]
    const archive = current.archived_at == null ? { archived_at: archivedAt } : {}
    const set = earlier ? changedFields(earlier, current) : archive
    if (Object.keys(set).length > 0) patches.push({ recordId, recordType: String(current.type), set })
  }
  return patches
}
