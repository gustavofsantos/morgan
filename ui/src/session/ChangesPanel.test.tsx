import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createActor } from 'xstate'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocatorContext } from '../board/locate'
import type { ChangedItem, TurnChanges, TurnRevert, TurnSummary } from './changesCore'
import { changesMachine } from './changesMachine'
import { ChangesPanel } from './ChangesPanel'

afterEach(cleanup)

const doc: ChangedItem = {
  doc_id: 'd1',
  kind: 'doc',
  title: 'Launch checklist',
  placements: [{ board_id: 'b1', node_id: 'n1' }],
  edits: [
    { type: 'block', block_id: 'x', change: 'edited', block_type: 'paragraph', before: 'Order stock', after: 'Order stock today' },
    { type: 'block', block_id: 'y', change: 'added', block_type: 'paragraph', before: null, after: 'Check the warehouse' },
    { type: 'block', block_id: 'z', change: 'removed', block_type: 'paragraph', before: 'Print labels', after: null },
  ],
}
const board: ChangedItem = {
  doc_id: 'b1',
  kind: 'board',
  title: 'Sale week',
  placements: [],
  edits: [
    { type: 'node', node_id: 'n9', change: 'added', node_kind: 'postit', content_id: 'p', title: 'Check stock', from: null, to: [0, 0] },
    { type: 'connection', connection_id: 'c', change: 'added', from_node: 'n1', to_node: 'n9', label: 'depends on' },
  ],
}

function shown(turns: TurnSummary[], byTurn: Record<number, ChangedItem[]>, locate = vi.fn(), boardId: string | null = 'b1', revert: (turn: number) => Promise<TurnRevert> = (turn) => Promise.resolve({ session_id: 's', turn, reverted: [], skipped: [] })) {
  const actor = createActor(changesMachine, {
    input: {
      sessionId: 's',
      readTurns: () => Promise.resolve(turns),
      readChanges: (_s, turn): Promise<TurnChanges> => Promise.resolve({ session_id: 's', turn, items: byTurn[turn] ?? [] }),
      revert: (_s, turn) => revert(turn),
      intervalMs: 20,
    },
  }).start()
  actor.send({ type: 'WATCH' })
  render(<LocatorContext.Provider value={{ boardId, locate }}><ChangesPanel changes={actor} /></LocatorContext.Provider>)
  return { actor, locate }
}

describe('changes panel', () => {
  it('says what will show before anything changed', () => {
    shown([], {})
    expect(screen.getByText('No changes yet')).toBeTruthy()
  })

  it('lists the newest turn with markers and words, not colour alone', async () => {
    const { actor } = shown([{ turn: 2, docs: 2 }, { turn: 1, docs: 1 }], { 2: [doc, board], 1: [doc] })
    const item = await screen.findByRole('region', { name: 'Document: Launch checklist' })
    expect(within(item).getByText('1 edited, 1 added, 1 removed')).toBeTruthy()
    expect(within(item).getByText('Edited paragraph')).toBeTruthy()
    expect(within(item).getByText('Added paragraph')).toBeTruthy()
    expect(within(item).getByText('Removed paragraph')).toBeTruthy()
    // An edited line reads as one removal and one addition, each with a marker and a spoken word.
    expect(within(item).getAllByText(/^Removed:/).length).toBeGreaterThan(0)
    expect(within(item).getAllByText(/^Added:/).length).toBeGreaterThan(0)
    expect(item.querySelectorAll('.agent-line[data-mark="+"]').length).toBe(2)
    expect(item.querySelectorAll('.agent-line[data-mark="−"]').length).toBe(2)
    expect(screen.getByRole('region', { name: 'Board: Sale week' })).toBeTruthy()
    expect(screen.getByText('Added a post-it: Check stock')).toBeTruthy()
    actor.stop()
  })

  it('shows another turn when it is picked', async () => {
    const { actor } = shown([{ turn: 2, docs: 1 }, { turn: 1, docs: 1 }], { 2: [board], 1: [doc] })
    await screen.findByRole('region', { name: 'Board: Sale week' })
    fireEvent.change(screen.getByLabelText('Turn'), { target: { value: '1' } })
    await screen.findByRole('region', { name: 'Document: Launch checklist' })
    expect(screen.queryByRole('region', { name: 'Board: Sale week' })).toBeNull()
    actor.stop()
  })

  it('locates a changed document on the board from its heading, and a node from its row', async () => {
    const { actor, locate } = shown([{ turn: 1, docs: 2 }], { 1: [doc, board] })
    fireEvent.click(await screen.findByRole('button', { name: /Launch checklist/ }))
    expect(locate).toHaveBeenCalledWith('n1')
    fireEvent.click(screen.getByRole('button', { name: 'Added a post-it: Check stock' }))
    expect(locate).toHaveBeenCalledWith('n9')
    actor.stop()
  })

  it('says so when a changed document is not on the open board', async () => {
    const { actor, locate } = shown([{ turn: 1, docs: 1 }], { 1: [doc] }, vi.fn(), 'elsewhere')
    expect(await screen.findByText('Not on this board')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Launch checklist/ })).toBeNull()
    expect(locate).not.toHaveBeenCalled()
    actor.stop()
  })

  it('says a turn left nothing to show', async () => {
    const { actor } = shown([{ turn: 1, docs: 1 }], { 1: [] })
    await waitFor(() => expect(screen.getByText('This turn left nothing to show.')).toBeTruthy())
    actor.stop()
  })

  it('clips a long block and counts the lines left out', async () => {
    const long: ChangedItem = { ...doc, edits: [{ type: 'block', block_id: 'l', change: 'added', block_type: 'code', before: null, after: Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n') }] }
    const { actor } = shown([{ turn: 1, docs: 1 }], { 1: [long] })
    expect(await screen.findByText('8 more lines')).toBeTruthy()
    actor.stop()
  })

  it('reverts the shown turn and says what it kept and what it left', async () => {
    const revert = vi.fn((turn: number): Promise<TurnRevert> => Promise.resolve({
      session_id: 's',
      turn,
      reverted: [{ doc_id: 'd1', target: 'block', target_id: 'aaaaaaaa-1' }],
      skipped: [{ doc_id: 'd1', target: 'block', target_id: 'bbbbbbbb-2', reason: 'edited after the agent changed it' }],
    }))
    shown([{ turn: 1, docs: 1 }], { 1: [doc] }, vi.fn(), 'b1', revert)
    fireEvent.click(await screen.findByRole('button', { name: 'Revert turn' }))
    const notice = await screen.findByRole('status')
    expect(revert).toHaveBeenCalledWith(1)
    expect(within(notice).getByText(/Reverted 1 item/)).toBeTruthy()
    expect(within(notice).getByText(/Left as they are.*1 item/)).toBeTruthy()
    expect(within(notice).getByText(/edited after the agent changed it/)).toBeTruthy()
  })

  it('says when a revert fails', async () => {
    shown([{ turn: 1, docs: 1 }], { 1: [doc] }, vi.fn(), 'b1', () => Promise.reject(new Error('locked')))
    fireEvent.click(await screen.findByRole('button', { name: 'Revert turn' }))
    expect(await screen.findByText('Could not revert this turn. Nothing changed.')).toBeTruthy()
  })
})
