import type { RefObject } from 'react'

export interface SheetRefs {
  title: RefObject<HTMLTextAreaElement | null>
  body: RefObject<HTMLTextAreaElement | null>
}

/** The text in its two fields: the first line, and the rest after it. */
function parts(text: string): [string, string] {
  const at = text.indexOf('\n')
  return at < 0 ? [text, ''] : [text.slice(0, at), text.slice(at + 1)]
}

/** The two fields as one text again; `before` itself when nothing was written. */
export function written(refs: SheetRefs, before: string): string {
  const [title, body] = [refs.title.current?.value, refs.body.current?.value]
  const [oldTitle, oldBody] = parts(before)
  if (title == null || body == null || (title === oldTitle && body === oldBody)) return before
  return body === '' ? title : `${title}\n${body}`
}

/** A card's text, still plain: two fields only so the first line reads as the title. */
export function SheetText({ text, refs }: { text: string; refs: SheetRefs }) {
  const [title, body] = parts(text)
  return (
    <div className="sheet-fields">
      <textarea ref={refs.title} className="sheet-text sheet-title" aria-label="Título do cartão" rows={1}
        placeholder="Título" autoFocus defaultValue={title}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          event.preventDefault()
          refs.body.current?.focus()
        }} />
      <textarea ref={refs.body} className="sheet-text sheet-body" aria-label="Texto do cartão" defaultValue={body} />
    </div>
  )
}
