// Drives every orb canvas from one shared GL scene. The scene is injected, so the hub runs
// without WebGL in tests. Nothing here runs unless an orb has registered.
//
// - One animation frame loop for the board, alive only while an orb is visible and moving.
// - An orb moves while its run is active. Its `energy` (0..1) eases in and out with Motion, and the
//   scene's phase advances in proportion to it, so the end of a run settles instead of freezing.
// - Reduced motion, an idle run and a hidden tab draw one still frame and stop.
import { motionValue, type MotionValue } from 'motion/react'

/** What the scene draws for one orb. Colours are CSS colour strings. */
export type OrbFrame = {
  size: number
  phase: number
  energy: number
  selected: boolean
  ink: string
  surface: string
  wash: string
}

export type GlOrb = {
  /** Draws a frame and returns the canvas it drew on; valid until the next call. */
  render(frame: OrbFrame): CanvasImageSource
  dispose(): void
}

/** What an orb looks like right now, read from the DOM when it changes. */
export type OrbView = { running: boolean; selected: boolean; ink: string; surface: string; wash: string }

export type OrbHandle = { refresh(): void; dispose(): void }

export type OrbHubDeps = {
  loadGl: () => Promise<GlOrb>
  /** Moves `energy` to `target`; resolves when it has settled. */
  ease: (energy: MotionValue<number>, target: number, onSettled: () => void) => () => void
  requestFrame: (callback: (time: number) => void) => number
  cancelFrame: (id: number) => void
  reducedMotion: () => boolean
  onReducedMotionChange: (listener: () => void) => () => void
  /** Calls back with whether the canvas is on screen; returns a cleanup. */
  watchVisible: (canvas: HTMLCanvasElement, listener: (visible: boolean) => void) => () => void
  tabHidden: () => boolean
  onTabVisibilityChange: (listener: () => void) => () => void
  devicePixelRatio: () => number
}

type Orb = {
  canvas: HTMLCanvasElement
  context: CanvasRenderingContext2D
  read: () => OrbView
  energy: MotionValue<number>
  phase: number
  visible: boolean
  moving: boolean
  dirty: boolean
  stopEase: () => void
  stopWatch: () => void
}

const SIZE_CSS_PX = 82
const MAX_DPR = 2
const PHASE_SPEED = 1.1

export function createOrbHub(deps: OrbHubDeps) {
  const orbs = new Set<Orb>()
  let gl: GlOrb | null = null
  let loading: Promise<void> | null = null
  let frame = 0
  let last = 0
  let stopMedia: (() => void) | null = null
  let stopTab: (() => void) | null = null

  const ready = () => (loading ??= deps.loadGl().then((scene) => { gl = scene }, (error: unknown) => { loading = null; throw error }))

  // An orb with any energy keeps its phase advancing; at rest it only repaints when dirty.
  const wantsFrame = (orb: Orb) => orb.visible && (orb.dirty || orb.moving || orb.energy.get() > 0)

  const draw = (orb: Orb, dt: number) => {
    if (!gl) return
    const view = orb.read()
    const energy = orb.energy.get()
    orb.phase += dt * energy * PHASE_SPEED
    const size = Math.round(SIZE_CSS_PX * Math.min(deps.devicePixelRatio(), MAX_DPR))
    if (orb.canvas.width !== size) {
      orb.canvas.width = size
      orb.canvas.height = size
    }
    const source = gl.render({ size, phase: orb.phase, energy, selected: view.selected, ink: view.ink, surface: view.surface, wash: view.wash })
    orb.context.drawImage(source, 0, 0, size, size)
    orb.dirty = false
  }

  const tick = (time: number) => {
    frame = 0
    const dt = last === 0 ? 0 : Math.min((time - last) / 1000, 0.1)
    last = time
    for (const orb of orbs) if (wantsFrame(orb)) draw(orb, dt)
    schedule()
  }

  const schedule = () => {
    if (frame !== 0) return
    const active = !deps.tabHidden() && [...orbs].some(wantsFrame)
    if (!active) {
      last = 0
      return
    }
    frame = deps.requestFrame(tick)
  }

  const retarget = (orb: Orb) => {
    const view = orb.read()
    const target = view.running && !deps.reducedMotion() ? 1 : 0
    orb.stopEase()
    orb.dirty = true
    if (target === orb.energy.get()) {
      orb.moving = false
      orb.stopEase = () => {}
    } else if (deps.reducedMotion()) {
      orb.energy.set(target)
      orb.moving = false
      orb.stopEase = () => {}
    } else {
      orb.moving = true
      orb.stopEase = deps.ease(orb.energy, target, () => { orb.moving = false; orb.dirty = true; schedule() })
    }
    schedule()
  }

  const watchEnvironment = () => {
    stopMedia ??= deps.onReducedMotionChange(() => orbs.forEach(retarget))
    stopTab ??= deps.onTabVisibilityChange(() => {
      if (!deps.tabHidden()) orbs.forEach((orb) => { orb.dirty = true })
      schedule()
    })
  }

  const unwatchEnvironment = () => {
    stopMedia?.()
    stopTab?.()
    stopMedia = null
    stopTab = null
  }

  return {
    /** Loads the scene once. Rejects when WebGL or three.js cannot load. */
    ready,

    /** Starts drawing `canvas`. Call after `ready()` resolved. `read` is called on each draw. */
    register(canvas: HTMLCanvasElement, read: () => OrbView): OrbHandle {
      const context = canvas.getContext('2d')
      if (!context) throw new Error('A 2D canvas is not available')
      const orb: Orb = {
        canvas, context, read, energy: motionValue(0), phase: Math.random() * 6, visible: true, moving: false, dirty: true,
        stopEase: () => {}, stopWatch: () => {},
      }
      orb.stopWatch = deps.watchVisible(canvas, (visible) => {
        orb.visible = visible
        if (visible) orb.dirty = true
        schedule()
      })
      orbs.add(orb)
      watchEnvironment()
      retarget(orb)
      // Paint before the caller shows the canvas, so it never appears empty.
      draw(orb, 0)
      return {
        refresh: () => retarget(orb),
        dispose: () => {
          orb.stopEase()
          orb.stopWatch()
          orbs.delete(orb)
          if (orbs.size === 0) {
            cancelAnimationLoop()
            unwatchEnvironment()
          }
        },
      }
    },

    /** Frees the shared scene once the last orb is gone (used by tests and on board teardown). */
    release() {
      if (orbs.size > 0) return
      gl?.dispose()
      gl = null
      loading = null
    },

    get orbCount() {
      return orbs.size
    },
  }

  function cancelAnimationLoop() {
    if (frame !== 0) deps.cancelFrame(frame)
    frame = 0
    last = 0
  }
}

export type OrbHub = ReturnType<typeof createOrbHub>
