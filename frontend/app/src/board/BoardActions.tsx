import { SearchIcon } from '../ui/icons'

interface Props { zoom: number; onZoomReset: () => void; onAddNote: () => void; onAddDiagram: () => void; onFind?: () => void }

/** The board's corner: search (⌘K), the zoom level, "+ Diagram" and "+ Note". */
export function BoardActions({ zoom, onZoomReset, onAddNote, onAddDiagram, onFind }: Props) {
  return (
    <div className="float pill actions">
      <button type="button" className="icon-button" aria-label="Find or run" title="Find or run (⌘K)" onClick={onFind}><SearchIcon /></button>
      <button type="button" className="zoom" aria-label="Back to 100%" title="Back to 100% (⌘0)" onClick={onZoomReset}>
        {Math.round(zoom * 100)}%
      </button>
      <button type="button" className="quiet-action" title="New diagram on this board" onClick={onAddDiagram}>+ Diagram</button>
      <button type="button" className="primary" onClick={onAddNote}>+ Note</button>
    </div>
  )
}
