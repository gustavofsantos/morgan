import { createActor } from 'xstate'
import { describe, expect, it, vi } from 'vitest'
import type { OrbHub } from './orbHub'
import { orbMachine } from './orbMachine'

function node() {
  const button = document.createElement('button')
  button.className = 'node node--session'
  button.dataset['run'] = 'idle'
  const orb = document.createElement('span')
  const canvas = document.createElement('canvas')
  orb.append(canvas)
  button.append(orb)
  document.body.append(button)
  return { button, canvas }
}

function fakeHub(ready: () => Promise<void>) {
  const handle = { refresh: vi.fn(), dispose: vi.fn() }
  const readyMock = vi.fn(ready)
  const register = vi.fn((_canvas: HTMLCanvasElement, _isRunning: () => boolean) => handle)
  const hub = { ready: readyMock, register } as unknown as OrbHub
  return { hub, handle, register }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('orb machine', () => {
  it('loads the scene when a canvas attaches, draws while live, and cleans up on detach', async () => {
    const { hub, handle, register } = fakeHub(() => Promise.resolve())
    const { canvas } = node()
    const actor = createActor(orbMachine, { input: { hub } }).start()
    expect(actor.getSnapshot().value).toBe('idle')
    actor.send({ type: 'ATTACH', canvas })
    expect(actor.getSnapshot().value).toBe('loading')
    await settle()
    expect(actor.getSnapshot().value).toBe('live')
    expect(register).toHaveBeenCalledWith(canvas, expect.any(Function))
    actor.send({ type: 'DETACH' })
    expect(actor.getSnapshot().value).toBe('idle')
    expect(handle.dispose).toHaveBeenCalled()
  })

  it('reads the session run state and refreshes when it changes', async () => {
    const { hub, handle, register } = fakeHub(() => Promise.resolve())
    const { button, canvas } = node()
    const actor = createActor(orbMachine, { input: { hub } }).start()
    actor.send({ type: 'ATTACH', canvas })
    await settle()
    const isRunning = register.mock.calls[0][1]
    expect(isRunning()).toBe(false)
    button.dataset['run'] = 'running'
    await settle()
    expect(isRunning()).toBe(true)
    expect(handle.refresh).toHaveBeenCalledTimes(1)
    actor.stop()
  })

  it('stays on the CSS orb when the scene cannot load', async () => {
    const { hub, register } = fakeHub(() => Promise.reject(new Error('no webgl')))
    const { canvas } = node()
    const actor = createActor(orbMachine, { input: { hub } }).start()
    actor.send({ type: 'ATTACH', canvas })
    await settle()
    expect(actor.getSnapshot().value).toBe('failed')
    expect(register).not.toHaveBeenCalled()
    actor.send({ type: 'DETACH' })
    expect(actor.getSnapshot().value).toBe('idle')
  })

  it('goes back to idle when detached while loading', async () => {
    let finish = () => {}
    const { hub, register } = fakeHub(() => new Promise<void>((resolve) => { finish = resolve }))
    const { canvas } = node()
    const actor = createActor(orbMachine, { input: { hub } }).start()
    actor.send({ type: 'ATTACH', canvas })
    actor.send({ type: 'DETACH' })
    finish()
    await settle()
    expect(actor.getSnapshot().value).toBe('idle')
    expect(register).not.toHaveBeenCalled()
  })
})
