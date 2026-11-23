// The component registry (#153): the three kinds keep their sizes, menus and names, and a kind
// from a newer build gets an inert placeholder.
import { describe, expect, it } from 'vitest'
import { scalar, type ContentDoc } from '../content'
import { menuItems } from '../contextMenuMachine'
import { NODE_SIZES } from '../model'
import { COMPONENTS, componentOf, isKnownKind } from './registry'
import { VIEWS, viewOf } from './views'
import { PlaceholderNode } from './PlaceholderNode'

describe('component registry', () => {
  it('declares doc, post-it and session once each, each with a view', () => {
    expect(COMPONENTS.map((spec) => spec.kind)).toEqual(['doc', 'postit', 'session'])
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
