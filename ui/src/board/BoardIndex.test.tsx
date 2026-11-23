import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createActor } from 'xstate'
import { BoardIndex } from './BoardIndex'
import { connectionsMachine } from './connections'
import type { BoardNode } from './model'
import type { BoardReplicas } from './replicas'
import { connection } from '../test/boardView'

const node = (id: string, kind: BoardNode['kind'], contentId: string): BoardNode => ({ id, kind, contentId, x: 10, y: 20, w: 100, h: 100, mode: 'minimized', z: 'a0' })

it('names every component and connection, mounted or not, and marks the selection', () => {
  const contents = new Map<string, unknown>([
    ['c-checklist', { kind: 'doc', title: 'Launch checklist' }],
    ['c-note', { kind: 'postit', text: 'Ask Maya about stock' }],
  ])
  const replicas = { subscribeContent: () => () => undefined, subscribe: () => () => undefined, snapshot: () => ({ contents }) } as unknown as BoardReplicas
  const connections = createActor(connectionsMachine).start()
  const selectEdge = vi.fn()
  render(
    <BoardIndex shapes={[]}
      nodes={[node('n1', 'doc', 'c-checklist'), node('n2', 'postit', 'c-note'), node('n3', 'postit', 'c-empty'), node('n4', 'session', 's1'), node('n5', 'doc', 'c-none')]}
      edges={[connection('e1', { from: 'n1', to: 'n2' }), connection('e2', { from: 'n1', to: 'gone', label: 'ships after' }), { ...connection('e3', { from: 'n1', to: 'n2' }), to: null, ends: { from: { id: 'n1' }, to: { x: 0, y: 0 } } }]}
      replicas={replicas}
      selectedIds={new Set(['n2'])}
      connections={connections}
      selectEdge={selectEdge}
    />,
  )
  const items = screen.getByRole('list', { name: 'Board items' }).querySelectorAll('li[data-board-item]')
  expect([...items].map((item) => item.textContent)).toEqual(['Launch checklist', 'Post-it: Ask Maya about stock', 'Empty post-it', 'Agent session', 'Untitled document'])
  expect(items[1]?.hasAttribute('data-selected')).toBe(true)
  expect(items[0]?.getAttribute('data-x')).toBe('10')

  const edge = screen.getByRole('button', { name: 'Connection from Launch checklist to Post-it: Ask Maya about stock' })
  fireEvent.click(edge)
  expect(selectEdge).toHaveBeenLastCalledWith('e1', false)
  fireEvent.doubleClick(edge)
  expect(selectEdge).toHaveBeenLastCalledWith('e1', true)
  fireEvent.keyDown(screen.getByRole('button', { name: 'ships after' }), { key: 'Enter' })
  expect(selectEdge).toHaveBeenLastCalledWith('e2', true)
  fireEvent.keyDown(edge, { key: 'a' })
  expect(selectEdge).toHaveBeenCalledTimes(3)
  // A free end is named as a point (#156).
  expect(screen.getByRole('button', { name: 'Connection from Launch checklist to a point' })).toBeTruthy()
})
