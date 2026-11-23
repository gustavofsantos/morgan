// Connector chrome on the upper canvas (#156): the selected connector's grips (round ends, a bar on
// an elbow's middle segment), and the four anchor dots of the item the pointer is near, or of the
// item a dragged end would bind to, with the side it would take lit.
import type { Box } from '../connectors/ends'
import type { Point, Side } from '../connectors/spec'
import { SIDES } from '../connectors/spec'
import { dotPoint } from './connectorHit'
import type { Theme } from './theme'

export type ConnectorChrome = {
  /** The selected connector's grips: its ends, and its elbow's middle when it has one. */
  grips: { ends: Point[]; bend: Point | null } | null
  /** Anchor dots to show, and the side a drop would bind to. */
  dots: { box: Box; lit: Side | null } | null
}

export const NO_CONNECTOR_CHROME: ConnectorChrome = { grips: null, dots: null }

const DOT_RADIUS = 4
const GRIP_RADIUS = 5

function circle(ctx: CanvasRenderingContext2D, at: Point, radius: number) {
  ctx.moveTo(at.x + radius, at.y)
  ctx.arc(at.x, at.y, radius, 0, Math.PI * 2)
}

function drawDots(ctx: CanvasRenderingContext2D, dots: NonNullable<ConnectorChrome['dots']>, at: { scale: number; theme: Theme }) {
  const { scale, theme } = at
  for (const side of SIDES) {
    const lit = side === dots.lit
    ctx.beginPath()
    circle(ctx, dotPoint(dots.box, side, scale), (lit ? DOT_RADIUS + 1.5 : DOT_RADIUS) / scale)
    ctx.fillStyle = lit ? theme.accent : theme.nodeBg
    ctx.fill()
    ctx.lineWidth = 1.5 / scale
    ctx.strokeStyle = theme.accent
    ctx.stroke()
  }
}

function drawGrips(ctx: CanvasRenderingContext2D, grips: NonNullable<ConnectorChrome['grips']>, at: { scale: number; theme: Theme }) {
  const { scale, theme } = at
  ctx.beginPath()
  for (const end of grips.ends) circle(ctx, end, GRIP_RADIUS / scale)
  if (grips.bend) circle(ctx, grips.bend, (GRIP_RADIUS - 1) / scale)
  ctx.fillStyle = theme.nodeBg
  ctx.fill()
  ctx.lineWidth = 1.5 / scale
  ctx.strokeStyle = theme.accent
  ctx.stroke()
}

export function drawConnectorChrome(ctx: CanvasRenderingContext2D, chrome: ConnectorChrome, at: { scale: number; theme: Theme }) {
  if (chrome.dots) drawDots(ctx, chrome.dots, at)
  if (chrome.grips) drawGrips(ctx, chrome.grips, at)
}
