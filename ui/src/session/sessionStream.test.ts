import { createActor } from 'xstate'
import { describe, expect, it, vi } from 'vitest'
import type { SessionEvent, SessionSubscribe, TranscriptItem } from './sessionCore'
import {
  applySessionEvents, createFrameBatcher, emptySessionView, HIDDEN_FLUSH_MS, sessionStreamMachine, type FrameScheduler,
} from './sessionStream'

const text = (item_id: string, value: string): TranscriptItem => ({ Assistant: { Text: { item_id, text: value } } })
const user = (value: string): TranscriptItem => ({ User: { text: value, attachments: [] } })
const delta = (item_id: string, value: string): SessionEvent => ({ type: 'text_delta', item_id, text: value })

function fakeScheduler() {
  const frames = new Map<number, () => void>()
  const timers = new Map<number, { callback: () => void; ms: number }>()
  let next = 1
  const scheduler: FrameScheduler = {
    requestFrame: (callback) => { frames.set(next, callback); return next++ },
    cancelFrame: (id) => { frames.delete(id) },
    setTimer: (callback, ms) => { timers.set(next, { callback, ms }); return next++ },
    clearTimer: (id) => { timers.delete(id) },
  }
  return {
    scheduler, frames, timers,
    frame: () => { const [first] = [...frames.values()]; first?.() },
    timer: () => { const [first] = [...timers.values()]; first?.callback() },
  }
}

