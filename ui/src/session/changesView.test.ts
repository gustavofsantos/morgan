import { describe, expect, it } from 'vitest'
import type { ChangedItem, Edit } from './changesCore'
import { blockLines, boardEditText, changeWord, diffLines, itemSummary, locateTarget, MAX_LINES, MAX_LINE_CHARS, shownLines, turnLabel } from './changesView'

describe('diffLines', () => {
  it('shows an unchanged text as kept lines', () => {
    expect(diffLines('a\nb', 'a\nb')).toEqual([{ mark: ' ', text: 'a' }, { mark: ' ', text: 'b' }])
  })

  it('marks a changed line as one removal and one addition and keeps the lines around it', () => {
    expect(diffLines('a\nb\nc', 'a\nB\nc')).toEqual([
      { mark: ' ', text: 'a' },
      { mark: '−', text: 'b' },
      { mark: '+', text: 'B' },
      { mark: ' ', text: 'c' },
    ])
  })

  it('treats a missing side as all added or all removed', () => {
    expect(diffLines('', 'x\ny')).toEqual([{ mark: '+', text: 'x' }, { mark: '+', text: 'y' }])
    expect(diffLines('x', '')).toEqual([{ mark: '−', text: 'x' }])
    expect(diffLines('', '')).toEqual([])
  })

  it('finds an inserted line in the middle without disturbing the rest', () => {
    const lines = diffLines('a\nc', 'a\nb\nc')
    expect(lines.filter((line) => line.mark !== ' ')).toEqual([{ mark: '+', text: 'b' }])
  })
})

describe('shownLines', () => {
  it('cuts long lines and counts what it leaves out', () => {
    const many = Array.from({ length: MAX_LINES + 3 }, (_, index) => ({ mark: '+' as const, text: `line ${index}` }))
    const shown = shownLines(many)
    expect(shown.lines).toHaveLength(MAX_LINES)
    expect(shown.hidden).toBe(3)
    const long = shownLines([{ mark: '+', text: 'x'.repeat(MAX_LINE_CHARS + 50) }])
    expect(long.lines[0]?.text).toHaveLength(MAX_LINE_CHARS)
    expect(long.lines[0]?.text.endsWith('…')).toBe(true)
  })
})

const block = (change: 'added' | 'removed' | 'moved' | 'edited', before: string | null, after: string | null): Extract<Edit, { type: 'block' }> => ({ type: 'block', block_id: 'b', change, block_type: 'paragraph', before, after })

describe('block changes', () => {
  it('draws an added block as plus lines and a removed one as minus lines', () => {
    expect(blockLines(block('added', null, 'New'))).toEqual([{ mark: '+', text: 'New' }])
    expect(blockLines(block('removed', 'Old', null))).toEqual([{ mark: '−', text: 'Old' }])
  })

  it('draws a moved block with its text kept and an edited one as a diff', () => {
    expect(blockLines(block('moved', 'Same', 'Same'))).toEqual([{ mark: ' ', text: 'Same' }])
    expect(blockLines(block('edited', 'Order stock', 'Order stock today'))).toEqual([{ mark: '−', text: 'Order stock' }, { mark: '+', text: 'Order stock today' }])
  })
})

const item = (edits: Edit[], over: Partial<ChangedItem> = {}): ChangedItem => ({ doc_id: 'd', kind: 'doc', title: 'Launch checklist', placements: [{ board_id: 'b1', node_id: 'n1' }], edits, ...over })

describe('item summaries and words', () => {
  it('counts changes by kind, edits first', () => {
    const edits: Edit[] = [block('added', null, 'x'), block('edited', 'a', 'b'), block('edited', 'c', 'd'), { type: 'text', before: 'a', after: 'b' }]
    expect(itemSummary(item(edits))).toBe('3 edited, 1 added')
  })

  it('words a node and a connection change', () => {
    const node = (change: 'added' | 'moved' | 'removed', kind = 'postit'): Extract<Edit, { type: 'node' }> => ({ type: 'node', node_id: 'n', change, node_kind: kind, content_id: 'c', title: 'Check stock', from: null, to: null })
    expect(boardEditText(node('added'))).toBe('Added a post-it: Check stock')
    expect(boardEditText(node('moved', 'doc'))).toBe('Moved a document: Check stock')
    expect(boardEditText({ type: 'connection', connection_id: 'c', change: 'added', from_node: 'a', to_node: 'b', label: 'depends on' })).toBe('Added a connection "depends on"')
    expect(changeWord('removed')).toBe('Removed')
  })

  it('labels a turn', () => {
    expect(turnLabel(2, 1)).toBe('Turn 2 · 1 item')
    expect(turnLabel(3, 4)).toBe('Turn 3 · 4 items')
  })
})

describe('locateTarget', () => {
  it('locates a document by its placement on the open board and a board edit by its node', () => {
    expect(locateTarget(item([]), 'b1')).toBe('n1')
    expect(locateTarget(item([]), 'other')).toBeNull()
    const node: Edit = { type: 'node', node_id: 'n9', change: 'added', node_kind: 'postit', content_id: 'c', title: '', from: null, to: [0, 0] }
    expect(locateTarget(item([node], { kind: 'board', placements: [] }), 'b1', node)).toBe('n9')
    expect(locateTarget(item([], { kind: 'board', placements: [] }), 'b1')).toBeNull()
  })

  it('does not locate a node that was removed', () => {
    const gone: Edit = { type: 'node', node_id: 'n9', change: 'removed', node_kind: 'postit', content_id: 'c', title: '', from: [0, 0], to: null }
    expect(locateTarget(item([gone], { kind: 'board', placements: [] }), 'b1', gone)).toBeNull()
  })
})
