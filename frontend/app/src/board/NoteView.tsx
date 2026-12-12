import type { Note } from '@morgan/protocol'
import { memo } from 'react'

import { fillOf } from './colors'
import { GROW_MAX } from './geometry'

export interface NoteProps {
  note: Pick<Note, 'id' | 'text' | 'color' | 'x' | 'y' | 'w' | 'h'>
  selected: boolean
  /** The text being written, when this note is open for writing. */
  editing: string | null
  /** True for a new note that is not stored yet. */
  draft?: boolean
  /** An agent wrote this note in a work still open. */
  agent?: boolean
  /** A search just brought the camera here. */
  pulse?: boolean
  measure: (element: HTMLElement | null) => (() => void) | undefined
  onType: (text: string) => void
  onFinish: () => void
}

/** A note's text: with more than one line, the first reads as the title. Still plain text. */
function Text({ text }: { text: string }) {
  const cut = text.indexOf('\n')
  if (cut < 0) return <p className="note-text">{text}</p>
  return <p className="note-text"><b>{text.slice(0, cut)}</b>{'\n'}{text.slice(cut + 1)}</p>
}

function Editor({ text, onType, onFinish }: { text: string } & Pick<NoteProps, 'onType' | 'onFinish'>) {
  return (
    <div className="note-grow" data-value={`${text} `}>
      <textarea
        aria-label="Texto da nota"
        placeholder="Escreva…"
        autoFocus
        value={text}
        onFocus={(event) => event.currentTarget.setSelectionRange(text.length, text.length)}
        onChange={(event) => onType(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' || (event.key === 'Enter' && (event.metaKey || event.ctrlKey))) {
            event.preventDefault()
            onFinish()
          }
        }}
      />
    </div>
  )
}

function Handles({ id }: { id: string }) {
  return (
    <>
      {['top', 'right', 'bottom', 'left'].map((side) => (
        <span key={side} className={`note-handle ${side}`} data-handle={id} title="Puxe para ligar a outra nota" />
      ))}
    </>
  )
}

const ResizeIcon = () => (
  <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" aria-hidden="true">
    <path d="M9 3 3 9M9 6 6 9" />
  </svg>
)

const AgentBadge = () => <span className="agent-badge"><i aria-hidden="true" />Agente editando</span>

function NoteBox({ note, selected, editing, draft, agent, pulse, measure, onType, onFinish }: NoteProps) {
  const classes = ['note', selected ? 'selected' : '', editing == null ? '' : 'editing', pulse === true ? 'pulse' : ''].filter(Boolean).join(' ')
  const marks = draft === true ? { 'data-draft': '' } : { 'data-note': note.id }
  return (
    <div {...marks} ref={measure} className={classes} style={{ left: note.x, top: note.y, width: note.w, background: fillOf(note.color) }}>
      <div className="note-scroll" style={{ minHeight: note.h, maxHeight: Math.max(note.h, GROW_MAX) }}>
        {editing == null ? <Text text={note.text} /> : <Editor text={editing} onType={onType} onFinish={onFinish} />}
      </div>
      {selected && editing == null ? <Handles id={note.id} /> : null}
      {agent === true ? <AgentBadge /> : null}
      {draft === true ? null : <span className="note-resize" data-resize={note.id} title="Redimensionar"><ResizeIcon /></span>}
    </div>
  )
}

const same = (a: NoteProps['note'], b: NoteProps['note']) =>
  a === b || (a.id === b.id && a.text === b.text && a.color === b.color && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h)

/** Drawn again only when what it shows changes, so a board of a thousand notes pans smoothly. */
export const NoteView = memo(NoteBox, (before, after) =>
  same(before.note, after.note) && before.selected === after.selected && before.editing === after.editing
  && before.agent === after.agent && before.pulse === after.pulse && before.measure === after.measure && before.onType === after.onType && before.onFinish === after.onFinish)
