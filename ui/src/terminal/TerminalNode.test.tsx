// The terminal's node in the DOM (#184): what it shows for each state, how a click enters it, and
// that an entered terminal keeps every key (Esc included) from the board.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createActor } from 'xstate'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TerminalNode } from '../board/components/TerminalNode'
import type { ComponentViewProps } from '../board/components/viewProps'
import type { BoardNode } from '../board/model'
import type { BoardReplicas } from '../board/replicas'
import { selectionMachine } from '../board/selection'
import { TerminalCoreContext } from './core'
import { fakeTerminalCore, output, type FakeTerminalOptions } from './fakeCore'
import { SurfaceContext } from './SurfaceContext'
import type { LoadSurface } from './viewMachine'
import type { Surface } from './xtermSurface'

afterEach(cleanup)

const node: BoardNode = { id: 'n1', kind: 'terminal', contentId: 'terminal-1', x: 0, y: 0, w: 656, h: 424, mode: 'minimized', z: 'a0', contentLoaded: true } as BoardNode

function surfaceFor(log: string[]): Surface {
  return {
    write: (bytes, done) => { log.push(new TextDecoder().decode(bytes)); done?.() },
    reset: () => undefined, resize: () => undefined, setFontSize: () => undefined,
    cell: () => ({ w: 8, h: 16 }), focus: () => log.push('<focus>'), blur: () => log.push('<blur>'), dispose: () => undefined,
  }
}

function mount(options: FakeTerminalOptions = {}, props: Partial<ComponentViewProps> = {}) {
  const core = fakeTerminalCore(options)
  const log: string[] = []
  const handlers: { current?: Parameters<LoadSurface>[1] } = {}
  const loadSurface: LoadSurface = (_request, given) => { handlers.current = given; return Promise.resolve(surfaceFor(log)) }
  const selection = createActor(selectionMachine).start()
  const base: ComponentViewProps = { node, selected: false, editing: false, replicas: {} as BoardReplicas, selection, tags: [], boards: 1, allTags: [], style: {} }
  const view = (extra: Partial<ComponentViewProps> = {}) => (
    <TerminalCoreContext.Provider value={core}>
      <SurfaceContext.Provider value={loadSurface}>
        <TerminalNode {...base} {...props} {...extra} />
      </SurfaceContext.Provider>
    </TerminalCoreContext.Provider>
  )
  const rendered = render(view())
  const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
  return { core, log, selection, rendered, view, flush, handlers }
}

describe('the terminal node', () => {
  it('shows the title, the folder and a starting strip, then the running screen', async () => {
    const { flush } = mount({ frames: [output('$ ')] })
    expect(screen.getByRole('article', { name: 'Terminal' }).querySelector('.node__terminal-folder')?.textContent).toBe('')
    expect(screen.getByText('Starting…')).toBeTruthy()
    await flush()
    expect(screen.queryByText('Starting…')).toBeNull()
    expect(screen.getByText('storefront')).toBeTruthy()
    expect(screen.getByText('/home/jun/code/storefront')).toBeTruthy()
  })

  it('says why it could not start and tries again', async () => {
    const { flush, core } = mount({ startError: 'the folder is gone' })
    await flush()
    expect(screen.getByRole('alert').textContent).toContain('the folder is gone')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await flush()
    expect(core.starts).toHaveLength(2)
  })

  it('tells how the program ended, dims the last screen and restarts', async () => {
    const exited = mount({ frames: [{ kind: 'exited', code: 3, signal: null }], afterRestart: [] })
    await exited.flush()
    expect(screen.getByText('Exited (code 3)')).toBeTruthy()
    expect(screen.getByRole('article', { name: 'Terminal' }).getAttribute('data-ended')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Restart' }))
    await exited.flush()
    expect(exited.core.starts).toHaveLength(2)
    expect(screen.queryByText('Exited (code 3)')).toBeNull()
    expect(screen.getByRole('article', { name: 'Terminal' }).getAttribute('data-ended')).toBeNull()
  })

  it('says the app quit under a terminal, and when no screen was saved', async () => {
    const stopped = mount({ info: { state: 'stopped_by_quit' }, screen: null })
    await stopped.flush()
    expect(screen.getByText('Stopped when Morgan quit')).toBeTruthy()
    expect(screen.getByText('No screen saved')).toBeTruthy()
    cleanup()
    const signalled = mount({ frames: [{ kind: 'exited', code: 1, signal: 'Hangup' }] })
    await signalled.flush()
    expect(screen.getByText('Ended by Hangup')).toBeTruthy()
  })

  it('is entered by a click, without pressing on the board', async () => {
    const { selection, flush } = mount()
    await flush()
    const onBoard = vi.fn()
    document.addEventListener('pointerdown', onBoard)
    fireEvent.pointerDown(document.querySelector('.node__terminal-screen')!)
    document.removeEventListener('pointerdown', onBoard)
    expect(selection.getSnapshot().context.editingId).toBe('n1')
    expect(onBoard).not.toHaveBeenCalled()
  })

  it('keeps every key from the board while entered, Esc included, and not otherwise', async () => {
    const entered = mount({}, { editing: true })
    await entered.flush()
    const onWindow = vi.fn()
    window.addEventListener('keydown', onWindow)
    const article = screen.getByRole('article', { name: 'Terminal' })
    fireEvent.keyDown(article, { key: 'Escape' })
    fireEvent.keyDown(article, { key: 'Delete' })
    expect(onWindow).not.toHaveBeenCalled()
    expect(article.getAttribute('data-entered')).toBe('true')
    cleanup()
    mount()
    fireEvent.keyDown(screen.getByRole('article', { name: 'Terminal' }), { key: 'Delete' })
    expect(onWindow).toHaveBeenCalledOnce()
    window.removeEventListener('keydown', onWindow)
  })

  it('focuses the screen when entered and flashes the border once for each bell', async () => {
    const { view, rendered, log, flush, handlers } = mount()
    await flush()
    rendered.rerender(view({ editing: true }))
    expect(log).toContain('<focus>')
    expect(document.querySelector('.node__terminal-bell')).toBeNull()
    act(() => handlers.current?.bell())
    expect(document.querySelectorAll('.node__terminal-bell')).toHaveLength(1)
    act(() => handlers.current?.bell())
    expect(document.querySelectorAll('.node__terminal-bell')).toHaveLength(1)
    rendered.rerender(view({ editing: false }))
    expect(log.at(-1)).toBe('<blur>')
  })
})
