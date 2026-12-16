import type { NoteColor } from '@morgan/protocol'

import { fillOf } from '../board/colors'

/** A colour between two hex colours: `amount` of the way from `a` to `b`. */
export function mix(a: string, b: string, amount: number): string {
  const channel = (hex: string, at: number) => Number.parseInt(hex.slice(at, at + 2), 16)
  const out = [1, 3, 5].map((at) => Math.round(channel(a, at) + (channel(b, at) - channel(a, at)) * amount))
  return `#${out.map((value) => value.toString(16).padStart(2, '0')).join('')}`
}

/** Mermaid's colours for a note: shapes lighter than the note, lines and text in the app's greys. */
export function mermaidTheme(color: NoteColor): Record<string, string> {
  const fill = fillOf(color) ?? '#FFF0A8'
  const shape = mix(fill, '#FFFFFF', 0.6)
  return {
    background: fill,
    primaryColor: shape,
    secondaryColor: mix(fill, '#FFFFFF', 0.35),
    tertiaryColor: mix(fill, '#FFFFFF', 0.8),
    primaryBorderColor: '#52525B',
    lineColor: '#52525B',
    primaryTextColor: '#18181B',
    textColor: '#18181B',
    noteBkgColor: '#FFFFFF',
    noteBorderColor: '#A1A1A6',
    actorBkg: shape,
    actorBorder: '#52525B',
    fontSize: '13px',
  }
}
