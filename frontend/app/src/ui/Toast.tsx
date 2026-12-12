import type { Toast as Notice } from '../machine'

export function Toast({ toast, onUndo }: { toast: Notice | null; onUndo: () => void }) {
  if (toast == null) return null
  return (
    <div role="status" className={toast.changes.length === 0 ? 'float toast plain' : 'float toast'}>
      <span>{toast.text}</span>
      {toast.changes.length === 0 ? null : <button type="button" onClick={onUndo}>Desfazer</button>}
    </div>
  )
}
