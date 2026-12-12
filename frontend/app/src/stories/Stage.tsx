/**
 * A box the floating pieces stay inside: `transform` makes it the containing block of their
 * `position: fixed`, so a story shows them in place, on the docs page too.
 */
export function Stage({ height = 360, children }: { height?: number; children: React.ReactNode }) {
  return (
    <div className="wall" style={{ position: 'relative', height, overflow: 'hidden', transform: 'translateZ(0)' }}>
      {children}
    </div>
  )
}

/** Wraps a story in a {@link Stage} of `height` pixels. */
export const staged = (height?: number) => (Story: React.ComponentType) => <Stage height={height}><Story /></Stage>
