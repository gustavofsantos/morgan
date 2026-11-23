// "New terminal" (#182): asks for the folder the terminal starts in. The last terminal's folder (or
// home) is filled in; a folder the core refuses keeps the dialog open with the reason.
import { useSelector } from '@xstate/react'
import type { ActorRefFrom } from 'xstate'
import type { newTerminalMachine } from './newTerminal'

export function NewTerminalDialog({ actor }: { actor: ActorRefFrom<typeof newTerminalMachine> }) {
  const state = useSelector(actor, (snapshot) => snapshot)
  if (state.matches('closed')) return null
  const { folder, error } = state.context
  const busy = !state.matches('asking')
  return (
    <div
      className="terminal-dialog__backdrop"
      role="presentation"
      data-board-chrome
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        // The board's own keys (tools, Delete, undo) stay out while the dialog is open.
        event.stopPropagation()
        if (event.key === 'Escape') actor.send({ type: 'CANCEL' })
      }}
    >
      <dialog open className="terminal-dialog" aria-modal="true" aria-labelledby="new-terminal-title">
        <form
          className="terminal-dialog__form"
          onSubmit={(event) => {
            event.preventDefault()
            actor.send({ type: 'SUBMIT' })
          }}
        >
          <h2 id="new-terminal-title">New terminal</h2>
          <p>Your shell starts in this folder.</p>
          <label>
            Folder
            <input
              value={folder}
              autoFocus
              spellCheck={false}
              placeholder="~/code/storefront"
              disabled={busy}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'new-terminal-error' : undefined}
              onChange={(event) => actor.send({ type: 'CHANGE', folder: event.target.value })}
            />
          </label>
          {error && <p id="new-terminal-error" className="terminal-dialog__error" role="alert">{error}</p>}
          <div className="terminal-dialog__actions">
            <button type="button" onClick={() => actor.send({ type: 'CANCEL' })}>Cancel</button>
            <button type="submit" disabled={busy || folder.trim() === ''}>Create</button>
          </div>
        </form>
      </dialog>
    </div>
  )
}
