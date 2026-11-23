import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { retrySession, sendSessionMessage, stopSession, subscribeSession, type SessionEvent, type SessionSummary } from '../session/sessionCore'
import type { connectionMachine, ConnectionAction, ConnectionView } from '../settings/connectionMachine'
import { SessionOrb } from './SessionOrb'

vi.mock('../session/sessionCore', () => ({
  subscribeSession: vi.fn(() => () => {}),
  sendSessionMessage: vi.fn(() => Promise.resolve(null)),
  stopSession: vi.fn(() => Promise.resolve(null)),
  retrySession: vi.fn(() => Promise.resolve(null)),
}))
vi.mock('../settings/connectionMachine', async (importOriginal) => {
  const original = await importOriginal<{ connectionMachine: typeof connectionMachine }>()
  const { fromPromise } = await import('xstate')
  const view: ConnectionView = { status: 'ready', email: null, connected: true, models: [], message: null, show_notice: false, usage: { label: 'Using ChatGPT plan', url: 'https://example.test/usage' } }
  return { ...original, connectionMachine: original.connectionMachine.provide({ actors: { request: fromPromise<ConnectionView | null, ConnectionAction>(async () => view) } }) }
})

let frames: FrameRequestCallback[] = []
const nextFrame = () => act(() => { const due = frames; frames = []; due.forEach((callback) => callback(0)) })
beforeEach(() => {
  frames = []
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { frames.push(callback); return frames.length })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const orb = (session: SessionSummary | undefined, selected = false) =>
  render(<SessionOrb nodeId="n1" sessionId="s1" selected={selected} style={{ width: 148 }} session={session} />)

describe('session orb', () => {
  it('is a button that reports it is not expanded, named for the session and its status', () => {
    orb({ id: 's1', title: 'Orders retry', state: 'running' })
    const button = screen.getByRole('button', { name: 'Orders retry, Running' })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(button.getAttribute('data-node-id')).toBe('n1')
    expect(button.getAttribute('data-run')).toBe('running')
    expect(screen.getByText('Orders retry')).toBeTruthy()
    expect(screen.getByText('Running')).toBeTruthy()
  })

  it.each([
    ['idle', 'Ready'],
    ['completed', 'Ready'],
    ['stopped', 'Stopped'],
    ['failed', 'Failed'],
  ] as const)('shows %s as %s and does not animate', (state, label) => {
    orb({ id: 's1', title: 'Agent', state })
    expect(screen.getByText(label)).toBeTruthy()
    expect(screen.getByRole('button').getAttribute('data-run')).toBe('idle')
  })

  it('shows a ready session before its first read, and marks selection', () => {
    orb(undefined, true)
    const button = screen.getByRole('button', { name: 'Session, Ready' })
    expect(button.hasAttribute('data-selected')).toBe(true)
  })

  it('follows the run stream: running at once, and Ready when the run completes', () => {
    let emit: (event: SessionEvent) => void = () => {}
    vi.mocked(subscribeSession).mockImplementation((_id, onEvent) => { emit = onEvent; return () => {} })
    orb({ id: 's1', title: 'Agent', state: 'idle' })
    expect(screen.getByRole('button').getAttribute('data-run')).toBe('idle')
    act(() => emit({ type: 'snapshot', state: 'idle', items: [], partial: [], queued: [] }))
    act(() => emit({ type: 'state', state: 'running' }))
    nextFrame()
    expect(screen.getByRole('button', { name: 'Agent, Running' }).getAttribute('data-run')).toBe('running')
    act(() => emit({ type: 'state', state: 'completed' }))
    nextFrame()
    expect(screen.getByRole('button', { name: 'Agent, Ready' }).getAttribute('data-run')).toBe('idle')
  })

  it('listens to its own session, and stops listening when it goes', () => {
    const unsubscribe = vi.fn()
    vi.mocked(subscribeSession).mockImplementation(() => unsubscribe)
    const { unmount } = orb(undefined)
    expect(subscribeSession).toHaveBeenCalledWith('s1', expect.any(Function), expect.any(Function))
    unmount()
    expect(unsubscribe).toHaveBeenCalled()
  })

  describe('workspace', () => {
    let emit: (event: SessionEvent) => void = () => {}
    const summary: SessionSummary = { id: 's1', title: 'Orders retry', state: 'idle' }
    const events = (...list: SessionEvent[]) => { act(() => list.forEach(emit)); nextFrame() }
    const snapshot = (over: Partial<Extract<SessionEvent, { type: 'snapshot' }>> = {}): SessionEvent => ({ type: 'snapshot', state: 'idle', items: [], partial: [], queued: [], ...over })
    const open = async () => {
      render(<SessionOrb nodeId="n1" sessionId="s1" selected={false} style={{}} session={summary} />)
      fireEvent.click(screen.getByRole('button', { name: /Orders retry/ }))
      await screen.findByRole('log', { name: 'Transcript' })
    }
    const type = (text: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value: text } })
    beforeEach(() => {
      vi.mocked(subscribeSession).mockImplementation((_id, onEvent) => { emit = onEvent; return () => {} })
      vi.mocked(sendSessionMessage).mockClear()
      vi.mocked(stopSession).mockClear()
      vi.mocked(retrySession).mockClear()
    })

    it('opens when the orb is activated and collapses on Escape with focus back on the orb, and the board never sees the key', async () => {
      const board = vi.fn()
      window.addEventListener('keydown', board)
      await open()
      const orb = screen.getByRole('button', { name: /Orders retry/ })
      expect(orb.getAttribute('aria-expanded')).toBe('true')
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Orders retry' }))
      fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' })
      expect(screen.queryByRole('log')).toBeNull()
      expect(orb.getAttribute('aria-expanded')).toBe('false')
      expect(document.activeElement).toBe(orb)
      expect(board).not.toHaveBeenCalled()
      window.removeEventListener('keydown', board)
    })

    it('does not open when the press was a drag, but opens on a still click and on the keyboard', () => {
      render(<SessionOrb nodeId="n1" sessionId="s1" selected={false} style={{}} session={summary} />)
      const orb = screen.getByRole('button', { name: /Orders retry/ })
      fireEvent.pointerDown(orb, { clientX: 10, clientY: 10 })
      fireEvent.click(orb, { clientX: 90, clientY: 60 })
      expect(orb.getAttribute('aria-expanded')).toBe('false')
      fireEvent.pointerDown(orb, { clientX: 10, clientY: 10 })
      fireEvent.click(orb, { clientX: 11, clientY: 10 })
      expect(orb.getAttribute('aria-expanded')).toBe('true')
      fireEvent.click(orb) // Enter or Space: a click with no pointer press before it
      expect(orb.getAttribute('aria-expanded')).toBe('false')
    })

    it('collapses with its button, and a plain key typed in it stays out of the board while a shortcut passes', async () => {
      const board = vi.fn()
      window.addEventListener('keydown', board)
      await open()
      fireEvent.keyDown(screen.getByRole('heading', { name: 'Orders retry' }), { key: 'd' })
      expect(board).not.toHaveBeenCalled()
      fireEvent.keyDown(screen.getByRole('heading', { name: 'Orders retry' }), { key: 'k', metaKey: true })
      expect(board).toHaveBeenCalledTimes(1)
      fireEvent.click(screen.getByRole('button', { name: 'Collapse session' }))
      expect(screen.queryByRole('log')).toBeNull()
      window.removeEventListener('keydown', board)
    })

    it('shows the empty state, then streams text and finishes it as a message', async () => {
      await open()
      events(snapshot())
      expect(screen.getByText('Ask Orders retry to work on this board')).toBeTruthy()
      events({ type: 'state', state: 'running' }, { type: 'text_delta', item_id: 'a', text: 'Looking' })
      expect(screen.getByText('Looking')).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Stop run' })).toBeTruthy()
      expect(within(screen.getByRole('region', { name: 'Orders retry' })).queryByRole('status')).toBeNull()
      events({ type: 'text_delta', item_id: 'a', text: ' now' })
      expect(screen.getByText('Looking now')).toBeTruthy()
      events({ type: 'item_completed', index: 0, item: { Assistant: { Text: { item_id: 'a', text: 'Looking now' } } } }, { type: 'state', state: 'completed' })
      expect(screen.getByText('Looking now')).toBeTruthy()
      expect(screen.getByRole('status').textContent).toContain('Ready')
      expect(screen.queryByRole('button', { name: /Stop run/ })).toBeNull()
    })

    it('sends with Ctrl+Enter and with the Send button, and the Send button is off for an empty draft', async () => {
      await open()
      const send = screen.getByRole<HTMLButtonElement>('button', { name: 'Send message' })
      expect(send.disabled).toBe(true)
      type('first')
      fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter', ctrlKey: true })
      expect(sendSessionMessage).toHaveBeenLastCalledWith('s1', 'first')
      await act(async () => {})
      type('second')
      fireEvent.click(send)
      expect(sendSessionMessage).toHaveBeenLastCalledWith('s1', 'second')
      await act(async () => {})
      fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
      expect(sendSessionMessage).toHaveBeenCalledTimes(2)
    })

    it('shows follow-ups as Queued while a run is active; Stop marks them Cancelled and a new message can start a run', async () => {
      await open()
      events(snapshot({ state: 'running', queued: [{ text: 'Then photograph them', attachments: [] }] }))
      expect(screen.getByText('Follow-ups are queued while the agent runs.')).toBeTruthy()
      expect(screen.getByText('Queued')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: /Stop run/ }))
      expect(stopSession).toHaveBeenCalledWith('s1')
      events({ type: 'follow_up_cancelled', prompt: { text: 'Then photograph them', attachments: [] } }, { type: 'state', state: 'stopped' })
      expect(screen.queryByText('Queued')).toBeNull()
      expect(screen.getByText('Cancelled')).toBeTruthy()
      expect(screen.getByRole('status').textContent).toContain('Stopped')
      expect(screen.queryByRole('button', { name: /Stop run/ })).toBeNull()
      type('start again')
      fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
      expect(sendSessionMessage).toHaveBeenLastCalledWith('s1', 'start again')
    })

    it('keeps the draft, the run and the stream when collapsed and reopened', async () => {
      await open()
      type('Price the bo')
      events({ type: 'state', state: 'running' })
      fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' })
      events({ type: 'text_delta', item_id: 'a', text: 'while away' })
      fireEvent.click(screen.getByRole('button', { name: /Orders retry/ }))
      expect((await screen.findByRole<HTMLTextAreaElement>('textbox')).value).toBe('Price the bo')
      expect(screen.getByText('while away')).toBeTruthy()
      expect(subscribeSession).toHaveBeenCalledTimes(1)
    })

    it('says a usage limit first, with Manage usage from the connection and the plan indicator', async () => {
      await open()
      events({ type: 'error', message: 'raw provider text', kind: 'usage_limit' }, { type: 'state', state: 'failed' })
      const alert = screen.getByRole('alert')
      expect(alert.textContent).toContain('raw provider text')
      const links = await screen.findAllByRole('link', { name: 'Manage usage' })
      expect(links).toHaveLength(2)
      expect(screen.getByText(/Using ChatGPT plan/)).toBeTruthy()
    })

    it('offers no Manage usage in an error when the connection supplies no usage link', async () => {
      await open()
      events({ type: 'error', message: 'Not signed in.', kind: 'signed_out' }, { type: 'state', state: 'failed' })
      expect(within(screen.getByRole('alert')).queryByRole('link')).toBeNull()
      expect(screen.getByRole('alert').textContent).toContain('Not signed in.')
    })

    it('shows other errors as the provider worded them, and a lost stream', async () => {
      await open()
      events({ type: 'error', message: 'The model stopped responding.', kind: 'stream_interrupted' }, { type: 'state', state: 'failed' })
      const alert = screen.getByRole('alert')
      expect(alert.textContent).toContain('The model stopped responding.')
      expect(within(alert).queryByRole('link')).toBeNull()
    })

    it('says so when the stream ends', async () => {
      let close: (error?: unknown) => void = () => {}
      vi.mocked(subscribeSession).mockImplementation((_id, onEvent, onClose) => { emit = onEvent; close = onClose; return () => {} })
      await open()
      act(() => close(new Error('gone')))
      expect(screen.getByRole('alert').textContent).toContain('Lost the connection')
    })

    it('shows a long unbroken message without a layout blowout and a tool call with its outcome', async () => {
      await open()
      const long = 'x'.repeat(5000)
      events(snapshot({
        items: [
          { User: { text: long, attachments: [] } },
          { Assistant: { ToolCall: { id: 'c1', name: 'node_create', arguments: {} } } },
          { ToolResult: { call_id: 'c1', outcome: { Error: 'nope' } } },
        ],
      }))
      expect(screen.getByText(long)).toBeTruthy()
      expect(screen.getByText('node_create')).toBeTruthy()
      expect(screen.getByText('Failed')).toBeTruthy()
    })

    it('offers Resume for an interrupted session, and Resume sends a new run', async () => {
      await open()
      events(snapshot({ state: 'interrupted' }))
      expect(screen.getByRole('status').textContent).toContain('Interrupted')
      expect(screen.getByRole('button', { name: 'Orders retry, Interrupted' })).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
      expect(sendSessionMessage).toHaveBeenLastCalledWith('s1', 'Continue where you left off.')
    })

    it('shows a tool call with no result as Interrupted when the session is not running', async () => {
      await open()
      events(snapshot({ state: 'interrupted', items: [{ User: { text: 'go', attachments: [] } }, { Assistant: { ToolCall: { id: 'c9', name: 'node_create', arguments: {} } } }] }))
      expect(screen.getAllByText('Interrupted').some((node) => node.getAttribute('data-outcome') === 'interrupted')).toBe(true)
    })

    it('reports a send the core refused, with the message back in the box', async () => {
      vi.mocked(sendSessionMessage).mockRejectedValueOnce('No model connection is available.')
      await open()
      type('Price the aprons')
      fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
      expect((await screen.findByRole('alert')).textContent).toContain('No model connection is available.')
      expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('Price the aprons')
    })

    it('offers Retry for a run that could not reach the model, with a hint, and Retry runs again', async () => {
      await open()
      events(
        snapshot({ state: 'failed', items: [{ User: { text: 'hi', attachments: [] } }] }),
        { type: 'error', message: 'Could not reach OpenAI.', kind: 'retryable' },
      )
      const alert = screen.getByRole('alert')
      expect(alert.textContent).toContain('Could not reach OpenAI.')
      expect(alert.textContent).toContain('Check your connection, then retry.')
      fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }))
      expect(retrySession).toHaveBeenCalledWith('s1')
      expect(sendSessionMessage).not.toHaveBeenCalled()
      // A new run clears the failure.
      events({ type: 'state', state: 'running' })
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it('sends a signed-out reader to Settings, offers Retry, and no Retry for a usage limit', async () => {
      await open()
      events(snapshot({ state: 'failed' }), { type: 'error', message: 'Sign in to ChatGPT again to continue.', kind: 'signed_out' })
      const alert = screen.getByRole('alert')
      expect(within(alert).getByRole('button', { name: 'Retry' })).toBeTruthy()
      const opened = vi.fn()
      window.addEventListener('morgan:open-settings', opened)
      fireEvent.click(within(alert).getByRole('button', { name: 'Open Settings' }))
      window.removeEventListener('morgan:open-settings', opened)
      expect(opened).toHaveBeenCalledTimes(1)
      events({ type: 'state', state: 'running' }, { type: 'error', message: 'Limit.', kind: 'usage_limit' }, { type: 'state', state: 'failed' })
      expect(within(screen.getByRole('alert')).queryByRole('button', { name: 'Retry' })).toBeNull()
    })

    it('pauses at a usage limit with the draft and the queue kept, and Continue only on request', async () => {
      await open()
      type('Then the gift-card terms')
      events(
        snapshot({ state: 'running', items: [{ User: { text: 'Go on.', attachments: [] } }], queued: [{ text: 'Then the returns FAQ', attachments: [] }] }),
        { type: 'error', message: 'You have reached your usage limit.', kind: 'usage_limit' },
        { type: 'state', state: 'paused' },
      )
      const alert = screen.getByRole('alert')
      expect(alert.getAttribute('data-kind')).toBe('limit')
      expect(alert.firstElementChild?.textContent).toBe('Manage usage')
      expect(alert.textContent).toContain('Queued messages wait.')
      expect(within(alert).queryByRole('button', { name: 'Retry' })).toBeNull()
      expect(screen.getByText('Then the returns FAQ')).toBeTruthy()
      expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('Then the gift-card terms')
      expect(screen.getByRole('status').textContent).toContain('Paused')
      expect(retrySession).not.toHaveBeenCalled()
      fireEvent.click(within(alert).getByRole('button', { name: 'Continue' }))
      expect(retrySession).toHaveBeenCalledWith('s1')
    })

    it('pauses at the run budget with Continue first, which runs the transcript again', async () => {
      await open()
      events(
        snapshot({ state: 'paused', items: [{ User: { text: 'Check every card.', attachments: [] } }] }),
        { type: 'error', message: 'This run reached its budget of 300 requests to the model. Continue to let it go on.', kind: 'budget' },
      )
      const alert = screen.getByRole('alert')
      expect(alert.getAttribute('data-kind')).toBe('paused')
      const resume = within(alert).getByRole('button', { name: 'Continue' })
      expect(resume.getAttribute('data-primary')).toBe('true')
      fireEvent.click(resume)
      expect(retrySession).toHaveBeenCalledWith('s1')
      expect(sendSessionMessage).not.toHaveBeenCalled()
    })

    it('shows the tokens the session used, with the breakdown', async () => {
      await open()
      events(snapshot({ usage: { input_tokens: 12_000, output_tokens: 400, cached_input_tokens: 8_100, reasoning_tokens: 0, requests: 3 } }))
      const tokens = screen.getByText('12.4k tokens')
      expect(tokens.getAttribute('title')).toBe('12,000 input (8,100 cached) · 400 output · 3 requests')
      events({ type: 'session_usage', usage: { input_tokens: 20_000, output_tokens: 500, cached_input_tokens: 0, reasoning_tokens: 0, requests: 4 } })
      expect(screen.getByText('20.5k tokens')).toBeTruthy()
    })

    it('shows a compaction as a divider, keeps the messages above it, and reads the summary on request', async () => {
      await open()
      events(snapshot({
        state: 'running',
        items: [
          { User: { text: 'Draft the returns FAQ.', attachments: [] } },
          { Assistant: { Text: { text: 'Here is the FAQ.', item_id: 'a1' } } },
          { User: { text: 'Add a gift-card question.', attachments: [] } },
        ],
      }), { type: 'compacting' })
      expect(screen.getByText('Compacting the conversation to fit the model’s context…')).toBeTruthy()
      events({ type: 'item_completed', index: 3, item: { Compaction: { through: 2, summary: 'Maya asked for the returns FAQ.' } } })
      expect(screen.getByText(/the model now gets a summary of the messages above/)).toBeTruthy()
      expect(screen.getByText('Draft the returns FAQ.')).toBeTruthy()
      expect(screen.getByText('Maya asked for the returns FAQ.')).toBeTruthy()
      // The divider sits at the cut: above it what the summary replaced, below it what the model still gets.
      expect(screen.getByText(/Compacted ·/).compareDocumentPosition(screen.getByText('Add a gift-card question.')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      events({ type: 'item_completed', index: 4, item: { Compaction: { through: 1, summary: null } } })
      expect(screen.getByText(/older tool output left out/)).toBeTruthy()
    })

    it('says when it is trying the model again', async () => {
      await open()
      events(snapshot({ state: 'running', items: [{ User: { text: 'hi', attachments: [] } }] }), { type: 'retrying', attempt: 1, attempts: 3, delay_ms: 2000 })
      expect(screen.getByText("Can't reach the model. Trying again (1 of 3)…")).toBeTruthy()
    })

    it('says the agent is working while the run waits on the model, and not once text streams', async () => {
      await open()
      events(snapshot({ state: 'running', items: [{ User: { text: 'hi', attachments: [] } }] }))
      expect(screen.getByText('Orders retry is working…')).toBeTruthy()
      events({ type: 'text_delta', item_id: 'm', text: 'Hel' })
      expect(screen.queryByText('Orders retry is working…')).toBeNull()
      expect(screen.getByText('Hel')).toBeTruthy()
    })

    it('switches activity tabs with the arrow keys and keeps the tab when reopened', async () => {
      await open()
      const sidebar = screen.getByRole('button', { name: 'Activity sidebar' })
      expect(sidebar.getAttribute('aria-expanded')).toBe('false')
      fireEvent.click(sidebar)
      const changes = screen.getByRole('tab', { name: 'Changes' })
      expect(changes.getAttribute('aria-selected')).toBe('true')
      expect(screen.getByRole('tabpanel').textContent).toContain('No changes yet')
      changes.focus()
      fireEvent.keyDown(changes, { key: 'ArrowRight' })
      const context = screen.getByRole('tab', { name: 'Context' })
      expect(context.getAttribute('aria-selected')).toBe('true')
      expect(context.getAttribute('tabindex')).toBe('0')
      expect(changes.getAttribute('tabindex')).toBe('-1')
      expect(document.activeElement).toBe(context)
      expect(screen.getByRole('tabpanel').textContent).toContain('No context attached')
      fireEvent.keyDown(context, { key: 'Home' })
      expect(changes.getAttribute('aria-selected')).toBe('true')
      fireEvent.click(context)
      fireEvent.click(screen.getByRole('button', { name: 'Collapse session' }))
      fireEvent.click(screen.getByRole('button', { name: /Orders retry/ }))
      await screen.findByRole('log', { name: 'Transcript' })
      expect(screen.getByRole('tab', { name: 'Context' }).getAttribute('aria-selected')).toBe('true')
    })

    describe('tool calls', () => {
      const call = (id: string, name: string, args: unknown = {}) => ({ Assistant: { ToolCall: { id, name, arguments: args } } }) as const
      const done = (call_id: string, value: unknown) => ({ ToolResult: { call_id, outcome: { Success: value } } }) as const
      const failed = (call_id: string, message: string) => ({ ToolResult: { call_id, outcome: { Error: message } } }) as const
      const checklist = { doc_id: 'doc-checklist', title: 'Launch checklist', heads: ['h1'], blocks: [{ id: 'b1', text: 'Free shipping banner' }] }
      const line = (name: RegExp | string) => screen.getByRole<HTMLButtonElement>('button', { name })

      it('shows each call as one line with its status, and nothing else until it is opened', async () => {
        await open()
        events(snapshot({
          state: 'completed',
          items: [
            { User: { text: 'Tick off the checklist', attachments: [] } },
            call('c1', 'doc.read', { doc_id: 'd1' }), done('c1', checklist),
            call('c2', 'doc.patch', { doc_id: 'd1', ops: [{ op: 'replace_text' }, { op: 'archive' }] }), done('c2', { ...checklist, conflicts: [{ block_id: 'b2' }] }),
          ],
        }))
        expect(line('Read Launch checklist').getAttribute('aria-expanded')).toBe('false')
        expect(line('Edited 2 blocks, 1 conflict')).toBeTruthy()
        expect(screen.queryByText('Arguments')).toBeNull()
        expect(screen.queryByText('Result')).toBeNull()
      })

      it('opens a line in place and selects its matching Activity tab', async () => {
        await open()
        events(snapshot({ state: 'completed', items: [call('c1', 'doc.read', { doc_id: 'd1' }), done('c1', checklist), call('c2', 'postit.create', { x: 1, y: 2, text: 'Check stock' }), done('c2', { node_id: 'n9' })] }))
        expect(screen.queryByRole('tab', { name: 'Changes' })).toBeNull()
        fireEvent.click(line(/^Read Launch checklist/))
        const read = line(/^Read Launch checklist/)
        expect(read.getAttribute('aria-expanded')).toBe('true')
        expect(read.getAttribute('aria-current')).toBe('true')
        expect(screen.queryByRole('tab', { name: 'Context' })).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Activity sidebar' }))
        expect(screen.getByRole('tab', { name: 'Context' }).getAttribute('aria-selected')).toBe('true')
        expect(screen.getByText('Arguments')).toBeTruthy()
        expect(screen.getByText(/"doc_id": "d1"/)).toBeTruthy()
        expect(screen.getByText('Result')).toBeTruthy()
        expect(screen.getByText(/"title": "Launch checklist"/)).toBeTruthy()
        // An edit becomes the current line and selects Changes.
        fireEvent.click(line(/^Added a post-it/))
        expect(line(/^Added a post-it/).getAttribute('aria-current')).toBe('true')
        expect(line(/^Read Launch checklist/).hasAttribute('aria-current')).toBe(false)
        expect(screen.getByRole('tab', { name: 'Changes' }).getAttribute('aria-selected')).toBe('true')
        // Activating a line again closes it.
        fireEvent.click(line(/^Added a post-it/))
        expect(line(/^Added a post-it/).getAttribute('aria-expanded')).toBe('false')
        expect(line(/^Read Launch checklist/).getAttribute('aria-expanded')).toBe('true')
      })

      it('opens a line with the keyboard', async () => {
        await open()
        events(snapshot({ state: 'completed', items: [call('c1', 'doc.read', { doc_id: 'd1' }), done('c1', checklist)] }))
        const read = line(/^Read Launch checklist/)
        read.focus()
        // Enter and Space on a button arrive as a click.
        fireEvent.click(read)
        expect(read.getAttribute('aria-expanded')).toBe('true')
        expect(document.getElementById(read.getAttribute('aria-controls') ?? '')?.hasAttribute('hidden')).toBe(false)
      })

      it('keeps the same line when a running call finishes and drops the Running label', async () => {
        await open()
        events(snapshot({ state: 'running', items: [{ User: { text: 'Read it', attachments: [] } }, call('c1', 'doc.read', { doc_id: 'd1' })] }), { type: 'tool_started', call_id: 'c1' })
        const running = line('Reading a document Running')
        const status = running.querySelector('.agent-tool-status')
        expect(status?.textContent).toBe('Running')
        fireEvent.click(running)
        expect(screen.getByText('Waiting for the result…')).toBeTruthy()
        events({ type: 'item_completed', index: 2, item: done('c1', checklist) }, { type: 'tool_finished', call_id: 'c1', succeeded: true })
        const finished = line('Read Launch checklist')
        expect(finished).toBe(running)
        expect(finished.querySelector('.agent-tool-status')).toBeNull()
        expect(screen.getByText(/"title": "Launch checklist"/)).toBeTruthy()
      })

      it('shows the error of a failed call without opening it, and no result block', async () => {
        await open()
        events(snapshot({ state: 'completed', items: [call('c1', 'node.move', { node_id: 'n-404', x: 1, y: 2 }), failed('c1', 'post-it node is missing: n-404')] }))
        expect(line('Moving a node Failed').getAttribute('aria-expanded')).toBe('false')
        expect(screen.getByText('post-it node is missing: n-404')).toBeTruthy()
        fireEvent.click(line(/^Moving a node/))
        expect(screen.getByText('Arguments')).toBeTruthy()
        expect(screen.queryByText('Result')).toBeNull()
        expect(screen.getAllByText('post-it node is missing: n-404')).toHaveLength(1)
      })

      it('says a call never answered when its run ended', async () => {
        await open()
        events(snapshot({ state: 'stopped', items: [call('c1', 'boards.rename', { board_id: 'b1', title: 'Summer sale launch (final)' })] }))
        fireEvent.click(line(/^Renaming a board to Summer sale launch \(final\)|^Renaming a board/))
        expect(screen.getByText('No result: the run ended first.')).toBeTruthy()
      })

      it('says so when a call has no arguments or no result to show', async () => {
        await open()
        events(snapshot({ state: 'completed', items: [call('c1', 'boards.list'), done('c1', {})] }))
        fireEvent.click(line(/^Listed boards|^Listing boards/))
        expect(screen.getByText('No arguments.')).toBeTruthy()
        expect(screen.getByText('Done, with no result to show.')).toBeTruthy()
      })

      it('clips a long result and a long error, and expands and clips them again on request', async () => {
        await open()
        const lines = Array.from({ length: 40 }, (_, index) => `Block ${index + 1}: hand-poured soy candle`)
        const long = { ...checklist, blocks: lines }
        const message = `document is missing: ${'the library has no document with this id; '.repeat(20)}`.trim()
        events(snapshot({ state: 'completed', items: [call('c1', 'doc.read', { doc_id: 'd1' }), done('c1', long), call('c2', 'doc.read', { doc_id: 'd2' }), failed('c2', message)] }))
        fireEvent.click(line(/^Read Launch checklist/))
        const result = () => screen.getAllByText(/Block 1:/)[0]?.textContent ?? ''
        expect(result()).not.toContain('Block 40')
        const more = screen.getAllByRole('button', { name: /^Show all \(/ })
        expect(more).toHaveLength(2)
        expect(screen.getAllByText(/^document is missing/)[0]?.textContent).not.toBe(message)
        fireEvent.click(more[0])
        expect(result()).toContain('Block 40')
        expect(screen.getByRole('button', { name: 'Show less' }).getAttribute('aria-expanded')).toBe('true')
        fireEvent.click(screen.getByRole('button', { name: 'Show less' }))
        expect(result()).not.toContain('Block 40')
        fireEvent.click(screen.getAllByRole('button', { name: /^Show all \(/ })[0])
        fireEvent.click(screen.getAllByRole('button', { name: /^Show all \(/ })[0])
        expect(screen.getByText(message)).toBeTruthy()
      })

      it('keeps lines open, the current line and the Activity view when collapsed and reopened', async () => {
        await open()
        events(snapshot({ state: 'completed', items: [call('c1', 'doc.read', { doc_id: 'd1' }), done('c1', checklist)] }))
        fireEvent.click(line(/^Read Launch checklist/))
        fireEvent.click(screen.getByRole('button', { name: 'Activity sidebar' }))
        fireEvent.click(screen.getByRole('button', { name: 'Collapse session' }))
        fireEvent.click(screen.getByRole('button', { name: /Orders retry/ }))
        await screen.findByRole('log', { name: 'Transcript' })
        events(snapshot({ state: 'completed', items: [call('c1', 'doc.read', { doc_id: 'd1' }), done('c1', checklist)] }))
        const read = line(/^Read Launch checklist/)
        expect(read.getAttribute('aria-expanded')).toBe('true')
        expect(read.getAttribute('aria-current')).toBe('true')
        expect(screen.getByRole('tab', { name: 'Context' }).getAttribute('aria-selected')).toBe('true')
      })
    })

    it('scrolls the transcript with Page Up and Page Down from the message box', async () => {
      await open()
      const log = screen.getByRole('log', { name: 'Transcript' })
      const scrollBy = vi.fn()
      Object.assign(log, { scrollBy })
      Object.defineProperty(log, 'clientHeight', { value: 400 })
      fireEvent.keyDown(screen.getByRole('textbox'), { key: 'PageUp' })
      fireEvent.keyDown(screen.getByRole('textbox'), { key: 'PageDown' })
      expect(scrollBy.mock.calls).toEqual([[{ top: -360 }], [{ top: 360 }]])
    })
  })
})
