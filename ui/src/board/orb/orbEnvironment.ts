// The real browser behind the orb hub: Motion for easing, animation frames, reduced motion, tab
// and viewport visibility, and the lazy three.js scene.
import type { MotionValue } from 'motion/react'
import { animate, spring } from '../../motion'
import { createOrbHub, type GlOrb, type OrbHubDeps } from './orbHub'

const REDUCED = '(prefers-reduced-motion: reduce)'

async function loadGl(): Promise<GlOrb> {
  // Check before downloading three.js: a WebView without WebGL 2 keeps the CSS orb.
  if (!document.createElement('canvas').getContext('webgl2')) throw new Error('WebGL 2 is not available')
  const { createGl } = await import('./orbGl')
  return createGl()
}

export const browserOrbDeps: OrbHubDeps = {
  loadGl,
  ease: (energy: MotionValue<number>, target: number, onSettled: () => void) => {
    const controls = animate(energy, target, { ...spring.soft, onComplete: onSettled })
    return () => controls.stop()
  },
  requestFrame: (callback) => requestAnimationFrame(callback),
  cancelFrame: (id) => cancelAnimationFrame(id),
  reducedMotion: () => window.matchMedia(REDUCED).matches,
  onReducedMotionChange: (listener) => {
    const query = window.matchMedia(REDUCED)
    query.addEventListener('change', listener)
    return () => query.removeEventListener('change', listener)
  },
  watchVisible: (canvas, listener) => {
    if (typeof IntersectionObserver === 'undefined') return () => {}
    const observer = new IntersectionObserver((entries) => {
      const latest = entries.at(-1)
      if (latest) listener(latest.isIntersecting)
    })
    observer.observe(canvas)
    return () => observer.disconnect()
  },
  tabHidden: () => document.hidden,
  onTabVisibilityChange: (listener) => {
    document.addEventListener('visibilitychange', listener)
    return () => document.removeEventListener('visibilitychange', listener)
  },
  devicePixelRatio: () => window.devicePixelRatio || 1,
}

/** The hub every orb on the page shares. */
export const orbHub = createOrbHub(browserOrbDeps)
