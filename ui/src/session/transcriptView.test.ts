import { describe, expect, it } from 'vitest'
import type { TranscriptItem } from './sessionCore'
import { emptySessionView } from './sessionStream'
import { awaitingModel, pageScroll, pendingLine, recovery, toolOutcomes, toolStatus } from './transcriptView'

const user: TranscriptItem = { User: { text: 'hi', attachments: [] } }
const call = (id: string): TranscriptItem => ({ Assistant: { ToolCall: { id, name: 'board.read', arguments: {} } } })
const result = (id: string, ok: boolean): TranscriptItem => ({ ToolResult: { call_id: id, outcome: ok ? { Success: {} } : { Error: 'no' } } })
const text: TranscriptItem = { Assistant: { Text: { text: 'done', item_id: 'm' } } }

describe('transcript view', () => {
  it('reads every call outcome in one pass', () => {
    const outcomes = toolOutcomes([user, call('a'), call('b'), result('a', true), result('b', false)])
    expect([...outcomes]).toEqual([['a', { Success: {} }], ['b', { Error: 'no' }]])
  })

  it('says a call runs while its tool runs or its result is due, and was interrupted otherwise', () => {
    const outcomes = toolOutcomes([result('a', true)])
    expect(toolStatus('a', outcomes, [], 'completed')).toBe('done')
    expect(toolStatus('c', toolOutcomes([result('c', false)]), [], 'completed')).toBe('error')
    expect(toolStatus('a', outcomes, ['a'], 'running')).toBe('running')
    expect(toolStatus('b', outcomes, [], 'running')).toBe('running')
    expect(toolStatus('b', outcomes, [], 'stopped')).toBe('interrupted')
  })

  it('waits on the model only while a run has nothing streaming or running and owes an answer', () => {
    const running = { ...emptySessionView, state: 'running' as const }
    expect(awaitingModel(running)).toBe(true)
    expect(awaitingModel({ ...running, items: [user] })).toBe(true)
    expect(awaitingModel({ ...running, items: [user, call('a'), result('a', true)] })).toBe(true)
    expect(awaitingModel({ ...running, items: [user, text] })).toBe(false)
    expect(awaitingModel({ ...running, items: [user, text, user, { Compaction: { through: 2, summary: 'S' } }] })).toBe(true)
    expect(awaitingModel({ ...running, items: [user], partial: { m: 'He' } })).toBe(false)
    expect(awaitingModel({ ...running, items: [user, call('a')], tools: ['a'] })).toBe(false)
    expect(awaitingModel({ ...running, state: 'completed', items: [user] })).toBe(false)
  })

  it('offers a way out by error kind', () => {
    // A usage limit pauses: Manage usage first, Continue after it, never a retry of its own.
    expect(recovery('usage_limit')).toMatchObject({ primary: 'manage_usage', retry: false, resume: true })
    expect(recovery('budget')).toEqual({ primary: 'continue', retry: false, resume: false, hint: null })
    expect(recovery('signed_out')).toMatchObject({ primary: 'settings', retry: true })
    expect(recovery('plan_disabled')).toMatchObject({ primary: 'settings', retry: true })
    expect(recovery('retryable')).toMatchObject({ primary: null, retry: true, hint: 'Check your connection, then retry.' })
    expect(recovery('stream_interrupted').retry).toBe(true)
    expect(recovery('stream_failed')).toEqual({ primary: null, retry: true, resume: false, hint: null })
    expect(recovery('not_eligible').retry).toBe(false)
    expect(recovery('unsupported_capability').retry).toBe(false)
    expect(recovery(null).retry).toBe(true)
  })

  it('says when the run waits to ask an unreachable model again, or compacts', () => {
    expect(pendingLine('Copy assistant', { retrying: null, compacting: false })).toBe('Copy assistant is working…')
    expect(pendingLine('Copy assistant', { retrying: { attempt: 2, attempts: 3 }, compacting: false })).toBe("Can't reach the model. Trying again (2 of 3)…")
    expect(pendingLine('Copy assistant', { retrying: null, compacting: true })).toBe('Compacting the conversation to fit the model’s context…')
  })

  it('pages the transcript by most of its height, and only for the page keys', () => {
    expect(pageScroll('PageDown', { clientHeight: 500 })).toBe(460)
    expect(pageScroll('PageUp', { clientHeight: 500 })).toBe(-460)
    expect(pageScroll('PageUp', { clientHeight: 20 })).toBe(-40)
    expect(pageScroll('ArrowUp', { clientHeight: 500 })).toBeNull()
    expect(pageScroll('PageDown', null)).toBeNull()
  })
})
