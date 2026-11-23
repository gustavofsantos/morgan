import { describe, expect, it } from 'vitest'
import { createHistory, planReplay, type HistoryEntry } from './history'
import type { FieldChange } from './types'

const entry = (changes: FieldChange[], batchId = 'b1'): HistoryEntry => ({ batchId, changes })
const change = (recordId: string, field: string, before: unknown, after: unknown, seq?: number): FieldChange => ({
  recordId, recordType: 'node', field, before, after, seq,
})

describe('planReplay', () => {
  it('replays the before values, with null for an absent field', () => {
    const edit = entry([change('n1', 'x', 0, 120), change('n1', 'rotation', undefined, 1)])
    expect(planReplay(edit, () => 0)).toEqual([{ recordId: 'n1', recordType: 'node', set: { x: 0, rotation: null } }])
  })

  it('skips a field when a foreign write committed after the change', () => {
    const edit = entry([change('n1', 'x', 0, 120, 11), change('n1', 'y', 0, 80, 11), change('n2', 'x', 0, 40, 11)])
    const foreignSeq = (recordId: string, field: string) => (recordId === 'n1' && field === 'x' ? 12 : 0)
    expect(planReplay(edit, foreignSeq)).toEqual([
      { recordId: 'n1', recordType: 'node', set: { y: 0 } },
      { recordId: 'n2', recordType: 'node', set: { x: 0 } },
    ])
  })

  it('keeps a field when the foreign write committed before the change', () => {
    // A peer wrote x at seq 9; we wrote it at seq 11 on top of it. Undo must restore the peer's value.
    const edit = entry([change('n1', 'x', 40, 120, 11)])
    expect(planReplay(edit, () => 9)).toEqual([{ recordId: 'n1', recordType: 'node', set: { x: 40 } }])
  })

  it('keeps a change not yet echoed, since no foreign write can be later than it', () => {
    const edit = entry([change('n1', 'x', 0, 120)])
    expect(planReplay(edit, () => 99)).toEqual([{ recordId: 'n1', recordType: 'node', set: { x: 0 } }])
  })

  it('never replays the type of a record', () => {
    const retyped = entry([change('n1', 'type', 'node', 'node', 4)])
    expect(planReplay(retyped, () => 0)).toEqual([])
  })

  it('archives a record the entry created instead of unsetting its fields (#176)', () => {
    const creation = entry([
      change('n1', 'type', undefined, 'node', 4),
      change('n1', 'x', undefined, 80, 4),
      change('n2', 'x', 10, 20, 5),
    ])
    expect(planReplay(creation, () => 0, 1_700)).toEqual([
      { recordId: 'n2', recordType: 'node', set: { x: 10 } },
      { recordId: 'n1', recordType: 'node', set: { archived_at: 1_700 } },
    ])
  })

  it('is empty when every field was taken', () => {
    const edit = entry([change('n1', 'x', 0, 120, 11)])
    expect(planReplay(edit, () => 12)).toEqual([])
  })
})

describe('history stacks', () => {
  it('a new edit clears redo, undo and redo move entries between the stacks', () => {
    const history = createHistory()
    history.recordEdit(entry([], 'first'))
    history.recordEdit(entry([], 'second'))
    const latest = history.takeUndo()
    expect(latest?.batchId).toBe('second')
    history.pushRedo(latest!)
    expect(history.canRedo()).toBe(true)
    history.recordEdit(entry([], 'third'))
    expect(history.canRedo()).toBe(false)
    expect(history.canUndo()).toBe(true)
  })

  it('forgets a refused batch from either stack', () => {
    const history = createHistory()
    history.recordEdit(entry([], 'keep'))
    history.recordEdit(entry([], 'drop'))
    history.pushRedo(entry([], 'drop'))
    history.forget('drop')
    expect(history.takeUndo()?.batchId).toBe('keep')
    expect(history.takeUndo()).toBeUndefined()
    expect(history.takeRedo()).toBeUndefined()
  })
})

describe('history runs (#158)', () => {
  const step = (batchId: string, x: [number, number], at: number, key = 'nudge:n1'): HistoryEntry => ({
    ...entry([change('n1', 'x', x[0], x[1])], batchId),
    run: { key, at },
  })

  it('undoes a run of edits within a second of each other as one step, back to the value before the first', () => {
    const history = createHistory()
    history.recordEdit(entry([change('n1', 'y', 0, 40)], 'drop'))
    history.recordEdit(step('nudge-1', [0, 1], 1_000))
    history.recordEdit(step('nudge-2', [1, 2], 1_900))
    history.recordEdit(step('nudge-3', [2, 12], 2_800))
    const run = history.takeUndo()
    expect(run?.changes.map((item) => item.after)).toEqual([1, 2, 12])
    expect(planReplay(run!, () => 0)).toEqual([{ recordId: 'n1', recordType: 'node', set: { x: 0 } }])
    expect(history.takeUndo()?.batchId).toBe('drop')
  })

  it('starts a new step after a pause, or for another run', () => {
    const history = createHistory()
    history.recordEdit(step('first', [0, 1], 1_000))
    history.recordEdit(step('after-pause', [1, 2], 2_001))
    history.recordEdit(step('other-items', [2, 3], 2_100, 'nudge:n2'))
    expect(history.takeUndo()?.batchId).toBe('other-items')
    expect(history.takeUndo()?.batchId).toBe('after-pause')
    expect(history.takeUndo()?.batchId).toBe('first')
  })

  it('skips a field a foreign write took after any edit of the run', () => {
    const run: HistoryEntry = { batchId: 'b2', changes: [change('n1', 'x', 0, 1, 11), change('n1', 'x', 1, 2, 13), change('n1', 'y', 0, 1, 13)] }
    const foreignSeq = (_recordId: string, field: string) => (field === 'x' ? 12 : 0)
    expect(planReplay(run, foreignSeq)).toEqual([{ recordId: 'n1', recordType: 'node', set: { y: 0 } }])
  })
})
