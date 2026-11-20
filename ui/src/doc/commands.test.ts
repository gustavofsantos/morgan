import { EditorState, TextSelection, type Command } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { afterEach, describe, expect, it } from 'vitest'
import { backspaceToParagraph, editorPlugins, exitEmptyBlock, setBlock, splitBlock } from './commands'
import { schema } from './schema'

const { paragraph, heading, list_item: listItem, quote, code, table } = schema.nodes
const views: EditorView[] = []
afterEach(() => views.splice(0).forEach((view) => view.destroy()))

/** An editor over the given blocks with the cursor `offset` characters into block `at`. */
function editor(blocks: ReturnType<typeof paragraph.create>[], at = 0, offset = 0) {
  const doc = schema.node('doc', null, blocks)
  const view = new EditorView(document.createElement('div'), { state: EditorState.create({ doc, plugins: editorPlugins() }) })
  views.push(view)
  let pos = 1
  for (let i = 0; i < at; i++) pos += doc.child(i).nodeSize
  view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, pos + offset)))
  return view
}

const run = (view: EditorView, command: Command) => command(view.state, view.dispatch, view)
const summary = (view: EditorView) => view.state.doc.children.map((node) => [node.type.name, node.attrs.id, node.textContent])
const typeText = (view: EditorView, text: string) => {
  const { from, to } = view.state.selection
  if (!view.someProp('handleTextInput', (handle) => handle(view, from, to, text, () => view.state.tr.insertText(text, from, to)))) view.dispatch(view.state.tr.insertText(text, from, to))
}
const p = (id: string, text = '') => paragraph.create({ id }, text ? [schema.text(text)] : [])

describe('block commands keep the block id', () => {
  it('turns a paragraph into a heading and back', () => {
    const view = editor([p('a', 'hi')])
    run(view, setBlock(heading, { level: 2 }))
    expect(view.state.doc.child(0).attrs).toMatchObject({ id: 'a', level: 2 })
    run(view, setBlock(paragraph))
    expect(summary(view)).toEqual([['paragraph', 'a', 'hi']])
  })

  it('does nothing when the cursor is not in a text block', () => {
    const view = editor([p('a', 'x')])
    expect(run(view, setBlock(quote))).toBe(true)
    const noBlock = EditorState.create({ doc: schema.node('doc', null, [p('a')]) })
    expect(setBlock(heading)(noBlock.apply(noBlock.tr.setSelection(TextSelection.atStart(noBlock.doc))), undefined)).toBe(true)
  })

  it('Backspace at the start of a heading makes it a paragraph; elsewhere it does nothing', () => {
    const view = editor([heading.create({ id: 'h', level: 1 }, schema.text('Title'))], 0, 0)
    expect(run(view, backspaceToParagraph)).toBe(true)
    expect(summary(view)).toEqual([['paragraph', 'h', 'Title']])
    expect(run(view, backspaceToParagraph)).toBe(false)
    const middle = editor([heading.create({ id: 'h', level: 1 }, schema.text('Title'))], 0, 2)
    expect(run(middle, backspaceToParagraph)).toBe(false)
  })

  it('Enter on an empty list item ends the list; on a filled one it continues it unchecked', () => {
    const empty = editor([listItem.create({ id: 'l', list: 'bullet' })])
    expect(run(empty, exitEmptyBlock)).toBe(true)
    expect(summary(empty)).toEqual([['paragraph', 'l', '']])
    expect(run(empty, exitEmptyBlock)).toBe(false)

    const filled = editor([listItem.create({ id: 'l', list: 'check', checked: true }, schema.text('done'))], 0, 4)
    expect(run(filled, splitBlock)).toBe(true)
    expect(filled.state.doc.child(1).attrs).toMatchObject({ list: 'check', checked: false })
  })

  it('Enter at the end of a heading or quote continues with a paragraph; in the middle it keeps the type', () => {
    const atEnd = editor([heading.create({ id: 'h', level: 2 }, schema.text('Title'))], 0, 5)
    run(atEnd, splitBlock)
    expect(atEnd.state.doc.children.map((node) => node.type.name)).toEqual(['heading', 'paragraph'])
    const quoted = editor([quote.create({ id: 'q' }, schema.text('said'))], 0, 4)
    run(quoted, splitBlock)
    expect(quoted.state.doc.child(1).type.name).toBe('paragraph')
    const middle = editor([heading.create({ id: 'h', level: 2 }, schema.text('Title'))], 0, 2)
    run(middle, splitBlock)
    expect(middle.state.doc.children.map((node) => node.type.name)).toEqual(['heading', 'heading'])
  })
})

describe('markdown-style input rules', () => {
  it.each([
    ['## ', 'heading', { level: 2 }],
    ['# ', 'heading', { level: 1 }],
    ['- ', 'list_item', { list: 'bullet' }],
    ['* ', 'list_item', { list: 'bullet' }],
    ['1. ', 'list_item', { list: 'ordered' }],
    ['[] ', 'list_item', { list: 'check', checked: false }],
    ['> ', 'quote', {}],
  ])('"%s" at the start of a paragraph makes a %s and keeps the id', (trigger, type, attrs) => {
    const view = editor([p('a')])
    for (const char of trigger) typeText(view, char)
    const node = view.state.doc.child(0)
    expect(node.type.name).toBe(type)
    expect(node.attrs).toMatchObject({ id: 'a', ...attrs })
    expect(node.textContent).toBe('')
  })

  it('``` makes a code block', () => {
    const view = editor([p('a')])
    for (const char of '```') typeText(view, char)
    expect(view.state.doc.child(0).type).toBe(code)
    expect(view.state.doc.child(0).attrs.id).toBe('a')
  })

  it('does not trigger in the middle of a line or in another kind of block', () => {
    const middle = editor([p('a', 'x')], 0, 1)
    for (const char of '# ') typeText(middle, char)
    expect(middle.state.doc.child(0).type).toBe(paragraph)
    const inQuote = editor([quote.create({ id: 'q' })])
    for (const char of '# ') typeText(inQuote, char)
    expect(inQuote.state.doc.child(0).type).toBe(quote)
  })
})

describe('checklist boxes', () => {
  const click = (view: EditorView) => {
    const mark = view.dom.querySelector('.pm-li__mark') as HTMLElement
    mark.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
  }

  it('toggles when the box is clicked', () => {
    const view = editor([listItem.create({ id: 'l', list: 'check' }, schema.text('task'))])
    click(view)
    expect(view.state.doc.child(0).attrs.checked).toBe(true)
    click(view)
    expect(view.state.doc.child(0).attrs.checked).toBe(false)
  })

  it('leaves the marker of a bullet alone', () => {
    const view = editor([listItem.create({ id: 'l', list: 'bullet' }, schema.text('task'))])
    click(view)
    expect(view.state.doc.child(0).attrs.checked).toBe(false)
  })
})

describe('tables stay in place', () => {
  it('renders the placeholder as a non-editable block', () => {
    const view = editor([p('a', 'x'), table.create({ id: 't' })])
    expect(view.dom.querySelector('.pm-table')?.getAttribute('contenteditable')).toBe('false')
  })
})
