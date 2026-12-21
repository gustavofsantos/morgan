import type { Agent, Board, Project } from '@morgan/protocol'
import { describe, expect, it } from 'vitest'

import { alsoIn, dotted, folderName, kindOf, linked, opened, projectsOf, summary } from './views'

const project = (id: string, name: string, links: Partial<Project> = {}): Project => ({
  id, address: `morgan://project/${id}`, name, description: '', repositories: [], agents: [], items: [], createdAt: 0, archivedAt: null, ...links,
})
const board = (id: string, layout: Board['layout'], openedAt: number | null = null): Board => ({
  id, address: `morgan://board/${id}`, title: id, layout, statuses: [], prefix: '', createdAt: 0, openedAt, archivedAt: null,
})

describe('project views', () => {
  it('sums up the links, in the plural only past one', () => {
    expect(summary(project('p', 'Billing', { repositories: ['a', 'b', 'c'], agents: ['x'] }))).toBe('3 repos · 1 agent · 0 linked items')
  })

  it('names the other projects a link is in', () => {
    const projects = [project('b', 'Billing', { repositories: ['/r'] }), project('p', 'Platform', { repositories: ['/r'] }), project('c', 'Checkout')]
    expect(alsoIn(projects, 'b', { field: 'repositories', link: '/r' })).toBe('also in Platform')
    expect(alsoIn(projects, 'p', { field: 'agents', link: '/r' })).toBeNull()
  })

  it('calls a repository by its folder', () => {
    expect(folderName('/Users/me/code/billing-api/')).toBe('billing-api')
    expect(folderName('C:\\code\\checkout')).toBe('checkout')
  })

  it('keeps the live agents and boards in the project order, dropping removed ones', () => {
    const agents = [{ id: 'a1' }, { id: 'a2' }] as Agent[]
    const boards = [board('w', 'whiteboard'), board('k', 'taskboard')]
    const out = linked(project('p', 'P', { agents: ['a2', 'gone', 'a1'], items: ['morgan://board/k', 'morgan://board/x'] }), agents, boards)
    expect(out.agents.map((agent) => agent.id)).toEqual(['a2', 'a1'])
    expect(out.items.map((each) => kindOf(each))).toEqual(['Kanban'])
  })

  it('says when a board was opened', () => {
    const now = Date.UTC(2026, 11, 18)
    expect(opened(board('w', 'whiteboard'), now)).toBe('Not opened yet')
    expect(opened(board('w', 'whiteboard', now - 3 * 86_400_000), now)).toBe('Opened 3 days ago')
    expect(dotted('a', null, '', 'b')).toBe('a · b')
  })

  it('tags an item with the live projects that link it', () => {
    const projects = [
      project('b', 'Billing', { items: ['morgan://board/w'] }), project('c', 'Checkout'),
      project('o', 'Old', { items: ['morgan://board/w'], archivedAt: 1 }), project('p', 'Platform', { items: ['morgan://board/w'] }),
    ]
    expect(projectsOf(projects, 'morgan://board/w')).toEqual(['Billing', 'Platform'])
  })
})
