import type { Change } from './content'
import { enqueue } from './content'
import { finishDraft } from './edit'
import { GAP, freeBox, noteBox, overlaps, toWorld } from './geometry'
import type { Box } from './geometry'
import type { Camera, Creating, Point, Size, WhiteboardContext } from './types'

type Ctx = WhiteboardContext

/**
 * The view a frame is placed in. `covered` is how much of its left side the open menu hides, in screen
 * pixels: the frame is centred on what is left, so the menu does not hide its title.
 */
export interface View { camera: Camera; viewport: Size; covered?: number }

/** The left and right edges of the part of the view that shows, in screen pixels. */
const shownEdges = (view: View) => ({ left: view.covered ?? 0, right: view.viewport.w })

/** The templates a new diagram copies the notation of. The ids are the client's (`notationFrom`). */
export const TEMPLATES = [
  { id: 'arquitetura', name: 'Architecture', text: 'People, services, databases, queues and external systems' },
  { id: 'fluxo', name: 'Flow', text: 'Steps, decisions and the end of the process' },
  { id: 'vazio', name: 'Blank', text: 'No types: you name each one' },
] as const

/** The size of a new frame: the client gives every new diagram this size (`FRAME_W` × `FRAME_H`). */
export const NEW_FRAME = { w: 840, h: 650 }

/** The form a new diagram opens with: no name, no purpose, the first template. */
export const EMPTY_FORM: Creating = { title: '', purpose: '', template: TEMPLATES[0].id }

/**
 * Where a new frame goes: centred in the view, or else the nearest place that no frame or note covers,
 * next to one of them. A place whose top left corner (its title) is on screen wins over one that is not,
 * so the new frame can be seen and grabbed. The view is what the menu leaves uncovered. Whole pixels, so the
 * frame lands on the grid of the wall.
 */
export function placeFrame(view: View, taken: Box[], size: Size = NEW_FRAME): Point {
  const { left, right } = shownEdges(view)
  const centre = toWorld(view.camera, { x: (left + right) / 2, y: view.viewport.h / 2 })
  const start = { x: centre.x - size.w / 2, y: centre.y - size.h / 2 }
  const spot = clear(start, size, taken) ? start : nearestClear(view, { start, size, taken })
  return { x: Math.round(spot.x), y: Math.round(spot.y) }
}

interface Search { start: Point; size: Size; taken: Box[] }

const clear = (spot: Point, size: Size, taken: Box[]) => !taken.some((box) => overlaps({ ...spot, ...size }, box))

/** The places beside each box that the frame would take at the centre's row or column. */
function beside({ start, size, taken }: Search): Point[] {
  return taken.flatMap((box) => [
    { x: box.x + box.w + GAP, y: start.y },
    { x: box.x - size.w - GAP, y: start.y },
    { x: start.x, y: box.y + box.h + GAP },
    { x: start.x, y: box.y - size.h - GAP },
  ])
}

/** Whether the top left corner of a frame at `spot` is inside the view, clear of the menu: its title shows. */
function cornerShown(view: View, spot: Point): boolean {
  const { left, right } = shownEdges(view)
  const topLeft = toWorld(view.camera, { x: left, y: 0 })
  const bottomRight = toWorld(view.camera, { x: right, y: view.viewport.h })
  return spot.x >= topLeft.x && spot.x <= bottomRight.x && spot.y >= topLeft.y && spot.y <= bottomRight.y
}

/** The nearest clear place beside a box, the ones with their title on screen first; the ring search when none is clear. */
function nearestClear(view: View, search: Search): Point {
  const { start, size, taken } = search
  const options = beside(search).filter((spot) => clear(spot, size, taken))
  const distance = (spot: Point) => Math.hypot(spot.x - start.x, spot.y - start.y)
  const rank = (spot: Point) => (cornerShown(view, spot) ? 0 : 1)
  const [best] = options.toSorted((a, b) => rank(a) - rank(b) || distance(a) - distance(b))
  return best ?? freeBox(taken, size, { x: start.x + size.w / 2, y: start.y + size.h / 2 })
}

/** Everything a new frame must not cover: the frames and the notes (members included) of the board. */
function takenBoxes(ctx: Ctx): Box[] {
  const frames = ctx.diagrams.map(({ x, y, w, h }) => ({ x, y, w, h }))
  return [...frames, ...Object.values(ctx.notes).map((note) => noteBox(note, ctx.heights))]
}

/** "+ Diagram": opens the form, and closes the panels that were open on the wall. */
export function startDiagram(ctx: Ctx): Change {
  return {
    ...finishDraft(ctx),
    creating: EMPTY_FORM, selected: null, gesture: null, choosing: null, connect: null, notation: null, confirm: null,
  }
}

/** A field of the form changes; nothing is written yet. */
export function editForm(ctx: Ctx, patch: Partial<Creating>): Change {
  return ctx.creating == null ? {} : { creating: { ...ctx.creating, ...patch } }
}

/** Whether a frame at `at` is wholly inside the view, on screen and clear of the menu. */
function whollyShown(view: View, at: Point, size: Size): boolean {
  const { camera, viewport } = view
  const edges = shownEdges(view)
  const left = at.x * camera.zoom + camera.x
  const top = at.y * camera.zoom + camera.y
  return left >= edges.left && top >= 0 && left + size.w * camera.zoom <= edges.right && top + size.h * camera.zoom <= viewport.h
}

/** The camera at the same zoom, with the frame at `at` in the middle of the view: a frame placed out of sight is shown. */
function centredOn(view: View, at: Point, size: Size): Camera {
  const { zoom } = view.camera
  const { left, right } = shownEdges(view)
  return {
    zoom,
    x: (left + right) / 2 - (at.x + size.w / 2) * zoom,
    y: view.viewport.h / 2 - (at.y + size.h / 2) * zoom,
  }
}

/**
 * "Create diagram": the frame is placed in the view and its creation is queued; the form closes. A frame
 * placed partly out of sight brings the view to it, so the person sees what they made. `covered` is the
 * part of the view the open menu hides.
 */
export function createFrame(ctx: Ctx, covered = 0): Change {
  const { creating } = ctx
  if (creating == null) return {}
  const shown: View = { camera: ctx.camera, viewport: ctx.viewport, covered }
  const at = placeFrame(shown, takenBoxes(ctx))
  const view = whollyShown(shown, at, NEW_FRAME) ? {} : { camera: centredOn(shown, at, NEW_FRAME) }
  return {
    creating: null,
    ...view,
    ...enqueue(ctx, {
      op: 'newDiagram', board: ctx.boardId, title: creating.title, purpose: creating.purpose, template: creating.template, x: at.x, y: at.y,
    }),
  }
}

/** Cancel, Esc or a press on the dimmed wall: the form closes and nothing is made. */
export function cancelForm(ctx: Ctx): Change {
  return ctx.creating == null ? {} : { creating: null }
}
