// Asks before removing a terminal that runs a program other than its shell (#186): what would stop,
// then Cancel or Stop and remove. Removing stays undoable; the program does not come back.
import { useSelector } from '@xstate/react'
import type { ActorRefFrom } from 'xstate'
import { removeQuestion, type removeTerminalMachine } from './removeTerminal'

export function RemoveTerminalDialog({ actor }: { actor: ActorRefFrom<typeof removeTerminalMachine> }) {
  const asking = useSelector(actor, (snapshot) => snapshot.matches('asking'))
  const busy = useSelector(actor, (snapshot) => snapshot.context.busy)
  const count = useSelector(actor, (snapshot) => snapshot.context.terminals.length)
  if (!asking) return null
  return (
    <div
      className="terminal-dialog__backdrop"
      role="presentation"
      data-board-chrome
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        // The board's own keys (Delete again, undo) stay out while the dialog is open.
        event.stopPropagation()
        if (event.key === 'Escape') actor.send({ type: 'CANCEL' })
      }}
    >
      <dialog open className="terminal-dialog" aria-modal="true" aria-labelledby="remove-terminal-title">
        <div className="terminal-dialog__form">
          <h2 id="remove-terminal-title">{removeQuestion(busy, count)}</h2>
          <ul className="terminal-dialog__programs">
            {busy.map((terminal) => (
              <li key={terminal.id}><code>{terminal.program}</code> in {terminal.title}</li>
            ))}
          </ul>
          <p>It stops now. Undo brings the terminal back with its last screen, not the program.</p>
          <div className="terminal-dialog__actions">
            <button type="button" autoFocus onClick={() => actor.send({ type: 'CANCEL' })}>Cancel</button>
            <button type="button" data-tone="danger" onClick={() => actor.send({ type: 'CONFIRM' })}>Stop and remove</button>
          </div>
        </div>
      </dialog>
    </div>
  )
}
