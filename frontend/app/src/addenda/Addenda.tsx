import type { Addendum, Note } from '@morgan/protocol'
import { useSelector } from '@xstate/react'

import { fillOf } from '../board/colors'
import { ago } from '../ui/time'
import type { AddendaActor } from './machine'
import { authorName, segments, sheetCount, sheetsTitle } from './text'

/** What the stack needs of its note. */
export type Owner = Pick<Note, 'id' | 'color' | 'addenda'>

interface Props {
  note: Owner
  actor: AddendaActor
  /** Always open, with no Recolher: the open card of a taskboard. */
  fixed?: boolean
}

/**
 * Up to three sheets peeking out under the note, one per addendum; a click opens the stack. The class is
 * addenda-sheet, not sheet: the open card of a taskboard owns .sheet, a fixed 560 px dialog.
 */
function Sheets({ note, actor, fresh }: Props & { fresh: boolean }) {
  const count = sheetCount(note.addenda)
  const ids = note.addenda.map((addendum) => addendum.id)
  return (
    <button type="button" className="addenda-sheets" title={sheetsTitle(note.addenda)} aria-label={`Abrir ${sheetsTitle(note.addenda)}`}
      style={{ height: count * 7, ['--sheet' as string]: fillOf(note.color) }}
      onClick={() => actor.send({ type: 'openStack', note: note.id, ids })}>
      {Array.from({ length: count }, (_, depth) => (
        <i key={depth} className={fresh && depth === count - 1 ? 'addenda-sheet fresh' : 'addenda-sheet'}
          style={{ top: depth * 7, left: (depth + 1) * 6, right: (depth + 1) * 6 }} />
      ))}
    </button>
  )
}

function Text({ text, actor }: { text: string; actor: AddendaActor }) {
  return (
    <p className="addendum-text">
      {segments(text).map((part, at) => {
        if (part.kind === 'text') return <span key={at}>{part.text}</span>
        return (
          <a key={at} href={part.url} onClick={(event) => {
            event.preventDefault()
            actor.send({ type: 'openLink', url: part.url })
          }}>{part.label}</a>
        )
      })}
    </p>
  )
}

/** One addendum: who and when, the text, and Copiar and Apagar on hover. */
function Strip({ addendum, actor, fresh }: { addendum: Addendum; actor: AddendaActor; fresh: boolean }) {
  const agent = addendum.author.kind === 'agent'
  return (
    <li className={fresh ? 'addendum fresh' : 'addendum'}>
      <div className="addendum-head">
        <span className={agent ? 'addendum-author agent' : 'addendum-author'}>{agent ? <i aria-hidden="true" /> : null}{authorName(addendum.author)}</span>
        <span className="addendum-date">{ago(addendum.createdAt)}</span>
        <span className="grow" />
        <button type="button" className="addendum-action" onClick={() => actor.send({ type: 'copy', text: addendum.text })}>Copiar</button>
        <button type="button" className="addendum-action danger" onClick={() => actor.send({ type: 'remove', addendum: addendum.id })}>Apagar</button>
      </div>
      <Text text={addendum.text} actor={actor} />
    </li>
  )
}

/** The strip being written: Enter adds, Shift+Enter breaks the line, Esc gives up. */
function Writer({ text, actor }: { text: string; actor: AddendaActor }) {
  return (
    <li className="addendum writing">
      <textarea aria-label="Texto do adendo" placeholder="Escreva o adendo…" autoFocus rows={1} value={text} maxLength={2000}
        onChange={(event) => actor.send({ type: 'type', text: event.currentTarget.value })}
        onBlur={() => actor.send({ type: 'submit' })}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            actor.send({ type: 'cancel' })
          } else if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            actor.send({ type: 'submit' })
          }
        }} />
    </li>
  )
}

/** Takes the keys (Esc) when the stack opens, unless the strip being written already has them. Stable, so it runs once. */
function focusOnOpen(element: HTMLDivElement | null) {
  if (element != null && !element.contains(document.activeElement)) element.focus({ preventScroll: true })
}

/** The open stack: the addenda in order of arrival, the newest at the bottom, then + Adicionar adendo. */
function Stack({ note, actor, fixed, fresh, writing }: Props & { fresh: ReadonlySet<string>; writing: string | null }) {
  const close = () => actor.send({ type: 'closeStack' })
  return (
    <div className="addenda-stack" role="group" aria-label="Adendos" tabIndex={-1} style={{ ['--sheet' as string]: fillOf(note.color) }}
      ref={fixed === true ? undefined : focusOnOpen}
      onKeyDown={(event) => { if (event.key === 'Escape' && fixed !== true) close() }}>
      <ol>
        {note.addenda.map((addendum) => <Strip key={addendum.id} addendum={addendum} actor={actor} fresh={fresh.has(addendum.id)} />)}
        {writing == null ? null : <Writer text={writing} actor={actor} />}
      </ol>
      <div className="addenda-foot">
        {writing == null ? <button type="button" className="addenda-add" onClick={() => actor.send({ type: 'startAdd', note: note.id })}>+ Adicionar adendo</button> : null}
        <span className="grow" />
        {fixed === true ? null : <button type="button" className="addenda-close" onClick={close}>Recolher</button>}
      </div>
    </div>
  )
}

/** A note's addenda: the sheets when collapsed, the stack when open; nothing for a note without any. */
export function Addenda({ note, actor, fixed }: Props) {
  const view = useSelector(actor, (state) => state.context)
  const open = fixed === true || view.open === note.id
  const writing = view.writing?.note === note.id ? view.writing.text : null
  const fresh = new Set(view.fresh.filter((id) => note.addenda.some((addendum) => addendum.id === id)))
  if (open || writing != null) return <Stack note={note} actor={actor} fixed={fixed} fresh={fresh} writing={writing} />
  if (note.addenda.length === 0) return null
  return <Sheets note={note} actor={actor} fresh={fresh.size > 0} />
}
