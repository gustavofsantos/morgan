import { describe, expect, it } from 'vitest'
import { createHistory, planReplay, type HistoryEntry } from './history'

const entry = (clock: number, changes: HistoryEntry['changes'], batchId = `b${clock}`): HistoryEntry => ({ batchId, clock, changes })

describe('planReplay', () => {
  const change = (recordId: string, field: string, before: unknown, after: unknown, recordType = 'node') => ({ recordId, recordType, field, before, after })

  it('replays the before values, with null for an absent field', () => {
    const edit = entry(5, [change('n1', 'x', 0, 120), change('n1', 'rotation', undefined, 1)])
    expect(planReplay(edit, () => 0)).toEqual([{ recordId: 'n1', recordType: 'node', set: { x: 0, rotation: null } }])
  })

  it('skips a field a foreign write touched after the entry was applied', () => {
    const edit = entry(5, [change('n1', 'x', 0, 120), change('n1', 'y', 0, 80), change('n2', 'x', 0, 40, 'node')])
    const foreignClock = (recordId: string, field: string) => (recordId === 'n1' && field === 'x' ? 7 : 0)
    expect(planReplay(edit, foreignClock)).toEqual([
      { recordId: 'n1', recordType: 'node', set: { y: 0 } },
      { recordId: 'n2', recordType: 'node', set: { x: 0 } },
    ])
  })

  it('keeps a field whose foreign write came before the entry', () => {
    const edit = entry(5, [change('n1', 'x', 0, 120)])
    expect(planReplay(edit, () => 4)).toEqual([{ recordId: 'n1', recordType: 'node', set: { x: 0 } }])
  })

  it('never replays the type of a record', () => {
    const creation = entry(5, [change('n1', 'type', undefined, 'node')])
    expect(planReplay(creation, () => 0)).toEqual([])
  })

  it('is empty when every field was taken', () => {
    const edit = entry(5, [change('n1', 'x', 0, 120)])
    expect(planReplay(edit, () => 9)).toEqual([])
  })
})

describe('history stacks', () => {
  it('a new edit clears redo, undo and redo move entries between the stacks', () => {
    const history = createHistory()
    history.recordEdit(entry(1, []))
    history.recordEdit(entry(2, []))
    const latest = history.takeUndo()
    expect(latest?.clock).toBe(2)
    history.pushRedo(latest!)
    expect(history.canRedo()).toBe(true)
    history.recordEdit(entry(3, []))
    expect(history.canRedo()).toBe(false)
    expect(history.canUndo()).toBe(true)
  })

  it('forgets a refused batch from either stack', () => {
    const history = createHistory()
    history.recordEdit(entry(1, [], 'keep'))
    history.recordEdit(entry(2, [], 'drop'))
    history.pushRedo(entry(3, [], 'drop'))
    history.forget('drop')
    expect(history.takeUndo()?.batchId).toBe('keep')
    expect(history.takeUndo()).toBeUndefined()
    expect(history.takeRedo()).toBeUndefined()
  })
})
