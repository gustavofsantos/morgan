// The scene's data: the records as shown, and per field what the core has committed.
//
// Per field, `committed` is the last value the core confirmed (from the open snapshot, a poll op, or
// the echo of our own batch), with the `seq` that wrote it. `pending` counts our batches in flight on
// that field. What is shown is the optimistic value while `pending` > 0, and `committed` after. So a
// poll op that arrives while we have a write in flight updates `committed` but never the screen, and
// the in-flight write still wins: the core orders it after the poll op.
import { isKnownField, isKnownRecordType } from './schema'
import type { FieldChange, RecordSnapshot, SceneRecord } from './types'

export type FieldState = {
  committed: unknown
  seq: number
  pending: number
  /** The clock of the last foreign (poll) write applied to this field; 0 when none. */
  foreign: number
}

export type SceneState = {
  records: Map<string, SceneRecord>
  fields: Map<string, FieldState>
  /** Our batches on the wire, by batch id; each field we wrote and not yet heard back for. */
  inFlight: Map<string, Map<string, FieldChange>>
  clock: number
  cursor: number
}

export const createState = (): SceneState => ({
  records: new Map(),
  fields: new Map(),
  inFlight: new Map(),
  clock: 0,
  cursor: 0,
})

export const fieldKey = (recordId: string, field: string): string => `${recordId}\u0000${field}`

/** The field's state, created on first touch with `committed` set to what is shown now (nothing is pending yet). */
export function fieldOf(state: SceneState, recordId: string, field: string): FieldState {
  const key = fieldKey(recordId, field)
  const existing = state.fields.get(key)
  if (existing) return existing
  const created: FieldState = { committed: state.records.get(recordId)?.fields[field], seq: 0, pending: 0, foreign: 0 }
  state.fields.set(key, created)
  return created
}

/** Shows `value` for a field (`undefined` hides it), creating the record on first use. */
export function showField(state: SceneState, shown: { recordId: string; recordType: string; field: string; value: unknown }): void {
  const { recordId, recordType, field, value } = shown
  const current = state.records.get(recordId)
  const fields: Record<string, unknown> = { ...(current?.fields ?? { type: recordType }) }
  if (value === undefined) delete fields[field]
  else fields[field] = value
  state.records.set(recordId, { id: recordId, type: current?.type ?? recordType, fields })
}

/** The value a field shows now. */
export const shownValue = (state: SceneState, recordId: string, field: string): unknown => state.records.get(recordId)?.fields[field]

/** Replaces everything with an opened board. Unknown record types and fields are dropped here. Returns every id that was or is now present. */
export function loadSnapshot(state: SceneState, records: RecordSnapshot, cursor: number): Set<string> {
  const touched = new Set(state.records.keys())
  state.records.clear()
  state.fields.clear()
  state.inFlight.clear()
  state.cursor = cursor
  for (const [id, fields] of Object.entries(records)) {
    const type = fields.type
    if (typeof type !== 'string' || !isKnownRecordType(type)) continue
    const known = Object.fromEntries(Object.entries(fields).filter(([field]) => isKnownField(type, field)))
    state.records.set(id, { id, type, fields: known })
    touched.add(id)
  }
  return touched
}
