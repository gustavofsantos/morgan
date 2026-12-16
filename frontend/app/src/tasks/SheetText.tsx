import type { NoteColor } from '@morgan/protocol'
import { useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'

import { Markdown } from '../markdown/Markdown'
import { parts } from './cards'
import type { SheetRefs } from './cards'

interface Props { text: string; color: NoteColor; refs: SheetRefs }

/** A click on a link or a button in the drawn text does its own thing; anywhere else it opens the source. */
const onText = (event: MouseEvent | KeyboardEvent) => !(event.target instanceof Element && event.target.closest('a, button') != null)

/**
 * A card's text in two fields, so the first line reads as the title. The body shows drawn as Markdown, like
 * a note on the whiteboard; a click or Enter opens its source in place. The text itself stays plain.
 */
export function SheetText({ text, color, refs }: Props) {
  const [title, body] = parts(text)
  const [writing, setWriting] = useState(body === '')
  return (
    <div className="sheet-fields">
      <textarea ref={refs.title} className="sheet-text sheet-title" aria-label="Título do cartão" rows={1}
        placeholder="Título" autoFocus defaultValue={title}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          event.preventDefault()
          setWriting(true)
          refs.body.current?.focus()
        }} />
      {writing ? (
        <textarea ref={refs.body} className="sheet-text sheet-body" aria-label="Texto do cartão" defaultValue={body} autoFocus={body !== ''} />
      ) : (
        <div className="sheet-body sheet-drawn" role="button" tabIndex={0} aria-label="Editar o texto do cartão"
          onClick={(event) => { if (onText(event)) setWriting(true) }}
          onKeyDown={(event) => { if (event.key === 'Enter' && onText(event)) setWriting(true) }}>
          <Markdown text={body} color={color} heading={title} />
        </div>
      )}
    </div>
  )
}
