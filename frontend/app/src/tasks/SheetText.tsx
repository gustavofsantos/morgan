import { parts } from './cards'
import type { SheetRefs } from './cards'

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
