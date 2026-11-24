// The component registry (#153): the three kinds keep their sizes, menus and names, and a kind
// from a newer build gets an inert placeholder.
import { describe, expect, it } from 'vitest'
import { scalar, type ContentDoc } from '../content'
import { BOARD_TARGET, menuItems } from '../contextMenuMachine'
import { NODE_SIZES } from '../model'
import { COMPONENTS, componentOf, isKnownKind } from './registry'
import { VIEWS, viewOf } from './views'
import { PlaceholderNode } from './PlaceholderNode'

describe('component registry', () => {
  it('declares doc, post-it, session and terminal once each, each with a view', () => {
    expect(COMPONENTS.map((spec) => spec.kind)).toEqual(['doc', 'postit', 'session', 'terminal'])
    for (const spec of COMPONENTS) {
      expect(componentOf(spec.kind)).toBe(spec)
      expect(viewOf(spec.kind)).toBe(VIEWS[spec.kind as keyof typeof VIEWS])
      expect(NODE_SIZES[spec.kind as keyof typeof NODE_SIZES]).toBe(spec.sizes)
    }
  })

  it('keeps the sizes the core declares (crates/morgan-core/src/components.rs)', () => {
    expect(componentOf('doc').sizes.minimized).toEqual({ w: 290, h: 230 })
    expect(componentOf('postit').sizes.minimum).toEqual({ w: 100, h: 80 })
    expect(componentOf('session').sizes.expanded).toEqual({ w: 148, h: 136 })
    expect(componentOf('postit').copy).toBe('duplicate')
    expect(componentOf('session').indexing.tags).toBe(false)
  })

  it('declares a terminal as the core does: 80×24 by default, 20×5 at least, copied, not indexed (#182)', () => {
    const terminal = componentOf('terminal')
    expect(terminal.sizes).toEqual({ minimized: { w: 656, h: 424 }, expanded: { w: 976, h: 616 }, minimum: { w: 176, h: 120 } })
    expect(terminal.content).toBe('none')
    expect(terminal.schema).toBeUndefined()
    expect(terminal.copy).toBe('duplicate')
    expect(terminal.indexing).toEqual({ library: false, search: false, tags: false })
    expect(terminal.resizable).toBe(true)
    expect(terminal.canvas.shape).toBe('card')
    expect(terminal.label).toBe('Terminal')
    expect(terminal.name(undefined)).toBe('Terminal')
    expect(menuItems({ nodeId: 't1', kind: 'terminal', mode: 'minimized' }).map((item) => item.action)).toEqual(['edit', 'toggle-mode', 'remove'])
  })

  it('offers New terminal on the open board, nothing else', () => {
    expect(menuItems({ nodeId: '', kind: BOARD_TARGET, mode: 'minimized', at: { x: 0, y: 0 } })).toEqual([{ action: 'new-terminal', label: 'New terminal' }])
  })

  it('declares the starting shape of Automerge content, as the core does', () => {
    expect(componentOf('doc').schema).toEqual({ textField: 'title', maps: ['blocks', 'threads'], lists: ['tag_ids'] })
    expect(componentOf('postit').schema?.textField).toBe('text')
    expect(componentOf('session').schema).toBeUndefined()
  })

  it('names each kind from its content', () => {
    const note = { kind: scalar('postit'), text: 'Ask Priya about gift notes' } as unknown as ContentDoc
    expect(componentOf('postit').name(note)).toBe('Post-it: Ask Priya about gift notes')
    expect(componentOf('doc').name(undefined)).toBe('Untitled document')
    expect(componentOf('session').name(undefined)).toBe('Agent session')
  })

  it('gives a kind from a newer build a placeholder: named, no handles, no menu', () => {
    const spec = componentOf('video')
    expect(isKnownKind('video')).toBe(false)
    expect(spec.name(undefined)).toBe('Unsupported item: video')
    expect(spec.resizable).toBe(false)
    expect(spec.content).toBe('none')
    expect(menuItems({ nodeId: 'n-teaser', kind: 'video', mode: 'minimized' })).toEqual([])
    expect(viewOf('video')).toBe(PlaceholderNode)
    expect(componentOf('video')).toBe(spec)
  })
})
