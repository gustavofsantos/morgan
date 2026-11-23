import { describe, expect, it } from 'vitest'
import type { TranscriptItem } from './sessionCore'
import { transcriptRows, type TranscriptRow } from './transcriptRows'

const user = (text: string): TranscriptItem => ({ User: { text, attachments: [] } })
const reply = (text: string): TranscriptItem => ({ Assistant: { Text: { text, item_id: text } } })
const call = (id: string, name: string, args: unknown = {}): TranscriptItem => ({ Assistant: { ToolCall: { id, name, arguments: args } } })
const done = (id: string, result: unknown = {}): TranscriptItem => ({ ToolResult: { call_id: id, outcome: { Success: result } } })
const failed = (id: string): TranscriptItem => ({ ToolResult: { call_id: id, outcome: { Error: 'document doc-mugs is missing' } } })

/** A row's shape in one word: what kind it is and the calls it holds. */
const shape = (rows: TranscriptRow[]) => rows.map((row) => {
  if (row.kind === 'group') return `group(${row.calls.map((c) => c.call.id).join(',')})`
  if (row.kind === 'tool') return `${row.call.id}:${row.status}`
  if (row.kind === 'edit') return `edit:${row.call.id}`
  return row.key
})

describe('transcriptRows', () => {
  it('draws a compaction at its cut, the latest one when a cut has two', () => {
    const trim: TranscriptItem = { Compaction: { through: 2, summary: null } }
    const summary: TranscriptItem = { Compaction: { through: 2, summary: 'Maya asked for the returns FAQ.' } }
    const rows = transcriptRows({ items: [user('a'), reply('b'), user('c'), trim, summary, reply('d')], tools: [], state: 'completed' })
    expect(shape(rows)).toEqual(['item-0', 'item-1', 'item-4', 'item-2', 'item-5'])
    expect(rows[2]).toMatchObject({ kind: 'item', item: summary })
  })

  it('hides results and reasoning with no summary, and keeps messages and notices', () => {
    const items: TranscriptItem[] = [
      user('Which mugs are low on stock?'),
      { Assistant: { Reasoning: { summary: null, replay: null } } },
      { Assistant: { Reasoning: { summary: 'Checking the stock sheet.', replay: null } } },
      reply('The stoneware mugs.'),
      { Notice: 'Run stopped.' },
    ]
    expect(shape(transcriptRows({ items, tools: [], state: 'completed' }))).toEqual(['item-0', 'item-2', 'item-3', 'item-4'])
  })

  it('folds two or more completed background calls, and leaves a single one as its line', () => {
    const items = [
      user('Summarise the launch board.'),
      call('r1', 'doc.read'), done('r1'),
      call('r2', 'board.read'), done('r2'),
      reply('Two docs.'),
      call('r3', 'doc.read'), done('r3'),
    ]
    const rows = transcriptRows({ items, tools: [], state: 'completed' })
    expect(shape(rows)).toEqual(['item-0', 'group(r1,r2)', 'item-5', 'r3:done'])
    expect(rows[1].key).toBe('group-item-1')
  })

  it('keeps edits, failures, running and interrupted calls visible, and they end a group', () => {
    const items = [
      call('r1', 'doc.read'), done('r1'),
      call('r2', 'doc.read'), done('r2'),
      call('e1', 'doc.patch', { ops: [{ op: 'replace_text' }] }), done('e1'),
      call('r3', 'doc.read'), failed('r3'),
      call('r4', 'doc.read'), done('r4'),
      call('r5', 'doc.read'),
    ]
    expect(shape(transcriptRows({ items, tools: ['r5'], state: 'running' }))).toEqual(['group(r1,r2)', 'e1:done', 'r3:error', 'r4:done', 'r5:running'])
    expect(shape(transcriptRows({ items, tools: [], state: 'stopped' })).at(-1)).toBe('r5:interrupted')
  })

  it('shows a finished edit with a preview as its diff row', () => {
    const items = [call('e1', 'doc.patch', { ops: [{ op: 'replace_text' }] }), done('e1'), call('e2', 'doc.patch', { ops: [] })]
    const preview = { title: 'Launch checklist', turn: 1, added: 1, removed: 1 }
    const rows = transcriptRows({ items, tools: ['e2'], state: 'running' }, { e1: preview, e2: preview })
    expect(shape(rows)).toEqual(['edit:e1', 'e2:running'])
    expect(rows[0]).toMatchObject({ kind: 'edit', preview })
  })
})
