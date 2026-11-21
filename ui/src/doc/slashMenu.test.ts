import { EditorState } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { createActor } from 'xstate'
import { afterEach, describe, expect, it } from 'vitest'
import { schema } from './schema'
import { slashMenuMachine, slashMenuPlugin } from './slashMenu'

let view: EditorView | undefined
afterEach(() => {
  view?.destroy()
  view = undefined
  document.body.replaceChildren()
})

describe('document slash menu', () => {
  it('opens on slash in an empty paragraph, filters by name, and inserts on Enter', () => {
    const root = document.createElement('div')
    document.body.append(root)
    const doc = schema.node('doc', null, [schema.nodes.paragraph.create({ id: 'p' })])
    const editor = view = new EditorView(root, { state: EditorState.create({ doc, plugins: [slashMenuPlugin()] }) })
    const type = (text: string) => {
      const from = editor.state.selection.from
      editor.someProp('handleTextInput', (handler) => handler(editor, from, from, text, () => editor.state.tr))
      editor.dispatch(editor.state.tr.insertText(text, from))
    }

    type('/')
    expect(root.querySelector('.pm-slash-menu')).not.toBeNull()
    for (const letter of 'open') type(letter)
    expect([...root.querySelectorAll('.pm-slash-menu__item')].map((button) => button.textContent)).toEqual(['Open question'])
    editor.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(editor.state.doc.firstChild?.type.name).toBe('question')
    expect(editor.state.doc.firstChild?.textContent).toBe('')
    expect(root.querySelector('.pm-slash-menu')).toBeNull()
  })

  it('keeps the slash text when Escape closes only the menu', () => {
    const root = document.createElement('div')
    document.body.append(root)
    const doc = schema.node('doc', null, [schema.nodes.paragraph.create({ id: 'p' })])
    const editor = view = new EditorView(root, { state: EditorState.create({ doc, plugins: [slashMenuPlugin()] }) })
    const from = editor.state.selection.from
    editor.someProp('handleTextInput', (handler) => handler(editor, from, from, '/', () => editor.state.tr))
    editor.dispatch(editor.state.tr.insertText('/', from))
    editor.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(root.querySelector('.pm-slash-menu')).toBeNull()
    expect(editor.state.doc.textContent).toBe('/')
  })

  it('models open, query, navigation, and close as explicit machine states', () => {
    const actor = createActor(slashMenuMachine).start()
    actor.send({ type: 'OPEN', from: 1 })
    actor.send({ type: 'QUERY', query: 'decision' })
    actor.send({ type: 'MOVE', amount: 1 })
    expect(actor.getSnapshot().matches('open')).toBe(true)
    expect(actor.getSnapshot().context).toMatchObject({ from: 1, query: 'decision', index: 0 })
    actor.send({ type: 'CLOSE' })
    expect(actor.getSnapshot().matches('closed')).toBe(true)
    actor.stop()
  })
})
