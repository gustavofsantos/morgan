import { describe, expect, it, vi } from 'vitest'
import { createSceneStore, type SceneStore } from './store'
import type { Batch, Op, Patch, RecordSnapshot } from './types'

// The sample shop (docs/design.md, "Sample data"): one node of the Summer sale launch board.
const launchNode = (x = 0): Record<string, unknown> => ({
  type: 'node', x, y: 0, w: 290, h: 230, rotation: 0, z: 'a0', kind: 'doc', content_id: 'c-launch', mode: 'minimized', archived_at: null,
})
const snapshot = (): RecordSnapshot => ({
  n1: launchNode(),
  n2: { ...launchNode(400), z: 'a1', content_id: 'c-returns' },
  e1: { type: 'connector', from: { id: 'n1' }, to: { id: 'n2' }, label: '', style: {} },
})

type Harness = {
  store: SceneStore
  writes: Batch[]
  rejections: { batchId: string; error: unknown }[]
  reject: (reason: unknown) => void
}

/** A store whose writes stay pending until `reject` refuses the latest one. Batch ids are b1, b2, ... */
function harness(records: RecordSnapshot = snapshot()): Harness {
  const writes: Batch[] = []
  const rejections: { batchId: string; error: unknown }[] = []
  const refusers: ((reason: unknown) => void)[] = []
  let counter = 0
  const store = createSceneStore({
    write: (batch) => {
      writes.push(batch)
      return new Promise((_resolve, reject) => {
        refusers.push(reject)
      })
    },
    onRejected: (batchId, error) => rejections.push({ batchId, error }),
    newBatchId: () => `b${++counter}`,
    now: () => 5_000,
  })
  store.load(records, 10)
  return { store, writes, rejections, reject: (reason) => refusers.at(-1)?.(reason) }
}

/** The op the core would write for a batch the store sent; `seq` is its first seq. */
function echoOf(batch: Batch, seq: number, prev: Record<string, unknown> = {}): Op[] {
  return batch.ops.map((patch, index) => ({ ...patch, seq: seq + index, prev, batchId: batch.batchId, actor: 'w-maya', message: null, ts: 0 }))
}

function foreign(patch: Patch, seq: number, actor = 'agent-7'): Op {
  return { ...patch, seq, prev: {}, batchId: `other-${seq}`, actor, message: 'session:s1 turn:2', ts: 0 }
}

const move = (recordId: string, x: number): Patch => ({ recordId, recordType: 'node', set: { x } })
const x = (store: SceneStore, id: string) => store.get(id)?.fields.x

describe('scene store: loading and reading', () => {
  it('holds records by id and drops unknown record types and fields', () => {
    const { store } = harness({
      ...snapshot(),
      sticky: { type: 'sticky-note', x: 1 },
      n3: { ...launchNode(800), future_field: true },
    })
    expect(store.get('sticky')).toBeUndefined()
    expect(store.get('n3')?.fields).not.toHaveProperty('future_field')
    expect(store.get('n3')?.type).toBe('node')
    expect(store.records().map((record) => record.id).toSorted()).toEqual(['e1', 'n1', 'n2', 'n3'])
    expect(store.cursor).toBe(10)
  })

  it('notifies one record and the screen-wide listener with the touched ids only', () => {
    const { store } = harness()
    const onN1 = vi.fn()
    const onN2 = vi.fn()
    const onAny = vi.fn()
    store.subscribe('n1', onN1)
    store.subscribe('n2', onN2)
    store.subscribeAll(onAny)
    store.applyLocal([move('n1', 50)])
    expect(onN1).toHaveBeenCalledTimes(1)
    expect(onN2).not.toHaveBeenCalled()
    expect(onAny).toHaveBeenCalledWith(new Set(['n1']))
  })

  it('stops notifying after unsubscribe', () => {
    const { store } = harness()
    const listener = vi.fn()
    const stop = store.subscribe('n1', listener)
    stop()
    store.applyLocal([move('n1', 50)])
    expect(listener).not.toHaveBeenCalled()
  })
})

