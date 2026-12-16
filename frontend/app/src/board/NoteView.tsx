import type { Note } from '@morgan/protocol'
import { memo } from 'react'

import { Addenda } from '../addenda/Addenda'
import type { AddendaActor } from '../addenda/machine'
import { ResizeIcon } from '../ui/icons'
import { fillOf } from './colors'
import type { MemberView } from './diagram-state'
import { GROW_MAX } from './geometry'

export interface NoteProps {
  note: Pick<Note, 'id' | 'text' | 'color' | 'x' | 'y' | 'w' | 'h'> & Partial<Pick<Note, 'addenda'>>
  selected: boolean
  /** The text being written, when this note is open for writing. */
  editing: string | null
  /** True for a new note that is not stored yet. */
  draft?: boolean
  /** An agent wrote this note in a work still open. */
  agent?: boolean
  /** A search just brought the camera here. */
  pulse?: boolean
  /** A member of a diagram: its type's name, stripe and fill. */
  member?: MemberView
  /** The stacks of addenda; a note without it shows none. */
  addenda?: AddendaActor
  measure: (element: HTMLElement | null) => (() => void) | undefined
  onType: (text: string) => void
  onFinish: () => void
}

/** A note's text: with more than one line, the first reads as the title. Still plain text. */
function Text({ text }: { text: string }) {
  const [first, ...rest] = text.split('\n')
  if (rest.length === 0) return <p className="note-text">{text}</p>
  // Each line is known by where it starts in the text.
  let start = first.length + 1
  const lines = rest.map((line) => {
    const known = { line, start }
    start += line.length + 1
    return known
  })
  return (
    <div className="note-text">
      <b>{first}</b>
      {lines.map((known) => <p key={known.start}>{known.line}</p>)}
    </div>
  )
}

/** A member's text: three lines at most, then an ellipsis; the whole text shows when it is written. */
function MemberText({ text }: { text: string }) {
  const [first, ...rest] = text.split('\n')
  return (
    <p className="note-text member-text">
      <b>{first}</b>
      {rest.map((line, index) => <span key={index}><br />{line}</span>)}
    </p>
  )
}

function Editor({ text, onType, onFinish }: { text: string } & Pick<NoteProps, 'onType' | 'onFinish'>) {
  return (
    <div className="note-grow">
      {/* Sets the height: the text as the note shows it, so writing does not shrink the note. */}
      <div className="note-sizer" aria-hidden="true"><Text text={text === '' ? ' ' : text} /></div>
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

const Resize = ({ id }: { id: string }) => <span className="note-resize" data-resize={id} title="Redimensionar"><ResizeIcon /></span>

const AgentBadge = () => <span className="agent-badge"><i aria-hidden="true" />Agente editando</span>

/** A member's type: its stripe at the left edge and its name above the text. */
function MemberMarks({ member }: { member: MemberView }) {
  return (
    <>
      <span className="member-stripe" style={{ background: fillOf(member.stripe) }} aria-hidden="true" />
      <span className="member-name">{member.name}</span>
    </>
  )
}

/** What a note shows: the editor while it is written, else its text (a member's text is kept to three lines). */
function Content({ note, member, editing, onType, onFinish }: Pick<NoteProps, 'note' | 'member' | 'editing' | 'onType' | 'onFinish'>) {
  if (editing != null) return <Editor text={editing} onType={onType} onFinish={onFinish} />
  return member == null ? <Text text={note.text} /> : <MemberText text={note.text} />
}

/** The classes of a note: its state, and whether it is a member. */
function classesOf({ member, selected, editing, pulse }: Pick<NoteProps, 'member' | 'selected' | 'editing' | 'pulse'>): string {
  return ['note', member == null ? '' : 'member', selected ? 'selected' : '', editing == null ? '' : 'editing', pulse === true ? 'pulse' : '']
    .filter(Boolean).join(' ')
}

function NoteBox({ note, selected, editing, draft, agent, pulse, member, addenda, measure, onType, onFinish }: NoteProps) {
  const classes = classesOf({ member, selected, editing, pulse })
  const marks = draft === true ? { 'data-draft': '' } : { 'data-note': note.id }
  const fill = member == null ? note.color : member.fill
  const limit = member == null ? { maxHeight: Math.max(note.h, GROW_MAX) } : {}
  return (
    <div {...marks} ref={measure} className={classes} style={{ left: note.x, top: note.y, width: note.w, background: fillOf(fill) }}>
      {member == null ? null : <MemberMarks member={member} />}
      <div className="note-scroll" style={{ minHeight: note.h, ...limit }}>
        <Content note={note} member={member} editing={editing} onType={onType} onFinish={onFinish} />
      </div>
      {selected && editing == null ? <Handles id={note.id} /> : null}
      {agent === true ? <AgentBadge /> : null}
      {draft === true || member != null ? null : <Resize id={note.id} />}
      {addenda == null ? null : <Addenda note={{ id: note.id, color: note.color, addenda: note.addenda ?? [] }} actor={addenda} />}
    </div>
  )
}

/** The addenda change by being added or removed, so their ids say whether to draw again. */
const ids = (note: NoteProps['note']) => (note.addenda ?? []).map((addendum) => addendum.id).join()

const same = (a: NoteProps['note'], b: NoteProps['note']) =>
  a === b || (a.id === b.id && a.text === b.text && a.color === b.color && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
    && ids(a) === ids(b))

const sameMember = (a: MemberView | undefined, b: MemberView | undefined) =>
  a === b || (a?.name === b?.name && a?.stripe === b?.stripe && a?.fill === b?.fill)

/** Drawn again only when what it shows changes, so a board of a thousand notes pans smoothly. */
export const NoteView = memo(NoteBox, (before, after) =>
  same(before.note, after.note) && before.selected === after.selected && before.editing === after.editing
  && before.agent === after.agent && before.pulse === after.pulse && sameMember(before.member, after.member) && before.addenda === after.addenda
  && before.measure === after.measure && before.onType === after.onType && before.onFinish === after.onFinish)
