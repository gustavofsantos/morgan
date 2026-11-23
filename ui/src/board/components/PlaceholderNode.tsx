// An item of a kind this build does not know (a newer build wrote it): a neutral box with the
// kind's name. It can be selected and moved; nothing in it can be edited.
import type { ComponentViewProps } from './viewProps'

export function PlaceholderNode({ node, selected, style }: ComponentViewProps) {
  return (
    <article className="node node--placeholder" style={style} data-node-id={node.id} data-mode={node.mode} data-selected={selected || undefined} aria-label={`Unsupported item: ${node.kind}`}>
      <span className="node__placeholder-kind">{node.kind}</span>
      <span className="node__placeholder-note">Open this board in a newer Morgan to see it.</span>
    </article>
  )
}