describe('folding run events into a session view', () => {
  it('swaps streaming text for the stored cut-off item when a run is stopped', () => {
    const cutOff: TranscriptItem = { Assistant: { Text: { item_id: 'a', text: 'Lin', cut_off: true } } }
    const view = applySessionEvents(emptySessionView, [
      { type: 'state', state: 'running' }, delta('a', 'Lin'),
      { type: 'item_completed', index: 0, item: cutOff }, { type: 'state', state: 'stopped' },
    ])
    expect(view.partial).toEqual({})
    expect(view.items).toEqual([cutOff])
  })

  it('tracks queued follow-ups from the snapshot, new ones, the one that starts and the ones a stop cancels', () => {
    const prompt = (text: string) => ({ text, attachments: [] })
    let view = applySessionEvents(emptySessionView, [{ type: 'snapshot', state: 'running', items: [], partial: [], queued: [prompt('a')] }])
    expect(view.queued).toEqual([prompt('a')])
    view = applySessionEvents(view, [{ type: 'follow_up_queued', prompt: prompt('b') }])
    expect(view.queued).toEqual([prompt('a'), prompt('b')])
    view = applySessionEvents(view, [{ type: 'follow_up_started' }])
    expect(view.queued).toEqual([prompt('b')])
    view = applySessionEvents(view, [{ type: 'follow_up_cancelled', prompt: prompt('b') }])
    expect(view.queued).toEqual([])
    expect(view.cancelled).toEqual([prompt('b')])
  })

  it('starts from the snapshot: stored items and the text still streaming', () => {
    const view = applySessionEvents(emptySessionView, [
      { type: 'snapshot', state: 'running', items: [user('How many mugs?')], partial: [{ item_id: 'a', text: 'hel' }], queued: [] },
    ])
    expect(view).toMatchObject({ state: 'running', items: [user('How many mugs?')], partial: { a: 'hel' }, closed: false })
  })

  it('streams text, then replaces it with the completed item', () => {
    let view = applySessionEvents(emptySessionView, [
      { type: 'snapshot', state: 'idle', items: [user('How many mugs?')], partial: [], queued: [] },
      { type: 'state', state: 'running' },
      delta('a', 'Mugs'), delta('a', ': 12'),
    ])
    expect(view.partial).toEqual({ a: 'Mugs: 12' })
    view = applySessionEvents(view, [{ type: 'item_completed', index: 1, item: text('a', 'Mugs: 12') }, { type: 'state', state: 'completed' }])
    expect(view.items).toEqual([user('How many mugs?'), text('a', 'Mugs: 12')])
    expect(view.partial).toEqual({})
    expect(view.state).toBe('completed')
  })

  it('keeps other items streaming when one completes, and ignores a completion with no partial', () => {
    const view = applySessionEvents(emptySessionView, [
      delta('a', 'x'), delta('b', 'y'),
      { type: 'item_completed', index: 0, item: text('a', 'x') },
      { type: 'item_completed', index: 1, item: { Notice: 'n' } },
    ])
    expect(view.partial).toEqual({ b: 'y' })
    expect(view.items).toHaveLength(2)
  })

  it('tracks running tools, usage, cancelled follow-ups and errors; a new run starts clean', () => {
    const prompt = { text: 'later', attachments: [] }
    let view = applySessionEvents(emptySessionView, [
      { type: 'state', state: 'running' },
      { type: 'tool_started', call_id: 'c1' }, { type: 'tool_started', call_id: 'c2' }, { type: 'tool_finished', call_id: 'c1', succeeded: true },
      { type: 'usage', usage: { input_tokens: 3, output_tokens: 4, cached_input_tokens: null, reasoning_tokens: null } },
      { type: 'follow_up_cancelled', prompt },
      { type: 'error', message: 'nope', kind: 'usage_limit' },
      { type: 'state', state: 'stopped' },
    ])
    expect(view).toMatchObject({ tools: [], usage: { input_tokens: 3 }, cancelled: [prompt], error: { message: 'nope', kind: 'usage_limit' }, state: 'stopped' })
    view = applySessionEvents(view, [{ type: 'state', state: 'running' }])
    expect(view).toMatchObject({ error: null, cancelled: [], state: 'running' })
  })

  it('takes the session totals from the snapshot, then from each request', () => {
    const totals = (input_tokens: number, requests: number) => ({ input_tokens, output_tokens: 10, cached_input_tokens: 0, reasoning_tokens: 0, requests })
    let view = applySessionEvents(emptySessionView, [{ type: 'snapshot', state: 'idle', items: [], partial: [], queued: [] }])
    expect(view.totals).toBeNull()
    view = applySessionEvents(view, [{ type: 'snapshot', state: 'idle', items: [], partial: [], queued: [], usage: totals(500, 1) }])
    expect(view.totals).toEqual(totals(500, 1))
    view = applySessionEvents(view, [{ type: 'state', state: 'running' }, { type: 'session_usage', usage: totals(1_700, 2) }])
    expect(view.totals).toEqual(totals(1_700, 2))
  })

  it('shows a retry while the model is unreachable, until the run answers or ends', () => {
    const retrying = { type: 'retrying', attempt: 1, attempts: 3, delay_ms: 2000 } as const
    let view = applySessionEvents(emptySessionView, [{ type: 'state', state: 'running' }, retrying])
    expect(view.retrying).toEqual({ attempt: 1, attempts: 3 })
    expect(applySessionEvents(view, [delta('a', 'Back')]).retrying).toBeNull()
    expect(applySessionEvents(view, [{ type: 'item_completed', index: 0, item: text('a', 'Back') }])).toMatchObject({ retrying: null, items: [text('a', 'Back')] })
    view = applySessionEvents(view, [{ type: 'error', message: 'OpenAI is temporarily unavailable.', kind: 'retryable' }, { type: 'state', state: 'failed' }])
    expect(view.retrying).toBeNull()
  })

  it('says the run is compacting until the marker is stored or the run ends', () => {
    let view = applySessionEvents(emptySessionView, [{ type: 'state', state: 'running' }, { type: 'compacting' }])
    expect(view.compacting).toBe(true)
    const marker = { Compaction: { through: 2, summary: 'Maya asked for the returns FAQ.' } }
    expect(applySessionEvents(view, [{ type: 'item_completed', index: 3, item: marker }])).toMatchObject({ compacting: false })
    view = applySessionEvents(view, [{ type: 'error', message: 'Could not compact the conversation: offline', kind: 'retryable' }, { type: 'state', state: 'failed' }])
    expect(view.compacting).toBe(false)
  })

  it('pauses with the reason and keeps the queue', () => {
    const queued = { text: 'Then price the aprons', attachments: [] }
    const view = applySessionEvents(emptySessionView, [
      { type: 'snapshot', state: 'running', items: [], partial: [], queued: [queued] },
      { type: 'error', message: 'This run reached its budget of 300 requests to the model. Continue to let it go on.', kind: 'budget' },
      { type: 'state', state: 'paused' },
    ])
    expect(view).toMatchObject({ state: 'paused', queued: [queued], cancelled: [], error: { kind: 'budget' } })
  })
})

