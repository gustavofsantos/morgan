/**
 * Small changes to the Markdown tree before it is drawn, so a note reads as it always did:
 * every line stays its own line, blank lines keep their room, HTML shows as written and a
 * morgan:// address becomes a link.
 */

/** The few fields of an mdast node these steps read. */
export interface MdNode {
  type: string
  value?: string
  url?: string
  children?: MdNode[]
  position?: { start: { line: number }; end: { line: number } }
}

const ADDRESS = /morgan:\/\/[a-z]+\/[\w-]+/g

/** Splits a text node around morgan:// addresses, each one a link. */
function linkAddresses(node: MdNode): MdNode[] {
  const text = node.value ?? ''
  const out: MdNode[] = []
  let last = 0
  for (const match of text.matchAll(ADDRESS)) {
    if (match.index > last) out.push({ type: 'text', value: text.slice(last, match.index) })
    out.push({ type: 'link', url: match[0], children: [{ type: 'text', value: match[0] }] })
    last = match.index + match[0].length
  }
  if (out.length === 0) return [node]
  if (last < text.length) out.push({ type: 'text', value: text.slice(last) })
  return out
}

/** A line break inside a list item or a quote stays a line break. */
function breaks(node: MdNode): MdNode[] {
  const [first, ...rest] = (node.value ?? '').split('\n')
  return [{ type: 'text', value: first }, ...rest.flatMap((piece) => [{ type: 'break' }, { type: 'text', value: piece }])]
}

/** One node as it is drawn: HTML as plain text, addresses as links, and the same inside. */
function rewrite(node: MdNode, inLink: boolean): MdNode[] {
  if (node.type === 'html') return breaks({ type: 'text', value: node.value })
  if (node.type === 'text') return (inLink ? [node] : linkAddresses(node)).flatMap((piece) => (piece.type === 'text' ? breaks(piece) : [piece]))
  if (node.children == null) return [node]
  const link = inLink || node.type === 'link'
  return [{ ...node, children: node.children.flatMap((child) => rewrite(child, link)) }]
}

/** A paragraph of several lines becomes one paragraph per line, as notes were always drawn. */
function splitLines(paragraph: MdNode): MdNode[] {
  const lines: MdNode[][] = [[]]
  for (const child of paragraph.children ?? []) {
    if (child.type !== 'text' || !(child.value ?? '').includes('\n')) {
      lines[lines.length - 1].push(child)
      continue
    }
    const [first, ...rest] = (child.value ?? '').split('\n')
    if (first !== '') lines[lines.length - 1].push({ type: 'text', value: first })
    for (const piece of rest) lines.push(piece === '' ? [] : [{ type: 'text', value: piece }])
  }
  return lines.map((children) => ({ type: 'paragraph', children }))
}

/** An empty paragraph for each blank line between two blocks, as notes were always drawn. */
function gap(before: MdNode | undefined, after: MdNode): MdNode[] {
  if (before?.position == null || after.position == null) return []
  const blank = after.position.start.line - before.position.end.line - 1
  return Array.from({ length: Math.max(0, blank) }, () => ({ type: 'paragraph', children: [] }))
}

/** The root's blocks with lines split and blank lines kept. */
function blocks(root: MdNode): MdNode[] {
  const children = root.children ?? []
  return children.flatMap((child, index) => {
    const kept = child.type === 'paragraph' ? splitLines(child) : [child]
    return [...gap(children[index - 1], child), ...kept]
  })
}

/** The remark plugin: changes the tree in place. */
export function remarkNote() {
  return (tree: MdNode) => {
    tree.children = blocks(tree).flatMap((child) => rewrite(child, false))
  }
}
