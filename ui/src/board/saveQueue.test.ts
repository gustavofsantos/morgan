import { describe, expect, it } from 'vitest'
import { createSaveQueue } from './saveQueue'
import type { Batch } from './scene/types'

const batch = (batchId: string): Batch => ({ batchId, ops: [{ recordId: 'n1', recordType: 'node', set: { x: 1 } }] })

/** A queue whose calls are logged and settle when the test says so. */
function harness() {
  const log: string[] = []
  const pending: { name: string; settle: (error?: Error) => void }[] = []
  const call = (name: string) =>
    new Promise<void>((resolve, reject) => {
      log.push(name)
      pending.push({ name, settle: (error) => (error ? reject(error) : resolve()) })
    })
  const queue = createSaveQueue({ saveContents: () => call('contents'), writeBatch: (sent) => call(`batch ${sent.batchId}`) })
  const settleNext = async (failure?: Error) => {
    await Promise.resolve()
    pending.shift()?.settle(failure)
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return { queue, log, settleNext }
}

describe('save queue', () => {
  it('saves pending content before each batch and sends batches one at a time, in order', async () => {
    const { queue, log, settleNext } = harness()
    const first = queue.writeBatch(batch('b1'))
    const second = queue.writeBatch(batch('b2'))
    await settleNext()
    expect(log).toEqual(['contents', 'batch b1'])
    await settleNext()
    await first
    expect(log).toEqual(['contents', 'batch b1', 'contents'])
    await settleNext()
    await settleNext()
    await second
    expect(log).toEqual(['contents', 'batch b1', 'contents', 'batch b2'])
  })

  it('does not send a batch whose content could not be saved, and goes on with the next one', async () => {
    const { queue, log, settleNext } = harness()
    const refused = queue.writeBatch(batch('b1'))
    const next = queue.saveContents()
    await settleNext(new Error('locked'))
    await expect(refused).rejects.toThrow('locked')
    await settleNext()
    await next
    expect(log).toEqual(['contents', 'contents'])
  })

  it('is idle once everything queued before is sent', async () => {
    const { queue, log, settleNext } = harness()
    void queue.writeBatch(batch('b1'))
    let idle = false
    void queue.idle().then(() => {
      idle = true
    })
    await settleNext()
    await settleNext()
    expect(idle).toBe(false)
    await settleNext()
    expect(idle).toBe(true)
    expect(log).toEqual(['contents', 'batch b1', 'contents'])
  })
})
