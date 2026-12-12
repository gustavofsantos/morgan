import { SearchIcon } from '../ui/icons'

interface Props { zoom: number; onZoomReset: () => void; onAddNote: () => void }

/** The board's corner: search (⌘K, a later stage), the zoom level and "+ Nota". */
export function BoardActions({ zoom, onZoomReset, onAddNote }: Props) {
  return (
    <div className="float pill actions">
      <button type="button" className="icon-button" aria-label="Achar ou executar" disabled><SearchIcon /></button>
      <button type="button" className="zoom" aria-label="Voltar para 100%" title="Voltar para 100% (⌘0)" onClick={onZoomReset}>
        {Math.round(zoom * 100)}%
      </button>
      <button type="button" className="primary" onClick={onAddNote}>+ Nota</button>
    </div>
  )
}
