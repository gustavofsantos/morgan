// Board text on the lower canvas (#157): each item in view laid out (text/layout.ts) and drawn piece by
// piece on its lines' baselines, with list markers, strike and link lines and a tint behind inline
// code. The item being edited is drawn by its editor instead. While a resize keeps the box's ratio the
// text scales with it (its font size will); otherwise it rewraps at the new width, as the commit will.
import type { BoardText } from '../model'
import { TEXT_FONT_FAMILY, TEXT_LINE_HEIGHT } from '../text/blocks'
import type { Line, Marker, Piece } from '../text/layout'
import { textLayout } from '../text/measure'
import type { Theme } from './theme'
import type { View } from './visibleNodes'

type Box = { x: number; y: number; w: number; h: number }

export type TextFrame = {
  view: View
  theme: Theme
  inView: ReadonlySet<string>
  preview: (id: string) => Box | undefined
  editing: string | null
}

/** Below this many screen pixels a size, text draws as grey bars. */
const MIN_READABLE = 4

/** Whether a resize of `text` to `box` keeps its ratio, so the text scales rather than rewraps. */
export function scalesText(text: Box, box: Box): boolean {
  return box.w !== text.w && Math.abs(box.w / box.h - text.w / text.h) < 0.01
}

/** How a text item is drawn into `box`: its scale and the width it wraps at (null: its natural width). */
export function textFit(text: BoardText, box: Box): { scale: number; width: number | null } {
  if (scalesText(text, box)) return { scale: box.w / text.w, width: text.wrap ? text.w : null }
  return { scale: 1, width: text.wrap || box.w !== text.w ? box.w : null }
}

function drawMarker(ctx: CanvasRenderingContext2D, marker: Marker, at: { line: Line; size: number; theme: Theme; font: string }) {
  const { line, size, theme } = at
  if (marker.kind !== 'check') {
    ctx.font = at.font
    ctx.fillStyle = theme.fg
    ctx.fillText(marker.label, 0, line.baseline)
    return
  }
  const side = size * 0.7
  const top = line.top + (size * TEXT_LINE_HEIGHT - side) / 2
  ctx.lineWidth = Math.max(1, size / 14)
  ctx.strokeStyle = marker.checked ? theme.accent : theme.fg
  ctx.fillStyle = theme.accent
  if (marker.checked) ctx.fillRect(size * 0.1, top, side, side)
  ctx.strokeRect(size * 0.1, top, side, side)
}

function drawPiece(ctx: CanvasRenderingContext2D, piece: Piece, at: { line: Line; size: number; theme: Theme }) {
  const { line, size, theme } = at
  const color = (piece.color && theme.palette[piece.color].stroke) ?? (piece.link ? theme.accent : theme.fg)
  if (piece.code) {
    ctx.fillStyle = theme.line
    ctx.fillRect(piece.x, line.top + size * 0.15, piece.width, size * (TEXT_LINE_HEIGHT - 0.3))
  }
  ctx.font = piece.font
  ctx.fillStyle = color
  ctx.fillText(piece.text, piece.x, line.baseline)
  const rule = (y: number) => ctx.fillRect(piece.x, y, piece.width, Math.max(1, size / 16))
  if (piece.strike) rule(line.baseline - size * 0.3)
  if (piece.link) rule(line.baseline + size * 0.12)
}

function drawBars(ctx: CanvasRenderingContext2D, lines: readonly Line[], at: { size: number; theme: Theme }) {
  ctx.fillStyle = at.theme.line
  for (const line of lines) {
    const first = line.pieces[0]
    const last = line.pieces.at(-1)
    if (first && last) ctx.fillRect(first.x, line.top + at.size * 0.35, last.x + last.width - first.x, at.size * 0.7)
  }
}

function drawText(ctx: CanvasRenderingContext2D, text: BoardText, frame: TextFrame) {
  const box = frame.preview(text.id) ?? text
  const { scale, width } = textFit(text, box)
  const layout = textLayout(text, width)
  ctx.save()
  ctx.translate(box.x, box.y)
  ctx.scale(scale, scale)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  const at = { size: text.size, theme: frame.theme }
  if (text.size * scale * frame.view.scale < MIN_READABLE) {
    drawBars(ctx, layout.lines, at)
  } else {
    const font = `400 ${text.size}px ${TEXT_FONT_FAMILY}`
    for (const line of layout.lines) {
      if (line.marker) drawMarker(ctx, line.marker, { ...at, line, font })
      for (const piece of line.pieces) drawPiece(ctx, piece, { ...at, line })
    }
  }
  ctx.restore()
}

/** Draws the text items in view, in drawing order. The world transform is already set. */
export function drawTexts(ctx: CanvasRenderingContext2D, texts: readonly BoardText[], frame: TextFrame) {
  for (const text of texts) {
    if (text.id === frame.editing) continue
    if (frame.inView.has(text.id) || frame.preview(text.id)) drawText(ctx, text, frame)
  }
}
