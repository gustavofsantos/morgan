// ProseMirror schema for a doc body. Every top-level node is one block of the block map and carries its
// block id in `id` (null until the binding assigns one). Blocks are flat: no nesting, no inline marks yet.
import { Schema, type Attrs, type NodeSpec } from 'prosemirror-model'

export const LIST_KINDS = ['bullet', 'ordered', 'check'] as const
export type ListKind = (typeof LIST_KINDS)[number]
export const isListKind = (value: unknown): value is ListKind => (LIST_KINDS as readonly unknown[]).includes(value)

const id = { default: null }

const heading: NodeSpec = {
  group: 'block',
  content: 'text*',
  defining: true,
  attrs: { id, level: { default: 1 } },
  parseDOM: [1, 2, 3].map((level) => ({ tag: `h${level}`, getAttrs: (): Attrs => ({ level }) })),
  toDOM: (node) => [`h${node.attrs.level}`, 0],
}

export const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'text*', attrs: { id }, parseDOM: [{ tag: 'p' }], toDOM: () => ['p', 0] },
    heading,
    list_item: {
      group: 'block',
      content: 'text*',
      defining: true,
      attrs: { id, list: { default: 'bullet' }, checked: { default: false } },
      parseDOM: [{ tag: 'div.pm-li', contentElement: '.pm-li__text', getAttrs: (dom): Attrs => ({ list: isListKind(dom.dataset.list) ? dom.dataset.list : 'bullet', checked: dom.dataset.checked === 'true' }) }],
      toDOM: (node) => [
        'div',
        { class: 'pm-li', 'data-list': node.attrs.list, 'data-checked': String(node.attrs.checked) },
        ['span', { class: 'pm-li__mark', contenteditable: 'false' }],
        ['div', { class: 'pm-li__text' }, 0],
      ],
    },
    code: { group: 'block', content: 'text*', code: true, defining: true, attrs: { id }, parseDOM: [{ tag: 'pre', preserveWhitespace: 'full' }], toDOM: () => ['pre', ['code', 0]] },
    quote: { group: 'block', content: 'text*', defining: true, attrs: { id }, parseDOM: [{ tag: 'blockquote' }], toDOM: () => ['blockquote', 0] },
    // Tables are kept and ordered but not editable yet (see #41); this is a placeholder for the block.
    table: { group: 'block', atom: true, selectable: true, attrs: { id }, toDOM: () => ['div', { class: 'pm-table', contenteditable: 'false' }, 'Table'] },
    text: {},
  },
})
