import type { Change } from './content'
import { enqueue } from './content'
import { finishDraft } from './edit'
import { GAP, freeBox, noteBox, overlaps, toWorld } from './geometry'
import type { Box } from './geometry'
import type { Camera, Creating, Point, Size, WhiteboardContext } from './types'

type Ctx = WhiteboardContext

/** The templates a new diagram copies the notation of. The ids are the client's (`notationFrom`). */
export const TEMPLATES = [
  { id: 'arquitetura', name: 'Arquitetura', text: 'Pessoas, serviços, bancos, filas e sistemas externos' },
  { id: 'fluxo', name: 'Fluxo', text: 'Etapas, decisões e o fim do processo' },
  { id: 'vazio', name: 'Em branco', text: 'Nenhum tipo: você nomeia cada um' },
] as const

/** The size of a new frame: the client gives every new diagram this size (`FRAME_W` × `FRAME_H`). */
export const NEW_FRAME = { w: 840, h: 650 }

/** The form a new diagram opens with: no name, no purpose, the first template. */
export const EMPTY_FORM: Creating = { title: '', purpose: '', template: TEMPLATES[0].id }

/**
 * Where a new frame goes: centred in the view, or else the nearest place that no frame or note covers,
 * next to one of them. A place whose top left corner (its title) is on screen wins over one that is not,
 * so the new frame can be seen and grabbed. Whole pixels, so the frame lands on the grid of the wall.
 */
export function placeFrame(view: { camera: Camera; viewport: Size }, taken: Box[], size: Size = NEW_FRAME): Point {
  const centre = toWorld(view.camera, { x: view.viewport.w / 2, y: view.viewport.h / 2 })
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

/** Whether the top left corner of a frame at `spot` is inside the view: its title shows. */
function cornerShown(view: { camera: Camera; viewport: Size }, spot: Point): boolean {
  const topLeft = toWorld(view.camera, { x: 0, y: 0 })
  const bottomRight = toWorld(view.camera, { x: view.viewport.w, y: view.viewport.h })
  return spot.x >= topLeft.x && spot.x <= bottomRight.x && spot.y >= topLeft.y && spot.y <= bottomRight.y
}

/** The nearest clear place beside a box, the ones with their title on screen first; the ring search when none is clear. */
function nearestClear(view: { camera: Camera; viewport: Size }, search: Search): Point {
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

/** "+ Diagrama": opens the form, and closes the panels that were open on the wall. */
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

/** Whether a frame at `at` is wholly inside the view, on screen. */
function whollyShown(view: { camera: Camera; viewport: Size }, at: Point, size: Size): boolean {
  const { camera, viewport } = view
  const left = at.x * camera.zoom + camera.x
  const top = at.y * camera.zoom + camera.y
  return left >= 0 && top >= 0 && left + size.w * camera.zoom <= viewport.w && top + size.h * camera.zoom <= viewport.h
}

/** The camera at the same zoom, with the frame at `at` in the middle of the view: a frame placed out of sight is shown. */
function centredOn(view: { camera: Camera; viewport: Size }, at: Point, size: Size): Camera {
  const { zoom } = view.camera
  return {
    zoom,
    x: view.viewport.w / 2 - (at.x + size.w / 2) * zoom,
    y: view.viewport.h / 2 - (at.y + size.h / 2) * zoom,
  }
}

/**
 * "Criar diagrama": the frame is placed in the view and its creation is queued; the form closes. A frame
 * placed partly out of sight brings the view to it, so the person sees what they made.
 */
export function createFrame(ctx: Ctx): Change {
  const { creating } = ctx
  if (creating == null) return {}
  const at = placeFrame(ctx, takenBoxes(ctx))
  const view = whollyShown(ctx, at, NEW_FRAME) ? {} : { camera: centredOn(ctx, at, NEW_FRAME) }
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
