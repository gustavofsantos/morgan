// The "History" chip on a board, its list of batches, and the "Viewing" banner over an earlier
// version. The machine is in boardHistory.ts; BoardScreen.tsx owns it, so it outlives the swap
// between the live board and a version.
import { useSelector } from '@xstate/react'
import type { ActorRefFrom } from 'xstate'
import type { boardHistoryMachine } from './boardHistory'
import { historyGroups, versionLabel } from './historyRows'

export type HistoryActor = ActorRefFrom<typeof boardHistoryMachine>

const plainError = (message: string) => message.replace(/^Error: /, '')
const CONTENT_NOTE = 'Restoring puts back the board: places, sizes, shapes and connections. Text inside documents and notes stays as it is now.'

export function HistoryPanel({ actor }: { actor: HistoryActor }) {
  const open = useSelector(actor, (state) => !state.matches('closed'))
  return (
    <>
      <button
        type="button"
        className="board__chip board__history-chip"
        data-board-chrome
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => actor.send({ type: open ? 'CLOSE' : 'OPEN' })}
      >
        History
      </button>
      {open && <HistoryList actor={actor} />}
    </>
  )
}

function HistoryList({ actor }: { actor: HistoryActor }) {
  const loading = useSelector(actor, (state) => state.matches({ open: 'loading' }))
  const busy = useSelector(actor, (state) => state.matches({ open: 'restoring' }) || state.matches({ open: 'undoing' }))
  const { entries, nextBefore, selected, restored, now, error } = useSelector(actor, (state) => state.context)
  const groups = historyGroups(entries, now)
  return (
    <div
      role="dialog"
      aria-label="Board history"
      className="board-history"
      data-board-chrome
      onKeyDown={(event) => {
        if (event.key === 'Escape') actor.send({ type: 'CLOSE' })
      }}
    >
      <p className="board-history__heading">History</p>
      {restored ? (
        <output className="board-history__restored">
          Version restored.
          <button type="button" disabled={busy} onClick={() => actor.send({ type: 'UNDO_RESTORE' })}>Undo restore</button>
        </output>
      ) : null}
      {entries.length === 0 && !loading && !error ? <p className="board-history__empty">No history yet.</p> : null}
      {groups.map((group) => (
        <section key={group.label} aria-label={group.label}>
          <p className="board-history__day">{group.label}</p>
          <ul>
            {group.rows.map(({ entry, time, text }) => (
              <li key={entry.batchId}>
                <button type="button" aria-current={selected?.batchId === entry.batchId || undefined} disabled={busy} onClick={() => actor.send({ type: 'SELECT', entry })}>
                  <time className="board-history__time">{time}</time>
                  <span className="board-history__text" title={text}>{text}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {nextBefore !== null ? <button type="button" className="board-history__more" onClick={() => actor.send({ type: 'MORE' })}>Older</button> : null}
      <p className="board-history__note">{CONTENT_NOTE}</p>
      {error ? <p className="board-history__error" role="alert">{plainError(error)}</p> : null}
    </div>
  )
}

/** The bar over an earlier version: when it is, the way back to now, and Restore. */
export function VersionBanner({ actor }: { actor: HistoryActor }) {
  const selected = useSelector(actor, (state) => state.context.selected)
  const now = useSelector(actor, (state) => state.context.now)
  const restoring = useSelector(actor, (state) => state.matches({ open: 'restoring' }))
  if (!selected) return null
  return (
    <output className="board__chip board-version" data-board-chrome>
      <span>Viewing {versionLabel(selected, now)}</span>
      <button type="button" onClick={() => actor.send({ type: 'BACK_TO_NOW' })}>Back to now</button>
      <button type="button" className="board-version__restore" disabled={restoring} onClick={() => actor.send({ type: 'RESTORE' })}>
        Restore this version
      </button>
    </output>
  )
}
