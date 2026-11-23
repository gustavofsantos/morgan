// The selection's frame (#152, #158): handles for one resizable item, and for the box around several.
import { describe, expect, it } from 'vitest'
import type { BoardView } from '../boardView'
import type { BoardNode } from '../model'
import { handleTarget, selectionFrame, type SelectionFacts } from './handles'

const node = (id: string, kind: BoardNode['kind'], x: number): BoardNode => ({ id, kind, contentId: `c-${id}`, x, y: 0, w: 180, h: 150, mode: 'minimized', z: 'a0' })
// Maya's launch note, the checklist beside it, and her agent session.
const nodes = [node('note', 'postit', 0), node('checklist', 'doc', 300), node('orb', 'session', 600)]
const view = { nodes, edges: [], title: 'Summer sale launch', node: (id: string) => nodes.find((item) => item.id === id) } as BoardView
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
    const withTeaser = { ...view, node: (id: string) => (id === 'teaser' ? teaser : view.node(id)) } as BoardView
    expect(handleTarget(withTeaser, facts({ ids: ['teaser'] }))).toBeNull()
  })
  it('follows the scene preview of a gesture in progress', () => {
    const moved = { note: { x: 10, y: 5, w: 180, h: 150 }, checklist: { x: 310, y: 5, w: 180, h: 150 } } as Record<string, { x: number; y: number; w: number; h: number }>
    expect(selectionFrame(view, facts({ ids: ['note', 'checklist'], preview: (id) => moved[id] }))?.box).toEqual({ x: 10, y: 5, w: 480, h: 150 })
    const resized = { x: -20, y: 0, w: 200, h: 150 }
    expect(handleTarget(view, facts({ ids: ['note'], preview: (id) => (id === 'note' ? resized : undefined) }))?.box).toEqual(resized)
  })
})
