// Ops from the poll, applied to the scene state. Two cases per op:
// - ours (its batch is in flight): the echo settles our fields and shows nothing new;
// - anyone else's: per field, the op wins only when its seq is newer than the field's committed seq.
import { isKnownField, isKnownRecordType } from './schema'
import { fieldKey, fieldOf, showField, shownValue, type SceneState } from './state'
import type { Op } from './types'

/** Our op came back in the poll: the field is confirmed at the op's seq. Nothing shows differently. */
function settleEcho(state: SceneState, op: Op): void {
  const batch = state.inFlight.get(op.batchId)
  if (!batch) return
  for (const field of Object.keys(op.set)) {
    const key = fieldKey(op.recordId, field)
    const change = batch.get(key)
    const settled = state.fields.get(key)
    if (!change || !settled) continue
    batch.delete(key)
    settled.pending--
    // The core's prev is the value this field really replaced, which undo must restore.
    if (Object.hasOwn(op.prev, field)) change.before = op.prev[field] ?? undefined
    change.seq = op.seq
    if (op.seq > settled.seq) {
      settled.seq = op.seq
      settled.committed = change.after
    }
  }
  if (batch.size === 0) state.inFlight.delete(op.batchId)
}

/** Returns whether the shown value changed. */
function applyForeignField(state: SceneState, op: Op, field: string): boolean {
  const value = op.set[field] ?? undefined
  const tracked = fieldOf(state, op.recordId, field)
  if (op.seq <= tracked.seq) return false
  const shownBefore = shownValue(state, op.recordId, field)
  tracked.seq = op.seq
  tracked.committed = value
  tracked.foreignSeq = op.seq
  // A field with our write in flight keeps showing ours; the core orders ours after this op.
  if (tracked.pending > 0 || shownBefore === value) return false
  showField(state, { recordId: op.recordId, recordType: op.recordType, field, value })
  return true
}

function applyForeign(state: SceneState, op: Op, touched: Set<string>): void {
  if (!isKnownRecordType(op.recordType)) return
  const existing = state.records.get(op.recordId)
  if (existing && existing.type !== op.recordType) return
  for (const field of Object.keys(op.set)) {
    if (!isKnownField(op.recordType, field)) continue
    if (field === 'type' && op.set.type !== op.recordType) continue
    if (applyForeignField(state, op, field)) touched.add(op.recordId)
  }
}

/** Applies a poll's ops in seq order. Ids whose shown value changed go into `touched`. */
export function applyPoll(state: SceneState, ops: readonly Op[], touched: Set<string>): void {
  for (const op of ops.toSorted((a, b) => a.seq - b.seq)) {
    if (state.inFlight.has(op.batchId)) settleEcho(state, op)
    else applyForeign(state, op, touched)
  }
}
