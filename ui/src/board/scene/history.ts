// Undo and redo as data. A history entry is one applied batch: for each field it changed, the value
// before and after, and (once the core has echoed it) the seq it was committed at.
//
// Undo and redo are one rule: replay an entry's `before` values. A replay is itself a batch, so it
// yields a new entry (its `before` is what the replay replaced), and that entry goes on the other stack.
// Replaying skips a field when a foreign write to it committed after the change did: its seq is above
// the change's seq. A change not yet echoed has no seq, and no foreign write can be later than it.
// Own later edits need no check: undo runs last in, first out.
// `type` is never replayed: the core fixes a record's type at creation. A record the entry created
// (its `type` change has no `before`) is archived instead of emptied, since nothing is hard-deleted
// (#176). The replay's own entry then has `archived_at` absent before, so replaying it (redo) clears it.
import type { FieldChange, Patch } from './types'

export type HistoryEntry = { batchId: string; changes: FieldChange[] }
/** The seq of the last foreign write to a field, or 0 when none. */
export type ForeignSeq = (recordId: string, field: string) => number

/** The changes as patches, one per record; `null` unsets, as on the wire. */
export function patchesOf(changes: readonly FieldChange[], side: 'before' | 'after'): Patch[] {
  const patches = new Map<string, Patch>()
  for (const change of changes) {
    const patch = patches.get(change.recordId) ?? { recordId: change.recordId, recordType: change.recordType, set: {} }
    patch.set[change.field] = change[side] ?? null
    patches.set(change.recordId, patch)
  }
  return [...patches.values()]
}

/** The records an entry created: their `type` change replaced nothing. */
const createdBy = (entry: HistoryEntry): Set<string> =>
  new Set(entry.changes.filter((change) => change.field === 'type' && change.before === undefined).map((change) => change.recordId))

/**
 * The patches that replay an entry's `before` values. Empty when every field was skipped. A record
 * the entry created gets `archived_at: now` and nothing else.
 */
export function planReplay(entry: HistoryEntry, foreignSeq: ForeignSeq, now: number = Date.now()): Patch[] {
  const created = createdBy(entry)
  const kept = entry.changes.filter((change) => {
    if (change.field === 'type' || created.has(change.recordId)) return false
    return change.seq === undefined || foreignSeq(change.recordId, change.field) <= change.seq
  })
  const archives = entry.changes
    .filter((change) => change.field === 'type' && created.has(change.recordId))
    .map((change): Patch => ({ recordId: change.recordId, recordType: change.recordType, set: { archived_at: now } }))
  return [...patchesOf(kept, 'before'), ...archives]
}

export type History = {
  canUndo(): boolean
  canRedo(): boolean
  /** A new edit: it goes on the undo stack and clears redo. */
  recordEdit(entry: HistoryEntry): void
  takeUndo(): HistoryEntry | undefined
  takeRedo(): HistoryEntry | undefined
  pushUndo(entry: HistoryEntry): void
  pushRedo(entry: HistoryEntry): void
  /** Drops the entry of a batch the core refused, so undo never replays a write that did not happen. */
  forget(batchId: string): void
}

export function createHistory(): History {
  const undo: HistoryEntry[] = []
  const redo: HistoryEntry[] = []
  const without = (stack: HistoryEntry[], batchId: string) => {
    const kept = stack.filter((entry) => entry.batchId !== batchId)
    stack.length = 0
    stack.push(...kept)
  }
  return {
    canUndo: () => undo.length > 0,
    canRedo: () => redo.length > 0,
    recordEdit(entry) {
      undo.push(entry)
      redo.length = 0
    },
    takeUndo: () => undo.pop(),
    takeRedo: () => redo.pop(),
    pushUndo: (entry) => undo.push(entry),
    pushRedo: (entry) => redo.push(entry),
    forget(batchId) {
      without(undo, batchId)
      without(redo, batchId)
    },
  }
}
