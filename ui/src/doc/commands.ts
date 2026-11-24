// Editing commands, keymap and markdown-style input rules for the doc editor. Every command that changes
// a block's type keeps its id (setNodeMarkup, never setBlockType): the id is what comments and agent
// patches point at.
import { baseKeymap, newlineInCode, splitBlockAs, toggleMark } from 'prosemirror-commands'
import { history, redo, undo } from 'prosemirror-history'
import { InputRule, inputRules } from 'prosemirror-inputrules'
import { keymap } from 'prosemirror-keymap'
import type { Attrs, NodeType } from 'prosemirror-model'
import { Plugin, type Command, type EditorState } from 'prosemirror-state'
import { blockIds } from './binding'
import { moveBlock } from './blockMove'
import { safeLinkHref, schema, type ListKind } from './schema'
import { inNestedItem, shiftListIndent } from './listIndent'
import { slashMenuPlugin } from './slashMenu'

const { paragraph, heading, list_item: listItem, code, quote } = schema.nodes
const { bold, italic, inline_code: codeMark, link } = schema.marks

const editLink: Command = (state, dispatch) => {
  if (state.selection.empty) return false
  const active = link.isInSet(state.selection.$from.marks())
  const href = window.prompt('Link URL', active?.attrs.href ?? 'https://')
  if (href === null || !safeLinkHref(href)) return true
  if (dispatch) dispatch(state.tr.addMark(state.selection.from, state.selection.to, link.create({ href })).scrollIntoView())
  return true
}

/** Changes the type and attrs of the block holding the cursor, keeping its id. */
function setBlock(type: NodeType, attrs: Attrs = {}): Command {
  return (state, dispatch) => {
    const { $from } = state.selection
    if ($from.depth === 0 || !$from.parent.isTextblock) return false
    if (dispatch) dispatch(state.tr.setNodeMarkup($from.before(), type, { ...attrs, id: $from.parent.attrs.id }).scrollIntoView())
    return true
  }
}

const atBlockStart = (state: EditorState) => state.selection.empty && state.selection.$from.parentOffset === 0

/** Backspace at the start of a heading, list item, quote or code block turns it into a paragraph first. */
const backspaceToParagraph: Command = (state, dispatch) => {
  const { parent } = state.selection.$from
  if (!atBlockStart(state) || parent.type === paragraph || !parent.isTextblock) return false
  return setBlock(paragraph)(state, dispatch)
}

/** Enter on an empty list item, quote or code block ends it. */
const exitEmptyBlock: Command = (state, dispatch) => {
  const { parent } = state.selection.$from
  if (!state.selection.empty || parent.content.size > 0 || ![listItem, quote, code].includes(parent.type)) return false
  return setBlock(paragraph)(state, dispatch)
}

/** Enter on an empty nested item, or Backspace at the start of one, moves it out one level before it can end the list. */
const outdentEmpty: Command = (state, dispatch, view) => inNestedItem(state) && state.selection.empty && state.selection.$from.parent.content.size === 0 && shiftListIndent(-1)(state, dispatch, view)
const outdentAtStart: Command = (state, dispatch, view) => inNestedItem(state) && atBlockStart(state) && shiftListIndent(-1)(state, dispatch, view)

/** Enter splits the block. A heading or quote split at its end continues as a paragraph; a list continues the list, unchecked. */
const splitBlock = splitBlockAs((node, atEnd) => {
  if (node.type === listItem) return { type: listItem, attrs: { list: node.attrs.list, checked: false, indent: node.attrs.indent } }
  if (atEnd && (node.type === heading || node.type === quote)) return { type: paragraph }
  return null
})

const toggleCheck = (state: EditorState, pos: number) => state.tr.setNodeMarkup(pos, undefined, { ...state.doc.nodeAt(pos)?.attrs, checked: !state.doc.nodeAt(pos)?.attrs.checked })

