// Wire and in-memory shapes of the board op log (docs/data-model.md, "Board op log", Contract).
// Field values are JSON. `null` in a `set` unsets the field; in memory an unset field is absent.

/** A record as the scene holds it: its id, its fixed type, and its known fields (`type` included). */
export type SceneRecord = {
  readonly id: string
  readonly type: string
  readonly fields: Readonly<Record<string, unknown>>
}

/** One record patch of a batch: the fields to set, as sent to `write_board_ops`. */
export type Patch = { recordId: string; recordType: string; set: Record<string, unknown> }

/** One stored op, as `poll_board_changes` returns it under `ops`. */
export type Op = Patch & {
  seq: number
  prev: Record<string, unknown>
  batchId: string
  actor: string
  message: string | null
  ts: number
}

/** A batch the person (or the history) made: one undo step, sent as one `write_board_ops` call. */
export type Batch = { batchId: string; ops: Patch[] }

/** The records of `open_board_records`: record id → record fields (`type` included). */
export type RecordSnapshot = Record<string, Record<string, unknown>>

/**
 * One field of one batch: the value it replaced and the value it set (`undefined` means absent).
 * At the echo, `before` becomes the core's `prev` and `seq` the op's seq, so undo compares seqs with the poll.
 */
export type FieldChange = {
  recordId: string
  recordType: string
  field: string
  before: unknown
  after: unknown
  seq?: number | undefined
}
