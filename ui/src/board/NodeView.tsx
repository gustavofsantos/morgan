// One component on the board: its kind's view (components/views.tsx), positioned by the gesture
// preview's CSS variables. The memo boundary for every kind is here.
import { memo } from 'react'
import { viewOf } from './components/views'
import type { ComponentViewProps } from './components/viewProps'
import type { BoardNode } from './model'

type NodeViewProps = Omit<ComponentViewProps, 'style'>

const sameNode = (a: BoardNode, b: BoardNode) =>
  a.id === b.id && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && a.mode === b.mode && a.kind === b.kind && a.contentId === b.contentId

/** Memoized: a change to one node must not re-render the other 500. Props are stable except `node`, compared by value. */
export const NodeView = memo(function NodeView(props: NodeViewProps) {
  const { node } = props
  const style = {
    transform: `translate(var(--node-preview-x, ${node.x}px), var(--node-preview-y, ${node.y}px))`,
    width: `var(--node-preview-w, ${node.w}px)`,
    height: `var(--node-preview-h, ${node.h}px)`,
  }
  const View = viewOf(node.kind)
  return <View {...props} style={style} />
}, (prev, next) => sameNode(prev.node, next.node) && prev.selected === next.selected && prev.editing === next.editing && prev.replicas === next.replicas && prev.selection === next.selection && prev.tags === next.tags && prev.allTags === next.allTags && prev.boards === next.boards && prev.session === next.session && prev.writer === next.writer)
