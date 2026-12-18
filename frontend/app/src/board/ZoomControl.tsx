import { MinusIcon, PlusIcon } from '../ui/icons'
import type { WhiteboardEvent } from './types'

const STEP = 1.25

/** Bottom left of the wall: zoom out, the level (a click goes back to 100%), zoom in, and Fit. */
export function ZoomControl({ zoom, send, wide }: { zoom: number; send: (event: WhiteboardEvent) => void; wide?: boolean }) {
  return (
    <div className={wide === true ? 'zoom-control wide' : 'zoom-control'}>
      <button type="button" className="zoom-step" aria-label="Zoom out" title="Zoom out (⌘−)" onClick={() => send({ type: 'zoom', by: 1 / STEP })}>
        <MinusIcon />
      </button>
      <button type="button" className="zoom" aria-label="Back to 100%" title="Back to 100% (⌘0)" onClick={() => send({ type: 'zoomReset' })}>
        {Math.round(zoom * 100)}%
      </button>
      <button type="button" className="zoom-step" aria-label="Zoom in" title="Zoom in (⌘=)" onClick={() => send({ type: 'zoom', by: STEP })}>
        <PlusIcon />
      </button>
      <span className="zoom-divider" />
      <button type="button" className="zoom-step" title="Show every note" onClick={() => send({ type: 'fit' })}>Fit</button>
    </div>
  )
}
