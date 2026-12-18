import { BarActions } from '../ui/TopBar'
import type { WhiteboardEvent } from './types'
import { ZoomControl } from './ZoomControl'

/** `wide`: the menu is hidden, so the wall starts at the window's left edge. */
interface Props { zoom: number; send: (event: WhiteboardEvent) => void; wide?: boolean }

/** The whiteboard's controls: the zoom, bottom left of the wall, and "+ Diagram" and "+ Note" in the top bar. */
export function BoardActions({ zoom, send, wide }: Props) {
  return (
    <>
      <ZoomControl zoom={zoom} send={send} wide={wide} />
      <BarActions>
        <button type="button" className="quiet-action" title="New diagram on this board" onClick={() => send({ type: 'startDiagram' })}>+ Diagram</button>
        <button type="button" className="primary" onClick={() => send({ type: 'addNote' })}>+ Note</button>
      </BarActions>
    </>
  )
}
