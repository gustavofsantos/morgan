import { useActorRef, useSelector } from '@xstate/react'
import { isTauri, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { quitGuardMachine, type QuitGuardInput, type QuitHold } from './quitGuard'
import { quitText } from './quitText'

const shell: QuitGuardInput = {
  listen: (handler) => {
    if (!isTauri()) return () => {}
    let stop = () => {}
    let gone = false
    void listen<QuitHold>('quit-while-running', (event) => handler(event.payload))
      .then((unlisten) => {
        if (gone) unlisten()
        else stop = unlisten
      })
      // No event bridge (a shell without it): nothing will hold a quit back, so there is nothing to warn about.
      .catch(() => undefined)
    return () => {
      gone = true
      stop()
    }
  },
  quit: () => invoke('quit_app'),
}

/** Asks before quitting while a session runs or a terminal runs a program (#186); mounted once for the app. */
export function QuitDialog({ input = shell }: { input?: QuitGuardInput }) {
  const guard = useActorRef(quitGuardMachine, { input })
  const state = useSelector(guard, (snapshot) => snapshot)
  if (state.matches('idle')) return null
  const { held, error } = state.context
  const busy = state.matches('quitting')
  const text = quitText(held)
  return (
    <div
      className="settings-backdrop"
      role="presentation"
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Escape' && !busy) guard.send({ type: 'KEEP' })
      }}
    >
      <dialog open className="settings quit-dialog" aria-modal="true" aria-labelledby="quit-title">
        <header className="settings__header">
          <div className="settings__heading">
            <h1 id="quit-title">{text.title}</h1>
            <p>{text.body}</p>
          </div>
        </header>
        {held.terminals.length > 0 && (
          <ul className="quit-dialog__terminals" aria-label="Terminals that stop">
            {held.terminals.map((terminal) => <li key={terminal.id}><code>{terminal.program}</code> in {terminal.title}</li>)}
          </ul>
        )}
        {error && <p className="settings-notice settings-notice--error" role="alert">{error}</p>}
        <footer className="quit-dialog__actions">
          <button type="button" className="settings__button" autoFocus disabled={busy} onClick={() => guard.send({ type: 'KEEP' })}>Keep running</button>
          <button type="button" className="settings__button connection-primary" disabled={busy} onClick={() => guard.send({ type: 'QUIT' })}>{text.action}</button>
        </footer>
      </dialog>
    </div>
  )
}
