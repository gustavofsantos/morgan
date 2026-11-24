import { useContext } from 'react'
import { useSelector } from '@xstate/react'
import type { ActorRefFrom } from 'xstate'
import { LocatorContext } from '../board/locate'
import type { ChangedItem, Edit, TurnRevert } from './changesCore'
import type { changesMachine } from './changesMachine'
import { shownTurn } from './changesMachine'
import { blockLines, boardEditText, changeWord, itemSummary, locateTarget, MARKER, shownLines, turnLabel, type DiffLine } from './changesView'

type Props = { changes: ActorRefFrom<typeof changesMachine> }

function Lines({ lines }: { lines: readonly DiffLine[] }) {
  const { lines: shown, hidden } = shownLines(lines)
  return (
    <div className="agent-lines">
      {shown.map((line) => (
        <p key={line.key} className="agent-line" data-mark={line.mark}>
          <span className="agent-line-mark" aria-hidden="true">{line.mark === ' ' ? '' : line.mark}</span>
          {line.mark !== ' ' && <span className="agent-sr-only">{line.mark === '+' ? 'Added: ' : 'Removed: '}</span>}
          <span className="agent-line-text">{line.text || ' '}</span>
        </p>
      ))}
      {hidden > 0 && <p className="agent-line-more">{hidden} more {hidden === 1 ? 'line' : 'lines'}</p>}
    </div>
  )
}

/** One edit per target and kind of change in a turn, so this names a row for good. */
function editKey(edit: Edit): string {
  switch (edit.type) {
    case 'block': return `block-${edit.block_id}-${edit.change}`
    case 'text': return 'text'
    case 'node': return `node-${edit.node_id}-${edit.change}`
    default: return `connection-${edit.connection_id}-${edit.change}`
  }
}

function EditRow({ edit, item }: { edit: Edit; item: ChangedItem }) {
  const { boardId, locate } = useContext(LocatorContext)
  if (edit.type === 'block') {
    return (
      <li className="agent-edit" data-change={edit.change}>
        <span className="agent-edit-marker" aria-hidden="true">{MARKER[edit.change]}</span>
        <div className="agent-edit-body">
          <span className="agent-edit-word">{changeWord(edit.change)} {edit.block_type.replace('_', ' ')}</span>
          <Lines lines={blockLines(edit)} />
        </div>
      </li>
    )
  }
  if (edit.type === 'text') {
    return (
      <li className="agent-edit" data-change="edited">
        <span className="agent-edit-marker" aria-hidden="true">{MARKER.edited}</span>
        <div className="agent-edit-body">
          <span className="agent-edit-word">{item.kind === 'postit' ? 'Edited text' : 'Edited title'}</span>
          <Lines lines={blockLines({ type: 'block', block_id: '', change: 'edited', block_type: '', before: edit.before, after: edit.after })} />
        </div>
      </li>
    )
  }
  const text = boardEditText(edit)
  const target = locateTarget(item, boardId, edit)
  return (
    <li className="agent-edit" data-change={edit.change}>
      <span className="agent-edit-marker" aria-hidden="true">{MARKER[edit.change]}</span>
      <div className="agent-edit-body">
        {target ? (
          <button type="button" className="agent-edit-locate" onClick={() => locate(target)} title="Show on the board">{text}</button>
        ) : (
          <span className="agent-edit-word">{text}</span>
        )}
      </div>
    </li>
  )
}

const ITEM_KINDS: Record<ChangedItem['kind'], string> = { board: 'Board', postit: 'Post-it', todo: 'Todo list', doc: 'Document' }

