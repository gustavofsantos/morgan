import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { BoardIndex } from './BoardIndex'
import type { BoardNode } from './model'
import type { BoardReplicas } from './replicas'

const node = (id: string, kind: BoardNode['kind'], contentId: string): BoardNode => ({ id, kind, contentId, x: 0, y: 0, w: 100, h: 100, mode: 'minimized', z: 'a0' })

it('names every component, mounted or not, and marks the selection', () => {
  const contents = new Map<string, unknown>([
    ['c-checklist', { kind: 'doc', title: 'Launch checklist' }],
    ['c-note', { kind: 'postit', text: 'Ask Maya about stock' }],
  ])
  const replicas = { subscribe: () => () => undefined, snapshot: () => ({ contents }) } as unknown as BoardReplicas
  render(<BoardIndex nodes={[node('n1', 'doc', 'c-checklist'), node('n2', 'postit', 'c-note'), node('n3', 'postit', 'c-empty'), node('n4', 'session', 's1'), node('n5', 'doc', 'c-none')]} replicas={replicas} selectedIds={new Set(['n2'])} />)
  const items = screen.getByRole('list', { name: 'Board items' }).querySelectorAll('li')
  expect([...items].map((item) => item.textContent)).toEqual(['Launch checklist', 'Post-it: Ask Maya about stock', 'Empty post-it', 'Agent session', 'Untitled document'])
  expect(items[1]?.hasAttribute('data-selected')).toBe(true)
})
