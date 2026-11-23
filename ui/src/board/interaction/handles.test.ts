// The selection's frame (#152, #158): handles for one resizable item, and for the box around several.
import { describe, expect, it } from 'vitest'
import type { BoardNode } from '../model'
import { fakeView } from '../../test/boardView'
import { sizingOf } from '../itemSizing'
import { resolveStyle } from '../shapePalette'
import { SHAPE_MINIMUM } from '../shapes'
import { handleTarget, selectionFrame, type SelectionFacts } from './handles'

const node = (id: string, kind: BoardNode['kind'], x: number): BoardNode => ({ id, kind, contentId: `c-${id}`, x, y: 0, w: 180, h: 150, mode: 'minimized', z: 'a0' })
// Maya's launch note, the checklist beside it, and her agent session.
const nodes = [node('note', 'postit', 0), node('checklist', 'doc', 300), node('orb', 'session', 600)]
const view = fakeView(nodes, { title: 'Summer sale launch' })
const facts = (patch: Partial<SelectionFacts>): SelectionFacts => ({ ids: [], tool: 'pointer', spaceHeld: false, preview: () => undefined, ...patch })

describe('selection frame', () => {
  it('is empty with nothing selected or only missing items', () => {
    expect(selectionFrame(view, facts({}))).toBeNull()
    expect(selectionFrame(view, facts({ ids: ['gone'] }))).toBeNull()
  })
  it('gives one item its handles', () => {
    expect(selectionFrame(view, facts({ ids: ['note'] }))).toEqual({ box: { x: 0, y: 0, w: 180, h: 150 }, handles: { id: 'note' } })
    expect(handleTarget(view, facts({ ids: ['note'] }))).toEqual({ id: 'note', box: { x: 0, y: 0, w: 180, h: 150 } })
  })
  it('gives the box around several items handles, a session among them included', () => {
    expect(selectionFrame(view, facts({ ids: ['note', 'checklist'] }))).toEqual({ box: { x: 0, y: 0, w: 480, h: 150 }, handles: { id: 'note' } })
    expect(handleTarget(view, facts({ ids: ['note', 'orb'] }))).toEqual({ id: 'note', box: { x: 0, y: 0, w: 780, h: 150 } })
    expect(handleTarget(view, facts({ ids: ['gone', 'checklist', 'orb'] }))).toEqual({ id: 'checklist', box: { x: 300, y: 0, w: 480, h: 150 } })
    expect(handleTarget(view, facts({ ids: ['note', 'checklist'], tool: 'hand' }))).toBeNull()
  })
  it('shows no handles on a session, under another tool, or while Space pans', () => {
    expect(handleTarget(view, facts({ ids: ['orb'] }))).toBeNull()
    expect(handleTarget(view, facts({ ids: ['note'], tool: 'connection' }))).toBeNull()
    expect(handleTarget(view, facts({ ids: ['note'], spaceHeld: true }))).toBeNull()
  })
  it('shows no handles on an item of a kind from a newer build (#153)', () => {
    const teaser = node('teaser', 'video', 900)
    const withTeaser = fakeView([...nodes, teaser], { title: 'Summer sale launch' })
    expect(handleTarget(withTeaser, facts({ ids: ['teaser'] }))).toBeNull()
  })
  it('gives a shape handles, alone or among other items, and sizes it from the shape minimum (#155)', () => {
    const diamond = { ...node('paid', 'postit', 600), kind: 'shape' as const, shape: 'diamond', text: 'Paid?', style: resolveStyle(undefined, 'diamond') }
    const withShape = fakeView(nodes, { shapes: [diamond] })
    expect(handleTarget(withShape, facts({ ids: ['paid'] }))).toEqual({ id: 'paid', box: { x: 600, y: 0, w: 180, h: 150 } })
    expect(selectionFrame(withShape, facts({ ids: ['orb', 'paid'] }))).toEqual({ box: { x: 600, y: 0, w: 180, h: 150 }, handles: { id: 'orb' } })
    expect(sizingOf('shape')).toEqual({ resizable: true, minimum: SHAPE_MINIMUM })
    expect(sizingOf('postit').minimum).toEqual({ w: 100, h: 80 })
    expect(sizingOf('session').resizable).toBe(false)
  })
  it('follows the scene preview of a gesture in progress', () => {
    const moved = { note: { x: 10, y: 5, w: 180, h: 150 }, checklist: { x: 310, y: 5, w: 180, h: 150 } } as Record<string, { x: number; y: number; w: number; h: number }>
    expect(selectionFrame(view, facts({ ids: ['note', 'checklist'], preview: (id) => moved[id] }))?.box).toEqual({ x: 10, y: 5, w: 480, h: 150 })
    const resized = { x: -20, y: 0, w: 200, h: 150 }
    expect(handleTarget(view, facts({ ids: ['note'], preview: (id) => (id === 'note' ? resized : undefined) }))?.box).toEqual(resized)
  })
})
