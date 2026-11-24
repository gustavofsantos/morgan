// The real terminal core (#183) over a mocked transport: which commands it calls with which
// arguments (the webview names a terminal and a grid, never a program), the stream it attaches,
// and that keys and resizes go out in order.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { encodeFrame, type TerminalFrame } from './frames'

const calls: Array<{ command: string; args: Record<string, unknown> }> = []
const subscriptions: Array<{ command: string; args: Record<string, unknown>; onMessage: (message: unknown) => void; onClose: (error?: unknown) => void; stop: ReturnType<typeof vi.fn> }> = []

vi.mock('../transport', () => ({
  invokeCore: vi.fn(async (command: string, args: Record<string, unknown> = {}) => {
    calls.push({ command, args })
    return command === 'terminal_info' ? { id: args.terminalId, state: 'running' } : undefined
  }),
  subscribeCore: vi.fn((command: string, args: Record<string, unknown>, onMessage: (message: unknown) => void, onClose: (error?: unknown) => void) => {
    const stop = vi.fn()
    subscriptions.push({ command, args, onMessage, onClose, stop })
    return stop
  }),
}))

const { isOpenableLink, realTerminalCore, terminalPrograms } = await import('./core')

beforeEach(() => {
  calls.length = 0
  subscriptions.length = 0
})

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('the real terminal core', () => {
  it('names the terminal and the grid, and nothing a program could be chosen with', async () => {
    await realTerminalCore.info('t1')
    await realTerminalCore.start('t1', { cols: 100, rows: 30 })
    await realTerminalCore.stop('t1')
    await realTerminalCore.preview('t1')
    await realTerminalCore.screen('t1')
    await terminalPrograms(['t1', 't2'])
    await realTerminalCore.openLink('https://example.com')
    expect(calls).toEqual([
      { command: 'terminal_info', args: { terminalId: 't1' } },
      { command: 'terminal_start', args: { terminalId: 't1', cols: 100, rows: 30 } },
      { command: 'terminal_stop', args: { terminalId: 't1' } },
      { command: 'terminal_preview', args: { terminalId: 't1' } },
      { command: 'terminal_screen', args: { terminalId: 't1' } },
      { command: 'terminal_programs', args: { terminalIds: ['t1', 't2'] } },
      { command: 'terminal_open_link', args: { url: 'https://example.com' } },
    ])
    for (const { args } of calls) expect(Object.keys(args)).not.toEqual(expect.arrayContaining(['program']))
  })

  it('sends keys and resizes in order, joining what is typed while a call is out', async () => {
    realTerminalCore.input('t2', 'l', false)
    realTerminalCore.input('t2', 's', false)
    realTerminalCore.input('t2', '\r', false)
    realTerminalCore.resize('t2', { cols: 90, rows: 20 })
    await flush()
    await flush()
    await flush()
    expect(calls.map(({ command, args }) => [command, args.data ?? `${String(args.cols)}x${String(args.rows)}`])).toEqual([
      ['terminal_input', 'l'],
      ['terminal_input', 's\r'],
      ['terminal_resize', '90x20'],
    ])
  })

  it('attaches with a subscription id it chose, decodes frames, acknowledges and detaches', async () => {
    const frames: TerminalFrame[] = []
    const closed = vi.fn()
    const attachment = realTerminalCore.attach('t3', (frame) => frames.push(frame), closed)
    const [stream] = subscriptions
    expect(stream?.command).toBe('terminal_attach')
    expect(stream?.args).toMatchObject({ terminalId: 't3' })
    expect(typeof stream?.args.subscriptionId).toBe('string')
    stream?.onMessage(encodeFrame({ kind: 'output', bytes: Uint8Array.from([104, 105]) }).buffer)
    stream?.onMessage(btoa('\x02\x00\x5a\x00\x14'))
    stream?.onMessage('not a frame \u0000')
    stream?.onMessage({ nothing: true })
    expect(frames).toEqual([
      { kind: 'output', bytes: Uint8Array.from([104, 105]) },
      { kind: 'resized', cols: 90, rows: 20 },
    ])
    attachment.ack(2)
    await flush()
    expect(calls.at(-1)).toEqual({ command: 'terminal_ack', args: { subscriptionId: stream?.args.subscriptionId, chunks: 2 } })
    stream?.onClose()
    expect(closed).toHaveBeenCalledOnce()
    attachment.detach()
    expect(stream?.stop).toHaveBeenCalledOnce()
  })
})

describe('links', () => {
  it('opens web and mail links only', () => {
    expect(isOpenableLink('https://example.com/a?b=1')).toBe(true)
    expect(isOpenableLink(' HTTP://localhost:3000 ')).toBe(true)
    expect(isOpenableLink('mailto:jun@example.com')).toBe(true)
    for (const refused of ['file:///etc/passwd', 'javascript:alert(1)', 'ssh://host', '/usr/bin/open', '']) expect(isOpenableLink(refused)).toBe(false)
  })
})
