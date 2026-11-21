import { createActor } from 'xstate'
import { describe, expect, it, vi } from 'vitest'
import type { OrbHub } from './orbHub'
import { orbMachine, readOrbView } from './orbMachine'

function node() {
  const button = document.createElement('button')
  button.className = 'node node--session'
  button.dataset['run'] = 'idle'
  const orb = document.createElement('span')
  orb.style.setProperty('--orb-ink', ' #123456 ')
  const canvas = document.createElement('canvas')
  orb.append(canvas)
  button.append(orb)
  document.body.append(button)
  return { button, canvas }
}

function fakeHub(ready: () => Promise<void>) {
  const handle = { refresh: vi.fn(), dispose: vi.fn() }
  const readyMock = vi.fn(ready)
  const register = vi.fn((_canvas: HTMLCanvasElement) => handle)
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

  it('redraws when the node reports a run or selection change', async () => {
    const { hub, handle } = fakeHub(() => Promise.resolve())
    const { button, canvas } = node()
    const actor = createActor(orbMachine, { input: { hub } }).start()
    actor.send({ type: 'ATTACH', canvas })
    await settle()
    button.dataset['run'] = 'running'
    await settle()
    expect(handle.refresh).toHaveBeenCalledTimes(1)
    button.setAttribute('data-selected', '')
    await settle()
    expect(handle.refresh).toHaveBeenCalledTimes(2)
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

describe('reading an orb', () => {
  it('takes run and selection from the node and colours from the orb element', () => {
    const { button, canvas } = node()
    expect(readOrbView(canvas)).toMatchObject({ running: false, selected: false, ink: '#123456', surface: '#ffffff' })
    button.dataset['run'] = 'running'
    button.setAttribute('data-selected', '')
    expect(readOrbView(canvas)).toMatchObject({ running: true, selected: true })
  })

  it('reads a canvas outside a session node as still and unselected', () => {
    expect(readOrbView(document.createElement('canvas'))).toMatchObject({ running: false, selected: false })
  })
})
