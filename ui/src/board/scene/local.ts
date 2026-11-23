// Our own batches: show them on the same frame, remember them for undo and for the echo, send them to
// the core once, and roll them back when the core refuses them.
import { patchesOf, planReplay, type History, type HistoryEntry, type Run } from './history'
import { isKnownField, isKnownRecordType } from './schema'
import { fieldKey, fieldOf, showField, shownValue, type SceneState } from './state'
import type { Batch, FieldChange, Patch } from './types'

export type Role = 'edit' | 'undo' | 'redo'

export type LocalContext = {
  state: SceneState
  history: History
  write: (batch: Batch) => Promise<unknown>
  onRejected: ((batchId: string, error: unknown) => void) | undefined
  newBatchId: () => string
  /** The clock for `archived_at` when undo archives a record the batch created. */
  now: () => number
  /** Tells the screen which records changed and repaints the index. */
  flush: (touched: ReadonlySet<string>) => void
}

/** Checks a patch against the schema and the record's type; adds `type` when the patch creates the record. */
function prepare(state: SceneState, patch: Patch): Patch {
  const { recordId, recordType } = patch
  if (!isKnownRecordType(recordType)) throw new Error(`Unknown record type "${recordType}"`)
  const existing = state.records.get(recordId)
  if (existing && existing.type !== recordType) throw new Error(`Record ${recordId} is a ${existing.type}, not a ${recordType}`)
  for (const field of Object.keys(patch.set)) {
    if (!isKnownField(recordType, field)) throw new Error(`Unknown field "${field}" on a ${recordType}`)
  }
  return existing ? patch : { ...patch, set: { type: recordType, ...patch.set } }
}

/** Shows a patch's fields and returns the changes that moved something. */
function showPatch(state: SceneState, patch: Patch, touched: Set<string>): FieldChange[] {
  const changes: FieldChange[] = []
  for (const [field, raw] of Object.entries(patch.set)) {
    const after = raw ?? undefined
    const before = shownValue(state, patch.recordId, field)
    if (before === after) continue
    fieldOf(state, patch.recordId, field).pending++
    showField(state, { recordId: patch.recordId, recordType: patch.recordType, field, value: after })
    touched.add(patch.recordId)
    changes.push({ recordId: patch.recordId, recordType: patch.recordType, field, before, after })
  }
  return changes
}

export function createLocalWrites(context: LocalContext) {
  const { state, history } = context

  const remember = (role: Role | Run, entry: HistoryEntry): void => {
    if (typeof role === 'object') return history.recordEdit({ ...entry, run: role })
    if (role === 'edit') history.recordEdit(entry)
    else if (role === 'undo') history.pushRedo(entry)
    else history.pushUndo(entry)
  }

  const rollback = (batchId: string, error: unknown): void => {
    const batch = state.inFlight.get(batchId)
    if (!batch) return
    state.inFlight.delete(batchId)
    history.forget(batchId)
    const touched = new Set<string>()
    for (const [key, change] of batch) {
      const field = state.fields.get(key)
      if (!field) continue
      field.pending--
      if (field.pending > 0 || shownValue(state, change.recordId, change.field) === field.committed) continue
      showField(state, { recordId: change.recordId, recordType: change.recordType, field: change.field, value: field.committed })
      touched.add(change.recordId)
    }
    context.flush(touched)
    context.onRejected?.(batchId, error)
  }

  const send = (batchId: string, changes: FieldChange[]): void => {
    context.write({ batchId, ops: patchesOf(changes, 'after') }).catch((error: unknown) => rollback(batchId, error))
  }

  /**
   * Applies patches as one batch and sends it. Returns the batch id, or `undefined` when nothing changed.
   * An edit with a run key joins the undo step of the edits of that run just before it (history.ts).
   */
  const commit = (patches: Patch[], role: Role, run?: string): string | undefined => {
    const touched = new Set<string>()
    const changes = patches.map((patch) => prepare(state, patch)).flatMap((patch) => showPatch(state, patch, touched))
    if (changes.length === 0) return undefined
    const batchId = context.newBatchId()
    state.inFlight.set(batchId, new Map(changes.map((change) => [fieldKey(change.recordId, change.field), change])))
    remember(role === 'edit' && run !== undefined ? { key: run, at: context.now() } : role, { batchId, changes })
    send(batchId, changes)
    context.flush(touched)
    return batchId
  }

  /** Replays an entry's `before` values (undo, or redo of an undo). */
  const replay = (entry: HistoryEntry | undefined, role: Role): boolean => {
    if (!entry) return false
    const foreignSeq = (recordId: string, field: string) => state.fields.get(fieldKey(recordId, field))?.foreignSeq ?? 0
    return commit(planReplay(entry, foreignSeq, context.now()), role) !== undefined
  }

  return { commit, replay }
}
