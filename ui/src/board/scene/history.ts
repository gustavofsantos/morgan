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
//
// A run (#158): edits that name the same `run` key, each within RUN_WINDOW of the one before, are one
// undo step. Each stays its own batch and entry (so a refused batch is forgotten alone); undo takes the
// run's entries together and replays, per field, the value before the first of them.
import type { FieldChange, Patch } from './types'

/** Milliseconds between two edits of a run (arrow-key nudges) for them to stay one undo step. */
export const RUN_WINDOW = 1000

/** The run an edit belongs to, and when it was made. */
export type Run = { key: string; at: number }

export type HistoryEntry = {
  batchId: string
  changes: FieldChange[]
  run?: Run | undefined
  /** Set when the entry continues the run of the entry below it on the undo stack. */
  continuesRun?: boolean | undefined
}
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
 * Per field, the first change (its `before` is what the entry replaced), unless a foreign write
 * committed after any change to that field: then the field is skipped.
 */
function replayed(entry: HistoryEntry, created: ReadonlySet<string>, foreignSeq: ForeignSeq): FieldChange[] {
  const first = new Map<string, FieldChange>()
  const overtaken = new Set<string>()
  for (const change of entry.changes) {
    if (change.field === 'type' || created.has(change.recordId)) continue
    const key = `${change.recordId}\u0000${change.field}`
    if (change.seq !== undefined && foreignSeq(change.recordId, change.field) > change.seq) overtaken.add(key)
    if (!first.has(key)) first.set(key, change)
  }
  return [...first].filter(([key]) => !overtaken.has(key)).map(([, change]) => change)
}

/**
 * The patches that replay an entry's `before` values. Empty when every field was skipped. A record
 * the entry created gets `archived_at: now` and nothing else.
 */
export function planReplay(entry: HistoryEntry, foreignSeq: ForeignSeq, now: number = Date.now()): Patch[] {
  const created = createdBy(entry)
  const kept = replayed(entry, created, foreignSeq)
  const archives = entry.changes
    .filter((change) => change.field === 'type' && created.has(change.recordId))
    .map((change): Patch => ({ recordId: change.recordId, recordType: change.recordType, set: { archived_at: now } }))
  return [...patchesOf(kept, 'before'), ...archives]
}

export type History = {
  canUndo(): boolean
  canRedo(): boolean
  /** A new edit: it goes on the undo stack and clears redo. An edit continuing a run joins its step. */
  recordEdit(entry: HistoryEntry): void
  /** The last undo step: one entry, or a run's entries as one (changes in the order they were made). */
  takeUndo(): HistoryEntry | undefined
  takeRedo(): HistoryEntry | undefined
  pushUndo(entry: HistoryEntry): void
  pushRedo(entry: HistoryEntry): void
  /** Drops the entry of a batch the core refused, so undo never replays a write that did not happen. */
  forget(batchId: string): void
}

const continues = (below: HistoryEntry | undefined, entry: HistoryEntry): boolean =>
  !!below?.run && !!entry.run && below.run.key === entry.run.key && entry.run.at - below.run.at <= RUN_WINDOW

/** Pops the top entry, with the entries of its run below it merged in. */
function popStep(stack: HistoryEntry[]): HistoryEntry | undefined {
  const top = stack.pop()
  if (!top) return undefined
  const changes = [...top.changes]
  let entry = top
  while (entry.continuesRun && stack.length > 0) {
    entry = stack.pop() as HistoryEntry
    changes.unshift(...entry.changes)
  }
  return { batchId: top.batchId, changes }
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
      undo.push(continues(undo.at(-1), entry) ? { ...entry, continuesRun: true } : entry)
      redo.length = 0
    },
    takeUndo: () => popStep(undo),
    takeRedo: () => redo.pop(),
    pushUndo: (entry) => undo.push(entry),
    pushRedo: (entry) => redo.push(entry),
    forget(batchId) {
      without(undo, batchId)
      without(redo, batchId)
    },
  }
}
