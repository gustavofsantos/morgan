// Editing board text in place (#157): the doc editor's shortcuts (⌘B bold, ⌘I italic, ⌘` code, ⌘K link,
// ⌘Z undo) plus ⇧⌘X strikethrough, ⇧⌘. and ⇧⌘, to step the font size, ⇧⌘L, ⇧⌘E and ⇧⌘R to align,
// and the doc editor's list rules ("- ", "1. ", "[] "). Size and alignment belong to the item, not the
// text, so those keys call back to the editor's owner; Escape asks it to finish.
import { baseKeymap, splitBlockAs, toggleMark } from 'prosemirror-commands'
import { history, redo, undo } from 'prosemirror-history'
import { InputRule, inputRules } from 'prosemirror-inputrules'
import { keymap } from 'prosemirror-keymap'
import type { Attrs, NodeType } from 'prosemirror-model'
import { Plugin, type Command, type EditorState } from 'prosemirror-state'
import { safeLinkHref } from '../../doc/schema'
import type { Align } from './blocks'
import { textSchema } from './editorSchema'

const { paragraph, list_item: listItem } = textSchema.nodes
const { bold, italic, strike, code, link } = textSchema.marks

export type EditorHooks = {
  /** ⇧⌘. or ⇧⌘, : one step up or down the size tokens. */
  stepSize: (up: boolean) => void
  align: (align: Align) => void
  /** Escape: save and stop editing. */
  finish: () => void
}

/** ⌘K, as in documents: asks for the URL and links the selection. */
export const editLink: Command = (state, dispatch) => {
  if (state.selection.empty) return false
  const active = link.isInSet(state.selection.$from.marks())
  const href = window.prompt('Link URL', active?.attrs.href as string | undefined ?? 'https://')
  if (href === null || !safeLinkHref(href)) return true
  dispatch?.(state.tr.addMark(state.selection.from, state.selection.to, link.create({ href })))
  return true
}

function setBlock(type: NodeType, attrs: Attrs = {}): Command {
  return (state, dispatch) => {
    const { $from } = state.selection
    if ($from.depth === 0 || !$from.parent.isTextblock) return false
    dispatch?.(state.tr.setNodeMarkup($from.before(), type, attrs))
    return true
  }
}

const atStart = (state: EditorState) => state.selection.empty && state.selection.$from.parentOffset === 0

/** Backspace at the start of a list item makes it a paragraph. */
export const backspaceToParagraph: Command = (state, dispatch) => {
  if (!atStart(state) || state.selection.$from.parent.type !== listItem) return false
  return setBlock(paragraph)(state, dispatch)
}

/** Enter on an empty list item ends the list. */
export const exitEmptyItem: Command = (state, dispatch) => {
  const { parent } = state.selection.$from
  if (!state.selection.empty || parent.type !== listItem || parent.content.size > 0) return false
  return setBlock(paragraph)(state, dispatch)
}

/** Enter splits the block; a list continues, unchecked. */
export const splitItem = splitBlockAs((node) => (node.type === listItem ? { type: listItem, attrs: { list: node.attrs.list, checked: false } } : null))

function listRule(trigger: RegExp, list: string): InputRule {
  // ProseMirror passes (state, match, start, end); the rest keeps the handler within three parameters.
  return new InputRule(trigger, (state, ...[, start, end]: [RegExpMatchArray, number, number]) => {
    const $start = state.doc.resolve(start)
    if ($start.parent.type !== paragraph) return null
    const tr = state.tr.delete(start, end)
    return tr.setNodeMarkup(tr.doc.resolve(start).before(), listItem, { list, checked: false })
  })
}

export const LIST_RULES = [listRule(/^[-*]\s$/u, 'bullet'), listRule(/^1[.)]\s$/u, 'ordered'), listRule(/^\[\s?\]\s$/u, 'check')]

/** A click on a check item's box ticks or unticks it. */
const checkClicks = new Plugin({
  props: {
    handleDOMEvents: {
      mousedown(view, event) {
        const item = event.target instanceof Element ? event.target.closest<HTMLElement>('.board-text__mark')?.closest<HTMLElement>('.board-text__li') : null
        if (item?.dataset.list !== 'check') return false
        event.preventDefault()
        const pos = view.state.doc.resolve(view.posAtDOM(item, 0)).before()
        const node = view.state.doc.nodeAt(pos)
        view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...node?.attrs, checked: node?.attrs.checked !== true }))
        return true
      },
    },
  },
})

const hook = (run: () => void): Command => () => {
  run()
  return true
}

export function textEditorPlugins(hooks: EditorHooks): Plugin[] {
  return [
    history(),
    inputRules({ rules: LIST_RULES }),
    keymap({
      'Mod-z': undo,
      'Mod-y': redo,
      'Shift-Mod-z': redo,
      'Mod-b': toggleMark(bold),
      'Mod-i': toggleMark(italic),
      'Mod-`': toggleMark(code),
      'Shift-Mod-x': toggleMark(strike),
      'Mod-k': editLink,
      'Shift-Mod-.': hook(() => hooks.stepSize(true)),
      'Shift-Mod-,': hook(() => hooks.stepSize(false)),
      'Shift-Mod-l': hook(() => hooks.align('left')),
      'Shift-Mod-e': hook(() => hooks.align('center')),
      'Shift-Mod-r': hook(() => hooks.align('right')),
      Enter: (state, dispatch) => exitEmptyItem(state, dispatch) || splitItem(state, dispatch),
      Backspace: backspaceToParagraph,
      Escape: hook(hooks.finish),
    }),
    keymap(baseKeymap),
    checkClicks,
  ]
}
