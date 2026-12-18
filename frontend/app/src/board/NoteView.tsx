import type { Note } from '@morgan/protocol'
import { memo } from 'react'

import { Addenda } from '../addenda/Addenda'
import type { AddendaActor } from '../addenda/machine'
import { GROW_DIAGRAM, hasDiagram } from '../markdown/rules'
import { Inline, InlineTitle } from '../markdown/Inline'
import { Markdown } from '../markdown/Markdown'
import { fillOf } from './colors'
import type { MemberView } from './diagram-state'
import { GROW_MAX, NEW_NOTE } from './geometry'
import type { Draft } from './types'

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
  /** Ends writing; `below` opens a new note under this one (⌘↵). */
  onFinish: (below?: boolean) => void
}

/** The text as it is typed: the first line bold, as it shows once written; used only to size the editor. */
function Source({ text }: { text: string }) {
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

/**
 * A member's text: its inline marks only, three lines at most, then an ellipsis. A diagram or an equation
 * in it shows as a chip: the member is a part of a diagram, not a place to draw one.
 */
function MemberText({ text }: { text: string }) {
  const [first, ...rest] = text.split('\n')
  return (
    <p className="note-text member-text">
      <b><InlineTitle text={first} /></b>
      {rest.length === 0 ? null : <Inline text={rest.join('\n')} />}
    </p>
  )
}

type EditorProps = { text: string; note: NoteProps['note'] } & Pick<NoteProps, 'onType' | 'onFinish'>

function Editor({ text, note, onType, onFinish }: EditorProps) {
  return (
    <div className="note-grow">
      {/* Set the height: the note as it showed and the text as typed, so writing never shrinks the note. */}
      <div className="note-sizer" aria-hidden="true"><Markdown text={note.text} color={note.color} /></div>
      <div className="note-sizer" aria-hidden="true"><Source text={text === '' ? ' ' : text} /></div>
      <textarea
        aria-label="Note text"
        placeholder="Write…"
        autoFocus
        value={text}
        onFocus={(event) => event.currentTarget.setSelectionRange(text.length, text.length)}
        onChange={(event) => onType(event.currentTarget.value)}
        onKeyDown={(event) => {
          const below = event.key === 'Enter' && (event.metaKey || event.ctrlKey)
          if (event.key === 'Escape' || below) {
            event.preventDefault()
            onFinish(below)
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
        <span key={side} className={`note-handle ${side}`} data-handle={id} title="Drag to link to another note" />
      ))}
    </>
  )
}

/** Square handles on the four corners; south-east first, the one most people reach for. */
const CORNERS = ['se', 'sw', 'ne', 'nw'] as const

function Resize({ id }: { id: string }) {
  return CORNERS.map((corner) => <span key={corner} className={`note-resize ${corner}`} data-resize={id} data-corner={corner} title="Resize" />)
}

const AgentBadge = () => <span className="agent-badge"><i aria-hidden="true" />Agent editing</span>

/** A member's type: its stripe at the left edge and its name above the text. */
function MemberMarks({ member }: { member: MemberView }) {
  return (
    <>
      <span className="member-stripe" style={{ background: fillOf(member.stripe) }} aria-hidden="true" />
      <span className="member-name">{member.name}</span>
    </>
  )
}

/** What a note shows: its source while it is written, else its text drawn as Markdown (a member's, kept to three lines). */
function Content({ note, member, editing, onType, onFinish }: Pick<NoteProps, 'note' | 'member' | 'editing' | 'onType' | 'onFinish'>) {
  if (editing != null) return <Editor text={editing} note={note} onType={onType} onFinish={onFinish} />
  return member == null ? <Markdown text={note.text} color={note.color} /> : <MemberText text={note.text} />
}

/** The classes of a note: its state, and whether it is a member. */
function classesOf({ member, selected, editing, pulse }: Pick<NoteProps, 'member' | 'selected' | 'editing' | 'pulse'>): string {
  return ['note', member == null ? '' : 'member', selected ? 'selected' : '', editing == null ? '' : 'editing', pulse === true ? 'pulse' : '']
    .filter(Boolean).join(' ')
}

/** How tall a note grows before it scrolls: more room when it draws a diagram, never less than its own size. */
const tallest = (note: NoteProps['note']) => Math.max(note.h, hasDiagram(note.text) ? GROW_DIAGRAM : GROW_MAX)

function NoteBox({ note, selected, editing, draft, agent, pulse, member, addenda, measure, onType, onFinish }: NoteProps) {
  const classes = classesOf({ member, selected, editing, pulse })
  const marks = draft === true ? { 'data-draft': '' } : { 'data-note': note.id }
  const fill = member == null ? note.color : member.fill
  const limit = member == null ? { maxHeight: tallest(note) } : {}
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

type Writing = Pick<NoteProps, 'measure' | 'onType' | 'onFinish'>

/** A new note being written, not stored yet: the new-note size, at the draft's place. */
export function DraftView({ draft, ...props }: Writing & { draft: Draft }) {
  return (
    <NoteView draft selected note={{ id: 'draft', text: '', color: draft.color, x: draft.x, y: draft.y, ...NEW_NOTE }}
      editing={draft.text} {...props} />
  )
}
