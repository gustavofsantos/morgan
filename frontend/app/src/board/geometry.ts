import type { Note } from '@morgan/protocol'

import { GROW_DIAGRAM, hasDiagram } from '../markdown/rules'
import type { Camera, Point, Size } from './types'

export const MIN_ZOOM = 0.25
export const MAX_ZOOM = 2
/** A note grows with its text up to this height, then scrolls (one with a diagram, up to GROW_DIAGRAM). */
export const GROW_MAX = 320
export const NEW_NOTE = { w: 260, h: 64 }
export const MIN_NOTE = { w: 120, h: 40 }
export const GAP = 32
const FIT_MARGIN = 80

export interface Box { x: number; y: number; w: number; h: number }

export function toWorld(camera: Camera, at: Point): Point {
  return { x: (at.x - camera.x) / camera.zoom, y: (at.y - camera.y) / camera.zoom }
}

/** Zooms by `factor`, keeping the world point under `at` where it is. */
export function zoomAt(camera: Camera, at: Point, factor: number): Camera {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, camera.zoom * factor))
  const world = toWorld(camera, at)
  return { zoom, x: at.x - world.x * zoom, y: at.y - world.y * zoom }
}

/** The height a note is drawn at: what it measured on screen, or what it stores. */
export function noteBox(note: Note, heights: Record<string, number>): Box {
  return { x: note.x, y: note.y, w: note.w, h: heights[note.id] ?? note.h }
}

export function center(box: Box): Point {
  return { x: box.x + box.w / 2, y: box.y + box.h / 2 }
}

/** The part of the world on screen, grown by `margin` world pixels on each side. */
export function visibleRect(camera: Camera, viewport: Size, margin = 200): Box {
  const topLeft = toWorld(camera, { x: 0, y: 0 })
  return {
    x: topLeft.x - margin,
    y: topLeft.y - margin,
    w: viewport.w / camera.zoom + margin * 2,
    h: viewport.h / camera.zoom + margin * 2,
  }
}

export function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

function contains(box: Box, at: Point): boolean {
  return at.x >= box.x && at.x <= box.x + box.w && at.y >= box.y && at.y <= box.y + box.h
}

/** The topmost note under a world point. */
export function noteAt(notes: Note[], heights: Record<string, number>, at: Point): Note | null {
  let found: Note | null = null
  for (const note of notes) {
    if (contains(noteBox(note, heights), at) && (found == null || note.z > found.z)) found = note
  }
  return found
}

/** Where a new note goes so its box is centred near `around` without covering another note. */
export function freeSpot(notes: Note[], heights: Record<string, number>, around: Point): Point {
  return freeBox(notes.map((note) => noteBox(note, heights)), NEW_NOTE, around)
}

/**
 * Where a box of `size` goes: centred on `around` if that covers none of `taken`, else the nearest
 * place of the same grid around it that does (rings of boxes, `GAP` apart). Without a free place
 * within the rings, the centred one.
 */
export function freeBox(taken: Box[], size: { w: number; h: number }, around: Point): Point {
  const start = { x: around.x - size.w / 2, y: around.y - size.h / 2 }
  for (let ring = 0; ring < 12; ring += 1) {
    for (const [dx, dy] of ringSteps(ring)) {
      const spot = { x: start.x + dx * (size.w + GAP), y: start.y + dy * (size.h + GAP) }
      const box = { ...spot, ...size }
      if (!taken.some((other) => overlaps(box, other))) return spot
    }
  }
  return start
}

/** The grid cells at Chebyshev distance `ring` from the middle, nearest first. */
function ringSteps(ring: number): [number, number][] {
  if (ring === 0) return [[0, 0]]
  const steps: [number, number][] = []
  for (let dx = -ring; dx <= ring; dx += 1) {
    for (let dy = -ring; dy <= ring; dy += 1) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) === ring) steps.push([dx, dy])
    }
  }
  return steps.toSorted((a, b) => Math.hypot(...a) - Math.hypot(...b))
}

/** A camera at 100% that shows the middle of the notes in the middle of the screen. */
export function fit(notes: Note[], viewport: Size): Camera {
  if (notes.length === 0) return { x: viewport.w / 2, y: viewport.h / 2, zoom: 1 }
  const left = Math.min(...notes.map((note) => note.x))
  const top = Math.min(...notes.map((note) => note.y))
  const right = Math.max(...notes.map((note) => note.x + note.w))
  const bottom = Math.max(...notes.map((note) => note.y + note.h))
  return { x: viewport.w / 2 - (left + right) / 2, y: viewport.h / 2 - (top + bottom) / 2, zoom: 1 }
}

/** A camera that shows every box, at 100% or less, with a margin around them. */
export function fitAll(boxes: Box[], viewport: Size): Camera {
  if (boxes.length === 0) return { x: viewport.w / 2, y: viewport.h / 2, zoom: 1 }
  const left = Math.min(...boxes.map((box) => box.x))
  const top = Math.min(...boxes.map((box) => box.y))
  const right = Math.max(...boxes.map((box) => box.x + box.w))
  const bottom = Math.max(...boxes.map((box) => box.y + box.h))
  const room = { w: Math.max(1, viewport.w - FIT_MARGIN * 2), h: Math.max(1, viewport.h - FIT_MARGIN * 2) }
  const zoom = Math.max(MIN_ZOOM, Math.min(1, room.w / (right - left), room.h / (bottom - top)))
  return { x: viewport.w / 2 - ((left + right) / 2) * zoom, y: viewport.h / 2 - ((top + bottom) / 2) * zoom, zoom }
}

/** Where the straight segment from a box's middle toward `toward` leaves the box. */
export function edgePoint(box: Box, toward: Point): Point {
  const middle = center(box)
  const dx = toward.x - middle.x
  const dy = toward.y - middle.y
  if (dx === 0 && dy === 0) return middle
  const scale = Math.min(dx === 0 ? Infinity : box.w / 2 / Math.abs(dx), dy === 0 ? Infinity : box.h / 2 / Math.abs(dy))
  return { x: middle.x + dx * Math.min(1, scale), y: middle.y + dy * Math.min(1, scale) }
}

/** About how tall a note is on the wall, for a picture of it: its text wraps and grows it to a limit. */
export function drawnHeight({ text, w, h }: { text: string; w: number; h: number }): number {
  const perLine = Math.max(1, Math.floor((w - 32) / 7))
  const lines = text.split('\n')
  const wrapped = lines.reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / perLine)), 0)
  return Math.max(h, Math.min(hasDiagram(text) ? GROW_DIAGRAM : GROW_MAX, 28 + wrapped * 19.5 + (lines.length - 1) * 6))
}
