import { describe, expect, it } from 'vitest'
import { toolPreview, type ToolFacts } from './toolPreview'

const facts = (patch: Partial<ToolFacts> = {}): ToolFacts => ({ tool: 'pointer', spaceHeld: false, view: { x: 0, y: 0, scale: 1 }, shape: 'ellipse', shapeDraft: null, ...patch })
const hover = { x: 400, y: 300 }

describe('tool preview', () => {
  it('shows nothing for the Pointer, and nothing off the canvas', () => {
    expect(toolPreview(facts(), hover)).toEqual({ ghost: null, outline: null })
    expect(toolPreview(facts({ tool: 'postit' }), null)).toEqual({ ghost: null, outline: null })
  })
  it('shows the ghost of a node tool and the outline of the Shape tool', () => {
    expect(toolPreview(facts({ tool: 'postit' }), hover)).toEqual({ ghost: { kind: 'postit', at: hover }, outline: null })
    expect(toolPreview(facts({ tool: 'shape' }), hover)).toEqual({ ghost: null, outline: { shape: 'ellipse', box: { x: 320, y: 250, w: 160, h: 100 } } })
  })
  it('shows nothing while Space pans', () => {
    expect(toolPreview(facts({ tool: 'shape', spaceHeld: true }), hover)).toEqual({ ghost: null, outline: null })
  })
})
