// Shared motion vocabulary. Import from here, never from "motion/react" with ad hoc numbers.
// Use `m` components with <LazyMotion>, so the animation bundle loads once.
export { m, AnimatePresence, MotionConfig, LazyMotion, domAnimation, useReducedMotion, animate, motionValue } from 'motion/react'

/** Durations in seconds. */
export const duration = { fast: 0.12, base: 0.15, slow: 0.25 } as const

/** Easing curves (cubic-bezier). */
export const ease = {
  out: [0.23, 1, 0.32, 1],
  inOut: [0.77, 0, 0.175, 1],
} as const

/** Springs for direct manipulation (drag, layout, press). */
export const spring = {
  snappy: { type: 'spring', stiffness: 500, damping: 36, mass: 0.8 },
  soft: { type: 'spring', stiffness: 260, damping: 30 },
} as const
