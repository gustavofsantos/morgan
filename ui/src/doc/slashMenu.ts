import { createActor, setup, assign, type ActorRefFrom } from 'xstate'
import { Decoration, DecorationSet } from 'prosemirror-view'
import type { EditorView } from 'prosemirror-view'
import { Plugin, PluginKey, type EditorState } from 'prosemirror-state'
import { schema } from './schema'

const entries = [
  { group: 'Basic', label: 'Text', glyph: 'T', type: 'paragraph' },
  { group: 'Basic', label: 'Heading', glyph: 'H', hint: '#', type: 'heading' },
  { group: 'Basic', label: 'Bulleted list', glyph: '•', hint: '-', type: 'list_item', attrs: { list: 'bullet', checked: false } },
  { group: 'Basic', label: 'Checklist', glyph: '☐', hint: '[]', type: 'list_item', attrs: { list: 'check', checked: false } },
  { group: 'Basic', label: 'Quote', glyph: '“', hint: '>', type: 'quote' },
  { group: 'Basic', label: 'Code', glyph: '</>', hint: '```', type: 'code' },
  { group: 'Basic', label: 'Table', glyph: '▦', type: 'table' },
  { group: 'Custom', label: 'Callout', glyph: '!', type: 'callout' },
  { group: 'Custom', label: 'Open question', glyph: '?', type: 'question' },
  { group: 'Custom', label: 'Decision', glyph: '✓', type: 'decision', attrs: { status: 'proposed' } },
  { group: 'Custom', label: 'Agent note', glyph: '@', type: 'agent_note', attrs: { author: 'You' } },
] as const

type Context = { from: number; query: string; index: number }
type Events =
  | { type: 'OPEN'; from: number }
  | { type: 'QUERY'; query: string }
  | { type: 'MOVE'; amount: number }
  | { type: 'CLOSE' }

export const slashMenuMachine = setup({
  types: { context: {} as Context, events: {} as Events },
}).createMachine({
  id: 'docSlashMenu',
  initial: 'closed',
  context: { from: 0, query: '', index: 0 },
  states: {
    closed: { on: { OPEN: { target: 'open', actions: assign(({ event }) => ({ from: event.from, query: '', index: 0 })) } } },
    open: {
      on: {
        QUERY: { actions: assign(({ event }) => ({ query: event.query, index: 0 })) },
        MOVE: { actions: assign(({ context, event }) => ({ index: nextIndex(context.query, context.index, event.amount) })) },
        CLOSE: { target: 'closed', actions: assign({ query: '', index: 0 }) },
      },
    },
  },
})

const matching = (query: string) => entries.filter((entry) => entry.label.toLowerCase().includes(query.trim().toLowerCase()))
const nextIndex = (query: string, index: number, amount: number) => {
  const count = matching(query).length
  return count ? (index + amount + count) % count : 0
}

const key = new PluginKey('morgan-doc-slash-menu')
type SlashActor = ActorRefFrom<typeof slashMenuMachine>
const widgetCleanup = new WeakMap<Node, () => void>()
const menuHeight = 300
const menuGap = 4

function currentMenu(actor: SlashActor) {
  const snapshot = actor.getSnapshot()
  return snapshot.matches('open') ? snapshot.context : null
}

function menuDom(view: EditorView, actor: SlashActor) {
  const widget = document.createElement('span')
  widget.className = 'pm-slash-widget'
  const menu = document.createElement('div')
  menu.className = 'pm-slash-menu'
  menu.setAttribute('role', 'listbox')
  menu.setAttribute('aria-label', 'Insert block')
  const context = currentMenu(actor)
  if (context) {
    const coords = view.coordsAtPos(Math.min(context.from + context.query.length + 1, view.state.doc.content.size))
    const scroller = view.dom.closest<HTMLElement>('[data-doc-scroll]') ?? view.dom.closest<HTMLElement>('.doc-editor')
    const bounds = scroller?.getBoundingClientRect()
    const scale = bounds?.height && scroller?.offsetHeight ? bounds.height / scroller.offsetHeight : 1
    const below = (Math.min(bounds?.bottom ?? window.innerHeight, window.innerHeight) - coords.bottom) / scale - menuGap
    const above = (coords.top - Math.max(bounds?.top ?? 0, 0)) / scale - menuGap
    const placeAbove = below < menuHeight && above > below
    menu.dataset.placement = placeAbove ? 'above' : 'below'
    const available = placeAbove ? above : below
    menu.style.maxHeight = `${Math.min(menuHeight, Math.max(0, available))}px`
  }
  const render = () => {
    const context = currentMenu(actor)
    if (!context) return
    menu.replaceChildren()
    const options = matching(context.query)
    for (const group of ['Basic', 'Custom'] as const) {
      const groupEntries = options.filter((entry) => entry.group === group)
      if (!groupEntries.length) continue
      const heading = document.createElement('div')
      heading.className = 'pm-slash-menu__group'
      heading.textContent = group
      menu.append(heading)
      groupEntries.forEach((entry) => {
        const index = options.indexOf(entry)
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'pm-slash-menu__item'
        button.setAttribute('role', 'option')
        button.setAttribute('aria-selected', String(context.index === index))
        button.setAttribute('aria-label', entry.label)
        button.dataset.glyph = entry.glyph
        if ('hint' in entry) button.dataset.hint = entry.hint
        button.textContent = entry.label
        button.addEventListener('mousedown', (event) => {
          event.preventDefault()
          insertEntry(view, actor, entry)
        })
        menu.append(button)
      })
    }
    if (!options.length) {
      const empty = document.createElement('div')
      empty.className = 'pm-slash-menu__empty'
      empty.textContent = 'No blocks found'
      menu.append(empty)
    }
  }
  render()
  widget.append(menu)
  const subscription = actor.subscribe(render)
  widgetCleanup.set(widget, () => subscription.unsubscribe())
  return widget
}

