import { Plugin } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import type { ContentDoc } from '../board/content'
import { readThreads } from '../board/threads'

/** Decorations stay in the view; the shared thread map remains the source of truth. */
export function commentDecorations(read: () => ContentDoc | undefined, active: () => string | null) {
  return new Plugin({ props: { decorations(state) {
    const threads = readThreads(read()).filter((thread) => !thread.resolved && !thread.targetMissing && thread.anchor.block)
    if (threads.length === 0) return null
    const decorations: Decoration[] = []
    state.doc.forEach((node, offset) => {
      const matches = threads.filter((thread) => thread.anchor.block === node.attrs.id)
      if (!matches.length) return
      decorations.push(Decoration.node(offset, offset + node.nodeSize, { class: matches.some((thread) => thread.id === active()) ? 'comment-anchor comment-anchor--active' : 'comment-anchor' }))
      decorations.push(Decoration.widget(offset + (node.isTextblock ? 1 : 0), () => {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'comment-marker'
        button.textContent = String(matches.length)
        button.setAttribute('aria-label', `${matches.length} comments`)
        button.setAttribute('aria-pressed', String(matches.some((thread) => thread.id === active())))
        button.addEventListener('click', () => window.dispatchEvent(new CustomEvent('morgan-comment-activate', { detail: matches[0].id })))
        return button
      }, { side: -1, key: `comment-${node.attrs.id}-${matches.length}-${active()}` }))
      for (const thread of matches) {
        const quote = thread.anchor.quote
        const at = quote ? node.textContent.indexOf(quote) : -1
        if (node.isTextblock && quote && at >= 0) decorations.push(Decoration.inline(offset + 1 + at, offset + 1 + at + quote.length, { class: thread.id === active() ? 'comment-quote comment-quote--active' : 'comment-quote' }))
      }
    })
    return DecorationSet.create(state.doc, decorations)
  } } })
}
