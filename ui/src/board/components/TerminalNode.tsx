// A terminal (#182): its node on the board. The live view (xterm.js over the core's PTY) is #184;
// until then the node shows what it is and that it has not started.
import { TerminalIcon } from '../../icons'
import type { ComponentViewProps } from './viewProps'

export function TerminalNode({ node, selected, style }: ComponentViewProps) {
  return (
    <article className="node node--terminal" style={style} data-node-id={node.id} data-mode={node.mode} data-selected={selected || undefined} aria-label="Terminal">
      <header className="node__terminal-header">
        <TerminalIcon size={14} />
        <span>Terminal</span>
      </header>
      <p className="node__terminal-screen">Not started</p>
    </article>
  )
}
