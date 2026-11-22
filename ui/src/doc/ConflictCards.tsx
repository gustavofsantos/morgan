import { useActorRef, useSelector } from '@xstate/react'
import { dismissConflict, docConflicts, keepBothVersions, type BlockConflict } from '../session/changesCore'
import { sendSessionMessage } from '../session/sessionCore'
import { conflictsMachine, excerpt, type ConflictApi } from './conflicts'

const CORE_API: ConflictApi = { read: docConflicts, keepBoth: keepBothVersions, dismiss: dismissConflict, send: sendSessionMessage }

type Version = { label: string; text: string }
const versions = (conflict: BlockConflict): Version[] => [
  { label: 'Before', text: conflict.before },
  { label: `${conflict.writer}'s version`, text: conflict.agent },
  { label: 'Your version', text: conflict.person },
  { label: 'Now', text: conflict.current },
]

/**
 * The conflict cards of a document, above its editor (docs/design.md: `warn-border`, "Two patches on
 * this block within 40 s"). They never take focus and never block the editor: the person keeps typing.
 */
export function ConflictCards({ docId, api = CORE_API, intervalMs }: { docId: string; api?: ConflictApi; intervalMs?: number }) {
  const actor = useActorRef(conflictsMachine, { input: { docId, api, ...(intervalMs ? { intervalMs } : {}) } })
  const conflicts = useSelector(actor, (snapshot) => snapshot.context.conflicts)
  const comparing = useSelector(actor, (snapshot) => snapshot.context.comparing)
  const busy = useSelector(actor, (snapshot) => snapshot.context.busy)
  const error = useSelector(actor, (snapshot) => snapshot.context.error)
  if (conflicts.length === 0) return null
  return (
    <div className="conflicts" data-board-chrome>
      {conflicts.map((conflict) => {
        const open = comparing === conflict.id
        const working = busy === conflict.id
        const panel = `conflict-${conflict.id}`
        return (
          <section key={conflict.id} className="conflict-card" aria-label={`Conflict: ${excerpt(conflict.current || conflict.agent) || 'a block'}`}>
            <header>
              <i className="conflict-dot" aria-hidden="true" />
              <strong>Two patches on this block within 40 s</strong>
              <button type="button" className="conflict-dismiss" aria-label="Dismiss" title="Dismiss" disabled={working} onClick={() => actor.send({ type: 'DISMISS', id: conflict.id })}>×</button>
            </header>
            <p className="conflict-what">You and {conflict.writer} both changed “{excerpt(conflict.current || conflict.agent)}”. Both edits are in the block now.</p>
            <div className="conflict-actions">
              <button type="button" aria-expanded={open} aria-controls={panel} onClick={() => actor.send({ type: 'COMPARE', id: conflict.id })}>Compare</button>
              <button type="button" disabled={working} onClick={() => actor.send({ type: 'KEEP_BOTH', id: conflict.id })}>Keep both</button>
              <button type="button" disabled={working || !conflict.session_id} title={conflict.session_id ? undefined : `${conflict.writer} has no session to ask`} onClick={() => actor.send({ type: 'ASK', id: conflict.id })}>Ask to merge</button>
            </div>
            {open && (
              <dl id={panel} className="conflict-versions">
                {versions(conflict).map((version) => (
                  <div key={version.label}>
                    <dt>{version.label}</dt>
                    <dd>{version.text || <span className="conflict-empty">Empty</span>}</dd>
                  </div>
                ))}
              </dl>
            )}
          </section>
        )
      })}
      {error && <p className="conflict-error" role="alert">{error}</p>}
    </div>
  )
}