describe('scene store: local batches', () => {
  it('shows a batch on the same call and sends it once', () => {
    const { store, writes } = harness()
    const batchId = store.applyLocal([move('n1', 120)])
    expect(batchId).toBe('b1')
    expect(x(store, 'n1')).toBe(120)
    expect(writes).toEqual([{ batchId: 'b1', ops: [{ recordId: 'n1', recordType: 'node', set: { x: 120 } }] }])
  })

  it('writes nothing when nothing changes, and refuses unknown types and fields', () => {
    const { store, writes } = harness()
    expect(store.applyLocal([move('n1', 0)])).toBeUndefined()
    expect(writes).toHaveLength(0)
    expect(() => store.applyLocal([{ recordId: 'n1', recordType: 'node', set: { colour: 'red' } }])).toThrow(/Unknown field/)
    expect(() => store.applyLocal([{ recordId: 'n1', recordType: 'martian', set: {} }])).toThrow(/Unknown record type/)
    expect(() => store.applyLocal([{ recordId: 'n1', recordType: 'connector', set: {} }])).toThrow(/is a node/)
  })

  it('adds the type to a patch that creates a record, and sends null to unset a field', () => {
    const { store, writes } = harness()
    store.applyLocal([{ recordId: 'n9', recordType: 'node', set: { x: 5, y: 5, w: 10, h: 10, z: 'a2', kind: 'postit', content_id: 'c-x', mode: 'minimized' } }])
    expect(writes[0].ops[0].set.type).toBe('node')
    store.applyLocal([{ recordId: 'n9', recordType: 'node', set: { rotation: 0.5 } }])
    store.applyLocal([{ recordId: 'n9', recordType: 'node', set: { rotation: null } }])
    expect(writes[1].ops[0].set).toEqual({ rotation: 0.5 })
    expect(writes[2].ops[0].set).toEqual({ rotation: null })
  })

  it('reports the spatial query the moved item, and drops it from the old place', () => {
    const { store } = harness()
    expect(store.query.queryPoint(10, 10)).toEqual(['n1'])
    store.applyLocal([move('n1', 2000)])
    expect(store.query.queryPoint(10, 10)).toEqual([])
    expect(store.query.queryPoint(2010, 10)).toEqual(['n1'])
    expect(store.query.queryRect({ x: 1900, y: 0, w: 300, h: 300 })).toEqual(['n1'])
  })

  it('keeps boards and connectors out of the spatial index', () => {
    const { store } = harness({ ...snapshot(), b1: { type: 'board', title: 'Summer sale launch', pinned: false, archived_at: null, tag_ids: [] } })
    expect(store.query.queryRect({ x: -1e6, y: -1e6, w: 2e6, h: 2e6 }).toSorted()).toEqual(['n1', 'n2'])
  })
})

