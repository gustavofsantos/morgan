// ProseMirror schema for a doc body. Every top-level node is one block of the block map and carries its
// block id in `id` (null until the binding assigns one). Blocks are flat and support Automerge inline marks.
import { Schema, type Attrs, type NodeSpec } from 'prosemirror-model'

export const LIST_KINDS = ['bullet', 'ordered', 'check'] as const
export type ListKind = (typeof LIST_KINDS)[number]
/** Nesting depth of a list item (flat blocks, so depth is an attr): 0 is the top level. */
export const MAX_INDENT = 5
export const readIndent = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? Math.min(MAX_INDENT, Math.max(0, Math.round(value))) : 0)
/** What a list item stores in its block's attrs: `checked` only on a checklist, `indent` only when nested. */
export const listItemAttrs = (attrs: Attrs): Record<string, string | number | boolean> => ({
  list: attrs.list as string,
  ...(attrs.list === 'check' ? { checked: attrs.checked as boolean } : {}),
  ...(Number(attrs.indent) > 0 ? { indent: attrs.indent as number } : {}),
})
export const isListKind = (value: unknown): value is ListKind => (LIST_KINDS as readonly unknown[]).includes(value)

const id = { default: null }
const blockDOMAttrs = (node: { attrs: Attrs }) => ({ 'data-block-id': node.attrs.id as string | null })
export const safeLinkHref = (href: unknown): href is string => {
  if (typeof href !== 'string' || /\s/.test(href)) return false
  try {
    const parsed = new URL(href)
    if (parsed.protocol === 'mailto:') return parsed.pathname.length > 0
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname.length > 0
  } catch {
    return false
  }
}

const heading: NodeSpec = {
  group: 'block',
  content: 'text*',
  defining: true,
  attrs: { id, level: { default: 1 } },
  parseDOM: [1, 2, 3].map((level) => ({ tag: `h${level}`, getAttrs: (): Attrs => ({ level }) })),
  toDOM: (node) => [`h${node.attrs.level}`, blockDOMAttrs(node), 0],
}

const callout: NodeSpec = {
  group: 'block', content: 'text*', defining: true, attrs: { id },
  toDOM: (node) => ['div', { ...blockDOMAttrs(node), class: 'pm-callout' }, ['div', { class: 'pm-callout__text' }, 0]],
}
const question: NodeSpec = {
  group: 'block', content: 'text*', defining: true, attrs: { id },
  toDOM: (node) => ['div', { ...blockDOMAttrs(node), class: 'pm-question' }, ['span', { class: 'pm-question__label', contenteditable: 'false' }, 'Open question'], ['div', { class: 'pm-question__text' }, 0]],
}
const decision: NodeSpec = {
  group: 'block', content: 'text*', defining: true, attrs: { id, status: { default: 'proposed' } },
  toDOM: (node) => ['div', { ...blockDOMAttrs(node), class: 'pm-decision', 'data-status': node.attrs.status }, ['button', { class: 'pm-decision__status', type: 'button', contenteditable: 'false', 'data-decision-status': '' }, node.attrs.status === 'accepted' ? 'Accepted' : 'Proposed'], ['div', { class: 'pm-decision__text' }, 0]],
}
const agentNote: NodeSpec = {
  group: 'block', content: 'text*', defining: true, attrs: { id, author: { default: 'You' } },
  toDOM: (node) => ['div', { ...blockDOMAttrs(node), class: 'pm-agent-note' }, ['div', { class: 'pm-agent-note__header', contenteditable: 'false' }, ['span', { class: 'pm-agent-note__orb', 'aria-hidden': 'true' }], ['span', { class: 'pm-agent-note__author' }, node.attrs.author], ['span', { class: 'pm-agent-note__tag' }, 'agent']], ['div', { class: 'pm-agent-note__text' }, 0]],
}

export const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'text*', attrs: { id, rawType: { default: null }, rawAttrs: { default: null } }, parseDOM: [{ tag: 'p' }], toDOM: (node) => ['p', blockDOMAttrs(node), 0] },
    heading,
    list_item: {
      group: 'block',
      content: 'text*',
      defining: true,
      attrs: { id, list: { default: 'bullet' }, checked: { default: false }, indent: { default: 0 } },
      parseDOM: [{ tag: 'div.pm-li', contentElement: '.pm-li__text', getAttrs: (dom): Attrs => ({ list: isListKind(dom.dataset.list) ? dom.dataset.list : 'bullet', checked: dom.dataset.checked === 'true', indent: readIndent(Number(dom.dataset.indent)) }) }],
      toDOM: (node) => [
        'div',
        { class: 'pm-li', 'data-block-id': node.attrs.id, 'data-list': node.attrs.list, 'data-checked': String(node.attrs.checked), 'data-indent': String(node.attrs.indent), style: `--indent: ${node.attrs.indent}` },
        ['span', { class: 'pm-li__mark', contenteditable: 'false' }],
        ['div', { class: 'pm-li__text' }, 0],
      ],
    },
    code: { group: 'block', content: 'text*', code: true, defining: true, attrs: { id }, parseDOM: [{ tag: 'pre', preserveWhitespace: 'full' }], toDOM: (node) => ['pre', blockDOMAttrs(node), ['code', 0]] },
    quote: { group: 'block', content: 'text*', defining: true, attrs: { id }, parseDOM: [{ tag: 'blockquote' }], toDOM: (node) => ['blockquote', blockDOMAttrs(node), 0] },
    callout,
    question,
    decision,
    agent_note: agentNote,
    // The table node stays atomic while TableNodeView owns its editable grid.
    table: { group: 'block', atom: true, selectable: true, attrs: { id }, toDOM: (node) => ['div', { ...blockDOMAttrs(node), class: 'pm-table', contenteditable: 'false' }, 'Table'] },
    text: {},
  },
  marks: {
    bold: { parseDOM: [{ tag: 'strong' }, { tag: 'b' }], toDOM: () => ['strong', 0] },
    italic: { parseDOM: [{ tag: 'em' }, { tag: 'i' }], toDOM: () => ['em', 0] },
    inline_code: { code: true, parseDOM: [{ tag: 'code' }], toDOM: () => ['code', 0] },
    link: {
      attrs: { href: {} },
      inclusive: false,
      parseDOM: [{ tag: 'a[href]', getAttrs: (dom) => {
        const href = dom.getAttribute('href')
        return safeLinkHref(href) ? { href } : false
      } }],
      toDOM: (mark) => safeLinkHref(mark.attrs.href)
        ? ['a', { href: mark.attrs.href, rel: 'noopener noreferrer' }, 0]
        : ['span', { class: 'pm-link--invalid' }, 0],
    },
  },
})
