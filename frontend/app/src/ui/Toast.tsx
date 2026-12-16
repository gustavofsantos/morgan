import type { Toast as Notice } from '../machine'

interface Props { toast: Notice | null; onUndo: () => void; onOpen: (board: string) => void }

/** Desfazer; Reverter mesmo assim once items were edited since the work the notice is about. */
const undoLabel = (toast: Notice): string => (toast.confirm === true ? 'Reverter mesmo assim' : 'Desfazer')

export function Toast({ toast, onUndo, onOpen }: Props) {
  if (toast == null) return null
  return (
    <div role="status" className={toast.changes.length === 0 ? 'float toast plain' : 'float toast'}>
      <span>{toast.text}</span>
      {toast.changes.length === 0 ? null : <button type="button" onClick={onUndo}>{undoLabel(toast)}</button>}
      {toast.open == null ? null : <button type="button" onClick={() => onOpen(toast.open?.board ?? '')}>{toast.open.label}</button>}
    </div>
  )
}
