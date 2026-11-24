// The DOM side of a document's comment margin: cards sit beside the block they are about, the
// add-comment button follows the caret, and the board's comment events reach the card machine.
import type { ActorRefFrom } from 'xstate'
import { stackTops } from './threadStack'
import type { threadCardsMachine } from './threadCards'
import type { ThreadDraft } from './threads'

type Actor = ActorRefFrom<typeof threadCardsMachine>
const EDITOR = '.ProseMirror'
const TITLE = '.focus-panel__title'

/** Top of an anchor inside the body's scrolling content; the title stands for a whole document. */
function anchorTop(body: HTMLElement, blockId: string | undefined): number {
  const block = blockId ? body.querySelector(`${EDITOR} [data-block-id="${CSS.escape(blockId)}"]`) : null
  const target = block ?? body.querySelector(TITLE)
  return target ? target.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop : 0
}

/** Puts each card at its anchor, the open one pinned and the others moved clear of it. */
export function layoutMargin(margin: HTMLElement, body: HTMLElement) {
  const cards = [...margin.querySelectorAll<HTMLElement>('[data-slot]')]
  const slots = cards.map((card) => ({ id: card.dataset.slot ?? '', top: anchorTop(body, card.dataset.block), height: card.offsetHeight }))
  const tops = stackTops(slots, { pinned: margin.dataset.pinned ?? null })
  for (const card of cards) card.style.top = `${tops.get(card.dataset.slot ?? '') ?? 0}px`
}

/** The block the caret is in, or `''` for the title; null when the caret is elsewhere. */
function caretTarget(body: HTMLElement): string | null {
  if (document.activeElement?.matches(TITLE)) return ''
  const node = window.getSelection()?.anchorNode
  const block = (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>('[data-block-id]')
  return block && body.querySelector(EDITOR)?.contains(block) ? block.dataset.blockId ?? null : null
}

/** Shows the add-comment button beside the caret's block, or hides it. */
function placeAddButton(margin: HTMLElement, body: HTMLElement) {
  const button = margin.querySelector<HTMLElement>('.doc-margin__add')
  if (!button) return
  const target = margin.dataset.pinned === 'draft' ? null : caretTarget(body)
  button.hidden = target === null
  if (target === null) return
  button.dataset.block = target
  button.style.top = `${anchorTop(body, target || undefined)}px`
}

type Options = { initialDraft: ThreadDraft | null }

/** Keeps the margin laid out and wired to the board's comment events until stopped. */
export function bindMargin(margin: HTMLElement, actor: Actor, { initialDraft }: Options): () => void {
  const body = margin.closest<HTMLElement>('.focus-panel__body')
  if (!body) return () => undefined
  const layout = () => { layoutMargin(margin, body); placeAddButton(margin, body) }
  const subscription = actor.subscribe(({ context }) => window.dispatchEvent(new CustomEvent('morgan-comment-active', { detail: context.active })))
  const listeners: Record<string, (event: Event) => void> = {
    'morgan-comment-draft': (event) => actor.send({ type: 'DRAFT', draft: (event as CustomEvent<ThreadDraft>).detail }),
    'morgan-comment-activate': (event) => actor.send({ type: 'ACTIVATE', id: (event as CustomEvent<string>).detail }),
    'morgan-comment-pick': () => actor.send({ type: 'PICK' }),
    'morgan-comment-escape': () => actor.send({ type: 'ESCAPE' }),
  }
  for (const [name, listener] of Object.entries(listeners)) window.addEventListener(name, listener)
  const resize = new ResizeObserver(layout)
  const editor = body.querySelector(EDITOR)
  resize.observe(body)
  if (editor) resize.observe(editor)
  const edits = new MutationObserver(layout)
  if (editor) edits.observe(editor, { childList: true, subtree: true, characterData: true })
  edits.observe(margin, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-pinned'] })
  document.addEventListener('selectionchange', layout)
  body.addEventListener('focusin', layout)
  if (initialDraft) actor.send({ type: 'DRAFT', draft: initialDraft })
  layout()
  return () => {
    subscription.unsubscribe()
    window.dispatchEvent(new CustomEvent('morgan-comment-active', { detail: null }))
    for (const [name, listener] of Object.entries(listeners)) window.removeEventListener(name, listener)
    resize.disconnect()
    edits.disconnect()
    document.removeEventListener('selectionchange', layout)
    body.removeEventListener('focusin', layout)
  }
}
