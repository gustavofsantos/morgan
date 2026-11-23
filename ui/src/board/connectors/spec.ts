// Connectors v2 (#156): the values a connector's fields take and how a record reads into a
// `BoardConnection`. The core checks the same sets in `crates/morgan-core/src/connectors.rs`: keep
// them in step. Reading is lenient (a value this build does not know falls back to the default), as
// the core's rules are for writers.
import { DASHES, MIN_OPACITY, PALETTE, STROKE_WIDTHS, type Dash, type PaletteName } from '../shapePalette'

export type Point = { x: number; y: number }

export const SIDES = ['top', 'right', 'bottom', 'left'] as const
export type Side = (typeof SIDES)[number]
/** A side, the centre, or a point across the item's box (0 to 1), projected onto its outline. */
export type Anchor = Side | 'center' | Point

/** A bound end follows its item; `anchor` unset takes the side facing the other end. A free end is a board point. */
export type BoundEnd = { id: string; anchor?: Anchor }
export type ConnectorEnd = BoundEnd | Point

export const ROUTINGS = ['straight', 'elbow', 'curved'] as const
export type Routing = (typeof ROUTINGS)[number]

export const ARROWHEADS = ['none', 'arrow', 'triangle', 'dot', 'diamond'] as const
export type Arrowhead = (typeof ARROWHEADS)[number]

export type ConnectorStyle = { stroke: PaletteName | null; strokeWidth: number; dash: Dash; opacity: number }

/** Migrated connections have no style: the board's connector colour, as before (`stroke: null`). */
export const DEFAULT_CONNECTOR_STYLE: ConnectorStyle = { stroke: null, strokeWidth: 1.5, dash: 'solid', opacity: 1 }

/** What a person's new connector takes: an arrow at the end it was dragged to. */
export const NEW_CONNECTOR_ARROWS = { to: 'arrow' } as const

export type BoardConnection = {
  id: string
  /** The item each end is bound to; null for a free end. */
  from: string | null
  to: string | null
  ends: { from: ConnectorEnd; to: ConnectorEnd }
  label: string
  /** Where the label sits along the line, 0 (from) to 1 (to). */
  labelAt: number
  routing: Routing
  arrows: { from: Arrowhead; to: Arrowhead }
  /** How far an elbow's middle segment is moved from where the router puts it, world px. */
  bend: number
  style: ConnectorStyle
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isUnit = (value: unknown): value is number => isNumber(value) && value >= 0 && value <= 1
const oneOf = <T extends string>(values: readonly T[], value: unknown, fallback: T): T => (values.includes(value as T) ? (value as T) : fallback)

export const isBound = (end: ConnectorEnd): end is BoundEnd => 'id' in end

function anchorOf(raw: unknown): Anchor | undefined {
  if (raw === 'center' || SIDES.includes(raw as Side)) return raw as Anchor
  return isObject(raw) && isUnit(raw.x) && isUnit(raw.y) ? { x: raw.x, y: raw.y } : undefined
}

/** A stored end, or undefined when it is neither bound nor a point. */
export function endOf(raw: unknown): ConnectorEnd | undefined {
  if (!isObject(raw)) return undefined
  if (typeof raw.id === 'string' && raw.id !== '') {
    const anchor = anchorOf(raw.anchor)
    return anchor ? { id: raw.id, anchor } : { id: raw.id }
  }
  return isNumber(raw.x) && isNumber(raw.y) ? { x: raw.x, y: raw.y } : undefined
}

/** The record value of an end. */
export function endField(end: ConnectorEnd): Record<string, unknown> {
  if (!isBound(end)) return { x: end.x, y: end.y }
  return end.anchor === undefined ? { id: end.id } : { id: end.id, anchor: end.anchor }
}

export function styleOf(raw: unknown): ConnectorStyle {
  if (!isObject(raw)) return DEFAULT_CONNECTOR_STYLE
  const width = STROKE_WIDTHS.includes(raw.stroke_width as (typeof STROKE_WIDTHS)[number]) ? (raw.stroke_width as number) : DEFAULT_CONNECTOR_STYLE.strokeWidth
  const opacity = isNumber(raw.opacity) && raw.opacity >= MIN_OPACITY && raw.opacity <= 1 ? raw.opacity : 1
  const stroke = PALETTE.includes(raw.stroke as PaletteName) ? (raw.stroke as PaletteName) : null
  return { stroke, strokeWidth: width, dash: oneOf(DASHES, raw.dash, 'solid'), opacity }
}

function arrowsOf(raw: unknown) {
  const arrows = isObject(raw) ? raw : {}
  return { from: oneOf(ARROWHEADS, arrows.from, 'none'), to: oneOf(ARROWHEADS, arrows.to, 'none') }
}

/** A connector record's fields as the board draws them; undefined when an end is malformed. */
export function connectionOf(id: string, fields: Readonly<Record<string, unknown>>): BoardConnection | undefined {
  const from = endOf(fields.from)
  const to = endOf(fields.to)
  if (!from || !to) return undefined
  return {
    id,
    from: isBound(from) ? from.id : null,
    to: isBound(to) ? to.id : null,
    ends: { from, to },
    label: typeof fields.label === 'string' ? fields.label : '',
    labelAt: isUnit(fields.label_at) ? fields.label_at : 0.5,
    routing: oneOf(ROUTINGS, fields.routing, 'straight'),
    arrows: arrowsOf(fields.arrows),
    bend: isNumber(fields.bend) ? fields.bend : 0,
    style: styleOf(fields.style),
  }
}
