import { BarActions } from '../ui/TopBar'

interface Props { zoom: number; onZoomReset: () => void; onAddNote: () => void; onAddDiagram: () => void }

/** The whiteboard's buttons in the top bar: the zoom level, "+ Diagram" and "+ Note". */
export function BoardActions({ zoom, onZoomReset, onAddNote, onAddDiagram }: Props) {
  return (
    <BarActions>
      <button type="button" className="zoom" aria-label="Back to 100%" title="Back to 100% (⌘0)" onClick={onZoomReset}>
        {Math.round(zoom * 100)}%
      </button>
      <button type="button" className="quiet-action" title="New diagram on this board" onClick={onAddDiagram}>+ Diagram</button>
      <button type="button" className="primary" onClick={onAddNote}>+ Note</button>
    </BarActions>
  )
}
