// The scene store: the board's records in memory, outside React. Hit-testing, painting and the pointer
// path read it directly; React never owns board state.
//
// - A local batch is shown on the same frame (optimistic), then sent once through `write`. Its echo in
//   the poll settles it without changing anything on screen. A refused batch is rolled back.
// - Ops from the poll apply per field by seq (last writer wins). A field with one of our batches in
//   flight shows our value until the core answers, so a poll op never flickers a field we are writing.
// - Listeners hear only the records that changed on screen.
// - Undo and redo replay the person's own batches, skipping fields a foreign write has since changed.
//   Undoing a batch that created a record archives the record; redo unarchives it.
//
// Pieces: `state.ts` (data), `local.ts` (our batches), `remote.ts` (poll ops), `history.ts` (undo and
// redo), `notify.ts` (listeners), `spatialIndex.ts` (hit-testing and culling), `preview.ts` (gestures).
import { uuidv7 } from '../uuid'
import { rotatedBounds, type Rect } from './geometry'
import { createHistory, type History } from './history'
import { createLocalWrites } from './local'
import { createNotifier, type Unsubscribe } from './notify'
import { createPreview, type ScenePreview } from './preview'
import { isPlaced } from './schema'
import { applyPoll } from './remote'
import { createSpatialIndex, type SpatialIndex } from './spatialIndex'
import { createState, loadSnapshot, type SceneState } from './state'
import type { Batch, Op, Patch, RecordSnapshot, SceneRecord } from './types'

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

export type SceneStoreOptions = {
  /** Sends one batch to the core (`write_board_ops`). Resolves once the core has committed it. */
  write: (batch: Batch) => Promise<unknown>
  /** Called after a refused batch is rolled back. */
  onRejected?: ((batchId: string, error: unknown) => void) | undefined
  /** Batch ids are UUIDv7 by default. */
  newBatchId?: () => string
  /** The clock for `archived_at` when undo archives a record it created; `Date.now` by default. */
  now?: () => number
}

export type SpatialQuery = Pick<SpatialIndex, 'queryRect' | 'queryPoint'>

export type SceneStore = {
  /** The poll cursor: the change seq the records reflect. */
  readonly cursor: number
  /** Replaces the records with an opened board. Call once, before any write or poll. */
  load(records: RecordSnapshot, cursor: number): void
  get(id: string): SceneRecord | undefined
  records(): SceneRecord[]
  /** Listens to one record; the listener runs when what it shows changes. */
  subscribe(id: string, listener: () => void): Unsubscribe
  /** Listens to every change; the listener gets the ids that changed on screen. */
  subscribeAll(listener: (touched: ReadonlySet<string>) => void): Unsubscribe
  /** Hit-testing and culling over placed items (world coordinates). */
  readonly query: SpatialQuery
  /** Where a gesture in progress shows items; never written (preview.ts). */
  readonly preview: ScenePreview
  /**
   * Applies a batch now and sends it. Returns its batch id, or `undefined` when nothing changed. Edits
   * with the same `run` key, each within a second of the last, undo as one step (arrow-key nudges).
   */
  applyLocal(patches: Patch[], options?: { run?: string }): string | undefined
  /** Applies ops from a poll, in seq order, and sets the cursor. Our own batches settle instead of applying. */
  applyRemote(ops: Op[], cursor: number): void
  undo(): boolean
  redo(): boolean
  canUndo(): boolean
  canRedo(): boolean
}

/** The bounds the spatial index holds for a record, or `undefined` for one that is not placed (or is archived). */
function placedBounds(record: SceneRecord | undefined): Rect | undefined {
  if (!record || !isPlaced(record.type) || record.fields.archived_at != null) return undefined
  const { x, y, w, h, rotation } = record.fields
  if (!isNumber(x) || !isNumber(y) || !isNumber(w) || !isNumber(h)) return undefined
  return rotatedBounds({ x, y, w, h }, isNumber(rotation) ? rotation : 0)
}

function createIndexing(state: SceneState) {
  const spatial = createSpatialIndex()
  const notifier = createNotifier()
  const flush = (touched: ReadonlySet<string>): void => {
    for (const id of touched) {
      const bounds = placedBounds(state.records.get(id))
      if (bounds) spatial.insert(id, bounds)
      else spatial.remove(id)
    }
    notifier.emit(touched)
  }
  return { spatial, notifier, flush }
}

export function createSceneStore(options: SceneStoreOptions): SceneStore {
  const state = createState()
  const history: History = createHistory()
  const { spatial, notifier, flush } = createIndexing(state)
  const local = createLocalWrites({
    state,
    history,
    write: options.write,
    onRejected: options.onRejected,
    newBatchId: options.newBatchId ?? uuidv7,
    now: options.now ?? Date.now,
    flush,
  })
  return {
    get cursor() {
      return state.cursor
    },
    load(records, cursor) {
      const touched = loadSnapshot(state, records, cursor)
      for (const id of touched) spatial.remove(id)
      flush(touched)
    },
    get: (id) => state.records.get(id),
    records: () => [...state.records.values()],
    subscribe: (id, listener) => notifier.subscribe(id, listener),
    subscribeAll: (listener) => notifier.subscribeAll(listener),
    query: { queryRect: (rect) => spatial.queryRect(rect), queryPoint: (x, y, tolerance) => spatial.queryPoint(x, y, tolerance) },
    preview: createPreview(),
    applyLocal: (patches, options) => local.commit(patches, 'edit', options?.run),
    applyRemote(ops, cursor) {
      state.cursor = cursor
      const touched = new Set<string>()
      applyPoll(state, ops, touched)
      flush(touched)
    },
    undo: () => local.replay(history.takeUndo(), 'undo'),
    redo: () => local.replay(history.takeRedo(), 'redo'),
    canUndo: () => history.canUndo(),
    canRedo: () => history.canRedo(),
  }
}