describe('scene store: echo and poll ops', () => {
  it('settles our own batch when it comes back in the poll, without notifying', () => {
    const { store, writes } = harness()
    store.applyLocal([move('n1', 120)])
    const onN1 = vi.fn()
    store.subscribe('n1', onN1)
    store.applyRemote(echoOf(writes[0], 11), 11)
    expect(onN1).not.toHaveBeenCalled()
    expect(x(store, 'n1')).toBe(120)
    expect(store.cursor).toBe(11)
  })

  it('applies another writer’s op and notifies only the record it touched', () => {
    const { store } = harness()
    const onN2 = vi.fn()
    const onN1 = vi.fn()
    store.subscribe('n2', onN2)
    store.subscribe('n1', onN1)
    store.applyRemote([foreign({ recordId: 'n2', recordType: 'node', set: { x: 640 } }, 11)], 11)
    expect(x(store, 'n2')).toBe(640)
    expect(onN2).toHaveBeenCalledTimes(1)
    expect(onN1).not.toHaveBeenCalled()
  })

  it('keeps the newer seq per field and ignores an older op on the same field', () => {
    const { store } = harness()
    store.applyRemote([foreign(move('n1', 300), 12)], 12)
    store.applyRemote([foreign(move('n1', 100), 11)], 12)
    expect(x(store, 'n1')).toBe(300)
  })

  it('applies a remote null as an unset field', () => {
    const { store } = harness()
    store.applyRemote([foreign({ recordId: 'n1', recordType: 'node', set: { rotation: 1 } }, 11), foreign({ recordId: 'n1', recordType: 'node', set: { rotation: null } }, 12)], 12)
    expect(store.get('n1')?.fields.rotation).toBeUndefined()
  })

  it('ignores ops on unknown record types, unknown fields, and a record of another type', () => {
    const { store } = harness()
    const onN1 = vi.fn()
    store.subscribe('n1', onN1)
    store.applyRemote([
      foreign({ recordId: 'z1', recordType: 'sticky', set: { x: 1 } }, 11),
      foreign({ recordId: 'n1', recordType: 'node', set: { hue: 'blue' } }, 12),
      foreign({ recordId: 'e1', recordType: 'node', set: { x: 9 } }, 13),
    ], 13)
    expect(store.get('z1')).toBeUndefined()
    expect(store.get('n1')?.fields).not.toHaveProperty('hue')
    expect(store.get('e1')?.type).toBe('connector')
    expect(onN1).not.toHaveBeenCalled()
  })

  it('keeps our pending value on screen while a poll op for the same field arrives', () => {
    const { store, writes } = harness()
    store.applyLocal([move('n1', 120)])
    const onN1 = vi.fn()
    store.subscribe('n1', onN1)
    store.applyRemote([foreign(move('n1', 40), 9)], 9)
    expect(x(store, 'n1')).toBe(120)
    expect(onN1).not.toHaveBeenCalled()
    store.applyRemote(echoOf(writes[0], 11), 11)
    store.applyRemote([foreign(move('n1', 77), 12)], 12)
    expect(x(store, 'n1')).toBe(77)
  })
})

describe('scene store: refused batches', () => {
  it('rolls a refused batch back to what the core last confirmed', async () => {
    const { store, reject, rejections } = harness()
    store.applyLocal([move('n1', 120)])
    const onN1 = vi.fn()
    store.subscribe('n1', onN1)
    reject(new Error('disk full'))
    await vi.waitFor(() => expect(rejections).toHaveLength(1))
    expect(x(store, 'n1')).toBe(0)
    expect(onN1).toHaveBeenCalledTimes(1)
    expect(store.canUndo()).toBe(false)
  })
})

