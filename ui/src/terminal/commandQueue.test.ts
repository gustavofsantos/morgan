import { describe, expect, it } from 'vitest'
import { createCommandQueue, type Command } from './commandQueue'

/** A sender whose calls finish when the test says, so "in flight" is something the test controls. */
function slowSender() {
  const sent: Command[] = []
  const finish: Array<() => void> = []
  const send = (command: Command) => new Promise<void>((resolve, reject) => {
    sent.push(command)
    finish.push(() => (command.kind === 'input' && command.data === 'boom' ? reject(new Error('refused')) : resolve()))
  })
  return { sent, send, release: async () => { finish.shift()?.(); await new Promise((resolve) => setTimeout(resolve, 0)) } }
}

describe('the terminal command queue', () => {
  it('sends the first command at once and joins what is typed while it is in flight', async () => {
    const { sent, send, release } = slowSender()
    const queue = createCommandQueue(send)
    queue.push({ kind: 'input', data: 'e', binary: false })
    queue.push({ kind: 'input', data: 'c', binary: false })
    queue.push({ kind: 'input', data: 'ho', binary: false })
    expect(sent).toEqual([{ kind: 'input', data: 'e', binary: false }])
    await release()
    expect(sent.at(-1)).toEqual({ kind: 'input', data: 'cho', binary: false })
    await release()
    expect(sent).toHaveLength(2)
  })

  it('never lets a later command overtake an earlier one', async () => {
    const { sent, send, release } = slowSender()
    const queue = createCommandQueue(send)
    queue.push({ kind: 'input', data: 'a', binary: false })
    queue.push({ kind: 'resize', cols: 100, rows: 30 })
    queue.push({ kind: 'input', data: 'b', binary: false })
    queue.push({ kind: 'input', data: '\x1b[M', binary: true })
    await release()
    await release()
    await release()
    await release()
    expect(sent.map((command) => (command.kind === 'input' ? command.data : `${command.cols}x${command.rows}`))).toEqual(['a', '100x30', 'b', '\x1b[M'])
  })

  it('keeps only the last of the resizes that wait', async () => {
    const { sent, send, release } = slowSender()
    const queue = createCommandQueue(send)
    queue.push({ kind: 'input', data: 'x', binary: false })
    queue.push({ kind: 'resize', cols: 90, rows: 20 })
    queue.push({ kind: 'resize', cols: 120, rows: 36 })
    await release()
    await release()
    expect(sent.filter((command) => command.kind === 'resize')).toEqual([{ kind: 'resize', cols: 120, rows: 36 }])
  })

  it('goes on after a refused call', async () => {
    const { sent, send, release } = slowSender()
    const queue = createCommandQueue(send)
    queue.push({ kind: 'input', data: 'boom', binary: false })
    queue.push({ kind: 'resize', cols: 80, rows: 24 })
    await release()
    await release()
    expect(sent).toHaveLength(2)
    queue.push({ kind: 'input', data: 'again', binary: false })
    expect(sent).toHaveLength(3)
  })
})