describe('frame batcher', () => {
  it('flushes everything queued in one call per frame, in order, merging deltas of one item', () => {
    const t = fakeScheduler()
    const flush = vi.fn()
    const batcher = createFrameBatcher(t.scheduler, flush)
    batcher.push(delta('a', 'Mugs'))
    batcher.push(delta('a', ': 12'))
    batcher.push({ type: 'tool_started', call_id: 'c' })
    batcher.push(delta('a', '!'))
    batcher.push(delta('b', '?'))
    expect(flush).not.toHaveBeenCalled()
    expect(t.frames.size).toBe(1)
    t.frame()
    expect(flush).toHaveBeenCalledTimes(1)
    expect(flush.mock.calls[0]?.[0]).toEqual([delta('a', 'Mugs: 12'), { type: 'tool_started', call_id: 'c' }, delta('a', '!'), delta('b', '?')])
    expect(t.timers.size).toBe(0)
  })

  it('flushes on a timer when no frame comes, as in a hidden tab, and only once', () => {
    const t = fakeScheduler()
    const flush = vi.fn()
    const batcher = createFrameBatcher(t.scheduler, flush)
    batcher.push(delta('a', 'x'))
    expect([...t.timers.values()][0]?.ms).toBe(HIDDEN_FLUSH_MS)
    t.timer()
    expect(flush).toHaveBeenCalledTimes(1)
    expect(t.frames.size).toBe(0)
    batcher.push(delta('a', 'y'))
    t.frame()
    expect(flush).toHaveBeenCalledTimes(2)
  })

  it('flushes on demand and drops its queue on stop', () => {
    const t = fakeScheduler()
    const flush = vi.fn()
    const batcher = createFrameBatcher(t.scheduler, flush)
    batcher.flush()
    expect(flush).not.toHaveBeenCalled()
    batcher.push(delta('a', 'x'))
    batcher.flush()
    expect(flush).toHaveBeenCalledTimes(1)
    batcher.push(delta('a', 'y'))
    batcher.stop()
    expect(t.frames.size + t.timers.size).toBe(0)
    expect(flush).toHaveBeenCalledTimes(1)
  })
})

describe('session stream machine', () => {
  function start(extra: { report?: (name: string, fields: Record<string, number>) => void; now?: () => number } = {}) {
    const t = fakeScheduler()
    let onEvent: (event: SessionEvent) => void = () => {}
    let onClose: (error?: unknown) => void = () => {}
    const unsubscribe = vi.fn()
    const subscribe: SessionSubscribe = vi.fn((_id, event, close) => { onEvent = event; onClose = close; return unsubscribe })
    const actor = createActor(sessionStreamMachine, { input: { sessionId: 's1', subscribe, scheduler: t.scheduler, ...extra } }).start()
    return { actor, t, subscribe, unsubscribe, emit: (event: SessionEvent) => onEvent(event), close: (error?: unknown) => onClose(error) }
  }

  it('subscribes to its session and updates the view once per frame', () => {
    const { actor, t, subscribe, emit } = start()
    expect(subscribe).toHaveBeenCalledWith('s1', expect.any(Function), expect.any(Function))
    const seen: unknown[] = []
    actor.subscribe((snapshot) => seen.push(snapshot.context.view))
    emit({ type: 'snapshot', state: 'running', items: [], partial: [], queued: [] })
    for (const piece of ['a', 'b', 'c', 'd']) emit(delta('x', piece))
    expect(actor.getSnapshot().context.view.state).toBeNull()
    const before = seen.length
    t.frame()
    expect(seen.length).toBe(before + 1)
    expect(actor.getSnapshot().context.view).toMatchObject({ state: 'running', partial: { x: 'abcd' } })
    actor.stop()
  })

  it('marks the view closed after delivering what was queued, and says whether it failed', () => {
    const { actor, emit, close } = start()
    emit({ type: 'snapshot', state: 'idle', items: [], partial: [], queued: [] })
    emit({ type: 'state', state: 'running' })
    close(new Error('gone'))
    expect(actor.getSnapshot().context.view).toMatchObject({ state: 'running', closed: true })
    actor.stop()
  })

  it('closes when the subscription cannot start', () => {
    const subscribe: SessionSubscribe = () => { throw new Error('no channel') }
    const actor = createActor(sessionStreamMachine, { input: { sessionId: 's1', subscribe, scheduler: fakeScheduler().scheduler } }).start()
    expect(actor.getSnapshot().context.view.closed).toBe(true)
    actor.stop()
  })

  it('unsubscribes when stopped, and ignores events that arrive afterwards', () => {
    const { actor, t, unsubscribe, emit } = start()
    actor.stop()
    expect(unsubscribe).toHaveBeenCalled()
    emit(delta('x', 'late'))
    expect(t.frames.size).toBe(0)
  })

  it('reports how long the first delta of a run waited for the frame that shows it', () => {
    const report = vi.fn()
    let clock = 1000
    const { actor, t, emit } = start({ report, now: () => clock })
    emit({ type: 'state', state: 'running' })
    emit(delta('x', 'a'))
    clock = 1012
    emit(delta('x', 'b'))
    clock = 1030
    t.frame()
    expect(report).toHaveBeenCalledWith('ui.session_first_paint', { duration_ms: 30 })
    emit(delta('x', 'c'))
    t.frame()
    expect(report).toHaveBeenCalledTimes(1)
    actor.stop()
  })
})
