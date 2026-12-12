import type { Toast as Notice } from '../machine'

interface Props { toast: Notice | null; onUndo: () => void; onOpen: (board: string) => void }

export function Toast({ toast, onUndo, onOpen }: Props) {
  if (toast == null) return null
  return (
    <div role="status" className={toast.changes.length === 0 ? 'float toast plain' : 'float toast'}>
      <span>{toast.text}</span>
      {toast.changes.length === 0 ? null : <button type="button" onClick={onUndo}>Desfazer</button>}
      {toast.open == null ? null : <button type="button" onClick={() => onOpen(toast.open?.board ?? '')}>{toast.open.label}</button>}
    </div>
  )
}
