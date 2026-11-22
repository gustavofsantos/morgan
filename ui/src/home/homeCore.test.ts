import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { invokeCore } from '../transport'
import { runHomeCommand, loadHome, watchChanges, WATCH_INTERVAL_MS } from './homeCore'

vi.mock('../transport', () => ({ invokeCore: vi.fn() }))

const call = vi.mocked(invokeCore)

const info = { board_id: 'b1', title: 'Summer sale launch', pinned: false, archived_at: null, node_count: 2, updated_at: 5 }

beforeEach(() => {
  call.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('loadHome', () => {
  it('reads the boards, the tag tree, untagged boards, and each board\'s tags', async () => {
    call.mockImplementation(async (command: string, args?: unknown) => {
      if (command === 'list_boards') return [info]
      if (command === 'tags_tree') return [{ id: 't1', name: 'catalog', path: 'catalog', count: 0, total: 0, children: [] }]
      if (command === 'untagged_items') return [{ target_id: 'b1', target_kind: 'board', title: 'Summer sale launch' }, { target_id: 'd1', target_kind: 'doc', title: 'Doc' }]
      if (command === 'tags_of') return [{ id: 't1', path: 'catalog' }].filter(() => (args as { targetId: string }).targetId === 'b2')
      return undefined
    })
    const data = await loadHome()
    expect(data.boards).toEqual([info])
    expect(data.tags.map((node) => node.path)).toEqual(['catalog'])
    expect([...data.untagged]).toEqual(['b1'])
    expect(data.tagsByBoard.get('b1')).toEqual([])
    expect(data.loadedAt).toBeGreaterThan(0)
  })
})

describe('runHomeCommand', () => {
  it('creates a board with the default title and reports its id', async () => {
    call.mockImplementation(async (command: string) => {
      if (command === 'create_board') return info
      return []
    })
    const result = await runHomeCommand({ kind: 'create' })
    expect(call).toHaveBeenCalledWith('create_board', { title: 'New whiteboard' })
    expect(result.createdId).toBe('b1')
  })

  it.each([
    [{ kind: 'rename', boardId: 'b1', title: 'Q3' } as const, 'rename_board', { boardId: 'b1', title: 'Q3' }],
    [{ kind: 'pin', boardId: 'b1', pinned: true } as const, 'set_board_pinned', { boardId: 'b1', pinned: true }],
    [{ kind: 'archive', boardId: 'b1', archived: true } as const, 'set_board_archived', { boardId: 'b1', archived: true }],
    [{ kind: 'duplicate', boardId: 'b1' } as const, 'duplicate_board', { boardId: 'b1' }],
    [{ kind: 'tag', boardId: 'b1', tagId: 't1' } as const, 'apply_tag', { targetId: 'b1', tagId: 't1' }],
    [{ kind: 'untag', boardId: 'b1', tagId: 't1' } as const, 'remove_tag', { targetId: 'b1', tagId: 't1' }],
  ])('runs %j through the core and then lists the boards', async (command, name, args) => {
    call.mockImplementation(async () => [])
    const result = await runHomeCommand(command)
    expect(call).toHaveBeenCalledWith(name, args)
    expect(call).toHaveBeenCalledWith('list_boards')
    expect(result.createdId).toBeNull()
  })
})

describe('watchChanges', () => {
  it('reports the first sequence, then only moves of it, and stops', async () => {
    vi.useFakeTimers()
    let seq = 4
    call.mockImplementation(async () => seq)
    const changed = vi.fn()
    const stop = watchChanges(changed)
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1))

    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS)
    expect(changed).toHaveBeenCalledTimes(1)

    seq = 5
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS)
    expect(changed).toHaveBeenCalledTimes(2)

    stop()
    seq = 6
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS * 4)
    expect(changed).toHaveBeenCalledTimes(2)
  })

  it('keeps watching after a failed read', async () => {
    vi.useFakeTimers()
    call.mockRejectedValueOnce(new Error('busy')).mockResolvedValue(1)
    const changed = vi.fn()
    const stop = watchChanges(changed)
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS * 2)
    expect(changed).toHaveBeenCalledTimes(1)
    stop()
  })
})
