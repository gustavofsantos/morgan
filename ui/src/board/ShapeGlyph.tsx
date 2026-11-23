// The small outline of each shape type, for the toolbar button and its picker (#155). Drawn to match
// the canvas outlines (shapes.ts); these are not Phosphor icons (docs/design.md, "Icons").
import type { ReactNode } from 'react'

const GLYPHS: Record<string, ReactNode> = {
  rectangle: <rect x="3.5" y="6" width="17" height="12" />,
  rounded: <rect x="3.5" y="6" width="17" height="12" rx="4" />,
  ellipse: <ellipse cx="12" cy="12" rx="8.5" ry="6" />,
  diamond: <path d="M12 3.5 20.5 12 12 20.5 3.5 12Z" />,
  triangle: <path d="M12 4.5 20.5 19.5H3.5Z" />,
  parallelogram: <path d="M8 6H20.5L16 18H3.5Z" />,
  cylinder: (
    <>
      <path d="M5 7v10c0 1.7 3.1 3 7 3s7-1.3 7-3V7" />
      <ellipse cx="12" cy="7" rx="7" ry="3" />
    </>
  ),
  sticky: (
    <>
      <rect x="4.5" y="4.5" width="15" height="15" rx="1.5" />
      <path d="M14 19.5V14h5.5" />
    </>
  ),
}

/** A shape type's glyph; a type from a newer build gets the rectangle's. */
export function ShapeGlyph({ shape, size }: { shape: string; size: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round">
      {GLYPHS[shape] ?? GLYPHS.rectangle}
    </svg>
  )
}