function Item({ item }: { item: ChangedItem }) {
  const { boardId, locate } = useContext(LocatorContext)
  const target = locateTarget(item, boardId)
  const kind = ITEM_KINDS[item.kind]
  const heading = (
    <>
      <span className="agent-item-kind">{kind}</span>
      <span className="agent-item-title">{item.title || 'Untitled'}</span>
      <span className="agent-item-summary">{itemSummary(item)}</span>
    </>
  )
  return (
    <section className="agent-change-item" aria-label={`${kind}: ${item.title || 'Untitled'}`}>
      {target ? (
        <button type="button" className="agent-item-head" onClick={() => locate(target)} title="Show on the board">{heading}</button>
      ) : (
        <div className="agent-item-head" data-static>{heading}{item.kind !== 'board' && <span className="agent-item-away">Not on this board</span>}</div>
      )}
      <ul className="agent-edits">
        {item.edits.map((edit) => <EditRow key={editKey(edit)} edit={edit} item={item} />)}
      </ul>
    </section>
  )
}

const noun = (count: number, one: string) => `${count} ${count === 1 ? one : `${one}s`}`

/** What the last revert did: what went back, and what it left because someone edited it since. */
function RevertNotice({ result }: { result: TurnRevert }) {
  const { reverted, skipped } = result
  return (
    <output className="agent-revert-result">
      <p>{reverted.length === 0 ? 'Nothing to revert.' : `Reverted ${noun(reverted.length, 'item')}. Later edits were kept.`}</p>
      {skipped.length > 0 && (
        <>
          <p className="agent-revert-skipped">Left as they are, edited after the agent: {noun(skipped.length, 'item')}.</p>
          <ul className="agent-edits">
            {skipped.map((item) => <li key={`${item.doc_id}-${item.target}-${item.target_id}`} className="agent-edit"><span className="agent-edit-word">{item.target} {item.target_id.slice(0, 8)}: {item.reason}</span></li>)}
          </ul>
        </>
      )}
    </output>
  )
}

/** The Changes tab: the docs, post-its and board edits of one turn, block by block. */
export function ChangesPanel({ changes }: Props) {
  const turns = useSelector(changes, (snapshot) => snapshot.context.turns)
  const selected = useSelector(changes, (snapshot) => snapshot.context.selected)
  const shown = useSelector(changes, (snapshot) => snapshot.context.changes)
  const failed = useSelector(changes, (snapshot) => snapshot.context.failed)
  const reverted = useSelector(changes, (snapshot) => snapshot.context.reverted)
  const revertFailed = useSelector(changes, (snapshot) => snapshot.context.revertFailed)
  const reverting = useSelector(changes, (snapshot) => snapshot.matches('reverting'))
  if (turns.length === 0) {
    return (
      <div className="agent-empty">
        <strong>No changes yet</strong>
        <p>Edits this session makes to boards and documents show here, turn by turn.</p>
        {failed && <p className="agent-changes-error">Could not read the changes. Trying again.</p>}
      </div>
    )
  }
  const turn = shownTurn(turns, selected)
  return (
    <div className="agent-changes">
      <div className="agent-turn-picker">
        <label htmlFor="agent-turn-select">Turn</label>
        <select id="agent-turn-select" value={turn ?? ''} onChange={(event) => changes.send({ type: 'SELECT', turn: Number(event.target.value) })}>
          {turns.map((entry) => <option key={entry.turn} value={entry.turn}>{turnLabel(entry.turn, entry.docs)}</option>)}
        </select>
        <button type="button" className="agent-revert" disabled={reverting || turn === null} onClick={() => changes.send({ type: 'REVERT' })}>
          {reverting ? 'Reverting' : 'Revert turn'}
        </button>
      </div>
      {revertFailed && <p className="agent-changes-error">Could not revert this turn. Nothing changed.</p>}
      {reverted && <RevertNotice result={reverted} />}
      {failed && <p className="agent-changes-error">Could not refresh. Showing the last read.</p>}
      {shown && shown.turn === turn && shown.items.length === 0 && <p className="agent-changes-none">This turn left nothing to show.</p>}
      {shown?.turn === turn && shown.items.map((item) => <Item key={item.doc_id} item={item} />)}
    </div>
  )
}