describe('scene store: undo and redo', () => {
  it('undoes and redoes our own batch, and a new edit clears redo', () => {
    const { store, writes } = harness()
    store.applyLocal([move('n1', 120)])
    store.applyRemote(echoOf(writes[0], 11), 11)
    expect(store.undo()).toBe(true)
    expect(x(store, 'n1')).toBe(0)
    expect(store.canRedo()).toBe(true)
    expect(store.redo()).toBe(true)
    expect(x(store, 'n1')).toBe(120)
    store.undo()
    store.applyLocal([move('n1', 200)])
    expect(store.canRedo()).toBe(false)
  })

  it('skips a field a later op from another writer changed, and undoes the rest of the batch', () => {
    const { store, writes } = harness()
    store.applyLocal([{ recordId: 'n1', recordType: 'node', set: { x: 120, y: 80 } }])
    store.applyRemote(echoOf(writes[0], 11), 11)
    store.applyRemote([foreign({ recordId: 'n1', recordType: 'node', set: { x: 999 } }, 12)], 12)
    expect(store.undo()).toBe(true)
    expect(x(store, 'n1')).toBe(999)
    expect(store.get('n1')?.fields.y).toBe(0)
  })

  it('does nothing when every field of the batch was taken by someone else', () => {
    const { store, writes } = harness()
    store.applyLocal([move('n1', 120)])
    store.applyRemote(echoOf(writes[0], 11), 11)
    store.applyRemote([foreign(move('n1', 5), 12)], 12)
    expect(store.undo()).toBe(false)
    expect(x(store, 'n1')).toBe(5)
  })

  it('undoes our edit to a field a peer wrote before it, restoring the peer’s value', () => {
    const { store, writes } = harness()
    store.applyLocal([move('n1', 120)])
    store.applyRemote([foreign(move('n1', 40), 9)], 9)
    store.applyRemote(echoOf(writes[0], 11, { x: 40 }), 11)
    expect(x(store, 'n1')).toBe(120)
    expect(store.undo()).toBe(true)
    expect(x(store, 'n1')).toBe(40)
  })

  it('never reverts another writer’s edit made before our batch', () => {
    const { store, writes } = harness()
    store.applyRemote([foreign(move('n1', 300), 10)], 10)
    store.applyLocal([move('n1', 120)])
    store.applyRemote(echoOf(writes[0], 11), 11)
    store.undo()
    expect(x(store, 'n1')).toBe(300)
  })

  it('archives a record on undo of its create, and unarchives it on redo (#176)', () => {
    const { store, writes } = harness()
    const note: Patch = { recordId: 'n9', recordType: 'node', set: { x: 40, y: 40, w: 180, h: 150, z: 'a2', kind: 'postit', content_id: 'c-note', mode: 'minimized' } }
    store.applyLocal([note])
    store.applyRemote(echoOf(writes[0], 11, { type: null, x: null }), 11)
    expect(store.undo()).toBe(true)
    expect(writes[1].ops).toEqual([{ recordId: 'n9', recordType: 'node', set: { archived_at: 5_000 } }])
    expect(store.get('n9')?.fields).toMatchObject({ type: 'node', x: 40, kind: 'postit', archived_at: 5_000 })
    expect(store.query.queryPoint(50, 50)).not.toContain('n9')
    expect(store.redo()).toBe(true)
    expect(writes[2].ops).toEqual([{ recordId: 'n9', recordType: 'node', set: { archived_at: null } }])
    expect(store.get('n9')?.fields.archived_at).toBeUndefined()
    expect(store.query.queryPoint(50, 50)).toContain('n9')
  })

  it('still archives a created record when another writer edited it afterwards (#176)', () => {
    const { store, writes } = harness()
    store.applyLocal([{ recordId: 'n9', recordType: 'node', set: { x: 40, y: 40, w: 180, h: 150, z: 'a2', kind: 'postit', content_id: 'c-note', mode: 'minimized' } }])
    store.applyRemote(echoOf(writes[0], 11, { type: null }), 11)
    store.applyRemote([foreign(move('n9', 300), 12)], 12)
    expect(store.undo()).toBe(true)
    expect(store.get('n9')?.fields).toMatchObject({ x: 300, kind: 'postit', archived_at: 5_000 })
  })

  it('does nothing on an empty history', () => {
    const { store } = harness()
    expect(store.undo()).toBe(false)
    expect(store.redo()).toBe(false)
  })
})

describe('scene store: undo runs (#158)', () => {
  it('undoes arrow-key steps within a second of each other as one, and redoes them as one', () => {
    let now = 1_000
    const writes: Batch[] = []
    const store = createSceneStore({ write: (batch) => (writes.push(batch), Promise.resolve()), now: () => now })
    store.load(snapshot(), 10)
    for (const at of [0, 1, 2]) {
      now = 1_000 + at * 400
      store.applyLocal([move('n1', at + 1)], { run: 'nudge:n1' })
    }
    expect(writes).toHaveLength(3)
    expect(store.undo()).toBe(true)
    expect(x(store, 'n1')).toBe(0)
    expect(store.canUndo()).toBe(false)
    expect(store.redo()).toBe(true)
    expect(x(store, 'n1')).toBe(3)
  })
})
