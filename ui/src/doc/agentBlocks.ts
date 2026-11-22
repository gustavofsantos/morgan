// The blocks an agent is writing to, drawn in the editor: the block gets a `warn-border` outline and a
// label with the writer's name ("Ledger retry editing"). A view decoration only: it never enters the
// document. The person keeps typing; nothing here blocks an edit.
import type { Node as PMNode } from 'prosemirror-model'
import { Decoration } from 'prosemirror-view'
import type { ActiveWriter } from '../session/changesCore'

/** The writers behind each block id, names in a stable order. */
export function writersByBlock(writers: readonly ActiveWriter[]): Map<string, string[]> {
  const byBlock = new Map<string, string[]>()
  for (const writer of writers) {
    const names = byBlock.get(writer.target_id) ?? []
    const name = writer.writer_name || 'An agent'
    if (!names.includes(name)) names.push(name)
    byBlock.set(writer.target_id, names)
  }
  for (const names of byBlock.values()) names.sort()
  return byBlock
}

function label(names: readonly string[]): HTMLElement {
  const mark = document.createElement('output')
  mark.className = 'pm-agent-label'
  mark.contentEditable = 'false'
  const dot = document.createElement('i')
  dot.className = 'pm-agent-dot'
  dot.setAttribute('aria-hidden', 'true')
  mark.append(dot, `${names.join(', ')} editing`)
  return mark
}

/** The decorations for the top-level blocks in `writers`. */
export function agentBlockDecorations(doc: PMNode, writers: readonly ActiveWriter[]): Decoration[] {
  const byBlock = writersByBlock(writers)
  if (byBlock.size === 0) return []
  const decorations: Decoration[] = []
  doc.forEach((node, offset) => {
    const id: unknown = node.attrs.id
    const names = typeof id === 'string' ? byBlock.get(id) : undefined
    if (!names) return
    decorations.push(Decoration.node(offset, offset + node.nodeSize, { class: 'pm-agent-block', 'data-agent': names.join(', ') }))
    decorations.push(Decoration.widget(offset, () => label(names), { key: `agent-${id as string}-${names.join()}`, side: -1, ignoreSelection: true }))
  })
  return decorations
}
