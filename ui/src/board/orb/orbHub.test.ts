import type { MotionValue } from 'motion/react'
import { describe, expect, it, vi } from 'vitest'
import { createOrbHub, type OrbFrame, type OrbHubDeps, type OrbView } from './orbHub'

const view = (patch: Partial<OrbView> = {}): OrbView => ({ running: false, selected: false, ink: '#000', surface: '#fff', wash: '#eee', ...patch })

function setup(options: { reduced?: boolean; hidden?: boolean; loadFails?: boolean } = {}) {
  const frames: OrbFrame[] = []
  const gl = { render: vi.fn((frame: OrbFrame) => { frames.push(frame); return {} as CanvasImageSource }), dispose: vi.fn() }
  const state = { reduced: options.reduced ?? false, hidden: options.hidden ?? false }
  let pending: ((time: number) => void) | null = null
  let nextId = 1
  const listeners = { reduced: () => {}, tab: () => {}, visible: vi.fn<(visible: boolean) => void>() }
  const eases: { energy: MotionValue<number>; target: number; settle: () => void }[] = []
  const stops = { ease: vi.fn(), watch: vi.fn(), media: vi.fn(), tab: vi.fn() }
  const deps: OrbHubDeps = {
    loadGl: options.loadFails ? () => Promise.reject(new Error('no webgl')) : () => Promise.resolve(gl),
    ease: (energy, target, onSettled) => {
      eases.push({ energy, target, settle: () => { energy.set(target); onSettled() } })
      return stops.ease
    },
    requestFrame: (callback) => { pending = callback; return nextId++ },
    cancelFrame: () => { pending = null },
    reducedMotion: () => state.reduced,
    onReducedMotionChange: (listener) => { listeners.reduced = listener; return stops.media },
    watchVisible: (_canvas, listener) => { listeners.visible = listener as typeof listeners.visible; return stops.watch },
    tabHidden: () => state.hidden,
    onTabVisibilityChange: (listener) => { listeners.tab = listener; return stops.tab },
    devicePixelRatio: () => 1,
  }
  const drawImage = vi.fn()
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }) } as unknown as HTMLCanvasElement
  let current = view()
  const hub = createOrbHub(deps)
  const frame = (time: number) => {
    const callback = pending
    pending = null
    callback?.(time)
  }
  return { hub, gl, frames, canvas, drawImage, state, listeners, eases, stops, frame, isPending: () => pending !== null, set: (next: OrbView) => { current = next }, read: () => current }
}

async function registered(options?: Parameters<typeof setup>[0]) {
  const t = setup(options)
  await t.hub.ready()
  const handle = t.hub.register(t.canvas, t.read)
  return { ...t, handle }
}

describe('orb hub', () => {
  it('paints a still frame at once, sized for the screen, then stops asking for frames', async () => {
    const t = await registered()
    expect(t.frames).toHaveLength(1)
    expect(t.frames[0]).toMatchObject({ size: 82, energy: 0, phase: expect.any(Number) })
    expect(t.drawImage).toHaveBeenCalledTimes(1)
    t.frame(16) // the dirty repaint
    t.frame(32)
    expect(t.isPending()).toBe(false)
  })

  it('eases a running orb in, keeps its phase moving, and settles when the run ends', async () => {
    const t = await registered()
    t.set(view({ running: true }))
    t.handle.refresh()
    expect(t.eases.at(-1)?.target).toBe(1)
    t.frame(16)
    t.frame(32)
    t.eases.at(-1)?.settle()
    // Settled at full energy: the loop goes on while the run does.
    const before = t.frames.at(-1)?.phase ?? 0
    t.frame(48)
    t.frame(64)
    expect(t.frames.at(-1)?.phase).toBeGreaterThan(before)
    expect(t.isPending()).toBe(true)

    t.set(view({ running: false }))
    t.handle.refresh()
    expect(t.eases.at(-1)?.target).toBe(0)
    t.frame(80)
    t.eases.at(-1)?.settle()
    t.frame(96)
    t.frame(112)
    expect(t.isPending()).toBe(false)
    const rest = t.frames.length
    t.frame(128)
    expect(t.frames).toHaveLength(rest)
  })

  it('stays still with reduced motion, and follows the setting when it changes', async () => {
    const t = await registered({ reduced: true })
    t.set(view({ running: true }))
    t.handle.refresh()
    t.frame(16)
    t.frame(32)
    expect(t.eases).toHaveLength(0)
    expect(t.isPending()).toBe(false)
    expect(t.frames.every((frame) => frame.energy === 0)).toBe(true)

    t.state.reduced = false
    t.listeners.reduced()
    expect(t.eases.at(-1)?.target).toBe(1)
  })

  it('draws nothing while the tab is hidden, and resumes when it shows', async () => {
    const t = await registered()
    t.set(view({ running: true }))
    t.handle.refresh()
    t.state.hidden = true
    t.listeners.tab()
    const drawn = t.frames.length
    t.frame(16)
    expect(t.frames.length).toBeGreaterThanOrEqual(drawn)
    t.frame(32)
    const stalled = t.frames.length
    t.frame(48)
    expect(t.frames).toHaveLength(stalled)

    t.state.hidden = false
    t.listeners.tab()
    t.frame(64)
    expect(t.frames.length).toBeGreaterThan(stalled)
  })

  it('does not draw an orb that is off screen until it returns', async () => {
    const t = await registered()
    t.listeners.visible(false)
    t.set(view({ selected: true }))
    t.handle.refresh()
    const drawn = t.frames.length
    t.frame(16)
    expect(t.frames).toHaveLength(drawn)
    t.listeners.visible(true)
    t.frame(32)
    expect(t.frames.length).toBeGreaterThan(drawn)
    expect(t.frames.at(-1)?.selected).toBe(true)
  })

  it('stops everything when the last orb goes, and frees the scene on release', async () => {
    const t = await registered()
    t.set(view({ running: true }))
    t.handle.refresh()
    t.handle.dispose()
    expect(t.hub.orbCount).toBe(0)
    expect(t.stops.watch).toHaveBeenCalled()
    expect(t.stops.media).toHaveBeenCalled()
    expect(t.stops.tab).toHaveBeenCalled()
    expect(t.isPending()).toBe(false)
    t.hub.release()
    expect(t.gl.dispose).toHaveBeenCalled()
  })

  it('rejects when the scene cannot load, and tries again on the next call', async () => {
    const t = setup({ loadFails: true })
    await expect(t.hub.ready()).rejects.toThrow('no webgl')
    await expect(t.hub.ready()).rejects.toThrow('no webgl')
  })

  it('refuses a canvas that has no 2D context', async () => {
    const t = setup()
    await t.hub.ready()
    const bare = { getContext: () => null } as unknown as HTMLCanvasElement
    expect(() => t.hub.register(bare, t.read)).toThrow('2D canvas')
  })

  it('shares one scene across orbs', async () => {
    const t = await registered()
    const second = t.hub.register(t.canvas, t.read)
    expect(t.hub.orbCount).toBe(2)
    second.dispose()
    expect(t.hub.orbCount).toBe(1)
  })
})