function insertEntry(view: EditorView, actor: SlashActor, entry: (typeof entries)[number]) {
  const context = currentMenu(actor)
  if (!context) return
  const $from = view.state.doc.resolve(context.from)
  if (!$from.parent.isTextblock) return
  const blockPos = $from.before()
  const end = Math.min(view.state.selection.from, context.from + context.query.length + 1)
  const attrs = { id: $from.parent.attrs.id, ...('attrs' in entry ? entry.attrs : {}) }
  const type = schema.nodes[entry.type]
  actor.send({ type: 'CLOSE' })
  view.dispatch(view.state.tr.delete(context.from, end).setNodeMarkup(blockPos, type, attrs).scrollIntoView())
}

function syncQuery(state: EditorState, actor: ReturnType<typeof createActor<typeof slashMenuMachine>>) {
  const context = currentMenu(actor)
  if (!context) return
  const { selection } = state
  if (!selection.empty) {
    actor.send({ type: 'CLOSE' })
    return
  }
  const $from = selection.$from
  if (!$from.parent.isTextblock || $from.parent.type !== schema.nodes.paragraph) {
    actor.send({ type: 'CLOSE' })
    return
  }
  const blockStart = $from.before()
  const slashOffset = context.from - blockStart - 1
  if (slashOffset < 0 || $from.parent.textContent[slashOffset] !== '/') {
    actor.send({ type: 'CLOSE' })
    return
  }
  const query = $from.parent.textContent.slice(slashOffset + 1, $from.parentOffset)
  if (query.includes('\n')) actor.send({ type: 'CLOSE' })
  else if (query !== context.query) actor.send({ type: 'QUERY', query })
}

export function slashMenuPlugin(): Plugin {
  const actor = createActor(slashMenuMachine).start()
  let view: EditorView | undefined
  const refresh = () => view?.dispatch(view.state.tr.setMeta(key, 'refresh'))
  return new Plugin({
    key,
    state: {
      init: () => DecorationSet.empty,
      apply: (tr, _decorations, _old, state) => {
        if (tr.docChanged || tr.selectionSet) syncQuery(state, actor)
        const context = currentMenu(actor)
        if (!context || !view) return DecorationSet.empty
        return DecorationSet.create(state.doc, [Decoration.widget(context.from + context.query.length + 1, (editor) => menuDom(editor, actor), { side: 1, key: 'slash-menu', destroy: (node) => widgetCleanup.get(node)?.() })])
      },
    },
    props: {
      decorations: (state) => key.getState(state) as DecorationSet,
      handleTextInput: (editor, from, _to, text) => {
        if (text === '/' && editor.state.selection.empty) {
          const $from = editor.state.doc.resolve(from)
          if ($from.parent.type === schema.nodes.paragraph && $from.parent.content.size === 0) {
            actor.send({ type: 'OPEN', from })
            return false
          }
        }
        return false
      },
      handleKeyDown: (_editor, event) => {
        if (!currentMenu(actor)) return false
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          actor.send({ type: 'MOVE', amount: event.key === 'ArrowDown' ? 1 : -1 })
          refresh()
          return true
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          const context = currentMenu(actor)
          if (!context || !view) return true
          const entry = matching(context.query)[context.index]
          if (entry) insertEntry(view, actor, entry)
          return true
        }
        if (event.key === 'Escape') {
          actor.send({ type: 'CLOSE' })
          refresh()
          return true
        }
        return false
      },
    },
    view: (editor) => {
      view = editor
      return { destroy: () => { actor.stop(); view = undefined } }
    },
  })
}

export const slashMenuEntries = entries
