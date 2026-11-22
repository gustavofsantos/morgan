import { createActor } from 'xstate'
import { describe, expect, it, vi } from 'vitest'
import { composerMachine, RESUME_TEXT } from './composer'

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function start(overrides: { send?: (id: string, text: string) => Promise<unknown>; stop?: (id: string) => Promise<unknown>; retry?: (id: string) => Promise<unknown> } = {}) {
  const send = vi.fn(overrides.send ?? (() => Promise.resolve(null)))
  const stop = vi.fn(overrides.stop ?? (() => Promise.resolve(null)))
  const retry = vi.fn(overrides.retry ?? (() => Promise.resolve(null)))
  const actor = createActor(composerMachine, { input: { sessionId: 's1', send, stop, retry } }).start()
  return { actor, send, stop, retry }
}

describe('composer', () => {
  it('keeps the draft as it is typed', () => {
    const { actor } = start()
    actor.send({ type: 'TYPE', text: 'hel' })
    actor.send({ type: 'TYPE', text: 'Price the aprons' })
    expect(actor.getSnapshot().context.draft).toBe('Price the aprons')
  })

  it('sends the trimmed draft, clears it at once and is ready again when the core answers', async () => {
    const { actor, send } = start()
    actor.send({ type: 'TYPE', text: '  Price the aprons  ' })
    actor.send({ type: 'SEND' })
    expect(send).toHaveBeenCalledWith('s1', 'Price the aprons')
    expect(actor.getSnapshot().value).toBe('sending')
    expect(actor.getSnapshot().context.draft).toBe('')
    await flush()
    expect(actor.getSnapshot().value).toBe('idle')
  })

  it('does not send an empty or blank draft, nor the same message twice', () => {
    const { actor, send } = start()
    actor.send({ type: 'SEND' })
    actor.send({ type: 'TYPE', text: '   ' })
    actor.send({ type: 'SEND' })
    expect(send).not.toHaveBeenCalled()
    actor.send({ type: 'TYPE', text: 'once' })
    actor.send({ type: 'SEND' })
    actor.send({ type: 'SEND' })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('gives the message back with the reason when the core refuses it', async () => {
    const { actor } = start({ send: () => Promise.reject('A session is archived.') })
    actor.send({ type: 'TYPE', text: 'Price the aprons' })
    actor.send({ type: 'SEND' })
    await flush()
    expect(actor.getSnapshot().context).toMatchObject({ draft: 'Price the aprons', error: 'A session is archived.' })
    actor.send({ type: 'TYPE', text: 'Price the bowls' })
    expect(actor.getSnapshot().context.error).toBe('')
  })

  it('keeps what was typed while a send failed instead of overwriting it', async () => {
    const { actor } = start({ send: () => new Promise((_, reject) => setTimeout(() => reject(new Error('boom')), 0)) })
    actor.send({ type: 'TYPE', text: 'first' })
    actor.send({ type: 'SEND' })
    actor.send({ type: 'TYPE', text: 'second' })
    await flush()
    expect(actor.getSnapshot().context).toMatchObject({ draft: 'second', error: 'boom' })
  })

  it('stops the run in any state without changing state, and ignores a failed stop', async () => {
    const { actor, stop } = start({ stop: () => Promise.reject(new Error('no run')) })
    actor.send({ type: 'STOP' })
    expect(stop).toHaveBeenCalledWith('s1')
    await flush()
    expect(actor.getSnapshot().value).toBe('idle')
  })

  it('resumes by sending a message that asks the agent to carry on', async () => {
    const { actor, send } = start()
    actor.send({ type: 'TYPE', text: 'a draft stays' })
    actor.send({ type: 'RESUME' })
    expect(send).toHaveBeenCalledWith('s1', RESUME_TEXT)
    expect(actor.getSnapshot().context.draft).toBe('a draft stays')
    await flush()
    expect(actor.getSnapshot().value).toBe('idle')
  })

  it('retries with no new message, keeps the draft, and reports a refusal', async () => {
    const { actor, retry, send } = start({ retry: () => Promise.reject(new Error('The session is already running.')) })
    actor.send({ type: 'TYPE', text: 'half-typed' })
    actor.send({ type: 'RETRY' })
    expect(retry).toHaveBeenCalledWith('s1')
    expect(send).not.toHaveBeenCalled()
    expect(actor.getSnapshot().value).toBe('retrying')
    // A second press while the first is in flight does nothing.
    actor.send({ type: 'RETRY' })
    expect(retry).toHaveBeenCalledTimes(1)
    await flush()
    expect(actor.getSnapshot().value).toBe('idle')
    expect(actor.getSnapshot().context.draft).toBe('half-typed')
    expect(actor.getSnapshot().context.error).toBe('The session is already running.')
  })

  it('is ready again once a retry is accepted', async () => {
    const { actor } = start()
    actor.send({ type: 'RETRY' })
    await flush()
    expect(actor.getSnapshot().value).toBe('idle')
    expect(actor.getSnapshot().context.error).toBe('')
  })
})
