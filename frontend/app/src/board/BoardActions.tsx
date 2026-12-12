import { SearchIcon } from '../ui/icons'

interface Props { zoom: number; onZoomReset: () => void; onAddNote: () => void; onFind?: () => void }

/** The board's corner: search (⌘K), the zoom level and "+ Nota". */
export function BoardActions({ zoom, onZoomReset, onAddNote, onFind }: Props) {
  return (
    <div className="float pill actions">
      <button type="button" className="icon-button" aria-label="Achar ou executar" title="Achar ou executar (⌘K)" onClick={onFind}><SearchIcon /></button>
      <button type="button" className="zoom" aria-label="Voltar para 100%" title="Voltar para 100% (⌘0)" onClick={onZoomReset}>
        {Math.round(zoom * 100)}%
      </button>
      <button type="button" className="primary" onClick={onAddNote}>+ Nota</button>
    </div>
  )
}
