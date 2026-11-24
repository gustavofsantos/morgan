import { EditorState, TextSelection } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { afterEach, describe, expect, it } from 'vitest'
import { editorPlugins } from './commands'
import { shiftDepths, shiftListIndent } from './listIndent'
import { MAX_INDENT, schema } from './schema'

const { paragraph, list_item: listItem } = schema.nodes

describe('shiftDepths', () => {
  it('indents an item below the one before it, with its children', () => {
    expect(shiftDepths([0, 0, 1, 0], { first: 1, last: 1 }, 1)).toEqual([0, 1, 2, 0])
  })

  it('cannot indent the first item, or one already below its neighbour', () => {
    expect(shiftDepths([0, 0], { first: 0, last: 0 }, 1)).toBeNull()
    expect(shiftDepths([0, 1], { first: 1, last: 1 }, 1)).toBeNull()
    expect(shiftDepths([null, 0], { first: 1, last: 1 }, 1)).toBeNull()
  })

  it('stops at the deepest level', () => {
    const deep = Array.from({ length: MAX_INDENT + 2 }, (_, i) => Math.min(i, MAX_INDENT))
    expect(shiftDepths(deep, { first: MAX_INDENT, last: MAX_INDENT }, 1)).toBeNull()
  })

  it('outdents an item with its children, and not past the top level', () => {
    expect(shiftDepths([0, 1, 2, 1], { first: 1, last: 1 }, -1)).toEqual([0, 0, 1, 1])
    expect(shiftDepths([0, 0], { first: 1, last: 1 }, -1)).toBeNull()
  })

  it('moves every selected item once, leaving children of a stuck item alone', () => {
    expect(shiftDepths([0, 0, 0], { first: 1, last: 2 }, 1)).toEqual([0, 1, 1])
    expect(shiftDepths([0, 1, 0], { first: 0, last: 2 }, 1)).toEqual([0, 1, 1])
  })

  it('skips blocks that are not list items', () => {
    expect(shiftDepths([0, null, 0, 0], { first: 1, last: 3 }, 1)).toEqual([0, null, 0, 1])
  })
})

const views: EditorView[] = []
afterEach(() => views.splice(0).forEach((view) => view.destroy()))

const item = (id: string, text: string, indent = 0, list = 'bullet') => listItem.create({ id, list, indent }, text ? [schema.text(text)] : [])
function editor(blocks: ReturnType<typeof item>[], at: number, offset = 0) {
  const doc = schema.node('doc', null, blocks)
  const view = new EditorView(document.createElement('div'), { state: EditorState.create({ doc, plugins: editorPlugins() }) })
  views.push(view)
  let pos = 1
  for (let i = 0; i < at; i++) pos += doc.child(i).nodeSize
  view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, pos + offset)))
  return view
}
const indents = (view: EditorView) => view.state.doc.children.map((node) => node.attrs.indent)
const press = (view: EditorView, key: string, init: Partial<KeyboardEventInit> = {}) =>
  view.someProp('handleKeyDown', (handle) => handle(view, new KeyboardEvent('keydown', { key, ...init })))

describe('list indent in the editor', () => {
  it('Tab nests an item under the one above and keeps its id and text', () => {
    const view = editor([item('a', 'one'), item('b', 'two')], 1, 1)
    expect(press(view, 'Tab')).toBe(true)
    expect(indents(view)).toEqual([0, 1])
    expect(view.state.doc.child(1).attrs.id).toBe('b')
  })

  it('Shift-Tab brings it back, and Tab on a first item still keeps focus in the editor', () => {
    const view = editor([item('a', 'one', 0), item('b', 'two', 1)], 1)
    press(view, 'Tab', { shiftKey: true })
    expect(indents(view)).toEqual([0, 0])
    const first = editor([item('a', 'one')], 0)
    expect(press(first, 'Tab')).toBe(true)
    expect(indents(first)).toEqual([0])
  })

  it('Tab outside a list is left to the browser', () => {
    const doc = schema.node('doc', null, [paragraph.create({ id: 'p' }, schema.text('x'))])
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, 1) })
    expect(shiftListIndent(1)(state)).toBe(false)
  })

  it('Enter continues at the same depth; on an empty nested item it outdents before ending the list', () => {
    const view = editor([item('a', 'one'), item('b', 'two', 1)], 1, 3)
    press(view, 'Enter')
    expect(indents(view)).toEqual([0, 1, 1])
    press(view, 'Enter')
    expect(indents(view)).toEqual([0, 1, 0])
    press(view, 'Enter')
    expect(view.state.doc.child(2).type).toBe(paragraph)
  })

  it('Backspace at the start of a nested item outdents it', () => {
    const view = editor([item('a', 'one'), item('b', 'two', 1)], 1, 0)
    press(view, 'Backspace')
    expect(indents(view)).toEqual([0, 0])
    expect(view.state.doc.child(1).type).toBe(listItem)
  })
})
