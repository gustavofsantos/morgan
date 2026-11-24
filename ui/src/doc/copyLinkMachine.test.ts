import { afterEach, describe, expect, it, vi } from 'vitest'
import { createActor, fromPromise, waitFor } from 'xstate'
import { COPIED_MS, copyLinkMachine } from './copyLinkMachine'

const withCopy = (copy: (docId: string) => Promise<void>) =>
  copyLinkMachine.provide({ actors: { copy: fromPromise(({ input }: { input: { docId: string } }) => copy(input.docId)) } })

afterEach(() => vi.useRealTimers())

describe('copy link button', () => {
  it('copies its document, confirms, then goes back to idle', async () => {
    const copied: string[] = []
    const actor = createActor(withCopy(async (id) => { copied.push(id) }), { input: { docId: 'launch-checklist' } }).start()
    vi.useFakeTimers()
    actor.send({ type: 'COPY' })
    await vi.waitFor(() => expect(actor.getSnapshot().value).toBe('copied'))
    expect(copied).toEqual(['launch-checklist'])
    vi.advanceTimersByTime(COPIED_MS)
    expect(actor.getSnapshot().value).toBe('idle')
  })

  it("says it couldn't copy when the clipboard refuses, and can try again", async () => {
    let fail = true
    const actor = createActor(withCopy(async () => { if (fail) throw new Error('denied') }), { input: { docId: 'glossary' } }).start()
    actor.send({ type: 'COPY' })
    await expect(waitFor(actor, (state) => state.matches('failed'))).resolves.toBeTruthy()
    fail = false
    actor.send({ type: 'COPY' })
    await expect(waitFor(actor, (state) => state.matches('copied'))).resolves.toBeTruthy()
  })
})
