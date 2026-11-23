// The ProseMirror schema of board text being edited (#157), and the conversion between a ProseMirror doc
// and the record's `blocks`. It follows the doc editor's schema (ui/src/doc/schema.ts: paragraphs, list
// items with a `list` kind, bold, italic, inline code, links) plus strikethrough and colour, as spike
// #139 recommends; it keeps no block ids (board text has no Automerge binding). The DOM it renders is
// styled (board.css, `.board-text`) to put every glyph where the canvas layout does.
import { Schema, type Mark as PMMark, type Node as PMNode } from 'prosemirror-model'
import { safeLinkHref } from '../../doc/schema'
import { PALETTE, type PaletteName } from '../shapePalette'
import { blocksOf, type BlockType, type Mark, type Run, type TextBlock } from './blocks'

const LISTS = ['bullet', 'ordered', 'check'] as const
type List = (typeof LISTS)[number]

export const textSchema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'text*', parseDOM: [{ tag: 'p' }], toDOM: () => ['p', 0] },
    list_item: {
      group: 'block',
      content: 'text*',
      defining: true,
      attrs: { list: { default: 'bullet' }, checked: { default: false } },
      parseDOM: [{ tag: 'div.board-text__li', contentElement: '.board-text__body', getAttrs: (dom) => ({ list: LISTS.includes(dom.dataset.list as List) ? dom.dataset.list : 'bullet', checked: dom.dataset.checked === 'true' }) }],
      toDOM: (node) => [
        'div',
        { class: 'board-text__li', 'data-list': node.attrs.list, 'data-checked': String(node.attrs.checked) },
        ['span', { class: 'board-text__mark', contenteditable: 'false' }],
        ['div', { class: 'board-text__body' }, 0],
      ],
    },
    text: {},
  },
  marks: {
    bold: { parseDOM: [{ tag: 'strong' }, { tag: 'b' }], toDOM: () => ['strong', 0] },
    italic: { parseDOM: [{ tag: 'em' }, { tag: 'i' }], toDOM: () => ['em', 0] },
    strike: { parseDOM: [{ tag: 's' }, { tag: 'del' }], toDOM: () => ['s', 0] },
    code: { code: true, parseDOM: [{ tag: 'code' }], toDOM: () => ['code', 0] },
    link: {
      attrs: { href: {} },
      inclusive: false,
      parseDOM: [{ tag: 'a[href]', getAttrs: (dom) => (safeLinkHref(dom.getAttribute('href')) ? { href: dom.getAttribute('href') } : false) }],
      toDOM: (mark) => ['a', { href: mark.attrs.href as string, rel: 'noopener noreferrer' }, 0],
    },
    color: {
      attrs: { name: {} },
      parseDOM: [{ tag: 'span[data-color]', getAttrs: (dom) => (PALETTE.includes(dom.dataset.color as PaletteName) ? { name: dom.dataset.color } : false) }],
      toDOM: (mark) => ['span', { 'data-color': mark.attrs.name as string, style: `color: var(--shape-${mark.attrs.name as string}-stroke)` }, 0],
    },
  },
})

const { paragraph, list_item: listItem } = textSchema.nodes

function pmMark(mark: Mark): PMMark {
  if (typeof mark === 'string') return textSchema.marks[mark].create()
  return 'link' in mark ? textSchema.marks.link.create({ href: mark.link }) : textSchema.marks.color.create({ name: mark.color })
}

function blockNode(block: TextBlock): PMNode {
  const content = block.runs.filter((run) => run.text !== '').map((run) => textSchema.text(run.text, (run.marks ?? []).map(pmMark)))
  if (block.type === 'paragraph') return paragraph.create(null, content)
  return listItem.create({ list: block.type, checked: block.checked === true }, content)
}

/** The ProseMirror doc of a text item's blocks. */
export const docOf = (blocks: readonly TextBlock[]): PMNode => textSchema.nodes.doc.create(null, blocks.map(blockNode))

function markOf(mark: PMMark): Mark | undefined {
  switch (mark.type.name) {
    case 'link':
      return { link: mark.attrs.href as string }
    case 'color':
      return { color: mark.attrs.name as PaletteName }
    case 'bold':
    case 'italic':
    case 'strike':
    case 'code':
      return mark.type.name
    default:
      return undefined
  }
}

function runsOf(node: PMNode): Run[] {
  const runs: Run[] = []
  node.forEach((child) => {
    const marks = child.marks.flatMap((mark) => markOf(mark) ?? [])
    runs.push(marks.length > 0 ? { text: child.text ?? '', marks } : { text: child.text ?? '' })
  })
  return runs
}

/** The record's blocks for a ProseMirror doc. */
export function blocksOfDoc(doc: PMNode): TextBlock[] {
  const blocks: TextBlock[] = []
  doc.forEach((node) => {
    const runs = runsOf(node)
    if (node.type !== listItem) {
      blocks.push({ type: 'paragraph', runs })
      return
    }
    const type = node.attrs.list as BlockType
    blocks.push(type === 'check' ? { type, checked: node.attrs.checked === true, runs } : { type, runs })
  })
  return blocksOf(blocks)
}