/** A rule that turns the block into `type` when its text starts with the trigger; the trigger is removed and the id kept. */
function blockRule(trigger: RegExp, type: NodeType, attrs: (match: RegExpMatchArray) => Attrs = () => ({})): InputRule {
  return new InputRule(trigger, (state, match, start, end) => {
    const $start = state.doc.resolve(start)
    if ($start.parent.type !== paragraph) return null
    const tr = state.tr.delete(start, end)
    return tr.setNodeMarkup(tr.doc.resolve(start).before(), type, { ...attrs(match), id: $start.parent.attrs.id })
  })
}

const listRule = (trigger: RegExp, list: ListKind) => blockRule(trigger, listItem, () => ({ list, checked: false }))

const rules = [
  blockRule(/^(#{1,3})\s$/, heading, (match) => ({ level: match[1].length })),
  listRule(/^[-*]\s$/, 'bullet'),
  listRule(/^1[.)]\s$/, 'ordered'),
  listRule(/^\[\s?\]\s$/, 'check'),
  blockRule(/^>\s$/, quote),
  blockRule(/^```$/, code),
]

/** Clicking a checklist box toggles it. The box is a non-editable span inside the block's DOM. */
const checkboxClicks = new Plugin({
  props: {
    handleDOMEvents: {
      mousedown(view, event) {
        const mark = event.target instanceof Element ? event.target.closest('.pm-li__mark') : null
        const item = mark?.closest<HTMLElement>('.pm-li')
        if (!mark || item?.dataset.list !== 'check') return false
        event.preventDefault()
        const inside = view.posAtDOM(item, 0)
        view.dispatch(toggleCheck(view.state, view.state.doc.resolve(inside).before()))
        return true
      },
    },
  },
})

const decisionClicks = new Plugin({
  props: {
    handleDOMEvents: {
      mousedown(view, event) {
        const button = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-decision-status]') : null
        const block = button?.closest<HTMLElement>('[data-block-id]')
        if (!button || !block) return false
        event.preventDefault()
        const position = view.posAtDOM(block, 0)
        const resolved = view.state.doc.resolve(position)
        const nodePos = resolved.depth > 0 ? resolved.before() : -1
        const node = nodePos >= 0 ? view.state.doc.nodeAt(nodePos) : null
        if (node?.type === schema.nodes.decision) {
          const status = node.attrs.status === 'accepted' ? 'proposed' : 'accepted'
          view.dispatch(view.state.tr.setNodeMarkup(nodePos, undefined, { ...node.attrs, status }))
        }
        return true
      },
    },
  },
})

export function editorPlugins(onEscape?: () => void): Plugin[] {
  return [
    blockIds,
    history(),
    inputRules({ rules }),
    slashMenuPlugin(),
    keymap({
      'Mod-z': undo,
      'Mod-y': redo,
      'Shift-Mod-z': redo,
      'Mod-b': toggleMark(bold),
      'Mod-i': toggleMark(italic),
      'Mod-`': toggleMark(codeMark),
      'Mod-k': editLink,
      'Shift-Alt-ArrowUp': moveBlock(-1),
      'Shift-Alt-ArrowDown': moveBlock(1),
      Enter: (state, dispatch, view) => outdentEmpty(state, dispatch, view) || exitEmptyBlock(state, dispatch, view) || newlineInCode(state, dispatch, view) || splitBlock(state, dispatch, view),
      Backspace: (state, dispatch, view) => outdentAtStart(state, dispatch, view) || backspaceToParagraph(state, dispatch, view),
      Tab: shiftListIndent(1),
      'Shift-Tab': shiftListIndent(-1),
      'Mod-Alt-0': setBlock(paragraph),
      'Mod-Alt-1': setBlock(heading, { level: 1 }),
      'Mod-Alt-2': setBlock(heading, { level: 2 }),
      'Mod-Alt-3': setBlock(heading, { level: 3 }),
      ...(onEscape ? { Escape: () => { onEscape(); return true } } : {}),
    }),
    keymap(baseKeymap),
    checkboxClicks,
    decisionClicks,
  ]
}

export { setBlock, backspaceToParagraph, exitEmptyBlock, splitBlock, rules }
