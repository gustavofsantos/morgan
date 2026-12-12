/** The fine grain over the wall, from the canvas. */
export function Grain() {
  return (
    <svg className="grain" aria-hidden="true">
      <filter id="grain" x="0" y="0" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="3" stitchTiles="stitch" />
        <feColorMatrix values="0 0 0 0 0.45 0 0 0 0 0.43 0 0 0 0 0.40 0 0 0 0.22 0" />
      </filter>
      <rect width="100%" height="100%" filter="url(#grain)" />
    </svg>
  )
}
