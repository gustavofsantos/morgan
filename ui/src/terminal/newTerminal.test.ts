// "New terminal" (#182): the folder prompt starts at the last terminal's folder, creates the row on
// submit and hands it to the board; a refused folder keeps the prompt open with the reason.
import { describe, expect, it, vi } from 'vitest'
import { createActor, waitFor } from 'xstate'
import type { TerminalInfo } from './core'
import { newTerminalMachine, type NewTerminalCalls } from './newTerminal'

const STOREFRONT = '/home/jun/code/storefront'

const row = (folder: string): TerminalInfo => ({ id: 't-storefront', folder, title: 'storefront', cols: 80, rows: 24, state: 'new' })

function start(calls: Partial<NewTerminalCalls> = {}) {
  const full: NewTerminalCalls = {
    defaults: calls.defaults ?? (() => Promise.resolve({ folder: STOREFRONT })),
    create: calls.create ?? ((folder) => Promise.resolve(row(folder))),
  }
  const actor = createActor(newTerminalMachine, { input: { calls: full } }).start()
  const created = vi.fn()
  actor.on('created', created)
  return { actor, created }
}

describe('new terminal', () => {
  it('asks with the last folder and creates the row at the clicked spot', async () => {
    const { actor, created } = start()
    actor.send({ type: 'OPEN', at: { x: 120, y: 80 } })
    await waitFor(actor, (state) => state.matches('asking'))
    expect(actor.getSnapshot().context.folder).toBe(STOREFRONT)
    actor.send({ type: 'SUBMIT' })
    await waitFor(actor, (state) => state.matches('closed'))
    expect(created).toHaveBeenCalledWith({ type: 'created', terminal: row(STOREFRONT), at: { x: 120, y: 80 } })
  })

  it('keeps the prompt open with the reason when the folder is refused', async () => {
    const { actor, created } = start({ create: () => Promise.reject(new Error('/home/jun/code/missing is not a folder on this machine')) })
    actor.send({ type: 'OPEN', at: { x: 0, y: 0 } })
    await waitFor(actor, (state) => state.matches('asking'))
    actor.send({ type: 'CHANGE', folder: '/home/jun/code/missing' })
    actor.send({ type: 'SUBMIT' })
    await waitFor(actor, (state) => state.matches('asking') && state.context.error !== '')
    expect(actor.getSnapshot().context.error).toContain('not a folder')
    expect(created).not.toHaveBeenCalled()
    actor.send({ type: 'CHANGE', folder: STOREFRONT })
    expect(actor.getSnapshot().context.error).toBe('')
  })

  it('starts empty when there is no default, and needs a folder to submit', async () => {
    const { actor } = start({ defaults: () => Promise.reject(new Error('no core')) })
    actor.send({ type: 'OPEN', at: { x: 0, y: 0 } })
    await waitFor(actor, (state) => state.matches('asking'))
    expect(actor.getSnapshot().context.folder).toBe('')
    actor.send({ type: 'SUBMIT' })
    expect(actor.getSnapshot().matches('asking')).toBe(true)
    actor.send({ type: 'CHANGE', folder: '   ' })
    actor.send({ type: 'SUBMIT' })
    expect(actor.getSnapshot().matches('asking')).toBe(true)
  })

  it('closes on cancel, while loading or asking', async () => {
    const { actor } = start({ defaults: () => new Promise(() => undefined) })
    actor.send({ type: 'OPEN', at: { x: 0, y: 0 } })
    expect(actor.getSnapshot().matches('loading')).toBe(true)
    actor.send({ type: 'CANCEL' })
    expect(actor.getSnapshot().matches('closed')).toBe(true)
  })

  it('uses the core by default', () => {
    const actor = createActor(newTerminalMachine).start()
    expect(actor.getSnapshot().matches('closed')).toBe(true)
    actor.stop()
  })
})
