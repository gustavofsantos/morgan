import { describe, expect, it } from 'vitest'
import { schema } from './schema'
import { agentBlockDecorations, writersByBlock } from './agentBlocks'
import type { ActiveWriter } from '../session/changesCore'

const writer = (target_id: string, writer_name = 'Ledger retry'): ActiveWriter => ({ session_id: 's', doc_id: 'd', target_id, writer_name })
const doc = schema.node('doc', null, [
  schema.node('paragraph', { id: 'b1' }, schema.text('first')),
  schema.node('paragraph', { id: 'b2' }, schema.text('second')),
])

describe('agent blocks', () => {
  it('groups writers by block, one name each, in a stable order', () => {
    const grouped = writersByBlock([writer('b1', 'Stock check'), writer('b1', 'Ledger retry'), writer('b1', 'Ledger retry'), writer('b2', '')])
    expect(grouped.get('b1')).toEqual(['Ledger retry', 'Stock check'])
    expect(grouped.get('b2')).toEqual(['An agent'])
  })

  it('draws nothing when nobody is writing, or to a block the doc does not have', () => {
    expect(agentBlockDecorations(doc, [])).toEqual([])
    expect(agentBlockDecorations(doc, [writer('missing')])).toEqual([])
  })

  it('outlines the block and labels it with the writer, and leaves the other blocks alone', () => {
    const decorations = agentBlockDecorations(doc, [writer('b2')])
    expect(decorations).toHaveLength(2)
    const [block, label] = decorations as [typeof decorations[number], typeof decorations[number]]
    // The block decoration spans the second paragraph only.
    expect(block.from).toBe(doc.child(0).nodeSize)
    expect(block.to).toBe(doc.content.size)
    expect(label.from).toBe(doc.child(0).nodeSize)
    const element = (label as unknown as { type: { toDOM: (view: unknown, getPos: () => number) => HTMLElement } }).type.toDOM(null, () => 0)
    expect(element.textContent).toBe('Ledger retry editing')
    expect(element.querySelector('[aria-hidden="true"]')).not.toBeNull()
  })
})
