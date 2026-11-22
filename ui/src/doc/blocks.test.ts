import * as A from '@automerge/automerge'
import { describe, expect, it } from 'vitest'
import { scalar, type ContentDoc } from '../board/content'
import { previewLines, readBlocks } from './blocks'

const block = (over: Record<string, unknown> = {}) => ({ order: scalar('a0'), type: scalar('paragraph'), text: 'hi', ...over })
const docWith = (blocks: Record<string, unknown>) => A.from<ContentDoc>({ kind: scalar('doc'), title: 't', blocks })

describe('readBlocks', () => {
  it('returns active blocks by order, then id, with text and attrs', () => {
    const doc = docWith({
      b: block({ order: scalar('a1'), type: scalar('heading'), text: 'Title', attrs: { level: 2 } }),
      a: block({ order: scalar('a0') }),
      c: block({ order: scalar('a1'), type: scalar('list_item'), attrs: { list: scalar('check'), checked: true } }),
    })
    const blocks = readBlocks(doc)
    expect(blocks.map((b) => [b.id, b.type, b.text])).toEqual([['a', 'paragraph', 'hi'], ['b', 'heading', 'Title'], ['c', 'list_item', 'hi']])
    expect(blocks[1].attrs).toEqual({ level: 2 })
    expect(blocks[2].attrs).toEqual({ list: 'check', checked: true })
  })

  it('skips archived and malformed blocks, and renders unknown types as plain text', () => {
    const doc = docWith({
      ok: block(),
      archived: block({ archived_at: 5 }),
      future: block({ type: scalar('diagram') }),
      noOrder: { type: scalar('paragraph'), text: 'x' },
      badOrder: block({ order: scalar('a0!') }),
      scalar: 7,
    })
    expect(readBlocks(doc).map((b) => b.id)).toEqual(['future', 'ok'])
    expect(readBlocks(doc)[0]).toMatchObject({ type: 'paragraph', rawType: 'diagram', text: 'hi' })
  })

  it('reads a doc without a blocks map as empty', () => {
    expect(readBlocks(A.from<ContentDoc>({ kind: scalar('doc'), title: 't' }))).toEqual([])
    expect(readBlocks(undefined)).toEqual([])
  })

  it('keeps tables as blocks with no text', () => {
    const doc = docWith({ t: { order: scalar('a0'), type: scalar('table'), rows: {} } })
    expect(readBlocks(doc)).toMatchObject([{ id: 't', type: 'table', text: '' }])
  })
})

describe('previewLines', () => {
  it('gives the first blocks that have text, with a marker for lists and quotes', () => {
    const doc = docWith({
      a: block({ order: scalar('a0'), text: '  ' }),
      b: block({ order: scalar('a1'), type: scalar('heading'), text: 'Title' }),
      c: block({ order: scalar('a2'), type: scalar('list_item'), text: 'one', attrs: { list: scalar('check'), checked: true } }),
      d: block({ order: scalar('a3'), type: scalar('quote'), text: 'said' }),
      e: block({ order: scalar('a4'), text: 'dropped' }),
    })
    expect(previewLines(doc)).toEqual(['Title', '☑ one', '“ said'])
    expect(previewLines(doc, 1)).toEqual(['Title'])
  })

  it('is empty for a doc without text', () => {
    expect(previewLines(docWith({}))).toEqual([])
  })
})
