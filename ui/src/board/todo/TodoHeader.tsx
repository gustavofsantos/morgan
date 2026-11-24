// A todo list's header (#167): its icon, the title (a field while the list is being named), the
// count of ticked items, and the progress bar under them.
import { ChecklistIcon } from '../../icons'

type Props = { title: string; editing: boolean; done: number; total: number; onRename: (title: string) => void; onFinish: () => void }

export function TodoHeader({ title, editing, done, total, onRename, onFinish }: Props) {
  return (
    <>
      <header className="node__header">
        <ChecklistIcon size={14} />
        {editing ? (
          <input
            aria-label="List title"
            className="node__title-input"
            data-board-chrome
            autoFocus
            value={title}
            placeholder="Untitled list"
            onChange={(event) => onRename(event.currentTarget.value)}
            onBlur={onFinish}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== 'Escape') return
              event.preventDefault()
              event.stopPropagation()
              onFinish()
            }}
          />
        ) : (
          <span className="node__title">{title || 'Untitled list'}</span>
        )}
        <output className="todo__progress" aria-label={`${done} of ${total} done`}>{total > 0 ? `${done} of ${total}` : ''}</output>
      </header>
      <div className="todo__bar" role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
        <i style={{ width: total > 0 ? `${(done / total) * 100}%` : '0%' }} />
      </div>
    </>
  )
}
