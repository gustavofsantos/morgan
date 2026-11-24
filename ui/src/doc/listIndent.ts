// Nested lists on flat blocks (like Obsidian and Roam): a list item's `indent` is its depth, and its
// children are the list items right after it that sit deeper. Tab and Shift-Tab shift an item together
// with its children; an item can sit at most one level below the item before it.
import type { Node } from 'prosemirror-model'
import type { Command, EditorState } from 'prosemirror-state'
import { MAX_INDENT, schema } from './schema'

/** Depth of each block: a number for a list item, null for any other block. */
export type Depths = readonly (number | null)[]

/** One past the last child of the list item at `index`. */
function subtreeEnd(depths: Depths, index: number): number {
  const depth = depths[index] ?? 0
  let end = index + 1
  while (end < depths.length && (depths[end] ?? -1) > depth) end++
  return end
}

function canShift(depths: Depths, index: number, delta: 1 | -1): boolean {
  const depth = depths[index] ?? 0
  if (delta < 0) return depth > 0
  const before = index > 0 ? depths[index - 1] : null
  return depth < MAX_INDENT && depth + 1 <= (before == null ? 0 : before + 1)
}

/**
 * The depths after shifting the list items from block `first` to `last` by `delta`, or null when
 * nothing can move. An item that cannot move keeps its children where they are.
 */
export function shiftDepths(depths: Depths, { first, last }: { first: number; last: number }, delta: 1 | -1): Depths | null {
  const next = [...depths]
  let changed = false
  let index = first
  while (index <= last) {
    if (depths[index] == null) {
      index++
      continue
    }
    const end = subtreeEnd(depths, index)
    if (canShift(next, index, delta)) {
      for (let child = index; child < end; child++) next[child] = (next[child] ?? 0) + delta
      changed = true
    }
    index = end
  }
  return changed ? next : null
}

const depthsOf = (blocks: readonly Node[]): Depths =>
  blocks.map((node) => (node.type === schema.nodes.list_item ? Number(node.attrs.indent) : null))

/** Tab (`1`) and Shift-Tab (`-1`) on the list items in the selection. Handled on any list item, so focus stays in the editor. */
export function shiftListIndent(delta: 1 | -1): Command {
  return (state, dispatch) => {
    const first = state.selection.$from.index(0)
    const last = state.selection.$to.index(0)
    const blocks = state.doc.children
    if (!blocks.slice(first, last + 1).some((node) => node.type === schema.nodes.list_item)) return false
    const depths = depthsOf(blocks)
    const next = shiftDepths(depths, { first, last }, delta)
    if (!next || !dispatch) return true
    const tr = state.tr
    let pos = 0
    blocks.forEach((node, index) => {
      if (next[index] !== depths[index]) tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: next[index] })
      pos += node.nodeSize
    })
    dispatch(tr.scrollIntoView())
    return true
  }
}

/** Whether the cursor's block is a list item nested below the top level. */
export const inNestedItem = (state: EditorState): boolean => {
  const { parent } = state.selection.$from
  return parent.type === schema.nodes.list_item && Number(parent.attrs.indent) > 0
}
