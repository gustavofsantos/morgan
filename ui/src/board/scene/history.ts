// Undo and redo as data. A history entry is one applied batch: for each field it changed, the value
// before and after, and the clock it was applied at.
//
// Undo and redo are one rule: replay an entry's `before` values. A replay is itself a batch, so it
// yields a new entry (its `before` is what the replay replaced), and that entry goes on the other stack.
// Replaying skips any field a foreign write touched after the entry was applied, so undo never
// reverts a peer's or an agent's edit. Own later edits need no check: undo runs last in, first out.
// `type` is never replayed: the core fixes a record's type at creation.
import type { FieldChange, Patch } from './types'

export type HistoryEntry = { batchId: string; clock: number; changes: FieldChange[] }
/** The clock of the last foreign write to a field, or 0 when none. */
export type ForeignClock = (recordId: string, field: string) => number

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

/** The patches that replay an entry's `before` values. Empty when every field was skipped. */
export function planReplay(entry: HistoryEntry, foreignClock: ForeignClock): Patch[] {
  const kept = entry.changes.filter((change) => change.field !== 'type' && foreignClock(change.recordId, change.field) <= entry.clock)
  return patchesOf(kept, 'before')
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
